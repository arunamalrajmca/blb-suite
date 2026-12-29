// Brave exposes navigator.brave; other Chromium browsers use the roomier popup scale.
// The popup CSS compensates for zoom so its physical width remains unchanged.
if (!navigator.brave) document.documentElement.classList.add('chrome-popup-density');

const BLB_HOSTNAME = BLBShared.hostnames.blb;
let currentSiteOrigin = '';
let currentSiteUrl = '';
let currentSiteKey = '';

function isSensitiveSiteUrl(value) {
  const raw = String(value || '').trim();
  // Standard browser new-tab pages contain no site content to protect. Keep
  // the popup's Study controls available there without weakening the shared
  // sensitive-page policy used by background/content-script operations.
  if (/^(?:chrome|brave):\/\/newtab\/?(?:[?#].*)?$/i.test(raw)) return false;
  return BLBShared.isSensitiveSiteUrl(raw);
}

const BLB_PAGE_LANGUAGE_CACHE_TTL_MS = 30_000;
const BLB_CHRISTIAN_URL_KEYWORDS = /bible|grace|faith|church|christian/i;

function isChristianRelatedUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    // Match only the hostname and path. A keyword in an unrelated search
    // query or fragment must not bypass page-language inspection.
    return BLB_CHRISTIAN_URL_KEYWORDS.test(`${url.hostname} ${url.pathname}`);
  } catch (_) {
    return false;
  }
}

function pageLanguageCacheKey(tab) {
  return `blbPopupPageLanguage:${tab.id}:${String(tab.url || '')}`;
}

async function readCachedPageLanguage(tab) {
  if (!chrome.storage.session || !Number.isInteger(tab?.id)) return null;
  const key = pageLanguageCacheKey(tab);
  try {
    const stored = (await chrome.storage.session.get(key))?.[key];
    if (!stored || typeof stored.value !== 'boolean' ||
        !Number.isFinite(stored.checkedAt) ||
        Date.now() - stored.checkedAt > BLB_PAGE_LANGUAGE_CACHE_TTL_MS) {
      if (stored) await chrome.storage.session.remove(key);
      return null;
    }
    return stored.value;
  } catch (_) {
    return null;
  }
}

async function writeCachedPageLanguage(tab, value) {
  if (!chrome.storage.session || !Number.isInteger(tab?.id)) return;
  try {
    await chrome.storage.session.set({
      [pageLanguageCacheKey(tab)]: {value:!!value, checkedAt:Date.now()}
    });
  } catch (_) {
    // Caching is an optimization only; inspection remains authoritative.
  }
}

function getSiteKey(url, title = '') {
  try {
    const raw = String(url || '');
    const decoded = (() => { try { return decodeURIComponent(raw); } catch (_) { return raw; } })();
    const titleLooksPdf = /\.pdf(?:$|\s|[?#[\]])/i.test(String(title || ''));
    const urlLooksPdf = /\.pdf(?:$|[?#&\/])/i.test(decoded);
    if (/^file:/i.test(raw) && (urlLooksPdf || titleLooksPdf)) return '__blb_local_pdf__';
    // Treat direct PDF documents hosted on websites as PDF contexts too, not
    // as ordinary host pages. This keeps Double-click KJV disabled for both
    // local PDFs and PDFs opened from HTTP(S) URLs.
    if (/^https?:/i.test(raw) && (urlLooksPdf || titleLooksPdf)) return '__blb_pdf_viewer__';
    if (/^(?:chrome|brave)-extension:/i.test(raw) && (urlLooksPdf || titleLooksPdf || /pdf/i.test(raw))) return '__blb_pdf_viewer__';
    if (/^(?:brave|chrome):\/\//i.test(raw) && (urlLooksPdf || titleLooksPdf || /pdf/i.test(raw))) return '__blb_pdf_viewer__';
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    let host = String(u.hostname || '').toLowerCase();
    if (host.startsWith('www.')) host = host.slice(4);
    return host;
  } catch (_) { return ''; }
}

function deriveSiteCaption(siteKey) {
  const host = String(siteKey || '').trim().toLowerCase().replace(/^www\./, '');
  if (!host || host.startsWith('__blb_')) return 'This Page';
  return host;
}

function isNonEnglishPage(snapshot = {}) {
  const language = String(snapshot.lang || '').trim().toLowerCase().split(/[-_]/)[0];
  if (language && language !== 'en' && language !== 'und' && language !== 'mul' && language !== 'zxx') return true;

  // When the page omits its language declaration, detect common non-Latin
  // writing systems from a small, bounded sample of visible page text.
  const text = String(snapshot.text || '').slice(0, 4000);
  const letters = text.match(/\p{L}/gu) || [];
  if (letters.length < 20) return false;
  const nonLatinLetters = text.match(/[\u0B80-\u0BFF\u0900-\u097F\u0980-\u09FF\u0C00-\u0C7F\u0D00-\u0D7F\u0E00-\u0E7F\u0600-\u06FF\u0590-\u05FF\u0400-\u04FF\u0370-\u03FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/g) || [];
  return nonLatinLetters.length >= 20 && nonLatinLetters.length / letters.length >= 0.2;
}

globalThis.BLBPopupPageLanguage = Object.freeze({isNonEnglishPage, isChristianRelatedUrl});

async function inspectActivePageLanguage(tab, hasHostAccess) {
  if (!hasHostAccess || !Number.isInteger(tab?.id) || isSensitiveSiteUrl(tab?.url || '') ||
      isChristianRelatedUrl(tab?.url || '')) return false;
  let url;
  try { url = new URL(String(tab.url || '')); } catch (_) { return false; }
  if (!['http:', 'https:'].includes(url.protocol)) return false;
  const cached = await readCachedPageLanguage(tab);
  if (cached !== null) return cached;
  try {
    const results = await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      func:() => {
        const lang = document.documentElement?.getAttribute('lang') || '';
        const primaryLanguage = lang.trim().toLowerCase().split(/[-_]/)[0];
        // A declared non-English language is decisive. Avoid walking page text
        // on these sites; that DOM scan is needed only when language is absent
        // or declared English.
        if (primaryLanguage && !['en', 'und', 'mul', 'zxx'].includes(primaryLanguage)) {
          return {lang, text:''};
        }
        const parts = [document.title || '', document.querySelector('meta[name="description" i]')?.content || ''];
        for (const node of document.querySelectorAll('main h1, main p, article h1, article p, h1, p')) {
          if (parts.join(' ').length >= 4000) break;
          const value = String(node.textContent || '').replace(/\s+/g, ' ').trim();
          if (value.length >= 20) parts.push(value.slice(0, 500));
        }
        return {lang, text:parts.join(' ').slice(0,4000)};
      }
    });
    const detected = isNonEnglishPage(results?.[0]?.result || {});
    await writeCachedPageLanguage(tab, detected);
    return detected;
  } catch (_) {
    // Fail open: never request or broaden host access just to classify a page.
    return false;
  }
}

async function getState({includeSelectedTopic = false} = {}) {
  const [tabs, data] = await Promise.all([
    chrome.tabs.query({active:true, currentWindow:true}),
    chrome.storage.local.get({
      masterEnabled:true,
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{},
      redirectEnabled:false,
      ...(includeSelectedTopic ? {[SELECTED_TOPIC_STORAGE_KEY]: ''} : {})
    })
  ]);
  const activeTab = tabs[0] || null;
  const pageTitle = activeTab?.title || '';
  const activeUrl = String(activeTab?.url || '');
  currentSiteUrl = activeUrl;
  try {
    const active = new URL(activeUrl);
    currentSiteOrigin = (active.protocol === 'http:' || active.protocol === 'https:')
      ? `${active.protocol}//${active.hostname}/*` : '';
  } catch (_) { currentSiteOrigin = ''; }
  const siteKey = getSiteKey(activeUrl, pageTitle);
  currentSiteKey = siteKey;
  const pageSites = data.pageSelectionButtonSites && typeof data.pageSelectionButtonSites === 'object' ? data.pageSelectionButtonSites : {};
  const doubleSites = data.doubleClickBlbSites && typeof data.doubleClickBlbSites === 'object' ? data.doubleClickBlbSites : {};
  const isBlbSite = siteKey === BLB_HOSTNAME;
  const isSensitiveSite = isSensitiveSiteUrl(activeUrl);
  const isPdfContext = siteKey === '__blb_local_pdf__' || siteKey === '__blb_pdf_viewer__';
  let hasCurrentSiteAccess = true;
  let hasSiteSpecificAccess = true;
  if (!isBlbSite && !isPdfContext && currentSiteOrigin) {
    try {
      // These independent permission reads do not depend on each other.
      // Run them together so popup startup does not pay both async round trips.
      const [hasAccess, permissions] = await Promise.all([
        chrome.permissions.contains({origins:[currentSiteOrigin]}),
        chrome.permissions.getAll()
      ]);
      hasCurrentSiteAccess = hasAccess;
      // Wildcard redirect permissions can satisfy contains() for a specific
      // origin. Independent site features require the exact host grant.
      const origins = Array.isArray(permissions?.origins) ? permissions.origins : [];
      hasSiteSpecificAccess = origins.includes(currentSiteOrigin);
    } catch (_) {
      hasCurrentSiteAccess = false;
      hasSiteSpecificAccess = false;
    }
  }
  const pageLanguage = !isSensitiveSite && !isBlbSite && !isPdfContext &&
      !isChristianRelatedUrl(activeUrl)
    ? await inspectActivePageLanguage(activeTab, hasCurrentSiteAccess) : null;
  // Site features are OFF unless explicitly enabled and granted for this host.
  const effectivePageEnabled = Object.prototype.hasOwnProperty.call(pageSites, siteKey)
    && pageSites[siteKey] === true && hasCurrentSiteAccess && hasSiteSpecificAccess;
  const effectiveDoubleEnabled = Object.prototype.hasOwnProperty.call(doubleSites, siteKey)
    && doubleSites[siteKey] === true && hasCurrentSiteAccess && hasSiteSpecificAccess;
  return {
    master: data.masterEnabled !== false,
    // Both site-based toggles are OFF by default. An explicit per-site setting
    // wins, but neither can appear ON until Chrome has granted host permission.
    pageButton: !isSensitiveSite && !!siteKey && effectivePageEnabled,
    doubleClick: !isBlbSite && !isSensitiveSite && !isPdfContext && !!siteKey && effectiveDoubleEnabled,
    redirect: data.redirectEnabled !== false,
    siteKey,
    pageCaption: deriveSiteCaption(siteKey),
    isBlbSite,
    isSensitiveSite,
    isNonEnglishPage: pageLanguage === true,
    isPdfContext,
    ...(includeSelectedTopic ? {selectedTopic:data[SELECTED_TOPIC_STORAGE_KEY] || ''} : {})
  };
}

const extensionVersion = document.getElementById('extensionVersion');
if (extensionVersion) {
  const manifest = chrome.runtime.getManifest();
  extensionVersion.textContent = `v${manifest.version}`;
}

function showSensitivePageNotice() {
  document.getElementById('sensitiveNoticeTitle').textContent = 'Features unavailable on this page';
  document.getElementById('sensitiveNoticeMessage').textContent =
    'KJV Scripture Tools isn’t available here. Try a Scripture-related page.';
  document.body.classList.add('sensitive-restricted');
}

function render(state) {
  if (state.isSensitiveSite) {
    showSensitivePageNotice();
    return;
  }
  if (state.isNonEnglishPage) {
    showSensitivePageNotice();
    return;
  }
  document.body.classList.remove('sensitive-restricted');
  const pageGroupLabel = document.getElementById('pageGroupLabel');
  if (pageGroupLabel) {
    const caption = state.pageCaption || 'This Page';
    pageGroupLabel.textContent = caption;
    pageGroupLabel.title = caption;
  }
  document.getElementById('master').checked = state.master;
  document.getElementById('masterSetting').classList.toggle('on', !!state.master);
  document.getElementById('masterState').textContent = state.master ? 'On' : 'Off';
  document.getElementById('pageButton').checked = state.pageButton;
  document.getElementById('doubleClick').checked = state.doubleClick;
  document.getElementById('redirectEnabled').checked = state.redirect;
  const page = document.getElementById('pageButton');
  const dbl = document.getElementById('doubleClick');
  const redirect = document.getElementById('redirectEnabled');
  page.disabled = !state.master || !state.siteKey || state.isSensitiveSite;
  dbl.disabled = !state.master || !state.siteKey || state.isBlbSite || state.isSensitiveSite || state.isPdfContext;
  redirect.disabled = !state.master;
  document.getElementById('pageSetting').classList.toggle('disabled', page.disabled);
  document.getElementById('doubleSetting').classList.toggle('disabled', dbl.disabled);
  document.getElementById('redirectSetting').classList.toggle('disabled', redirect.disabled);
  if (state.isBlbSite) { dbl.checked = false; }
  // The three feature toggles above must never directly control Study
  // action states. Study controls have a single source of truth:
  // updateStudyButtons(), which considers the master gate, selected topic,
  // saved history, and recording state.
  const studyPanel = document.getElementById('studyPanel');
  studyPanel.classList.toggle('suite-off', !state.master);
  if (!state.master) { closeTopicMenu(); closeDownloadMenu(); closeClearMenu(); }
  updateStudyButtons();
}

let masterToggleGeneration = 0;

async function setMaster(on) {
  const generation = ++masterToggleGeneration;
  const topicEditGenerationAtStart = topicInputEditGeneration;
  const noteEditGenerationAtStart = noteInputEditGeneration;
  // The service worker serializes global-gate changes across popup instances.
  // It stops Study recording before committing OFF, preventing a stale OFF
  // request from racing a newer ON request issued by another popup.
  let response;
  try {
    response = await chrome.runtime.sendMessage({type:'blbSuiteSetMasterEnabled', enabled:on});
  } catch (_) {
    response = {ok:false};
  }
  if (generation !== masterToggleGeneration) {
    await refreshStudyState().catch(() => {});
    return;
  }
  if (!response?.ok) {
    document.getElementById('master').checked = true;
    setStatus('Unable to stop recording. The Suite remains ON. Please try again.');
    return;
  }
  clearStudyPopupInputsIfUnchanged(topicEditGenerationAtStart, noteEditGenerationAtStart);
  setStatus('Select a topic and start recording');
  render(await getState());
  await refreshStudyState();
  updateStudyButtons();
}async function pinSiteFeatureChoice(feature) {
  // Hand the preference to the service worker before opening Chrome's host
  // permission prompt. The popup may be destroyed while that prompt is shown;
  // the background can finish the durable write and inject after permission.
  if (!currentSiteOrigin) return {ok:false};
  try {
    return await chrome.runtime.sendMessage({
      type:'blbSuitePrepareSiteFeatureToggle',
      origin:currentSiteOrigin,
      feature
    });
  } catch (_) {
    return {ok:false};
  }
}

async function ensureSiteFeatureContentScript() {
  const tabs = await chrome.tabs.query({active:true,currentWindow:true});
  const tabId = tabs[0]?.id;
  if (!Number.isInteger(tabId)) return false;
  const response = await chrome.runtime.sendMessage({type:'blbSuiteEnsureContentScript', tabId});
  return response?.ok === true;
}

async function writeSiteFeaturePreference(feature, enabled, requestId, conditionalRollback = false) {
  const isPdfPageButton = feature === 'pageButton' &&
    (currentSiteKey === '__blb_local_pdf__' || currentSiteKey === '__blb_pdf_viewer__');
  if (!currentSiteOrigin && !isPdfPageButton) return false;
  const writeRequestId = requestId || `${Date.now()}-${crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`;
  try {
    const response = await chrome.runtime.sendMessage({
      type:'blbSuiteSetSiteFeaturePreference',
      ...(isPdfPageButton ? {siteKey:currentSiteKey} : {origin:currentSiteOrigin}),
      feature,
      enabled:!!enabled,
      requestId:writeRequestId,
      ...(conditionalRollback ? {conditionalRollback:true} : {})
    });
    return response?.ok === true;
  } catch (_) {
    return false;
  }
}

async function setPageButton(on, requestId) {
  const state = await getState();
  if (!state.siteKey || state.isSensitiveSite) return;
  if (!state.master) {
    if (requestId) await writeSiteFeaturePreference('pageButton', false);
    return;
  }
  if (!(await writeSiteFeaturePreference('pageButton', on, requestId))) {
    setStatus('Unable to save Show on BLB for this page. Please try again.');
    render(await getState());
    return;
  }
  if (on && !state.isPdfContext) {
    let activated = false;
    try { activated = await ensureSiteFeatureContentScript(); } catch (_) {}
    if (!activated) {
      await writeSiteFeaturePreference('pageButton', false, requestId, true);
      setStatus('Show on BLB activation failed. The latest saved preference was preserved; please try again.');
      render(await getState());
      return;
    }
  }
  render(await getState());
}

async function setDoubleClick(on, requestId) {
  const state = await getState();
  if (!state.siteKey || state.isBlbSite || state.isSensitiveSite) return;
  if (!state.master) {
    if (requestId) await writeSiteFeaturePreference('doubleClick', false);
    return;
  }
  if (!(await writeSiteFeaturePreference('doubleClick', on, requestId))) {
    setStatus('Unable to save Double-click for this page. Please try again.');
    render(await getState());
    return;
  }
  if (on) {
    let activated = false;
    try { activated = await ensureSiteFeatureContentScript(); } catch (_) {}
    if (!activated) {
      await writeSiteFeaturePreference('doubleClick', false, requestId, true);
      setStatus('Double-click activation failed. The latest saved preference was preserved; please try again.');
      render(await getState());
      return;
    }
  }
  render(await getState());
}

let redirectToggleGeneration = 0;

async function setRedirect(on) {
  const generation = ++redirectToggleGeneration;
  const requestId = `${Date.now()}-${crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`;
  const beginToggle = async () => {
    try { return await chrome.runtime.sendMessage({type:'blbSuiteBeginRedirectToggle', requestId, enabled:on}); }
    catch (_) { return {ok:false}; }
  };
  const commitToggle = async enabled => {
    try { return await chrome.runtime.sendMessage({type:'blbSuiteCommitRedirectToggle', requestId, enabled}); }
    catch (_) { return {ok:false}; }
  };

  // Persist intent and its cross-popup generation before asking Chrome for
  // optional host access. Only this generation may later commit or roll back.
  const begun = await beginToggle();
  if (generation !== redirectToggleGeneration) return;
  if (!begun?.ok) {
    render(await getState());
    setStatus('Unable to start the global redirect change. Your previous setting is unchanged; please try again.');
    return;
  }

  if (on) {
    const redirectOrigins = ['http://*/*', 'https://*/*'];
    const granted = await chrome.permissions.request({origins:redirectOrigins}).catch(() => false);
    if (generation !== redirectToggleGeneration) return;
    const hasRedirectAccess = granted && await chrome.permissions.contains({origins:redirectOrigins}).catch(() => false);
    if (generation !== redirectToggleGeneration) return;
    if (!hasRedirectAccess) {
      const rolledBack = await commitToggle(false);
      if (generation !== redirectToggleGeneration) return;
      if (rolledBack?.ok) { try { await chrome.runtime.sendMessage({type:'blbSuiteRefreshRedirectRules'}); } catch (_) {} }
      render(await getState());
      return;
    }
  }

  const committed = await commitToggle(on);
  if (generation !== redirectToggleGeneration) return;
  if (!committed?.ok) {
    render(await getState());
    setStatus('Unable to confirm the global redirect setting. The latest saved setting is shown; please check before retrying.');
    return;
  }

  let refreshResponse = null;
  try { refreshResponse = await chrome.runtime.sendMessage({type:'blbSuiteRefreshRedirectRules'}); } catch (_) {}
  if (generation !== redirectToggleGeneration) return;
  if (!refreshResponse?.ok) {
    if (on) {
      const rolledBack = await commitToggle(false);
      if (generation !== redirectToggleGeneration) return;
      if (rolledBack?.ok) {
        try { await chrome.runtime.sendMessage({type:'blbSuiteRefreshRedirectRules'}); } catch (_) {}
        if (generation !== redirectToggleGeneration) return;
        render(await getState());
        setStatus('Unable to enable global redirects. The setting remains OFF; please try again.');
      } else {
        render(await getState());
        setStatus('Unable to enable global redirects; the OFF rollback could not be confirmed. Check the setting before retrying.');
      }
    } else {
      render(await getState());
      setStatus('Global redirects are OFF, but the redirect rules could not be refreshed.');
    }
    return;
  }

  if (on) {
    try {
      const tabs = await chrome.tabs.query({active:true,currentWindow:true});
      const tabId = tabs[0]?.id;
      if (tabId && generation === redirectToggleGeneration) {
        const activation = await chrome.runtime.sendMessage({type:'blbSuiteEnsureContentScript', tabId});
        if (generation !== redirectToggleGeneration) return;
        if (!activation?.ok) {
          render(await getState());
          if (activation?.reason === 'unsupported-page') {
            setStatus('Global redirects are enabled. This page does not support extension activation.');
          } else {
            setStatus('Global redirects are enabled, but this page could not be activated. Try reloading the page.');
          }
          return;
        }
      }
    } catch (_) {
      if (generation !== redirectToggleGeneration) return;
      render(await getState());
      setStatus('Global redirects are enabled, but the current page activation could not be confirmed. Reopen the popup and try again.');
      return;
    }
  }
  if (generation !== redirectToggleGeneration) return;
  render(await getState());
}

function titleCase(value) {
  return String(value || '').trim().replace(/\s+/g,' ').split(' ').filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ');
}

const topicInput = document.getElementById('studyTopic');
const noteInput = document.getElementById('studyNote');
const topicMenu = document.getElementById('topicMenu');
const topicArrow = document.getElementById('topicArrow');
const importTestDataButton = document.getElementById('importTestData');
const clearSelectedTopicInputButton = document.getElementById('clearSelectedTopicInput');
const downloadMenuButton = document.getElementById('downloadMenuButton');
const downloadMenu = document.getElementById('downloadMenu');
const dateQuickMenu = document.getElementById('dateQuickMenu');
const startButton = document.getElementById('startTopic');
const stopButton = document.getElementById('stopTopic');

const multiViewButton = document.getElementById('multiView');
const historyMenu = document.getElementById('historyMenu');
const historyVerseRefsButton = document.getElementById('historyVerseRefs');
const historyStrongsButton = document.getElementById('historyStrongs');
const historySearchTermsButton = document.getElementById('historySearchTerms');
const notesHelp = document.getElementById('notesHelp');
let editingNoteOriginal = '';
let noteSaveInFlight = null;
const downloadButton = document.getElementById('downloadTopic');
const downloadTopicLabel = document.getElementById('downloadTopicLabel');
const downloadWholeButton = document.getElementById('downloadWhole');
const studyDateInput = document.getElementById('studyDate');
const downloadDateButton = document.getElementById('downloadDate');
const dateTodayButton = document.getElementById('dateToday');
const dateYesterdayButton = document.getElementById('dateYesterday');
const dateTwoDaysAgoButton = document.getElementById('dateTwoDaysAgo');
const dateChooseButton = document.getElementById('dateChoose');
const clearStudyButton = document.getElementById('clearStudy');
const clearMenu = document.getElementById('clearMenu');
const clearSelectedTopicButton = document.getElementById('clearSelectedTopic');
const clearSelectedTopicLabel = document.getElementById('clearSelectedTopicLabel');
const clearAllTopicsButton = document.getElementById('clearAllTopics');
const studyAutoStop = document.getElementById('studyAutoStop');
const autoStopLabel = document.getElementById('autoStopLabel');
const resumeStudyButton = document.getElementById('resumeStudy');
const status = document.getElementById('studyStatus');
const currentInfo = document.getElementById('currentStudyInfo');
const topicHint = document.querySelector('.topic-hint');
let studyState = {topics:[], topicStats:{}, currentTopic:''};
const SELECTED_TOPIC_STORAGE_KEY = 'studySelectedTopic';

function createStudyTopicSelectionRequestId() {
  return `topic-${Date.now()}-${crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`;
}

async function beginStudyTopicSelection(requestId) {
  try { return await chrome.runtime.sendMessage({type:'blbSuiteBeginStudyTopicSelection', requestId}); }
  catch (_) { return {ok:false}; }
}

async function commitStudyTopicSelection(requestId, topic) {
  try {
    return await chrome.runtime.sendMessage({
      type:'blbSuiteCommitStudyTopicSelection',
      requestId,
      topic:titleCase(topic)
    });
  } catch (_) { return {ok:false}; }
}

async function syncSelectedTopic(topic) {
  const value = titleCase(topic);
  const requestId = createStudyTopicSelectionRequestId();
  const begun = await beginStudyTopicSelection(requestId);
  if (!begun?.ok) return begun || {ok:false};
  return await commitStudyTopicSelection(requestId, value) || {ok:false};
}

let selectedTopicLoadGeneration = 0;
async function loadSelectedTopic(savedTopic, {alreadyRead = false, expectedGeneration = null} = {}) {
  const generation = expectedGeneration === null
    ? ++selectedTopicLoadGeneration
    : expectedGeneration;
  if (generation !== selectedTopicLoadGeneration || topicInputEdited) return;
  const data = alreadyRead
    ? {[SELECTED_TOPIC_STORAGE_KEY]:savedTopic}
    : await chrome.storage.local.get({[SELECTED_TOPIC_STORAGE_KEY]: ''});
  if (generation !== selectedTopicLoadGeneration || topicInputEdited) return;
  topicInput.value = titleCase(data[SELECTED_TOPIC_STORAGE_KEY] || '');
}

function setStatus(text) { status.textContent = text || ''; }

// The caption below Notes reports the most recent action. Clear stale feedback
// when the user changes context, so a result from another topic/action is not
// left looking like guidance for the current Notes box.
function clearActionStatus() { setStatus(''); }

function formatDisplayDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : '';
}


function clearStudyPopupInputsIfUnchanged(topicEditGenerationAtStart, noteEditGenerationAtStart) {
  if (topicInputEditGeneration === topicEditGenerationAtStart) {
    topicInput.value = '';
    topicInputEditGeneration++;
    topicInputEdited = false;
  }
  if (noteInputEditGeneration === noteEditGenerationAtStart) {
    noteInput.value = '';
    editingNoteOriginal = '';
  }
}

let topicHighlightIndex = -1;

function getVisibleTopicOptions() {
  return [...topicMenu.querySelectorAll('.topic-option')];
}

function setTopicHighlight(index) {
  const options = getVisibleTopicOptions();
  if (!options.length) { topicHighlightIndex = -1; return; }
  topicHighlightIndex = Math.max(0, Math.min(index, options.length - 1));
  options.forEach((option, i) => {
    const active = i === topicHighlightIndex;
    option.classList.toggle('active', active);
    option.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  options[topicHighlightIndex]?.scrollIntoView({block:'nearest'});
}

async function selectTopicValue(topic) {
  clearActionStatus();
  const requestId = createStudyTopicSelectionRequestId();
  const begun = await beginStudyTopicSelection(requestId);
  if (!begun?.ok) {
    setStatus('Unable to save the selected topic. Please try again.');
    return;
  }
  const previousTopic = selectedTopic();
  const recordingTopic = String(studyState.recordingTopic || '');
  const isRecording = !!studyState.recording;
  const changingTopic = isRecording && recordingTopic.trim() &&
    previousTopic.toLowerCase() !== String(topic).toLowerCase();

  topicInput.value = topic;
  // An explicit dropdown choice is a completed selection, not an unfinished
  // free-text edit. Let authoritative selections from other popup instances
  // update this field while this selection request is in flight.
  topicInputEditGeneration++;
  topicInputEdited = false;
  closeTopicMenu();

  if (changingTopic) {
    const response = await sendStudyPopupMessage({type:'blbSuiteStopStudyRecording', sessionId:studyState.currentSession?.id || ''});
    if (!response?.ok) {
      setStatus(response?.reason === 'runtime-error'
        ? 'Unable to communicate with Study Sessions. The recording was not stopped. Please try again.'
        : response?.reason === 'stale-session'
          ? 'The recording changed in another popup. Refresh and try again.'
          : 'Unable to stop recording.');
      await refreshStudyState();
      return;
    }
    setStatus('Select Start to record this topic.');
  }
  const committed = await commitStudyTopicSelection(requestId, topic);
  if (!committed?.ok) {
    if (!committed?.stale) setStatus('Unable to save the selected topic. Please try again.');
    await loadSelectedTopic();
    return;
  }
  // Refresh the authoritative Study state after an explicit dropdown
  // selection so Play/Stop and Download states immediately follow the topic
  // the user just selected, rather than waiting for a later storage event.
  await refreshStudyState();
}

function populateTopics(filter = "") {
  topicMenu.replaceChildren();
  const query = String(filter || "").trim().toLowerCase();
  const topics = (studyState.topics || []).filter(t => !query || String(t).toLowerCase().includes(query));
  if (!topics.length) {
    topicHighlightIndex = -1;
    const empty = document.createElement('div');
    empty.className = 'topic-empty';
    empty.textContent = query ? 'No matching topics' : 'No saved topics yet';
    topicMenu.appendChild(empty);
    return;
  }

  const started = [];
  const notStarted = [];
  for (const topic of topics) {
    const key = findTopicKey(topic);
    const stats = key ? (studyState.topicStats?.[key] || {}) : {};
    const hasStudyData = Number(stats.refs || 0) > 0 ||
      Number(stats.strongs || 0) > 0 ||
      Number(stats.searchTerms || 0) > 0 ||
      Number(stats.notes || 0);
    (hasStudyData ? started : notStarted).push(topic);
  }

  const addGroup = (label, groupTopics, firstGroup = false) => {
    if (!groupTopics.length) return;
    const heading = document.createElement('div');
    heading.className = 'topic-group-label';
    heading.textContent = label;
    heading.setAttribute('aria-hidden', 'true');
    if (!firstGroup) heading.classList.add('with-divider');
    topicMenu.appendChild(heading);

    for (const topic of groupTopics) {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'topic-option';
      option.textContent = topic;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      option.addEventListener('mousedown', e => e.preventDefault());
      option.addEventListener('click', async () => { await selectTopicValue(topic); });
      topicMenu.appendChild(option);
    }
  };

  addGroup('WITH STUDY DATA', started, true);
  addGroup('NO STUDY DATA', notStarted);

  const optionCount = started.length + notStarted.length;
  if (topicHighlightIndex >= optionCount) topicHighlightIndex = optionCount - 1;
  if (topicHighlightIndex < 0) topicHighlightIndex = 0;
  setTopicHighlight(topicHighlightIndex);
}

function openTopicMenu() {
  topicHighlightIndex = 0;
  // Opening the dropdown is an explicit request to browse saved topics.
  // Never filter the list by the currently selected topic; doing so makes a
  // previously selected topic appear to be the only available choice.
  populateTopics('');
  topicMenu.classList.add('open');
  setTopicHighlight(topicHighlightIndex);
}
function closeTopicMenu() { topicMenu.classList.remove('open'); }
function toggleTopicMenu() {
  if (topicMenu.classList.contains('open')) closeTopicMenu(); else openTopicMenu();
}

function selectedTopic() { return titleCase(topicInput.value); }

function findTopicKey(topic) {
  const value = String(topic || '').trim().toLowerCase();
  return (studyState.topics || []).find(t => String(t).toLowerCase() === value) || '';
}

function renderSelectedTopicInfo() {
  const topic = selectedTopic();
  const statsKey = findTopicKey(topic);
  if (!topic) {
    currentInfo.innerHTML = '';
    currentInfo.style.display = 'none';
    if (topicHint) topicHint.style.display = '';
    return;
  }
  if (topicHint) topicHint.style.display = 'none';
  currentInfo.style.display = '';
  const stats = statsKey ? (studyState.topicStats?.[statsKey] || {}) : {};
  currentInfo.innerHTML = `<span class="stat-line">Refs: ${Number(stats.refs || 0)} &nbsp;•&nbsp; Strong's: ${Number(stats.strongs || 0)} &nbsp;•&nbsp; Search: ${Number(stats.searchTerms || 0)} &nbsp;•&nbsp; Notes: ${Number(stats.notes || 0)}</span>`;
}

function updateStudyActionLabels(topic, existing) {
  const displayTopic = String(topic || '').trim();
  if (downloadTopicLabel) {
    const words = displayTopic.split(/\s+/).filter(Boolean);
    const shortTopic = words.length > 2 ? `${words.slice(0, 2).join(' ')}…` : displayTopic;
    downloadTopicLabel.textContent = shortTopic || 'Selected Topic';
    downloadTopicLabel.title = displayTopic;
    downloadButton.title = displayTopic ? `Download PDF: ${displayTopic}` : 'Download the selected topic as PDF';
  }
  if (clearSelectedTopicLabel) {
    const words = displayTopic.split(/\s+/).filter(Boolean);
    const shortTopic = words.length > 2 ? `${words.slice(0, 2).join(' ')}…` : displayTopic;
    clearSelectedTopicLabel.textContent = shortTopic || 'Selected Topic';
    clearSelectedTopicLabel.title = displayTopic;
    clearSelectedTopicButton.title = displayTopic ? `Delete topic: ${displayTopic}` : 'Delete the selected topic';
  }
}

function updateStudyButtons() {
  const suiteOn = document.getElementById('master').checked;
  if (exportStudyBackupButton) exportStudyBackupButton.disabled = !(studyState.topics || []).length;
  if (!suiteOn) {
    startButton.disabled = true;
    multiViewButton.disabled = true;
    downloadButton.disabled = true;
    downloadMenuButton.disabled = true;
    clearStudyButton.disabled = true;
    topicArrow.disabled = false;
    topicArrow.setAttribute('aria-disabled', 'false');
    clearSelectedTopicButton.disabled = true;
    clearSelectedTopicInputButton.disabled = true;
    noteInput.disabled = true;
    const autoStopRow = studyAutoStop?.closest('.autostop-row');
    if (autoStopRow) autoStopRow.style.display = 'none';
    if (resumeStudyButton) resumeStudyButton.style.display = 'none';
    return;
  }
  const topic = selectedTopic();
  const existing = !!findTopicKey(topic);
  const hasTopic = topic.length > 0;
  updateStudyActionLabels(topic, existing);
  const recordingTopic = String(studyState.recordingTopic || '');
  const isRecordingSelected = !!studyState.recording && recordingTopic.toLowerCase() === topic.toLowerCase();
  const isPausedSelected = !studyState.recording && studyState.pausedReason === 'inactivity' &&
    String(studyState.pausedTopic || '').toLowerCase() === topic.toLowerCase() && !!topic;
  // Play/Pause toggles the selected topic's recording. Stop is a separate
  // hard stop that also clears the topic selection. Recording is global, so
  // Stop remains available even if the input currently names another topic.
  startButton.innerHTML = isRecordingSelected
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5h3v14H8zM15 5h3v14h-3z"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
  startButton.title = isPausedSelected ? 'Resume recording' : (isRecordingSelected ? 'Pause recording' : 'Start recording');
  startButton.setAttribute('aria-label', isPausedSelected ? 'Resume recording' : (isRecordingSelected ? 'Pause recording' : 'Start recording'));
  startButton.classList.toggle('recording', isRecordingSelected);
  startButton.classList.toggle('paused', isPausedSelected);
  startButton.disabled = !hasTopic;
  stopButton.disabled = !studyState.recording;
  stopButton.title = studyState.recording
    ? 'Stop recording and clear topic selection'
    : 'No active recording to stop';
  const topicStat = existing ? (studyState.topicStats?.[findTopicKey(topic)] || {}) : {};
  const refs = Number(topicStat.refs || 0);
  const strongs = Number(topicStat.strongs || 0);
  const searchTerms = Number(topicStat.searchTerms || 0);
  multiViewButton.disabled = !hasTopic;
  historyVerseRefsButton.disabled = refs < 2;
  historyStrongsButton.disabled = strongs < 1;
  historySearchTermsButton.disabled = searchTerms < 1;
  // Keep History actions compact and dynamic: enabled items first, then disabled items;
  // within each group, shortest label first.
  const historyButtons = [historyStrongsButton, historySearchTermsButton, historyVerseRefsButton];
  historyButtons.sort((a, b) => {
    const disabledDiff = Number(a.disabled) - Number(b.disabled);
    if (disabledDiff) return disabledDiff;
    return (a.querySelector('span')?.textContent || '').trim().length -
      (b.querySelector('span')?.textContent || '').trim().length;
  });
  for (const button of historyButtons) historyMenu.appendChild(button);
  const hasSavedTopics = Array.isArray(studyState.topics) && studyState.topics.length > 0;
  // Selected Topic actions must always follow the topic currently shown in
  // the popup input. Do not use studyState.currentTopic here: that value is
  // the recording/session state and may still point to a different topic.
  const selectedTopicKey = findTopicKey(topic);
  const selectedTopicStats = selectedTopicKey
    ? (studyState.topicStats?.[selectedTopicKey] || {})
    : {};
  const selectedTopicHasStudyData =
    Number(selectedTopicStats.refs || 0) > 0 ||
    Number(selectedTopicStats.strongs || 0) > 0 ||
    Number(selectedTopicStats.searchTerms || 0) > 0 ||
    Number(selectedTopicStats.notes || 0);

  // Download is available only when the topic dropdown contains at least one
  // topic with actual study data. A list containing only NOT STARTED topics
  // must disable the entire Download menu and all of its sub-actions.
  const hasAnyTopicWithStudyData = (studyState.topics || []).some(savedTopic => {
    const key = findTopicKey(savedTopic);
    const stats = key ? (studyState.topicStats?.[key] || {}) : {};
    return Number(stats.refs || 0) > 0 ||
      Number(stats.strongs || 0) > 0 ||
      Number(stats.searchTerms || 0) > 0 ||
      Number(stats.notes || 0);
  });
  // Study actions are driven only by the Study/master state, not by the
  // Show on BLB / Double-Click / Redirect toggles.
  downloadMenuButton.disabled = !hasAnyTopicWithStudyData;
  clearStudyButton.disabled = !hasSavedTopics;
  // The dropdown arrow is always available, including when the topic list is empty.
  topicArrow.disabled = false;
  topicArrow.setAttribute('aria-disabled', 'false');

  // Selected Topic requires an actual selected topic and data in THAT topic.
  downloadButton.disabled = !hasTopic || !selectedTopicHasStudyData;

  // Whole Study and By Date operate on the study collection.
  downloadWholeButton.disabled = !hasAnyTopicWithStudyData;
  downloadDateButton.disabled = !hasAnyTopicWithStudyData;

  // Clear menu follows the same rule: Selected Topic needs an explicit
  // existing selection; All Topics only needs saved study history.
  clearSelectedTopicButton.disabled = !existing;
  clearAllTopicsButton.disabled = !hasSavedTopics;
  clearSelectedTopicInputButton.disabled = !hasTopic;
  noteInput.disabled = !isRecordingSelected;
  const autoStopRow = studyAutoStop?.closest('.autostop-row');
  if (autoStopRow) {
    const showPaused = isPausedSelected;
    autoStopRow.style.display = (isRecordingSelected || showPaused) ? 'flex' : 'none';
    if (autoStopLabel) autoStopLabel.textContent = showPaused ? 'Bible Study paused — no activity' : 'Stop if no Study activity:';
    if (studyAutoStop) studyAutoStop.style.display = showPaused ? 'none' : '';
    if (resumeStudyButton) resumeStudyButton.style.display = showPaused ? 'inline-flex' : 'none';
  }
  noteInput.placeholder = isRecordingSelected ? 'Add a note to the selected topic...' : (hasTopic ? 'Start recording to add notes' : 'Select a topic and start recording');
  renderSelectedTopicInfo();
}
function closeDownloadMenu() { downloadMenu.classList.remove('open'); }
function closeDateQuickMenu() { dateQuickMenu.classList.remove('open'); }
function openDateQuickMenu() { closeDownloadMenu(); dateQuickMenu.classList.add('open'); }
function toggleDownloadMenu() {
  downloadMenu.classList.toggle('open');
}

let studyAutoStopRefreshGeneration = 0;
async function refreshStudyAutoStop() {
  const generation = ++studyAutoStopRefreshGeneration;
  try {
    const response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyAutoStopMinutes'});
    if (!response?.ok || !studyAutoStop || generation !== studyAutoStopRefreshGeneration) return false;
    studyAutoStop.value = String(response.minutes);
    return true;
  } catch (_) {
    return false;
  }
}
async function saveStudyAutoStop() {
  const minutes = Number(studyAutoStop?.value || 15);
  let response = null;
  try {
    response = await chrome.runtime.sendMessage({type:'blbSuiteSetStudyAutoStopMinutes', minutes});
    if (response?.ok) {
      setStatus('Inactivity stop setting saved.');
      return;
    }
  } catch (_) {}
  const restored = await refreshStudyAutoStop();
  if (response?.restored === false) {
    setStatus(restored
      ? `Unable to restore the previous inactivity stop setting. The current value is ${studyAutoStop.value} minutes.`
      : 'Unable to restore the previous inactivity stop setting; the current value could not be confirmed.');
    return;
  }
  setStatus(restored
    ? 'Unable to save the inactivity stop setting. The previous value was restored.'
    : 'Unable to save the inactivity stop setting; the current value could not be confirmed.');
}

let studyRefreshSerial = 0;

async function refreshStudyState({
  includeAutoStopMinutes = false,
  selectedTopicSnapshot = null,
  selectedTopicGeneration = null
} = {}) {
  // The Study panel is hidden while the master switch is OFF. Do not fetch,
  // sanitize, or aggregate Study history until the panel is enabled.
  if (!document.getElementById('master')?.checked) return false;
  const serial = ++studyRefreshSerial;
  let response;
  let selectedData;
  try {
    response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyUiState', includeAutoStopMinutes});
    if (serial !== studyRefreshSerial) return false;
    // Startup already read this value with the initial popup settings. Reuse
    // that snapshot unless a cross-popup storage event superseded it while
    // Study state was loading; in that case, read the latest committed value.
    if (selectedTopicSnapshot !== null &&
        selectedTopicGeneration === selectedTopicLoadGeneration) {
      selectedData = {[SELECTED_TOPIC_STORAGE_KEY]:selectedTopicSnapshot};
    } else {
      selectedData = await chrome.storage.local.get({[SELECTED_TOPIC_STORAGE_KEY]: ''});
    }
  } catch (_) {
    // The popup can outlive a service-worker restart. A failed refresh must
    // leave the last known UI state intact and must not reject its caller.
    return false;
  }
  if (serial !== studyRefreshSerial) return false;
  if (!response?.ok) return false;
  studyState = response;
  if (Number.isFinite(Number(response.autoStopMinutes))) {
    studyAutoStop.value = String(response.autoStopMinutes);
  }
  const globallySelectedTopic = titleCase(selectedData[SELECTED_TOPIC_STORAGE_KEY] || '');
  // Initialization can overlap with a fast user edit. Saved state must not
  // overwrite text the user has already entered into the topic field.
  // An unsaved Notes draft belongs to the topic currently shown in this
  // popup. A cross-popup topic change must not silently retarget or erase it.
  if (!topicInputEdited && !noteInput.value.trim() && globallySelectedTopic) {
    topicInput.value = globallySelectedTopic;
  } else if (!topicInputEdited && !noteInput.value.trim() &&
      studyState.pausedReason === 'inactivity' && studyState.pausedTopic) {
    topicInput.value = titleCase(studyState.pausedTopic);
  }
  // Recording state and selected-topic state are independent. Never clear a
  // user's selection merely because recording ended in another popup/tab.
  populateTopics();
  // Never auto-select a topic from the stored recording/current-topic state.
  // Topic selection must always come from an explicit user action.
  updateStudyButtons();
  return true;
}

async function startTopic() {
  const topic = selectedTopic();
  if (!topic) { setStatus('Enter a topic first.'); topicInput.focus(); return; }
  if (topic.toLowerCase() === 'uncategorized') {
    setStatus('“Uncategorized” is reserved. Enter a different topic.');
    return;
  }
  topicInput.value = topic;
  const requestId = createStudyTopicSelectionRequestId();
  const begun = await beginStudyTopicSelection(requestId);
  if (!begun?.ok) {
    setStatus('Unable to save the selected topic. Recording was not started. Please try again.');
    return;
  }
  const selectionSync = await commitStudyTopicSelection(requestId, topic);
  if (!selectionSync?.ok) {
    setStatus(selectionSync?.stale
      ? 'Another popup changed the selected topic. Select it again before starting.'
      : 'Unable to save the selected topic. Recording was not started. Please try again.');
    return;
  }
  const isRecordingSelected = !!studyState.recording &&
    String(studyState.recordingTopic || '').toLowerCase() === topic.toLowerCase();
  if (isRecordingSelected) {
    // Pause keeps the topic selected so the user can resume with Play.
    const response = await sendStudyPopupMessage({type:'blbSuiteStopStudyRecording', sessionId:studyState.currentSession?.id || ''});
    if (!response?.ok) {
      setStatus(response?.reason === 'runtime-error'
        ? 'Unable to communicate with Study Sessions. The recording was not paused. Please try again.'
        : response?.reason === 'stale-session'
          ? 'The recording changed in another popup. Refresh and try again.'
          : 'Unable to pause recording.');
      await refreshStudyState();
      return;
    }
    setStatus(`Recording paused: ${topic}${response.alarmCleanupPending ? ' (auto-stop alarm cleanup will retry on its next tick)' : ''}`);
    await refreshStudyState();
    return;
  }
  if (studyState.recording) {
    setStatus(`Stop the current recording before starting “${topic}”.`);
    return;
  }
  const response = await sendStudyPopupMessage({type:'blbSuiteStartStudyTopic', title:topic, note:'', requestId});
  if (!response?.ok) {
    let failureMessage = 'Unable to start recording.';
    if (response?.reason === 'stale-selection') {
      failureMessage = 'Another popup changed the selected topic. Recording was not started.';
    } else if (response?.reason === 'recording-active') {
      failureMessage = response.recordingTopic
        ? `Stop the current recording (“${response.recordingTopic}”) before starting “${topic}”.`
        : 'Stop the current recording before starting another topic.';
    } else if (response?.reason === 'empty-or-uncategorized') {
      failureMessage = '“Uncategorized” is reserved. Enter a different topic.';
    } else if (response?.reason === 'runtime-error') {
      failureMessage = 'Unable to communicate with Study Sessions. Recording was not started. Please try again.';
    } else if (response?.recording) {
      failureMessage = 'Recording may still be active, but its auto-stop alarm could not be confirmed. Check Study status.';
    }
    setStatus(failureMessage);
    await refreshStudyState();
    return;
  }
  setStatus(`Recording started: ${response.topic}`);
  await refreshStudyState();
}

async function stopTopic() {
  if (!studyState.recording) return;
  const topicEditGenerationAtStart = topicInputEditGeneration;
  const noteEditGenerationAtStart = noteInputEditGeneration;
  const lastRecordingTopic = String(studyState.recordingTopic || selectedTopic() || '').trim();
  // Claim the selection order before stopping. A selection from another popup
  // that starts later must supersede this clear rather than be overwritten.
  const requestId = createStudyTopicSelectionRequestId();
  const begun = await beginStudyTopicSelection(requestId);
  if (!begun?.ok) {
    setStatus('Unable to prepare the topic selection change. The recording was not stopped. Please try again.');
    return;
  }
  const response = await sendStudyPopupMessage({type:'blbSuiteStopStudyRecording', sessionId:studyState.currentSession?.id || ''});
  if (!response?.ok) {
    setStatus(response?.reason === 'runtime-error'
      ? 'Unable to communicate with Study Sessions. The recording was not stopped. Please try again.'
      : response?.reason === 'stale-session'
        ? 'The recording changed in another popup. Refresh and try again.'
        : 'Unable to stop recording.');
    await refreshStudyState();
    return;
  }
  clearStudyPopupInputsIfUnchanged(topicEditGenerationAtStart, noteEditGenerationAtStart);
  const selectionSync = await commitStudyTopicSelection(requestId, '');
  if (!selectionSync?.ok && !selectionSync?.stale) {
    setStatus('Recording stopped, but the selected topic could not be cleared. Please try again.');
  } else if (selectionSync?.stale) {
    setStatus('Recording stopped. A newer topic selection from another popup was preserved.');
  } else {
    setStatus((lastRecordingTopic ? `Last Recording Stopped: ${lastRecordingTopic}` : 'Last Recording Stopped.') + (response.alarmCleanupPending ? ' Auto-stop alarm cleanup will retry on its next tick.' : ''));
  }
  await refreshStudyState();
}
async function downloadTopic() {
  closeDownloadMenu();
  const topic = selectedTopic();
  if (!topic) return;
  const response = await sendStudyPopupMessage({type:'blbSuiteDownloadStudyTopic', topic});
  if (response?.ok) setStatus(`PDF downloaded: ${topic}`);
  else if (response?.reason === 'runtime-error') setStatus('Unable to communicate with Study Sessions. The topic PDF was not downloaded. Please try again.');
  else setStatus('Topic not found.');
}

async function saveStudyNote() {
  const note = noteInput.value.trim();
  if (!note) return;
  const editGeneration = noteInputEditGeneration;
  // Ctrl+Enter and blur can fire for the same draft while the first request is
  // still in flight. Reuse that request instead of appending the same note twice.
  if (noteSaveInFlight?.generation === editGeneration) return noteSaveInFlight.promise;

  const promise = (async () => {
    const topic = selectedTopic();
    // Bind this autosave to the recording that was active when the popup loaded
    // its Study state. A delayed request must not write into a later recording
    // that happens to reuse the same topic name after a clear/restart.
    const sessionId = studyState.currentSession?.id || '';
    if (editingNoteOriginal) {
      const response = await sendStudyPopupMessage({type:'blbSuiteUpdateStudyNoteToTopic', topic, sessionId, originalNote:editingNoteOriginal, note});
      if (!response?.ok) {
        if (response?.reason === 'runtime-error') setStatus('Unable to communicate with Study Sessions. Your note was not updated; please try again.');
        else if (response?.reason === 'not-recording') setStatus('Start recording this topic before updating notes.');
        else if (response?.reason === 'note-not-found') setStatus('Original note was not found.');
        else setStatus('Unable to update this Study note. Please try again.');
        return;
      }
      editingNoteOriginal = '';
      if (notesHelp) notesHelp.textContent = 'Auto-saves on leaving the box';
      setStatus(`Note updated in: ${response.topic}`);
      await refreshStudyState();
      return;
    }
    const response = await sendStudyPopupMessage({type:'blbSuiteAddStudyNoteToTopic', topic, sessionId, note});
    if (!response?.ok) {
      if (response?.reason === 'runtime-error') setStatus('Unable to communicate with Study Sessions. Your note was not saved; please try again.');
      else if (response?.reason === 'not-recording') setStatus('Start recording this topic before saving notes.');
      else setStatus('Unable to save this Study note. Please try again.');
      return;
    }
    // A save may finish after the user has already started another draft.
    // Clear only the exact draft that this request submitted.
    if (noteInputEditGeneration === editGeneration) noteInput.value = '';
    setStatus(`Note saved to: ${response.topic}`);
    await refreshStudyState();
  })();
  noteSaveInFlight = {generation:editGeneration, promise};
  try {
    return await promise;
  } finally {
    if (noteSaveInFlight?.promise === promise) noteSaveInFlight = null;
  }
}


async function downloadWholeStudy() {
  closeDownloadMenu();
  const response = await sendStudyPopupMessage({type:'blbSuiteDownloadStudyWhole'});
  if (response?.ok) setStatus('Whole study PDF downloaded.');
  else if (response?.reason === 'runtime-error') setStatus('Unable to communicate with Study Sessions. The whole-study PDF was not downloaded. Please try again.');
  else setStatus('Nothing to download.');
}

function localIsoDateOffset(days) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

async function downloadStudyDateValue(date) {
  closeDateQuickMenu();
  if (!date) return;
  const response = await sendStudyPopupMessage({type:'blbSuiteDownloadStudyDate', date});
  if (response?.ok) setStatus(`Date PDF downloaded: ${formatDisplayDate(date)}`);
  else if (response?.reason === 'runtime-error') setStatus('Unable to communicate with Study Sessions. The date PDF was not downloaded. Please try again.');
  else setStatus('No study found for that date.');
}

function chooseDateStudy() {
  openDateQuickMenu();
}

function chooseCustomStudyDate() {
  closeDateQuickMenu();
  const now = new Date();
  studyDateInput.value = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  studyDateInput.focus({preventScroll:true});
  try {
    if (typeof studyDateInput.showPicker === 'function') studyDateInput.showPicker();
    else studyDateInput.click();
  } catch (_) {
    studyDateInput.click();
  }
}

async function downloadDateStudy() {
  await downloadStudyDateValue(studyDateInput.value);
}

function closeClearMenu() { clearMenu.classList.remove('open'); }
function toggleClearMenu() { clearMenu.classList.toggle('open'); }

async function clearSelectedTopic() {
  closeClearMenu();
  closeTopicMenu();
  const topic = selectedTopic();
  if (!topic || !findTopicKey(topic)) { setStatus('Select a saved topic first.'); return; }
  const isRecordingSelected = !!studyState.recording && String(studyState.recordingTopic || '').toLowerCase() === topic.toLowerCase();
  let expectedCurrentSessionId = studyState.currentSession?.id || '';
  const topicEditGenerationAtStart = topicInputEditGeneration;
  const noteEditGenerationAtStart = noteInputEditGeneration;
  if (isRecordingSelected) {
    if (!confirm(`“${topic}” is recording. Export a Study backup to keep its notes and references. Stop and delete?`)) return;
    const stopResponse = await sendStudyPopupMessage({type:'blbSuiteStopStudyRecording', sessionId:studyState.currentSession?.id || ''});
    if (!stopResponse?.ok) {
      setStatus(stopResponse?.reason === 'runtime-error'
        ? 'Unable to communicate with Study Sessions. The recording was not stopped or deleted. Please try again.'
        : stopResponse?.reason === 'stale-session'
          ? 'The recording changed in another popup. The topic was not deleted. Refresh and try again.'
          : 'Unable to stop recording.');
      if (stopResponse?.reason === 'stale-session') await refreshStudyState();
      return;
    }
    // The Stop just completed. Deletion must still see no replacement
    // recording, otherwise another popup may have restarted this topic.
    expectedCurrentSessionId = '';
  } else {
    if (!confirm(`Delete “${topic}”? Export a Study backup first to keep its notes and references. Continue?`)) return;
  }
  const response = await sendStudyPopupMessage({
    type:'blbSuiteClearStudyTopic',
    topic,
    expectedCurrentSessionId
  });
  if (!response?.ok) {
    setStatus(response?.reason === 'runtime-error'
      ? 'Unable to communicate with Study Sessions. The selected topic was not deleted. Please try again.'
      : response?.reason === 'stale-session'
        ? 'Study recording changed in another popup. The topic was not deleted. Refresh and try again.'
        : 'Unable to clear the selected topic.');
    if (response?.reason === 'stale-session') await refreshStudyState();
    return;
  }
  clearStudyPopupInputsIfUnchanged(topicEditGenerationAtStart, noteEditGenerationAtStart);
  setStatus(`Cleared: ${response.topic || topic}${response.alarmCleanupPending ? '. Auto-stop alarm cleanup will retry on its next tick' : ''}`);
  await refreshStudyState();
}

async function clearAllTopics() {
  closeClearMenu();
  closeTopicMenu();
  const topicEditGenerationAtStart = topicInputEditGeneration;
  const noteEditGenerationAtStart = noteInputEditGeneration;
  if (!confirm('Delete all Study data? Export a backup first to keep a copy. Continue?')) return;
  const response = await sendStudyPopupMessage({type:'blbSuiteClearStudy'});
  if (!response?.ok) {
    setStatus(response?.reason === 'runtime-error'
      ? 'Unable to communicate with Study Sessions. Study data was not cleared. Please try again.'
      : 'Unable to clear Study Sessions.');
    return;
  }
  clearStudyPopupInputsIfUnchanged(topicEditGenerationAtStart, noteEditGenerationAtStart);
  setStatus(response.alarmCleanupPending ? 'All topics cleared. Auto-stop alarm cleanup will retry on its next tick.' : 'All topics cleared.');
  await refreshStudyState();
}

function closeHistoryMenu() {
  historyMenu?.classList.remove('open');
  multiViewButton?.setAttribute('aria-expanded', 'false');
}

function toggleHistoryMenu() {
  if (multiViewButton.disabled) return;
  const open = !historyMenu.classList.contains('open');
  closeHistoryMenu();
  if (open) {
    historyMenu.classList.add('open');
    multiViewButton.setAttribute('aria-expanded', 'true');
  }
}

async function sendStudyPopupMessage(message) {
  try {
    const response = await chrome.runtime.sendMessage(message);
    return response === undefined
      ? {ok:false, reason:'runtime-error'}
      : response;
  } catch (error) {
    return {ok:false, reason:'runtime-error', error:String(error)};
  }
}

async function getSelectedTopicHistory() {
  const topic = selectedTopic();
  if (!topic) return {topic:'', sessions:[], refs:[], strongs:[], searchTerms:[], notes:[]};
  const response = await sendStudyPopupMessage({type:'blbSuiteStudyTopicHistory', topic});
  return response?.ok ? response : {
    topic, sessions:[], refs:[], strongs:[], searchTerms:[], notes:[],
    error:response?.reason === 'runtime-error' ? 'runtime-error' : 'request-failed'
  };
}

async function openHistoryVerseRefs() {
  closeHistoryMenu();
  const topic = selectedTopic();
  if (!topic) return;
  const response = await sendStudyPopupMessage({type:'blbSuiteStudyTopicMultiVerse', topic});
  if (response?.ok) setStatus(`Opening ${response.count} references in MultiVerse...`);
  else if (response?.reason === 'runtime-error') setStatus('Unable to communicate with Study Sessions. Please try again.');
  else if (response?.reason === 'not-enough-references') setStatus('Need 2+ verse references.');
  else setStatus('Topic not found.');
}

async function openHistoryStrongs() {
  closeHistoryMenu();
  const history = await getSelectedTopicHistory();
  if (history.error) {
    setStatus(history.error === 'runtime-error'
      ? 'Unable to communicate with Study Sessions. Please try again.'
      : 'Unable to load this topic history. Please try again.');
    return;
  }
  const values = [...new Set((history.strongs || []).map(v => String(v || '').trim().toUpperCase()).filter(v => /^[GH]\d+$/.test(v)))];
  if (!values.length) { setStatus("No KJV Strong's entries in this topic."); return; }

  const response = await sendStudyPopupMessage({
    type:'blbSuiteOpenStrongHistoryBatch',
    values
  });
  const opened = Number(response?.opened || 0);
  if (response?.ok && opened === values.length) {
    setStatus(`Opened ${opened} KJV Strong's ${opened === 1 ? 'entry' : 'entries'}.`);
  } else if (opened > 0) {
    setStatus(`Opened ${opened} of ${values.length} KJV Strong's entries. Please retry the missing entries.`);
  } else {
    setStatus(response?.reason === 'runtime-error'
      ? "Unable to communicate with Study Sessions. Please try again."
      : "Unable to open the KJV Strong's entries. Please try again.");
  }
}

function formatHistorySearchTerm(value) {
  const cleaned = String(value || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const unquoted = cleaned.replace(/^(["'])|(["'])$/g, '').trim();
  if (!unquoted) return '';
  if (/\s/.test(unquoted)) return `"${unquoted.replace(/"/g, '\\"')}"`;
  return unquoted;
}

async function openHistorySearchTerms() {
  closeHistoryMenu();
  const history = await getSelectedTopicHistory();
  if (history.error) {
    setStatus(history.error === 'runtime-error'
      ? 'Unable to communicate with Study Sessions. Please try again.'
      : 'Unable to load this topic history. Please try again.');
    return;
  }
  const RANGE_CODES = [
    ['ot','1'], ['torah','2'], ['hb','3'], ['pb','4'], ['wl','5'], ['pp','6'],
    ['maj','7'], ['min','8'], ['nt','9'], ['mmlj','10'], ['lkep','11'],
    ['pep','12'], ['gep','13'], ['lj','14']
  ];
  const rangeMap = new Map(RANGE_CODES);
  const groups = new Map();
  const seen = new Set();

  for (const raw of Array.isArray(history.searchTerms) ? history.searchTerms : []) {
    const display = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!display) continue;
    const key = display.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const match = display.match(/^(.*?)\s+([A-Za-z]+)$/);
    let term = display;
    let csr = null;
    let rangeKeyword = '';
    if (match) {
      const candidate = match[2].toLowerCase();
      if (rangeMap.has(candidate)) {
        term = match[1].trim();
        csr = rangeMap.get(candidate);
        rangeKeyword = candidate;
      }
    }
    if (!term) continue;
    const formatted = formatHistorySearchTerm(term);
    if (!formatted) continue;
    const groupKey = csr || 'default';
    if (!groups.has(groupKey)) groups.set(groupKey, {csr, rangeKeyword, terms:[], seen:new Set()});
    const group = groups.get(groupKey);
    const termKey = formatted.toLowerCase();
    if (group.seen.has(termKey)) continue;
    group.seen.add(termKey);
    group.terms.push(formatted);
  }

  if (!groups.size) { setStatus('No search terms in this topic.'); return; }

  const urls = [...groups.values()].map(group => {
    const criteria = group.terms.join(' OR ');
    let url = `https://www.blueletterbible.org/search/search.cfm?Criteria=${encodeURIComponent(criteria).replace(/%20/g, '+')}&t=KJV`;
    if (group.csr) url += `&csr=${group.csr}#s=s_primary_0_1`;
    return url;
  });
  const response = await sendStudyPopupMessage({
    type:'blbSuiteOpenHistorySearchTermsBatch',
    urls
  });
  const opened = Number(response?.opened || 0);
  const rangeCount = groups.size;
  if (opened > 0 && opened < rangeCount) setStatus(`Opened ${opened} of ${rangeCount} Criteria Search tabs. Please retry the missing tabs.`);
  else if (!response?.ok) setStatus('Unable to open the Criteria Search tabs. Please try again.');
  else setStatus(`Opened ${opened} Criteria Search ${opened === 1 ? 'tab' : 'tabs'} for ${rangeCount} ${rangeCount === 1 ? 'range' : 'ranges'}.`);
}

async function clearTopicSelectionInput() {
  const topicEditGenerationAtStart = topicInputEditGeneration;
  const noteEditGenerationAtStart = noteInputEditGeneration;
  const wasRecording = !!studyState.recording;
  const topicToRestore = selectedTopic() || String(studyState.recordingTopic || '').trim();
  // Establish this clear's place in the cross-popup selection order before
  // any stop request can yield to another popup's newer selection.
  const requestId = createStudyTopicSelectionRequestId();
  const begun = await beginStudyTopicSelection(requestId);
  if (!begun?.ok) {
    if (topicInputEditGeneration === topicEditGenerationAtStart) {
      topicInput.value = topicToRestore;
      topicInputEditGeneration++;
      topicInputEdited = false;
    }
    setStatus('Unable to clear the saved topic selection. Please try again.');
    return;
  }
  if (wasRecording) {
    const response = await sendStudyPopupMessage({type:'blbSuiteStopStudyRecording', sessionId:studyState.currentSession?.id || ''});
    if (!response?.ok) {
      if (topicInputEditGeneration === topicEditGenerationAtStart) {
        topicInput.value = topicToRestore;
        topicInputEditGeneration++;
        topicInputEdited = false;
      }
      setStatus(response?.reason === 'runtime-error'
        ? 'Unable to communicate with Study Sessions. The recording was not stopped; the topic selection was kept.'
        : response?.reason === 'stale-session'
          ? 'The recording changed in another popup. The topic selection was kept.'
          : 'Unable to stop recording.');
      await refreshStudyState();
      return;
    }
  }
  if (topicInputEditGeneration === topicEditGenerationAtStart) {
    topicInput.value = '';
    topicInputEditGeneration++;
    topicInputEdited = false;
  }
  if (noteInputEditGeneration === noteEditGenerationAtStart) editingNoteOriginal = '';
  if (notesHelp) notesHelp.textContent = 'Auto-saves on leaving the box';
  const selectionSync = await commitStudyTopicSelection(requestId, '');
  closeTopicMenu();
  if (!selectionSync?.ok && !selectionSync?.stale) {
    setStatus('Topic field cleared, but the saved topic selection could not be cleared. Please try again.');
  } else if (selectionSync?.stale) {
    setStatus('A newer topic selection from another popup was preserved.');
  } else if (wasRecording) {
    setStatus('Select Start to record this topic.');
  }
  if (wasRecording) {
    if (noteInputEditGeneration === noteEditGenerationAtStart) noteInput.value = '';
    await refreshStudyState();
  } else {
    if (selectionSync?.stale) await loadSelectedTopic();
    updateStudyButtons();
  }
  topicInput.focus();
}

// Preserve input entered while asynchronous popup initialization is still reading saved state.
let topicInputEdited = false;
let topicInputEditGeneration = 0;
let noteInputEditGeneration = 0;
noteInput.addEventListener('input', () => { noteInputEditGeneration++; });

async function persistTopicValue(topic, editGeneration = topicInputEditGeneration) {
  const value = titleCase(topic);
  if (!value) return;
  try {
    const requestId = createStudyTopicSelectionRequestId();
    const begun = await beginStudyTopicSelection(requestId);
    if (!begun?.ok) {
      setStatus('Unable to save this Study topic. Please try again.');
      return;
    }
    const response = await chrome.runtime.sendMessage({
      type:'blbSuiteSaveStudyTopic',
      title:value,
      requestId
    });
    if (!response?.ok) {
      // A newer explicit selection (for example, Start) may supersede this
      // blur autosave while it is pending. That is not a save failure and
      // must not replace feedback from the newer action.
      if (response?.reason === 'stale-selection') return;
      if (response?.reason === 'empty-or-uncategorized') {
        setStatus('“Uncategorized” is reserved. Enter a different topic.');
        return;
      }
      setStatus('Unable to save this Study topic. Please try again.');
      return;
    }
    if (editGeneration === topicInputEditGeneration) topicInputEdited = false;
    await refreshStudyState();
  } catch (_) {
    setStatus('Unable to save this Study topic. Please try again.');
  }
}

topicInput.addEventListener('input', async () => {
  topicInputEdited = true;
  topicInputEditGeneration++;
  clearActionStatus();
  if (!topicInput.value.trim() && studyState.recording) {
    await clearTopicSelectionInput();
    return;
  }
  updateStudyButtons();
  if (topicMenu.classList.contains('open')) {
    populateTopics(topicInput.value);
    const current = String(topicInput.value || '').trim().toLowerCase();
    if (current) {
      const options = getVisibleTopicOptions();
      const index = options.findIndex(
        option => String(option.textContent || '').trim().toLowerCase() === current
      );
      if (index >= 0) setTopicHighlight(index);
    }
  }
});

topicInput.addEventListener('blur', () => {
  const topic = titleCase(topicInput.value);
  if (!topic) return;
  void persistTopicValue(topic, topicInputEditGeneration);
});


topicArrow.addEventListener('click', toggleTopicMenu);
clearSelectedTopicInputButton.addEventListener('click', clearTopicSelectionInput);
importTestDataButton.addEventListener('click', async () => {
  importTestDataButton.disabled = true;
  setStatus('Importing test data...');
  try {
    const response = await chrome.runtime.sendMessage({type:'blbSuiteImportStudyTestData'});
    setStatus(response?.ok ? `Imported ${response.added || 0} test topics.` : 'Unable to import test data.');
    if (response?.ok) await refreshStudyState();
  } catch (_) {
    setStatus('Unable to import test data.');
  } finally {
    importTestDataButton.disabled = false;
  }
});
document.addEventListener('click', e => { if (!e.target.closest('.topic-input-wrap')) closeTopicMenu(); if (!e.target.closest('.download-wrap')) closeDownloadMenu(); if (!e.target.closest('.clear-wrap')) closeClearMenu();
   });
noteInput.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); saveStudyNote(); }
});

topicInput.addEventListener('keydown', async e => {
  const options = getVisibleTopicOptions();
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (!topicMenu.classList.contains('open')) {
      if (studyState.topics?.length) openTopicMenu();
      return;
    }
    setTopicHighlight((topicHighlightIndex < 0 ? 0 : topicHighlightIndex + 1));
    return;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (!topicMenu.classList.contains('open')) {
      if (studyState.topics?.length) { openTopicMenu(); setTopicHighlight(getVisibleTopicOptions().length - 1); }
      return;
    }
    setTopicHighlight((topicHighlightIndex < 0 ? 0 : topicHighlightIndex - 1));
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    if (topicMenu.classList.contains('open') && options.length && topicHighlightIndex >= 0 && options[topicHighlightIndex]) {
      const topic = options[topicHighlightIndex].textContent || '';
      await selectTopicValue(topic);
      return;
    }
    closeTopicMenu();
    await startTopic();
    return;
  }
  if (e.key === 'Escape') { closeTopicMenu(); }
});

// Keep the topic list live if Study Sessions are changed by an omnibox command
// such as test-data imports while the popup is open.
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'blbSuiteStudyUiChanged') refreshStudyState();
});

let popupSettingsRefreshGeneration = 0;
async function refreshPopupSettingsFromStorage({refreshStudyWhenEnabled = false} = {}) {
  const generation = ++popupSettingsRefreshGeneration;
  try {
    const state = await getState();
    if (generation === popupSettingsRefreshGeneration) {
      render(state);
      if (refreshStudyWhenEnabled) {
        if (state.master) await refreshStudyState();
        else ++studyRefreshSerial;
      }
    }
  } catch (_) {}
}

chrome.permissions.onAdded.addListener(() => { void refreshPopupSettingsFromStorage(); });
chrome.permissions.onRemoved.addListener(() => { void refreshPopupSettingsFromStorage(); });

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes.masterEnabled) {
    void refreshPopupSettingsFromStorage({refreshStudyWhenEnabled:true});
  } else if (changes.redirectEnabled || changes.pageSelectionButtonSites || changes.doubleClickBlbSites) {
    void refreshPopupSettingsFromStorage();
  }
  if (changes[SELECTED_TOPIC_STORAGE_KEY]) selectedTopicLoadGeneration++;
  if (changes[SELECTED_TOPIC_STORAGE_KEY] && !topicInputEdited && !noteInput.value.trim()) {
    clearActionStatus();
    topicInput.value = titleCase(changes[SELECTED_TOPIC_STORAGE_KEY].newValue || '');
    closeTopicMenu();
    updateStudyButtons();
  }
  if (changes.studyAutoStopMinutes && document.getElementById('master')?.checked) void refreshStudyAutoStop();
  if (changes.studySessions || changes.studyTopics || changes.currentStudySessionId) {
    refreshStudyState();
  }
});
startButton.addEventListener('click', startTopic);
stopButton.addEventListener('click', stopTopic);
noteInput.addEventListener('focus', clearActionStatus);
noteInput.addEventListener('input', clearActionStatus);
noteInput.addEventListener('blur', async () => { await saveStudyNote(); });
downloadMenuButton.addEventListener('click', e => { e.stopPropagation(); toggleDownloadMenu(); });
downloadButton.addEventListener('click', downloadTopic);
downloadWholeButton.addEventListener('click', downloadWholeStudy);
downloadDateButton.addEventListener('click', chooseDateStudy);
dateTodayButton.addEventListener('click', () => downloadStudyDateValue(localIsoDateOffset(0)));
dateYesterdayButton.addEventListener('click', () => downloadStudyDateValue(localIsoDateOffset(-1)));
dateTwoDaysAgoButton.addEventListener('click', () => downloadStudyDateValue(localIsoDateOffset(-2)));
dateChooseButton.addEventListener('click', chooseCustomStudyDate);
studyDateInput.addEventListener('change', downloadDateStudy);
clearStudyButton.addEventListener('click', toggleClearMenu);
clearSelectedTopicButton.addEventListener('click', clearSelectedTopic);
clearAllTopicsButton.addEventListener('click', clearAllTopics);
multiViewButton.addEventListener('click', toggleHistoryMenu);
historyVerseRefsButton.addEventListener('click', openHistoryVerseRefs);
historyStrongsButton.addEventListener('click', openHistoryStrongs);
historySearchTermsButton.addEventListener('click', openHistorySearchTerms);
resumeStudyButton?.addEventListener('click', () => startTopic());
studyAutoStop?.addEventListener('change', () => {
  // Invalidate an initialization/external refresh before the save begins.
  studyAutoStopRefreshGeneration++;
  void saveStudyAutoStop();
});
// Submenus are temporary hover/click menus: close only after the pointer
// has actually left the complete wrapper. A disabled submenu button can
// suppress mouse events in Chromium, so use a short deferred :hover check
// rather than closing immediately on mouseleave.
function closeMenuAfterPointerLeaves(wrapper, closeFn) {
  wrapper?.addEventListener('mouseleave', () => {
    window.setTimeout(() => {
      if (!wrapper.matches(':hover')) closeFn();
    }, 40);
  });
}
const historyWrap = document.querySelector('.history-wrap');
const downloadWrap = document.querySelector('.download-wrap');
const clearWrap = document.querySelector('.clear-wrap');
closeMenuAfterPointerLeaves(historyWrap, closeHistoryMenu);
closeMenuAfterPointerLeaves(downloadWrap, () => {
  closeDownloadMenu();
  closeDateQuickMenu();
});
closeMenuAfterPointerLeaves(clearWrap, closeClearMenu);
document.addEventListener('click', e => {
  if (!e.target.closest('.history-wrap')) closeHistoryMenu();
  if (!e.target.closest('.download-wrap')) { closeDownloadMenu(); closeDateQuickMenu(); }
  if (!e.target.closest('.clear-wrap')) closeClearMenu();
  
});


document.getElementById('extensionVersion')?.addEventListener('click', async event => {
  event.preventDefault();
  const url = chrome.runtime.getURL('Tutorial.html');
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (tab?.id != null && (!tab.url || tab.url === 'chrome://newtab/' || tab.url === 'about:blank')) {
      // Reuse an empty current tab instead of opening an extra tab.
      await chrome.tabs.update(tab.id, { url });
      return;
    }
  } catch (_) {
    // The current tab may have closed or started navigating; use the options
    // page fallback rather than silently abandoning the navigation.
  }
  try {
    // Tutorial.html is the configured options page; this uses Chrome's options action.
    await chrome.runtime.openOptionsPage();
    return;
  } catch (_) {
    try {
      await chrome.tabs.create({ url, active: true });
      return;
    } catch (_) {
      setStatus('Unable to open the tutorial page. Please try again.');
    }
  }
});
document.getElementById('master').addEventListener('change', e => setMaster(e.target.checked));
async function cancelPendingSiteFeatureChoice(feature, requestId) {
  if (!currentSiteOrigin || !requestId) return;
  try {
    await chrome.runtime.sendMessage({
      type:'blbSuiteCancelSiteFeatureToggle',
      origin:currentSiteOrigin,
      feature,
      requestId
    });
  } catch (_) {}
}

async function persistSiteFeatureOffChoice(feature) {
  return await writeSiteFeaturePreference(feature, false);
}

const siteFeatureToggleGeneration = Object.create(null);

async function setIndependentSiteFeature(feature, on) {
  if (isSensitiveSiteUrl(currentSiteUrl)) { render(await getState()); return; }
  const generation = (siteFeatureToggleGeneration[feature] || 0) + 1;
  siteFeatureToggleGeneration[feature] = generation;
  const isPdfPageButton = feature === 'pageButton' &&
    (currentSiteKey === '__blb_local_pdf__' || currentSiteKey === '__blb_pdf_viewer__');
  // PDF preference keys are synthetic local settings, not web origins. Do not
  // request host permission or create an origin-scoped pending toggle for them.
  const pinPromise = on && !isPdfPageButton ? pinSiteFeatureChoice(feature) : Promise.resolve(null);
  const cancelPromise = on ? Promise.resolve() : persistSiteFeatureOffChoice(feature);

  // Keep permissions.request in the original change-handler call stack.
  let accessPromise = Promise.resolve(true);
  if (on && currentSiteOrigin && !isPdfPageButton) {
    try {
      accessPromise = chrome.permissions.request({origins:[currentSiteOrigin]})
        .then(granted => granted === true).catch(() => false);
    } catch (_) { accessPromise = Promise.resolve(false); }
  }

  const state = await getState();
  if (generation !== siteFeatureToggleGeneration[feature]) return;
  if (!state.siteKey || !state.master || (state.isBlbSite && feature !== 'pageButton') ||
      (state.isSensitiveSite && !state.isBlbSite) || (feature === 'doubleClick' && state.isPdfContext)) {
    if (on) {
      const pendingChoice = await pinPromise;
      if (generation === siteFeatureToggleGeneration[feature]) {
        await cancelPendingSiteFeatureChoice(feature, pendingChoice?.requestId);
      }
    } else await cancelPromise;
    render(state);
    return;
  }

  let pinned = null;
  if (on) {
    const [granted, pinnedResult] = await Promise.all([accessPromise, pinPromise]);
    pinned = pinnedResult;
    // A later explicit OFF/newer choice wins over an older unresolved request.
    if (generation !== siteFeatureToggleGeneration[feature]) return;
    if (!granted) {
      // Clear the durable pending choice even if the master switch was turned
      // OFF while the permission prompt was unresolved. The UI helpers return
      // early when master is OFF, so use the background writer directly.
      await cancelPendingSiteFeatureChoice(feature, pinned?.requestId);
      render(await getState());
      return;
    }
    // The final preference commit clears this feature's pending intent in the
    // same serialized write, so closing the popup cannot strand the choice
    // between cancellation and persistence.
  } else {
    const saved = await cancelPromise;
    if (generation !== siteFeatureToggleGeneration[feature]) return;
    if (!saved) {
      render(await getState());
      setStatus(feature === 'pageButton'
        ? 'Unable to turn Show on BLB OFF for this page. The saved setting was not changed; please try again.'
        : 'Unable to turn Double-click OFF for this page. The saved setting was not changed; please try again.');
      return;
    }
  }

  if (on && feature === 'pageButton') await setPageButton(true, pinned?.requestId);
  else if (on && feature === 'doubleClick') await setDoubleClick(true, pinned?.requestId);
  else render(await getState());
}

async function handlePageButtonToggle(on) {
  await setIndependentSiteFeature('pageButton', on);
}

async function handleDoubleClickToggle(on) {
  await setIndependentSiteFeature('doubleClick', on);
}

document.getElementById('pageButton').addEventListener('change', e => handlePageButtonToggle(e.target.checked));
document.getElementById('doubleClick').addEventListener('change', e => handleDoubleClickToggle(e.target.checked));
document.getElementById('redirectEnabled').addEventListener('change', e => setRedirect(e.target.checked));


/* Portable Study backup: export only Study data, never extension/site settings. */
const STUDY_BACKUP_KEYS = ['studySessions', 'studyTopics', 'studySelectedTopic', 'studyAutoStopMinutes'];
const STUDY_BACKUP_AUTOSTOP_DEFAULT_MINUTES = 15;
const STUDY_BACKUP_AUTOSTOP_OPTIONS = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120];
const exportStudyBackupButton = document.getElementById('exportStudyBackup');
const importStudyBackupButton = document.getElementById('importStudyBackup');
const studyBackupFileInput = document.getElementById('studyBackupFile');

async function exportStudyBackup() {
  if (!(studyState.topics || []).length) {
    setStatus('There are no saved topics to export.');
    return;
  }
  exportStudyBackupButton.disabled = true;
  try {
    const response = await sendStudyPopupMessage({type:'blbSuiteGetStudyBackup'});
    if (!response?.ok || !response.study || typeof response.study !== 'object') {
      setStatus(response?.reason === 'runtime-error'
        ? 'Unable to communicate with Study Sessions. The backup was not exported. Please try again.'
        : 'Unable to export Study backup.');
      return;
    }
    const stored = response.study;
    const backup = {
      format: 'blb-suite-study-backup',
      schemaVersion: 1,
      extensionVersion: chrome.runtime.getManifest().version,
      exportedAt: new Date().toISOString(),
      study: Object.fromEntries(STUDY_BACKUP_KEYS
        .filter(key => Object.prototype.hasOwnProperty.call(stored, key))
        .map(key => [key, stored[key]]))
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const date = new Date().toISOString().slice(0, 10);
    anchor.href = url;
    anchor.download = `KJV-Scripture-Tools-Study-Backup-${date}.json`;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('Study backup exported. Keep the JSON file somewhere safe.');
  } catch (error) {
    console.error('KJV Scripture Tools study backup export failed:', error);
    setStatus('Unable to export Study backup.');
  } finally {
    exportStudyBackupButton.disabled = !(studyState.topics || []).length;
  }
}

function isValidStudyBackup(backup) {
  if (!backup || typeof backup !== 'object' ||
      backup.format !== 'blb-suite-study-backup' ||
      backup.schemaVersion !== 1 ||
      !backup.study || typeof backup.study !== 'object' || Array.isArray(backup.study)) return false;
  const study = backup.study;
  if (Object.prototype.hasOwnProperty.call(study, 'studySessions') &&
      !Array.isArray(study.studySessions)) return false;
  if (Object.prototype.hasOwnProperty.call(study, 'studyTopics') &&
      (!Array.isArray(study.studyTopics) || study.studyTopics.some(topic => typeof topic !== 'string'))) return false;
  if (Object.prototype.hasOwnProperty.call(study, 'studySelectedTopic') &&
      typeof study.studySelectedTopic !== 'string') return false;
  return STUDY_BACKUP_KEYS.some(key => Object.prototype.hasOwnProperty.call(study, key));
}

async function importStudyBackupFile(file) {
  if (!file) return;
  importStudyBackupButton.disabled = true;
  // Start tracking as soon as import begins, including while the file is read.
  const topicEditGenerationAtRestoreStart = topicInputEditGeneration;
  const noteEditGenerationAtRestoreStart = noteInputEditGeneration;
  try {
    if (file.size > 25 * 1024 * 1024) {
      setStatus('Backup file is too large (maximum 25 MB).');
      return;
    }
    const backup = JSON.parse(await file.text());
    if (!isValidStudyBackup(backup)) {
      setStatus('This is not a valid KJV Scripture Tools study backup.');
      return;
    }
    const summary = backup.study;
    const sessionCount = Array.isArray(summary.studySessions) ? summary.studySessions.length : 0;
    const topicCount = Array.isArray(summary.studyTopics) ? summary.studyTopics.length : 0;
    if (!confirm(`Restore this backup? It contains ${topicCount} saved topic entr${topicCount === 1 ? 'y' : 'ies'} and ${sessionCount} study session(s). Existing Study data will be replaced. Extension settings will not change.`)) return;

    // Restore only known Study keys. Do not restore active recording/pause state
    // or site preferences, permissions, history, and other extension settings.
    const restored = {};
    for (const key of STUDY_BACKUP_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(summary, key)) continue;
      if (key === 'studyAutoStopMinutes') {
        restored[key] = STUDY_BACKUP_AUTOSTOP_OPTIONS.includes(summary[key])
          ? summary[key]
          : STUDY_BACKUP_AUTOSTOP_DEFAULT_MINUTES;
      } else {
        restored[key] = summary[key];
      }
    }
    // Preserve edits made while the service worker is applying the backup.
    // A restore replaces persisted Study data, but it must not overwrite newer
    // text the user has entered into this popup while the request was pending.
    const restoreResponse = await chrome.runtime.sendMessage({
      type:'blbSuiteRestoreStudyBackup',
      study:restored
    });
    if (!restoreResponse?.ok) {
      setStatus('Unable to restore this Study backup. Please try again.');
      return;
    }
    if (topicInputEditGeneration === topicEditGenerationAtRestoreStart) {
      topicInput.value = String(restored.studySelectedTopic || '');
      topicInputEditGeneration++;
      topicInputEdited = false;
    }
    if (noteInputEditGeneration === noteEditGenerationAtRestoreStart) noteInput.value = '';
    await refreshStudyState();
    setStatus(`Study backup restored (${sessionCount} session(s)).`);
  } catch (error) {
    console.error('KJV Scripture Tools study backup import failed:', error);
    setStatus('Unable to read or restore this backup file.');
  } finally {
    importStudyBackupButton.disabled = false;
    studyBackupFileInput.value = '';
  }
}

const studyBackupMenuButton = document.getElementById('studyBackupMenuButton');
const studyBackupMenu = document.getElementById('studyBackupMenu');
function closeStudyBackupMenu() {
  studyBackupMenu?.classList.remove('open');
  studyBackupMenuButton?.setAttribute('aria-expanded', 'false');
}
studyBackupMenuButton?.addEventListener('click', () => {
  const open = !studyBackupMenu.classList.contains('open');
  closeStudyBackupMenu();
  if (open) {
    studyBackupMenu.classList.add('open');
    studyBackupMenuButton.setAttribute('aria-expanded', 'true');
  }
});
exportStudyBackupButton?.addEventListener('click', () => {
  closeStudyBackupMenu();
  void exportStudyBackup();
});
importStudyBackupButton?.addEventListener('click', () => {
  closeStudyBackupMenu();
  studyBackupFileInput.click();
});
studyBackupFileInput?.addEventListener('change', () => importStudyBackupFile(studyBackupFileInput.files?.[0]));
document.addEventListener('click', event => {
  if (!event.target.closest('.backup-wrap')) closeStudyBackupMenu();
});

(async () => {
  // Sensitive pages get a minimal explanation instead of any extension controls.
  // Keep the normal popup available if initialization fails on an ordinary page.
  let isSensitivePopup = false;
  let initialSelectedTopic = '';
  let hasInitialSelectedTopicSnapshot = false;
  const initialSelectedTopicGeneration = selectedTopicLoadGeneration;
  const initialSettingsGeneration = popupSettingsRefreshGeneration;
  try {
    const initialState = await getState({includeSelectedTopic:true});
    initialSelectedTopic = initialState.selectedTopic;
    hasInitialSelectedTopicSnapshot = true;
    // A storage/permission event may have completed a newer settings refresh
    // while the initial tab/permission inspection was pending. Do not let the
    // initial snapshot overwrite that newer render.
    if (initialSettingsGeneration === popupSettingsRefreshGeneration) render(initialState);
    isSensitivePopup = document.body.classList.contains('sensitive-restricted');
  } catch (error) {
    if (initialSettingsGeneration !== popupSettingsRefreshGeneration) {
      isSensitivePopup = document.body.classList.contains('sensitive-restricted');
    } else {
    console.error('KJV Scripture Tools popup initialization failed:', error);
    // If live tab/permission inspection fails, keep the popup usable without
    // presenting unchecked HTML defaults as if every saved toggle was turned off.
    try {
      const [saved, tabs] = await Promise.all([
        chrome.storage.local.get({
          masterEnabled:true,
          pageSelectionButtonSites:{},
          doubleClickBlbSites:{},
          redirectEnabled:false,
          [SELECTED_TOPIC_STORAGE_KEY]:''
        }),
        chrome.tabs.query({active:true, currentWindow:true}).catch(() => [])
      ]);
      initialSelectedTopic = saved[SELECTED_TOPIC_STORAGE_KEY] || '';
      hasInitialSelectedTopicSnapshot = true;
      const url = String(tabs[0]?.url || '');
      isSensitivePopup = isSensitiveSiteUrl(url);
      if (isSensitivePopup) {
        showSensitivePageNotice();
      } else {
        const siteKey = getSiteKey(url, tabs[0]?.title || '');
        const pageSites = saved.pageSelectionButtonSites && typeof saved.pageSelectionButtonSites === 'object' ? saved.pageSelectionButtonSites : {};
        const doubleSites = saved.doubleClickBlbSites && typeof saved.doubleClickBlbSites === 'object' ? saved.doubleClickBlbSites : {};
        document.getElementById('master').checked = saved.masterEnabled !== false;
        document.getElementById('redirectEnabled').checked = saved.redirectEnabled === true;
        document.getElementById('pageButton').checked = Object.prototype.hasOwnProperty.call(pageSites, siteKey) && pageSites[siteKey] === true;
        document.getElementById('doubleClick').checked = Object.prototype.hasOwnProperty.call(doubleSites, siteKey) && doubleSites[siteKey] === true;
        for (const id of ['master', 'pageButton', 'doubleClick', 'redirectEnabled']) document.getElementById(id).disabled = true;
      }
    } catch (fallbackError) {
      console.error('KJV Scripture Tools popup saved-setting fallback failed:', fallbackError);
      for (const id of ['master', 'pageButton', 'doubleClick', 'redirectEnabled']) document.getElementById(id).disabled = true;
    }
    }
  } finally {
    document.body.classList.remove('popup-loading');
  }
  if (isSensitivePopup) return;
  if (document.getElementById('master')?.checked) {
    if (hasInitialSelectedTopicSnapshot) {
      await loadSelectedTopic(initialSelectedTopic, {
        alreadyRead:true,
        expectedGeneration:initialSelectedTopicGeneration
      });
    } else {
      await loadSelectedTopic();
    }
    await refreshStudyState({
      includeAutoStopMinutes:true,
      ...(hasInitialSelectedTopicSnapshot ? {
        selectedTopicSnapshot:initialSelectedTopic,
        selectedTopicGeneration:initialSelectedTopicGeneration
      } : {})
    });
  }
})();


// Popup appearance preference: dark is the default unless light was selected.
(() => {
  const button = document.getElementById('themeToggle');
  const icon = document.getElementById('themeToggleIcon');
  if (!button || !icon) return;

  let themeInteractionGeneration = 0;
  const sunIcon = '<path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.64 5.64l1.42 1.42M16.94 16.94l1.42 1.42M18.36 5.64l-1.42 1.42M7.06 16.94l-1.42 1.42"/><circle cx="12" cy="12" r="4"/>';
  const moonIcon = '<path d="M20.2 15.1A8.5 8.5 0 0 1 8.9 3.8 8.6 8.6 0 1 0 20.2 15.1Z"/>';

  function applyTheme(theme) {
    const isLight = theme === 'light';
    document.body.classList.toggle('light', isLight);
    button.title = isLight ? 'Switch to dark theme' : 'Switch to light theme';
    button.setAttribute('aria-label', button.title);
    icon.innerHTML = isLight ? moonIcon : sunIcon;
  }

  applyTheme('dark');
  const initialThemeGeneration = themeInteractionGeneration;
  chrome.storage.local.get({popupTheme: 'dark'}).then(({popupTheme}) => {
    if (themeInteractionGeneration !== initialThemeGeneration) return;
    applyTheme(popupTheme === 'light' ? 'light' : 'dark');
  }).catch(() => {
    if (themeInteractionGeneration === initialThemeGeneration) applyTheme('dark');
  });

  // Theme is a shared popup preference. Other open popup instances must
  // refresh it too; read the current value rather than trusting an event's
  // payload, so rapid writes cannot apply an older queued change out of order.
  let themeStorageRefreshGeneration = 0;
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes.popupTheme) return;
    const refreshGeneration = ++themeStorageRefreshGeneration;
    const interactionGeneration = themeInteractionGeneration;
    chrome.storage.local.get({popupTheme:'dark'}).then(({popupTheme}) => {
      if (refreshGeneration !== themeStorageRefreshGeneration ||
          interactionGeneration !== themeInteractionGeneration) return;
      themeInteractionGeneration++;
      applyTheme(popupTheme === 'light' ? 'light' : 'dark');
    }).catch(() => {});
  });

  button.addEventListener('click', async () => {
    themeInteractionGeneration++;
    const nextTheme = document.body.classList.contains('light') ? 'dark' : 'light';
    applyTheme(nextTheme);
    try {
      await chrome.storage.local.set({popupTheme: nextTheme});
    } catch (error) {
      console.error('Could not save popup theme preference:', error);
      setStatus('Theme changed for this popup, but could not be saved. It may reset when the popup is reopened.');
    }
  });
})();
