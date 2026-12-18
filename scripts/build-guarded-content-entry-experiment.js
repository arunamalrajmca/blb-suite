'use strict';

// Builds a disposable unpacked extension copy with guarded dynamic entry wired
// into the real MV3 background worker. Never writes to extension/ or main.
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const sourceExtension = path.join(repoRoot, 'extension');
const guardSource = path.join(repoRoot, 'experiments/guarded-content-entry-prototype/guarded-content-entry.js');
const defaultOutput = path.join(repoRoot, 'experiments/guarded-content-entry-prototype/unpacked-build');

function replaceExactlyOnce(source, before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error('Expected exactly one ' + label + ' anchor; found ' + count);
  return source.replace(before, after);
}

function buildGuardedEntryExtension(outputPath = defaultOutput, options = {}) {
  const output = path.resolve(outputPath);
  if (output === sourceExtension || output.startsWith(sourceExtension + path.sep)) {
    throw new Error('Output must be outside the production extension directory');
  }
  fs.rmSync(output, {recursive:true, force:true});
  fs.cpSync(sourceExtension, output, {recursive:true});

  // ABLATION ONLY: selectively restore the relevant production files to their
  // main-branch behavior inside this disposable copy. Never write to extension/.
  if (options.revertMainWorldPolicyBundle) {
    const backgroundPath = path.join(output, 'background.js');
    let background = fs.readFileSync(backgroundPath, 'utf8');
    const currentFiles = "const mainWorldFiles = ['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js'];";
    const legacyFiles = "const mainWorldFiles = ['redirect-christianity-main-world.js'];";
    const count = background.split(currentFiles).length - 1;
    if (count !== 1) throw new Error('Expected exactly one persistent MAIN-world file-order change; found ' + count);
    background = background.replace(currentFiles, legacyFiles);
    const currentRecovery = "files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js'],";
    const legacyRecovery = "files:['redirect-christianity-main-world.js'],";
    const recoveryCount = background.split(currentRecovery).length - 1;
    if (recoveryCount !== 1) throw new Error('Expected exactly one current-tab MAIN-world recovery change; found ' + recoveryCount);
    background = background.replace(currentRecovery, legacyRecovery);
    fs.writeFileSync(backgroundPath, background);

    // The registration-order change and MAIN-world sensitive-URL guard are a
    // coupled production change. Revert all three files together so the
    // ablation never creates an invalid hybrid where the redirect guard runs
    // without its required policy bootstrap.
    const redirectPath = path.join(output, 'redirect-christianity-main-world.js');
    let redirect = fs.readFileSync(redirectPath, 'utf8');
    const guardedPolicy = `  // Persistent MAIN-world registrations are origin-wide. Reclassify the live
  // URL at document_start so sensitive paths/queries on an otherwise supported
  // host never receive the click guard.
  const isSensitive = globalThis.__blbIsSensitiveSiteUrlMainWorldV1;
  if (typeof isSensitive !== 'function' || isSensitive(location.href)) return;
`;
    redirect = replaceExactlyOnce(redirect, guardedPolicy, '',
      'MAIN-world sensitive-URL guard for policy ablation');
    fs.writeFileSync(redirectPath, redirect);
    fs.rmSync(path.join(output, 'sensitive-site-url-main-world.js'), {force:true});
  }
  if (options.revertPopupLanguageClassification) {
    const popupPath = path.join(output, 'popup.js');
    let popup = fs.readFileSync(popupPath, 'utf8');
    const start = popup.indexOf('function isNonEnglishPage(snapshot = {}) {');
    const end = popup.indexOf('\nglobalThis.BLBPopupPageLanguage', start);
    if (start < 0 || end < 0) throw new Error('Unable to locate popup language classifier for ablation');
    const legacyClassifier = `function isNonEnglishPage(snapshot = {}) {
  const language = String(snapshot.lang || '').trim().toLowerCase().split(/[-_]/)[0];
  if (language && language !== 'en' && language !== 'und' && language !== 'mul' && language !== 'zxx') return true;

  // When the page omits its language declaration, detect common non-Latin
  // writing systems from a small, bounded sample of visible page text.
  const text = String(snapshot.text || '').slice(0, 4000);
  const letters = text.match(/\\p{L}/gu) || [];
  if (letters.length < 20) return false;
  const nonLatinLetters = text.match(/[\\u0B80-\\u0BFF\\u0900-\\u097F\\u0980-\\u09FF\\u0C00-\\u0C7F\\u0D00-\\u0D7F\\u0E00-\\u0E7F\\u0600-\\u06FF\\u0590-\\u05FF\\u0400-\\u04FF\\u0370-\\u03FF\\u4E00-\\u9FFF\\u3040-\\u30FF\\uAC00-\\uD7AF]/g) || [];
  return nonLatinLetters.length >= 20 && nonLatinLetters.length / letters.length >= 0.2;
}
`;
    popup = popup.slice(0, start) + legacyClassifier + popup.slice(end + 1);
    const currentInspection = `if (primaryLanguage === 'en' ||
            (primaryLanguage && !['und', 'mul', 'zxx'].includes(primaryLanguage))) {`;
    const legacyInspection = `if (primaryLanguage && !['en', 'und', 'mul', 'zxx'].includes(primaryLanguage)) {`;
    const inspectionCount = popup.split(currentInspection).length - 1;
    if (inspectionCount !== 1) throw new Error('Expected exactly one popup language-inspection change; found ' + inspectionCount);
    popup = popup.replace(currentInspection, legacyInspection);
    fs.writeFileSync(popupPath, popup);
  }

  // TEST BUILD ONLY: expose when the popup's asynchronous feature-toggle
  // handler has completed its background activation handshake. This lets the
  // browser test close the popup at the same observable point as a completed
  // user action, rather than racing only the earlier storage write.
  const popupPath = path.join(output, 'popup.js');
  let popupSource = fs.readFileSync(popupPath, 'utf8');
  popupSource = "try { document.documentElement?.setAttribute('data-blb-test-popup-toggle-marker-version', '1'); } catch (_) {}\n" + popupSource;
  const popupToggleMarkers = [
    [
      `async function handlePageButtonToggle(on) {
  await setIndependentSiteFeature('pageButton', on);
}`,
      `async function handlePageButtonToggle(on) {
  try { await setIndependentSiteFeature('pageButton', on); }
  finally {
    try { document.documentElement?.setAttribute('data-blb-test-page-button-toggle-complete', String(on)); } catch (_) {}
  }
}`,
      'page-button toggle completion marker'
    ],
    [
      `async function handleDoubleClickToggle(on) {
  await setIndependentSiteFeature('doubleClick', on);
}`,
      `async function handleDoubleClickToggle(on) {
  try { await setIndependentSiteFeature('doubleClick', on); }
  finally {
    try { document.documentElement?.setAttribute('data-blb-test-double-click-toggle-complete', String(on)); } catch (_) {}
  }
}`,
      'double-click toggle completion marker'
    ]
  ];
  for (const [before, after, label] of popupToggleMarkers) {
    popupSource = replaceExactlyOnce(popupSource, before, after, label);
  }
  fs.writeFileSync(popupPath, popupSource);

  // TEST BUILD ONLY: temporarily evaluate Bible Study Tools as a candidate
  // MAIN-world click-guard host. The repository's production registry remains
  // unchanged; this entry exists only in the disposable unpacked copy.
  const collectorSitesPath = path.join(output, 'source-page-collector-sites.js');
  let collectorSites = fs.readFileSync(collectorSitesPath, 'utf8');
  const collectorRegistryAnchor = 'globalThis.BLBSourcePageCollectorSites = Object.freeze({';
  if (collectorSites.split(collectorRegistryAnchor).length !== 2) {
    throw new Error('Unable to locate the source-page collector registry for candidate-host testing');
  }
  collectorSites = collectorSites.replace(collectorRegistryAnchor,
    collectorRegistryAnchor + '\n  "biblestudytools.com": { id:"biblestudytools", mainWorldClickGuard:true },\n  "youversion.com": { id:"youversion", mainWorldClickGuard:true },');
  fs.writeFileSync(collectorSitesPath, collectorSites);

  // TEST BUILD ONLY: instrument synchronous execution time for each feature
  // file in the copied extension. This does not modify repository production
  // sources and preserves the original script order and shared global scope.
  const sourceBackground = fs.readFileSync(path.join(output, 'background.js'), 'utf8');
  const bundleMatch = sourceBackground.match(/const BLB_CONTENT_SCRIPT_FILES = \[([\s\S]*?)\n\];/);
  if (!bundleMatch) throw new Error('Unable to locate the full content-script bundle for timing instrumentation');
  const instrumentedFiles = [...bundleMatch[1].matchAll(/'([^']+\.js)'/g)].map(match => match[1]);
  instrumentedFiles.push('redirect-scripttagger.js', 'redirect-bibleref-ranges.js');
  for (const fileName of new Set(instrumentedFiles)) {
    const filePath = path.join(output, fileName);
    if (!fs.existsSync(filePath)) throw new Error('Missing content-script file for timing instrumentation: ' + fileName);
    const source = fs.readFileSync(filePath, 'utf8');
    const start = "globalThis.__blbGuardedFileTimingStartV1 = performance.now();\n";
    const end = "\nglobalThis.__blbGuardedFileTimingsV1 = globalThis.__blbGuardedFileTimingsV1 || []; globalThis.__blbGuardedFileTimingsV1.push({file:" + JSON.stringify(fileName) + ", durationMs:Number((performance.now() - globalThis.__blbGuardedFileTimingStartV1).toFixed(3))});\n";
    fs.writeFileSync(filePath, start + source + end);
  }

  // TEST BUILD ONLY: let the lightweight guard pass its captured native
  // selection snapshot to the copied double-click handler during replay.
  // This patch applies only to the disposable build; production content.js
  // remains untouched.
  const contentPath = path.join(output, 'content.js');
  let contentSource = fs.readFileSync(contentPath, 'utf8');
  const selectionAnchor = `function getDoubleClickSelection(event) {
  const selection = normalizeSelectionText(window.getSelection ? window.getSelection().toString() : '');`;
  const selectionReplacement = `function getDoubleClickSelection(event) {
  if (typeof event?.__blbSelectionSnapshot === 'string') {
    return normalizeSelectionText(event.__blbSelectionSnapshot);
  }
  const selection = normalizeSelectionText(window.getSelection ? window.getSelection().toString() : '');`;
  contentSource = replaceExactlyOnce(contentSource, selectionAnchor, selectionReplacement,
    'double-click selection snapshot hook');
  const gateStateAnchor = `function handleDoubleClickBlb(event) {
  try {
    if (contentBundleDisposed) return;`;
  const gateStateReplacement = `function handleDoubleClickBlb(event) {
  try {
    // TEST BUILD ONLY: expose the exact feature gates observed by the first
    // physical gesture. Production content.js is not modified.
    try {
      document.documentElement?.setAttribute('data-blb-guarded-double-click-gates', JSON.stringify({
        suiteSettingsReady, doubleClickSettingsReady, suiteEnabled,
        siteHostAccessRevoked, doubleClickBlbEnabled
      }));
    } catch (_) {}
    if (contentBundleDisposed) return;`;
  contentSource = replaceExactlyOnce(contentSource, gateStateAnchor, gateStateReplacement,
    'test-only first-interaction feature-gate diagnostic');
  const doubleClickBoundAnchor = 'doubleClickBound = true;';
  const doubleClickBoundCount = contentSource.split(doubleClickBoundAnchor).length - 1;
  if (doubleClickBoundCount !== 2) {
    throw new Error('Expected two Double-click listener binding sites; found ' + doubleClickBoundCount);
  }
  contentSource = contentSource.replaceAll(doubleClickBoundAnchor,
    doubleClickBoundAnchor + "\n    try { document.documentElement?.setAttribute('data-blb-test-double-click-handler-ready', 'true'); } catch (_) {}");
  const featureReadyAnchor = `// Install a lightweight capture listener immediately on eligible pages.`;
  const featureReadyReplacement = `// Test-build-only delay to reproduce a slow asynchronous feature initializer.
const guardedFeatureReadyDelayMs = Number((await chrome.storage.local.get({
  guardedEntryTestFeatureReadyDelayMs:0
})).guardedEntryTestFeatureReadyDelayMs);
if (Number.isFinite(guardedFeatureReadyDelayMs) && guardedFeatureReadyDelayMs > 0) {
  await new Promise(resolve => setTimeout(resolve, Math.min(guardedFeatureReadyDelayMs, 5000)));
}

// Install a lightweight capture listener immediately on eligible pages.`;
  contentSource = replaceExactlyOnce(contentSource, featureReadyAnchor, featureReadyReplacement,
    'test-only feature-readiness delay');
  const contextDispatchAnchor = `        const contextualReference=(isNumberedListSerial && standaloneBook
          ? standaloneBook
          : (isStandaloneNumericBook ? standaloneBook : (blockContext||standaloneBook)));
        if (!contextualReference) {`;
  const contextDispatchReplacement = `        const contextualReference=(isNumberedListSerial && standaloneBook
          ? standaloneBook
          : (isStandaloneNumericBook ? standaloneBook : (blockContext||standaloneBook)));
        if (isVerseContextWord) {
          try {
            const cueRoot = contextualTarget instanceof Element
              ? contextualTarget.closest('[data-ad-comet-preview="message"], [role="article"], article, main, [role="main"], [itemprop="articleBody"], .dt-post-body, .body.markup, .available-content, .post-content, .entry-content, .article-body, .article-content, .content-body')
              : null;
            cueRoot?.setAttribute('data-blb-verse-context-dispatch', JSON.stringify({
              hasBlockContext:!!blockContext, blockContext:blockContext || null,
              hasContextualReference:!!contextualReference, contextualReference:contextualReference || null,
              selectedText:selection
            }));
          } catch (_) {}
        }
        if (!contextualReference) {`;
  contentSource = replaceExactlyOnce(contentSource, contextDispatchAnchor, contextDispatchReplacement,
    'test-only verse-context dispatch diagnostic');
  fs.writeFileSync(contentPath, contentSource);

  const guardTarget = path.join(output, 'guarded-content-entry.js');
  let guardContent = fs.readFileSync(guardSource, 'utf8');
  if (options.guardCurrentTabActivation) {
    // Historical ablation: restore the old behavior that discarded a queued
    // gesture when a social-feed comment node was replaced before replay.
    guardContent = replaceExactlyOnce(guardContent,
      '      const originalTarget = snapshot.target;',
      '      if (!snapshot.target?.isConnected) continue;\n      const originalTarget = snapshot.target;',
      'historical detached-target replay behavior');
  }
  fs.writeFileSync(guardTarget, guardContent);

  // Test-build-only readiness markers. They write navigation-relative
  // performance.now() values to the document root so Brave DevTools can read
  // them after the page is interactive. Production extension files are untouched.
  fs.writeFileSync(path.join(output, 'guarded-entry-isolated-ready.js'), `
(() => {
  const root = document.documentElement;
  if (!root) return;
  if (globalThis.__blbSuiteContentScriptLoadedV2 !== true) {
    root.dataset.blbGuardedIsolatedReadyError = 'feature-bundle-not-loaded';
    return;
  }
  root.dataset.blbGuardedIsolatedReadyMs = performance.now().toFixed(3);
  console.info('[Guarded-entry timing] isolated feature bundle ready at',
    root.dataset.blbGuardedIsolatedReadyMs, 'ms after navigation start');
})();
`);
  fs.writeFileSync(path.join(output, 'guarded-entry-main-ready.js'), `
(() => {
  const root = document.documentElement;
  if (!root) return;
  if (globalThis.__blbSourcePassageClickGuardInstalled !== true) {
    root.dataset.blbGuardedMainReadyError = 'click-guard-not-installed';
    return;
  }
  root.dataset.blbGuardedMainReadyMs = performance.now().toFixed(3);
  console.info('[Guarded-entry timing] MAIN-world collector ready at',
    root.dataset.blbGuardedMainReadyMs, 'ms after navigation start');
})();
`);

  const backgroundPath = path.join(output, 'background.js');
  let background = fs.readFileSync(backgroundPath, 'utf8');
  // TEST BUILD ONLY: expose successful current-tab MAIN-world activation
  // in the same way the bridge reports it for guarded future navigations.
  const mainWorldMarkerVariants = [
    ["files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js'],",
      "files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js', 'guarded-entry-main-ready.js'],",
      'current MAIN-world readiness marker'],
    ["files:['redirect-christianity-main-world.js'],",
      "files:['redirect-christianity-main-world.js', 'guarded-entry-main-ready.js'],",
      'legacy MAIN-world readiness marker']
  ];
  let mainWorldMarkerCount = 0;
  for (const [before, after, label] of mainWorldMarkerVariants) {
    const count = background.split(before).length - 1;
    if (count) {
      background = background.replaceAll(before, after);
      mainWorldMarkerCount += count;
    }
  }
  if (!mainWorldMarkerCount) throw new Error('No current-tab MAIN-world injection path found for test readiness marker');
  // TEST BUILD ONLY: trace the actual BLB tab-reuse/create decision in the
  // service worker. Persist the trace so worker suspension cannot erase it.
  const tabManagerAnchor = `async function createBlbTabGeneric(url, active = true, {forceNew = false} = {}) {
  const target = String(url || '');
  const key = canonicalBlbTabKey(target);
`;
  const tabManagerReplacement = `async function createBlbTabGeneric(url, active = true, {forceNew = false} = {}) {
  const target = String(url || '');
  const key = canonicalBlbTabKey(target);
  const trace = async entry => {
    try {
      const stored = await chrome.storage.local.get({guardedEntryTabManagerTrace:[]});
      const rows = Array.isArray(stored.guardedEntryTabManagerTrace) ? stored.guardedEntryTabManagerTrace : [];
      rows.push({at:Date.now(), target, key, ...entry});
      await chrome.storage.local.set({guardedEntryTabManagerTrace:rows.slice(-100)});
    } catch (_) {}
  };
  await trace({stage:'enter',active:!!active,forceNew:!!forceNew,rememberedId:blbLogicalTabRegistry.get(key) ?? null});
`;
  background = replaceExactlyOnce(background, tabManagerAnchor, tabManagerReplacement,
    'test-only BLB tab-manager trace');
  const createAnchor = `  const created = await chrome.tabs.create({url:target, active:!!active});
  if (created?.id != null) {
`;
  const createReplacement = `  await trace({stage:'create-call',active:!!active});
  const created = await chrome.tabs.create({url:target, active:!!active});
  await trace({stage:'create-result',id:created?.id ?? null,url:created?.url || '',pendingUrl:created?.pendingUrl || ''});
  if (created?.id != null) {
`;
  background = replaceExactlyOnce(background, createAnchor, createReplacement,
    'test-only BLB tab create trace');
  const reusedAnchor = `    if (remembered?.id != null && rememberedIsBlbTab) {
      return {tab: remembered, reused: true};
    }
`;
  const reusedReplacement = `    if (remembered?.id != null && rememberedIsBlbTab) {
      await trace({stage:'reuse-remembered',id:remembered.id,url:rememberedUrl});
      return {tab: remembered, reused: true};
    }
`;
  background = replaceExactlyOnce(background, reusedAnchor, reusedReplacement,
    'test-only remembered-tab trace');
  const queryAnchor = `      const liveTabs = await chrome.tabs.query({url:'https://www.blueletterbible.org/*'});
      const existing = liveTabs.find(t => canonicalBlbTabKey(t?.pendingUrl || t?.url || '') === key);
`;
  const queryReplacement = `      const liveTabs = await chrome.tabs.query({url:'https://www.blueletterbible.org/*'});
      const existing = liveTabs.find(t => canonicalBlbTabKey(t?.pendingUrl || t?.url || '') === key);
      await trace({stage:'query-result',tabs:liveTabs.map(t=>({id:t.id,url:t.url || '',pendingUrl:t.pendingUrl || ''})),matched:existing ? {id:existing.id,url:existing.url || '',pendingUrl:existing.pendingUrl || ''} : null});
`;
  background = replaceExactlyOnce(background, queryAnchor, queryReplacement,
    'test-only BLB query trace');

  // TEST BUILD ONLY: durable, stage-by-stage service-worker diagnostics.
  background = `void chrome.storage.local.set({guardedEntryTraceBoot:{at:Date.now(),runtimeId:chrome.runtime.id}}).catch(()=>{});\n` + background;
  const traceListenerAnchor = `chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {\n  if (!message || !ASYNC_MESSAGE_TYPES.has(message.type)) return false;`;
  background = replaceExactlyOnce(background, traceListenerAnchor,
    `async function __blbGuardedEntryTrace(stage, detail = {}) {\n  try {\n    const stored = await chrome.storage.local.get({guardedEntryTraceEvents:[]});\n    const rows = Array.isArray(stored.guardedEntryTraceEvents) ? stored.guardedEntryTraceEvents : [];\n    rows.push({at:Date.now(),stage,...detail});\n    await chrome.storage.local.set({guardedEntryTraceEvents:rows.slice(-100)});\n  } catch (error) { console.warn('[BLB guarded trace storage failed]', stage, String(error)); }\n}\n\n` + traceListenerAnchor,
    'test-only durable diagnostic helper');
  // TEST BUILD ONLY: trace the full first-Double-click message path. Console
  // records are intentionally used alongside storage so a failed storage
  // instrumentation call cannot hide which handler branch was reached.
  const messageBranchAnchor = `  if (message.type === 'blbSuiteOpenSelectionText' || message.type === 'blbSuiteOpenDoubleClickSelectionText') {\n    const isDoubleClickAction = message.type === 'blbSuiteOpenDoubleClickSelectionText';`;
  const messageBranchReplacement = `  if (message.type === 'blbSuiteOpenSelectionText' || message.type === 'blbSuiteOpenDoubleClickSelectionText') {\n    const isDoubleClickAction = message.type === 'blbSuiteOpenDoubleClickSelectionText';\n    await __blbGuardedEntryTrace('selection-message', {type:message.type, senderUrl:sender?.url || '', tabId:sender?.tab?.id ?? null, frameId:sender?.frameId ?? null, documentId:sender?.documentId || '', text:String(message.text || ''), contextualUrl:message.contextualReference?.url || '', contextualRefs:Array.isArray(message.contextualReference?.refs) ? message.contextualReference.refs.length : 0, tabBehavior:message.tabBehavior || null});`;
  background = replaceExactlyOnce(background, messageBranchAnchor, messageBranchReplacement,
    'test-only selection message trace');

  const contextualDispatchAnchor = `        if (message.contextualReference?.url && doubleClickSelectedRefs.length < 2) {\n          await openSelectedPdfBibleRefs(text, behavior, message.contextualReference, expectedStudySessionId);\n          sendResponse({ok:true, contextual:true, actionSource:'double-click'});`;
  const contextualDispatchReplacement = `        if (message.contextualReference?.url && doubleClickSelectedRefs.length < 2) {\n          await __blbGuardedEntryTrace('contextual-helper-call', {text, contextualUrl:message.contextualReference.url, selectedRefCount:doubleClickSelectedRefs.length});\n          await openSelectedPdfBibleRefs(text, behavior, message.contextualReference, expectedStudySessionId);\n          await __blbGuardedEntryTrace('contextual-helper-return', {contextualUrl:message.contextualReference.url});\n          sendResponse({ok:true, contextual:true, actionSource:'double-click'});`;
  background = replaceExactlyOnce(background, contextualDispatchAnchor, contextualDispatchReplacement,
    'test-only contextual helper dispatch trace');

  const helperContextAnchor = `  if (contextualRef?.url && combinedRefs.length === 0) {\n    const contextualRefs = [contextualRef];`;
  const helperContextReplacement = `  if (contextualRef?.url && combinedRefs.length === 0) {\n    await __blbGuardedEntryTrace('contextual-helper-enter', {text, contextualUrl:contextualRef.url, combinedRefCount:combinedRefs.length, activeIfNew:!!tabBehavior.activeIfNew, activateExisting:!!tabBehavior.activateExisting});\n    const contextualRefs = [contextualRef];`;
  background = replaceExactlyOnce(background, helperContextAnchor, helperContextReplacement,
    'test-only contextual helper entry trace');

  const destinationAnchor = `async function openBlbDestination(url, activeIfNew = false, activateExisting = activeIfNew) {\n  const target = String(url || '');`;
  const destinationReplacement = `async function openBlbDestination(url, activeIfNew = false, activateExisting = activeIfNew) {\n  await __blbGuardedEntryTrace('open-destination-enter', {url:String(url || ''), activeIfNew:!!activeIfNew, activateExisting:!!activateExisting});\n  const target = String(url || '');`;
  background = replaceExactlyOnce(background, destinationAnchor, destinationReplacement,
    'test-only destination entry trace');
  const registrationAnchor = 'async function registerRuntimeContentScriptForPattern(tab, files = BLB_CONTENT_SCRIPT_FILES, permissionCheck = hasHostAccessForTab) {';
  const registrationWrapper = options.guardCurrentTabActivation
    ? registrationAnchor + "\n  // TEST BUILD ONLY: reproduce the historical pre-fix registration wrapper.\n  files = ['regex-patterns.js', 'guarded-content-entry.js'];"
    : registrationAnchor + "\n  // TEST BUILD ONLY: only registrations that would load the full feature bundle\n  // are replaced by the lightweight guard. Redirect-only hosts keep their\n  // small direct scripts because there is no heavy feature bundle to defer.\n  if (Array.isArray(files) && files.includes('content.js')) {\n    files = ['regex-patterns.js', 'guarded-content-entry.js'];\n  }";
  background = replaceExactlyOnce(background, registrationAnchor, registrationWrapper,
    'runtime registration function');

  // The guarded build replaces the persistent isolated-world full bundle with
  // guarded-content-entry.js. Preserve the Christianity.com MAIN-world guard
  // registration and current-tab injection paths when that replacement occurs.
  const mainWorldCoreBundleAnchor = "collectorConfig?.mainWorldClickGuard === true && files.includes('content.js')";
  const guardedMainWorldCoreBundleCheck = "collectorConfig?.mainWorldClickGuard === true && (files.includes('content.js') || files.includes('guarded-content-entry.js'))";
  const mainWorldCoreBundleCheckCount = background.split(mainWorldCoreBundleAnchor).length - 1;
  if (mainWorldCoreBundleCheckCount !== 2) {
    throw new Error('Expected two MAIN-world core-bundle checks before guarded-entry replacement; found ' + mainWorldCoreBundleCheckCount);
  }
  background = background.replaceAll(mainWorldCoreBundleAnchor, guardedMainWorldCoreBundleCheck);

  // Keep the normal resolver for current-document activation. When the
  // user explicitly enables a site feature on an already-open page, inject
  // that feature bundle directly so the first interaction does not depend on
  // a second asynchronous guard-to-worker round-trip. The registration wrapper
  // above still installs only the lightweight guard for future navigations.
  const activationAnchor = 'function isHttpPageUrl(url) {';
  background = replaceExactlyOnce(background, activationAnchor,
    'const guardedEntryOriginalContentScriptFilesForTab = contentScriptFilesForTab;\n\n' + activationAnchor,
    'original dynamic activation resolver');

  // REGRESSION ABLATION ONLY: reproduce the earlier implementation that
  // routed already-open/current-tab activation through the lightweight guard.
  // This variant exists solely to prove the first-interaction regression red.
  if (options.guardCurrentTabActivation) {
    const directActivationResolver = 'const guardedEntryOriginalContentScriptFilesForTab = contentScriptFilesForTab;\n\n';
    const legacyActivationResolver = `const guardedEntryOriginalContentScriptFilesForTab = contentScriptFilesForTab;
contentScriptFilesForTab = function(tab, data) {
  const files = guardedEntryOriginalContentScriptFilesForTab(tab, data);
  if (!files.length || !isHttpPageUrl(tab?.url) ||
      normalizeSiteHostname(hostnameFromTabUrl(tab.url)) === BLB_HOSTNAME) return files;
  return ['regex-patterns.js', 'guarded-content-entry.js'];
};

`;
    background = replaceExactlyOnce(background, directActivationResolver,
      legacyActivationResolver, 'pre-fix current-tab guarded resolver');
  }

  // Prevent the current-document fallback from evaluating regex-patterns.js
  // again when the persistent guard registration has already loaded it.
  const guardedFallbackAnchor = `        } else {
          // Redirect-only handlers are intentionally injected independently
          // from the core bundle and may be refreshed while a core bundle is
          // resident. Keep their established tab-targeted activation path.
          await chrome.scripting.executeScript({target:{tabId},files:injectionFiles});
        }`;
  const guardedFallbackReplacement = `        } else {
          // The registered guard may already have evaluated regex-patterns.js
          // in this isolated world before the current-tab fallback runs.
          // Probe the same document first so fallback never redeclares its
          // top-level lexical constants.
          const [policyProbe] = await chrome.scripting.executeScript({
            target:{tabId},
            world:'ISOLATED',
            func:() => Boolean(globalThis.BLBShared &&
              typeof globalThis.BLBShared.isSensitiveSiteUrl === 'function')
          });
          const fallbackFiles = policyProbe?.result
            ? injectionFiles.filter(file => file !== 'regex-patterns.js')
            : injectionFiles;
          // Redirect-only handlers are intentionally injected independently
          // from the core bundle and may be refreshed while a core bundle is
          // resident. Keep their established tab-targeted activation path.
          if (fallbackFiles.length) {
            await chrome.scripting.executeScript({target:{tabId},files:fallbackFiles});
          }
        }`;
  background = replaceExactlyOnce(background, guardedFallbackAnchor,
    guardedFallbackReplacement, 'guarded-entry current-document fallback');

  const guardedBridgeMainWorldFiles = options.revertMainWorldPolicyBundle
    ? "['redirect-christianity-main-world.js', 'guarded-entry-main-ready.js']"
    : "['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js', 'guarded-entry-main-ready.js']";
  const workerBridge = `
\n// TEST BUILD ONLY: bridge guarded entry requests into the real background policy.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'blbSuiteGuardedContentEntryRequestV1') return false;
  (async () => {
    if (!sender || sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
        !Number.isInteger(sender.tab?.id) || typeof sender.url !== 'string' || !sender.documentId) {
      return {ok:false, reason:'untrusted-sender'};
    }
    if (isSensitiveSiteUrl(sender.url)) return {ok:false, reason:'sensitive-document'};
    const timing = {};
    let stageStarted = performance.now();
    const tab = {...sender.tab, url:sender.url};
    const settings = await chrome.storage.local.get({
      masterEnabled:true, pageSelectionButtonSites:{}, doubleClickBlbSites:{}, redirectEnabled:false,
      guardedEntryTestDelayMs:0,
      guardedEntryTestPreInjectionDelayMs:0,
      guardedEntryTestMainWorldFailure:false,
      guardedEntryTestOptionalRedirectFailure:false
    });
    // TEST BUILD ONLY: deterministic delay for early-interaction parity tests.
    // Production background.js is never modified by this builder.
    const testDelayMs = Number(settings.guardedEntryTestDelayMs);
    if (Number.isFinite(testDelayMs) && testDelayMs > 0) {
      await new Promise(resolve => setTimeout(resolve, Math.min(testDelayMs, 10000)));
    }
    timing.settingsMs = performance.now() - stageStarted;
    stageStarted = performance.now();
    if (settings.masterEnabled === false || !(await hasHostAccessForTab(tab)) ||
        !(await shouldInjectContentScriptForTab(tab, settings))) {
      timing.eligibilityMs = performance.now() - stageStarted;
      return {ok:false, reason:'not-eligible', timing};
    }
    timing.eligibilityMs = performance.now() - stageStarted;
    // A same-document SPA transition keeps documentId stable and does not
    // update sender.url. Read the actual document URL after async policy checks.
    const target = {tabId:tab.id, documentIds:[sender.documentId]};
    const [liveUrlProbe] = await chrome.scripting.executeScript({
      target, world:'ISOLATED', func:() => String(globalThis.location?.href || '')
    });
    const liveUrl = String(liveUrlProbe?.result || '');
    let originalOrigin = '', liveOrigin = '';
    try {
      originalOrigin = new URL(sender.url).origin;
      liveOrigin = new URL(liveUrl).origin;
    } catch (_) {}
    if (!liveUrl || isSensitiveSiteUrl(liveUrl)) {
      return {ok:false, reason:'sensitive-document', timing};
    }
    if (!originalOrigin || liveOrigin !== originalOrigin) {
      return {ok:false, reason:'document-url-changed', timing};
    }
    const liveTab = {...tab, url:liveUrl};
    // Master/per-site preferences can change while the original permission
    // checks are pending. Re-read them immediately before choosing the bundle.
    const latestSettings = await chrome.storage.local.get({
      masterEnabled:true, pageSelectionButtonSites:{}, doubleClickBlbSites:{}, redirectEnabled:false,
      guardedEntryTestDelayMs:0, guardedEntryTestPreInjectionDelayMs:0,
      guardedEntryTestMainWorldFailure:false, guardedEntryTestOptionalRedirectFailure:false
    });
    if (latestSettings.masterEnabled === false ||
        !(await hasHostAccessForTab(liveTab)) ||
        !(await shouldInjectContentScriptForTab(liveTab, latestSettings))) {
      return {ok:false, reason:'not-eligible', timing};
    }
    const files = guardedEntryOriginalContentScriptFilesForTab(liveTab, latestSettings);
    if (!files.length) return {ok:false, reason:'no-feature-files', timing};
    // regex-patterns.js already ran with the registered guard in this isolated
    // world. Re-evaluating its top-level lexical declarations throws a
    // SyntaxError, so inject only the remaining feature files here.
    const injectionFiles = files.filter(file => file !== 'regex-patterns.js');
    const optionalRedirectFiles = injectionFiles.filter(file =>
      SCRIPT_TAGGER_CONTENT_SCRIPT_FILES.includes(file) ||
      BIBLEREF_RANGE_CONTENT_SCRIPT_FILES.includes(file)
    );
    const primaryFiles = injectionFiles.filter(file => !optionalRedirectFiles.includes(file));
    if (!primaryFiles.length) return {ok:false, reason:'no-feature-files-after-guard', timing};
    // Keep optional redirect scripts independent: their failure must not make
    // the core selection bundle or its first interaction fail atomically.
    // TEST BUILD ONLY: hold after every asynchronous eligibility check so
    // the browser regression can change history.pushState immediately before
    // the final URL probe and prove no feature file is injected.
    const preInjectionDelayMs = Number(latestSettings.guardedEntryTestPreInjectionDelayMs);
    if (Number.isFinite(preInjectionDelayMs) && preInjectionDelayMs > 0) {
      await chrome.storage.local.set({guardedEntryTestPreInjectionDelayStartedAt:Date.now()});
      await new Promise(resolve => setTimeout(resolve, Math.min(preInjectionDelayMs, 10000)));
      await chrome.storage.local.set({guardedEntryTestPreInjectionDelayCompletedAt:Date.now()});
    }
    // Narrow the SPA race window further immediately before the first feature
    // file is evaluated; the documentId alone does not detect history.pushState.
    const [preInjectionUrlProbe] = await chrome.scripting.executeScript({
      target, world:'ISOLATED', func:() => String(globalThis.location?.href || '')
    });
    const preInjectionUrl = String(preInjectionUrlProbe?.result || '');
    let preInjectionOrigin = '';
    try { preInjectionOrigin = new URL(preInjectionUrl).origin; } catch (_) {}
    if (!preInjectionUrl || isSensitiveSiteUrl(preInjectionUrl) ||
        preInjectionOrigin !== originalOrigin) {
      return {ok:false, reason:'sensitive-document-or-navigation', timing};
    }
    stageStarted = performance.now();
    await chrome.scripting.executeScript({target, files:[...primaryFiles, 'guarded-entry-isolated-ready.js', 'guarded-entry-timing-reporter.js'], world:'ISOLATED'});
    timing.isolatedInjectionMs = performance.now() - stageStarted;
    let optionalRedirectInjectionError = null;
    timing.optionalRedirectInjectionMs = 0;
    if (optionalRedirectFiles.length) {
      stageStarted = performance.now();
      try {
        if (latestSettings.guardedEntryTestOptionalRedirectFailure === true) {
          throw new Error('Forced optional redirect injection failure fixture');
        }
        await chrome.scripting.executeScript({target, files:optionalRedirectFiles, world:'ISOLATED'});
      } catch (error) {
        optionalRedirectInjectionError = String(error?.message || error);
        timing.optionalRedirectInjectionError = optionalRedirectInjectionError;
      }
      timing.optionalRedirectInjectionMs = performance.now() - stageStarted;
    }
    let hostname = '';
    try { hostname = new URL(preInjectionUrl).hostname.toLowerCase().replace(/^www\\./, ''); } catch (_) {}
    const collector = globalThis.BLBSourcePageCollectorSites?.[hostname];
    timing.mainInjectionMs = 0;
    if ((collector?.mainWorldClickGuard === true || latestSettings.guardedEntryTestMainWorldFailure === true) &&
        files.includes('content.js')) {
      stageStarted = performance.now();
      try {
        // TEST BUILD ONLY: exercise partial activation when isolated-world
        // injection succeeds but a collector's MAIN-world injection fails.
        if (latestSettings.guardedEntryTestMainWorldFailure === true) {
          throw new Error('Forced MAIN-world injection failure fixture');
        }
        await chrome.scripting.executeScript({
          target, files:${guardedBridgeMainWorldFiles}, world:'MAIN'
        });
      } catch (error) {
        // The isolated content bundle is already active. Preserve the first
        // user gesture for that bundle while surfacing the collector failure.
        timing.mainWorldInjectionError = String(error?.message || error);
      }
      timing.mainInjectionMs = performance.now() - stageStarted;
    }
    return {
      ok:true,
      isolatedFileCount:files.length,
      optionalRedirectInjectionError,
      mainWorldInjectionError:timing.mainWorldInjectionError || null,
      timing
    };
  })().then(sendResponse, error => sendResponse({ok:false, reason:'activation-error', message:String(error)}));
  return true;
});

// A newly installed/updated test build must remove persisted registrations
// created by earlier experimental builds before rebuilding the lightweight
// guard-only registrations. Production reconciliation and permission checks
// remain authoritative after this test-build-only cleanup.
chrome.runtime.onInstalled.addListener(async () => {
  try {
    const registrations = await chrome.scripting.getRegisteredContentScripts();
    const staleIds = registrations
      .filter(script => String(script.id || '').startsWith('blb-suite-runtime-'))
      .map(script => script.id);
    if (staleIds.length) {
      await chrome.scripting.unregisterContentScripts({ids:staleIds});
    }
    await reconcileRuntimeContentScriptRegistrations();
  } catch (error) {
    console.warn('Guarded-entry experiment registration migration is pending:', String(error));
  }
});
`;
  background += workerBridge;
  fs.writeFileSync(backgroundPath, background);


  // Test-build-only benchmark UI. It reloads only tabs the user explicitly
  // selects, one at a time, and exports navigation-relative marker readings.
  fs.writeFileSync(path.join(output, 'guarded-entry-benchmark.html'), `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Guarded-entry timing benchmark</title>
<style>
body{font:14px system-ui,sans-serif;max-width:900px;margin:28px auto;padding:0 18px;color:#202124}
button,input{font:inherit;padding:7px 10px;margin:4px}button{cursor:pointer}
.site{border:1px solid #ccc;border-radius:8px;padding:10px;margin:8px 0}
small{color:#555}.actions{margin:14px 0}#status{white-space:pre-wrap;background:#f4f4f4;padding:10px;border-radius:6px}
</style>
<h1>Guarded-entry timing benchmark</h1>
<p>Select only tabs you are willing to reload. Selected tabs run sequentially; the page does not navigate or reload any unselected tab.</p>
<div class="actions"><button id="refresh">Refresh open tabs</button> Samples per tab: <input id="count" type="number" min="1" max="30" value="10" style="width:65px"></div>
<div id="tabs">Loading tabs…</div>
<div class="actions"><button id="start">Start selected benchmark</button><button id="stop" disabled>Stop after current sample</button></div>
<div id="status" role="status">Choose tabs, then start.</div>
<button id="csv" disabled>Download CSV</button>
<script src="guarded-entry-benchmark.js"></script></html>`);
  fs.writeFileSync(path.join(output, 'guarded-entry-benchmark.js'), `'use strict';
const tabsRoot=document.getElementById('tabs'),statusNode=document.getElementById('status');
const startButton=document.getElementById('start'),stopButton=document.getElementById('stop'),csvButton=document.getElementById('csv');
let running=false,stopRequested=false,rows=[],pending=null;
function say(s){statusNode.textContent=s;}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
async function loadTabs(){
  const tabs=await chrome.tabs.query({});
  const eligible=tabs.filter(t=>t.id!==undefined&&/^https?:\\/\\//i.test(t.url||''));
  tabsRoot.innerHTML=eligible.map(t=>'<div class="site"><label><input type="checkbox" class="pick" data-id="'+t.id+'"> <b>'+esc(t.title||t.url)+'</b></label><br><small>'+esc(t.url)+'</small><br><label><input type="checkbox" class="main" data-id="'+t.id+'"> Expect MAIN-world marker</label></div>').join('')||'No open HTTP/HTTPS tabs found.';
}
document.getElementById('refresh').addEventListener('click',()=>loadTabs().catch(e=>say(String(e))));
chrome.runtime.onMessage.addListener((message,sender)=>{
  if(message?.type!=='blbSuiteGuardedTimingReportV1'||!pending||sender.tab?.id!==pending.tabId)return;
  if(message.url!==pending.url)return;
  pending.resolve({message,senderTabId:sender.tab.id});
});
function waitForReport(tabId,url,timeoutMs=20000){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{if(pending?.resolve===finish)pending=null;reject(new Error('Timed out waiting for timing markers: '+url));},timeoutMs);
    function finish(value){clearTimeout(timer);if(pending?.resolve===finish)pending=null;resolve(value);}
    pending={tabId,url,resolve:finish};
  });
}
async function run(){
  if(running)return;
  const count=Math.max(1,Math.min(30,Number(document.getElementById('count').value)||10));
  const chosen=[...document.querySelectorAll('.pick:checked')].map(el=>{
    const id=Number(el.dataset.id),main=document.querySelector('.main[data-id="'+id+'"]')?.checked||false;
    return {id,main};
  });
  if(!chosen.length){say('Select at least one tab.');return;}
  running=true;stopRequested=false;rows=[];csvButton.disabled=true;startButton.disabled=true;stopButton.disabled=false;
  try{
    for(const item of chosen){
      const tab=await chrome.tabs.get(item.id);
      for(let n=1;n<=count;n++){
        if(stopRequested)break;
        const current=await chrome.tabs.get(item.id);
        const url=current.url;
        say('Running '+url+' — sample '+n+' of '+count+'. The selected tab is being reloaded.');
        const reportPromise=waitForReport(item.id,url);
        await chrome.tabs.reload(item.id);
        try{
          const {message}=await reportPromise;
          rows.push({url:message.url,navigationStart:message.navigationStart,isolatedReadyMs:message.isolatedReadyMs,mainWorldReadyMs:message.mainWorldReadyMs,guardToResponseMs:message.guardToResponseMs,settingsMs:message.settingsMs,eligibilityMs:message.eligibilityMs,isolatedInjectionMs:message.isolatedInjectionMs,mainInjectionMs:message.mainInjectionMs,fileTimings:JSON.stringify(message.fileTimings||[]),expectedMain:item.main?'yes':'no',sample:n,status:'ok'});
          say('Captured '+rows.length+' sample(s). Latest: isolated '+message.isolatedReadyMs+' ms; MAIN '+(message.mainWorldReadyMs??'not present')+'.');
        }catch(error){
          rows.push({url,navigationStart:'',isolatedReadyMs:'',mainWorldReadyMs:'',expectedMain:item.main?'yes':'no',sample:n,status:'timeout'});
          say(String(error));
        }
      }
      if(stopRequested)break;
    }
  }finally{
    running=false;startButton.disabled=false;stopButton.disabled=true;csvButton.disabled=rows.length===0;
    say('Finished. Captured '+rows.length+' sample(s). Download the CSV to review the measurements.');
  }
}
startButton.addEventListener('click',()=>run().catch(e=>say('Benchmark error: '+String(e))));
stopButton.addEventListener('click',()=>{stopRequested=true;say('Stop requested; waiting for the current sample to finish.');});
csvButton.addEventListener('click',()=>{
  const cols=['url','sample','navigationStart','isolatedReadyMs','mainWorldReadyMs','guardToResponseMs','settingsMs','eligibilityMs','isolatedInjectionMs','mainInjectionMs','fileTimings','expectedMain','status'];
  const csv=[cols.join(','),...rows.map(row=>cols.map(k=>'"'+String(row[k]??'').replace(/"/g,'""')+'"').join(','))].join('\\r\\n');
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='guarded-entry-timing.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
loadTabs().catch(e=>say(String(e)));
`);
  fs.writeFileSync(path.join(output, 'guarded-entry-timing-reporter.js'), `(() => {
  const root=document.documentElement;
  if(!root||globalThis.__blbTimingReporterInstalledV1)return;
  globalThis.__blbTimingReporterInstalledV1=true;
  const started=performance.now(),deadline=started+2500;
  const send=()=>{
    if(globalThis.__blbTimingReportSentV1)return;
    const isolated=root.dataset.blbGuardedIsolatedReadyMs;
    if(isolated==null)return;
    const main=root.dataset.blbGuardedMainReadyMs;
    const bridge=root.dataset.blbGuardedBridgeRoundTripMs;
    if(bridge==null&&performance.now()<deadline)return;
    if(main==null&&performance.now()<deadline)return;
    globalThis.__blbTimingReportSentV1=true;
    try{chrome.runtime.sendMessage({
      type:'blbSuiteGuardedTimingReportV1',url:location.href,navigationStart:performance.timeOrigin,
      isolatedReadyMs:Number(isolated),mainWorldReadyMs:main==null?null:Number(main),
      guardToResponseMs:bridge==null?null:Number(bridge),
      settingsMs:Number(root.dataset.blbGuardedSettingsMs),
      eligibilityMs:Number(root.dataset.blbGuardedEligibilityMs),
      isolatedInjectionMs:Number(root.dataset.blbGuardedIsolatedInjectionMs),
      mainInjectionMs:Number(root.dataset.blbGuardedMainInjectionMs),\n      fileTimings:Array.isArray(globalThis.__blbGuardedFileTimingsV1)?globalThis.__blbGuardedFileTimingsV1:[]
    });}catch(_){}
  };
  const observer=new MutationObserver(send);
  observer.observe(root,{attributes:true});
  const timer=setInterval(()=>{
    send();
    if(globalThis.__blbTimingReportSentV1){clearInterval(timer);observer.disconnect();}
  },50);
  setTimeout(()=>{send();if(globalThis.__blbTimingReportSentV1){clearInterval(timer);observer.disconnect();}},2600);
  send();
})();`);

  const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
  if (manifest.background?.service_worker !== 'background.js') {
    throw new Error('Unexpected service-worker entry; refusing to build an unverified experiment');
  }
  const builtWorker = fs.readFileSync(backgroundPath, 'utf8');
  if (!builtWorker.includes('blbSuiteGuardedContentEntryRequestV1') ||
      !builtWorker.includes("files = ['regex-patterns.js', 'guarded-content-entry.js']") ||
      !builtWorker.includes('guardedEntryOriginalContentScriptFilesForTab') ||
      (!options.guardCurrentTabActivation && builtWorker.includes('contentScriptFilesForTab = function(tab, data)')) ||
      (options.guardCurrentTabActivation && !builtWorker.includes('contentScriptFilesForTab = function(tab, data)'))) {
    throw new Error('Guarded future-navigation registration or direct current-tab activation contract is invalid');
  }
  for (const requiredTrace of [
    'guardedEntryTraceBoot',
    'async function __blbGuardedEntryTrace',
    'selection-message',
    'contextual-helper-call',
    'contextual-helper-enter',
    'open-destination-enter'
  ]) {
    if (!builtWorker.includes(requiredTrace)) {
      throw new Error('Disposable background trace instrumentation is incomplete: ' + requiredTrace);
    }
  }
  return {output, manifestVersion:manifest.version, workerBytes:Buffer.byteLength(builtWorker)};
}

if (require.main === module) {
  const result = buildGuardedEntryExtension(process.argv[2] || defaultOutput);
  process.stdout.write(JSON.stringify(result, null, 2) + '\\n');
}

module.exports = {buildGuardedEntryExtension};
