'use strict';

// EXPERIMENT ONLY. This factory models the background half of the guarded
// entry point. Production integration must supply the existing policy helpers.
function createGuardedContentEntryHandler({
  extensionId,
  isSensitiveSiteUrl,
  getSettings,
  getCurrentUrl = async tab => tab?.url || '',
  shouldInjectContentScriptForTab,
  hasHostAccessForTab,
  contentScriptFilesForTab,
  getOptionalRedirectFiles = () => [],
  getCollectorMainWorldFiles = () => [],
  executeScript
}) {
  return async function handleGuardedContentEntry(message, sender) {
    if (message?.type !== 'blbSuiteGuardedContentEntryRequestV1') return {ok:false, reason:'wrong-message'};
    if (!sender || sender.id !== extensionId || sender.frameId !== 0 ||
        !Number.isInteger(sender.tab?.id) || typeof sender.url !== 'string' ||
        !sender.documentId) return {ok:false, reason:'untrusted-sender'};
    if (isSensitiveSiteUrl(sender.url)) return {ok:false, reason:'sensitive-document'};

    const tab = {...sender.tab, url:sender.url};
    const settings = await getSettings();
    if (settings?.masterEnabled === false ||
        !(await hasHostAccessForTab(tab)) ||
        !(await shouldInjectContentScriptForTab(tab, settings))) {
      return {ok:false, reason:'not-eligible'};
    }

    // SPA history changes retain the same documentId and sender.url is only
    // the URL at message dispatch. Re-read the live document URL after awaits.
    const liveUrl = String(await getCurrentUrl(tab) || '');
    if (!liveUrl || isSensitiveSiteUrl(liveUrl)) {
      return {ok:false, reason:'sensitive-document'};
    }
    let originalOrigin = '', liveOrigin = '';
    try {
      originalOrigin = new URL(sender.url).origin;
      liveOrigin = new URL(liveUrl).origin;
    } catch (_) {}
    if (!originalOrigin || liveOrigin !== originalOrigin) {
      return {ok:false, reason:'document-url-changed'};
    }
    const liveTab = {...tab, url:liveUrl};
    // Settings may change while the original permission/eligibility promises
    // are pending. Re-read them before injection so OFF always wins.
    const latestSettings = await getSettings();
    if (latestSettings?.masterEnabled === false ||
        !(await hasHostAccessForTab(liveTab)) ||
        !(await shouldInjectContentScriptForTab(liveTab, latestSettings))) {
      return {ok:false, reason:'not-eligible'};
    }

    // Re-read after every asynchronous settings/permission/eligibility check.
    // A same-document SPA route can change while those promises are pending.
    const finalUrl = String(await getCurrentUrl(tab) || '');
    if (!finalUrl || isSensitiveSiteUrl(finalUrl)) {
      return {ok:false, reason:'sensitive-document'};
    }
    let finalOrigin = '';
    try { finalOrigin = new URL(finalUrl).origin; } catch (_) {}
    if (!finalOrigin || finalOrigin !== originalOrigin) {
      return {ok:false, reason:'document-url-changed'};
    }
    const finalTab = {...tab, url:finalUrl};
    if (finalUrl !== liveUrl &&
        !(await shouldInjectContentScriptForTab(finalTab, latestSettings))) {
      return {ok:false, reason:'not-eligible'};
    }

    // If the eligibility recheck above awaited, confirm the same URL still
    // owns the document immediately before selecting files and injecting.
    const injectionUrl = String(await getCurrentUrl(tab) || '');
    if (!injectionUrl || isSensitiveSiteUrl(injectionUrl)) {
      return {ok:false, reason:'sensitive-document'};
    }
    let injectionOrigin = '';
    try { injectionOrigin = new URL(injectionUrl).origin; } catch (_) {}
    if (!injectionOrigin || injectionOrigin !== originalOrigin || injectionUrl !== finalUrl) {
      return {ok:false, reason:'document-url-changed'};
    }
    const injectionTab = {...tab, url:injectionUrl};

    // Use documentIds, not only tabId: a navigation after the request must
    // never cause the previous document's request to inject into a new page.
    const target = {tabId:tab.id, documentIds:[sender.documentId]};
    const files = contentScriptFilesForTab(injectionTab, latestSettings);
    if (!Array.isArray(files) || files.length === 0) return {ok:false, reason:'no-feature-files'};

    const optionalRedirectFiles = getOptionalRedirectFiles(files);
    const primaryFiles = files.filter(file => !optionalRedirectFiles.includes(file));
    await executeScript({target, files:primaryFiles, world:'ISOLATED'});
    let optionalRedirectInjectionError = null;
    if (optionalRedirectFiles.length) {
      try {
        await executeScript({target, files:optionalRedirectFiles, world:'ISOLATED'});
      } catch (error) {
        optionalRedirectInjectionError = String(error?.message || error);
      }
    }
    const mainWorldFiles = getCollectorMainWorldFiles(injectionTab, files);
    let mainWorldInjectionError = null;
    if (Array.isArray(mainWorldFiles) && mainWorldFiles.length) {
      try {
        await executeScript({target, files:mainWorldFiles, world:'MAIN'});
      } catch (error) {
        // Isolated features are already active. Keep their original gesture
        // replayable, while reporting that the collector world did not load.
        mainWorldInjectionError = String(error?.message || error);
      }
    }
    return {
      ok:true,
      isolatedFileCount:files.length,
      optionalRedirectInjectionError,
      mainWorldFileCount:mainWorldFiles.length,
      mainWorldInjectionError
    };
  };
}

module.exports = {createGuardedContentEntryHandler};
