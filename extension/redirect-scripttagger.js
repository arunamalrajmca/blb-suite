// Minimal global ScriptTagger redirect handler.
// Injected on ordinary websites only while global redirection is enabled.
(() => {
  if (globalThis.__blbSuiteScriptTaggerRedirectLoaded) return;
  globalThis.__blbSuiteScriptTaggerRedirectLoaded = true;

  let masterEnabled = true;
  let redirectEnabled = false;
  let settingsReady = false;
  globalThis.__blbSuiteScriptTaggerRedirectReady = false;
  let settingsRefreshGeneration = 0;

  const refreshSettings = async () => {
    const generation = ++settingsRefreshGeneration;
    settingsReady = false;
    globalThis.__blbSuiteScriptTaggerRedirectReady = false;
    try {
      const settings = await chrome.storage.local.get({masterEnabled:true, redirectEnabled:false});
      if (generation !== settingsRefreshGeneration) return;
      masterEnabled = settings.masterEnabled !== false;
      redirectEnabled = settings.redirectEnabled === true;
    } catch (_) {
      if (generation !== settingsRefreshGeneration) return;
      masterEnabled = false;
      redirectEnabled = false;
    } finally {
      if (generation === settingsRefreshGeneration) {
        settingsReady = true;
        globalThis.__blbSuiteScriptTaggerRedirectReady = true;
      }
    }
  };
  void refreshSettings();

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && (changes.masterEnabled || changes.redirectEnabled)) void refreshSettings();
  });

  function normalizeBlbDestinationUrl(url) {
    const target = String(url || '').trim();
    try {
      const parsed = new URL(target);
      if (!/^https?:$/.test(parsed.protocol)) return '';
      const hostname = parsed.hostname.toLowerCase();
      if (!['blueletterbible.org', 'www.blueletterbible.org', 'blueletterbible.com', 'www.blueletterbible.com'].includes(hostname)) return '';
      parsed.protocol = 'https:';
      parsed.hostname = 'www.blueletterbible.org';
      parsed.port = '';
      return parsed.href;
    } catch (_) {
      return '';
    }
  }

  function isModifiedLinkActivation(event) {
    return Boolean(event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
  }

  let redirectClickGeneration = 0;
  document.addEventListener('click', event => {
    const clickGeneration = ++redirectClickGeneration;
    if (!settingsReady || !masterEnabled || !redirectEnabled || isModifiedLinkActivation(event)) return;
    const link = event.target.closest?.('a.BLBST_a[href]');
    if (!link) return;
    const target = normalizeBlbDestinationUrl(link.href);
    if (!target) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const sourceDocumentUrl = window.location.href;
    const originalUrl = link.href || link.getAttribute?.('href');
    let sourceDocumentActive = true;
    const markSourceDocumentInactive = () => { sourceDocumentActive = false; };
    window.addEventListener?.('pagehide', markSourceDocumentInactive, {once:true});
    window.addEventListener?.('beforeunload', markSourceDocumentInactive, {once:true});
    const fallbackToOriginalLink = () => {
      // Do not let a delayed response replace a newer user navigation.
      if (!sourceDocumentActive || clickGeneration !== redirectClickGeneration ||
          window.location.href !== sourceDocumentUrl || link.isConnected === false) return;
      if (originalUrl) {
        try { window.location.assign(originalUrl); } catch (_) {}
      }
    };
    try {
      const pending = chrome.runtime.sendMessage({
        type:'blbSuiteOpenScriptTaggerUrl',
        url:target,
        activeIfNew:true,
        activateExisting:true
      });
      if (pending && typeof pending.then === 'function') {
        pending.then(response => {
          if (!response?.ok) fallbackToOriginalLink();
        }).catch(() => fallbackToOriginalLink());
      } else {
        fallbackToOriginalLink();
      }
    } catch (_) {
      fallbackToOriginalLink();
    }
  }, true);
})();
