/* EXPERIMENT ONLY: first-stage dynamic content-script guard.
 * Load after regex-patterns.js and instead of the feature bundle.
 * Do not add this file to the production manifest or registrations yet.
 */
(() => {
  if (globalThis.__blbSuiteGuardedEntryRequestedV1 === true) return;
  // Fail closed if the shared URL policy did not load for any reason.
  if (!globalThis.BLBShared ||
      typeof globalThis.BLBShared.isSensitiveSiteUrl !== 'function') return;
  const currentUrl = String(globalThis.location?.href || '');
  if (!currentUrl || globalThis.BLBShared.isSensitiveSiteUrl(currentUrl)) return;

  // A page can navigate between the guard check and background dispatch.
  // The background handler must independently validate sender.url and the
  // live tab before injecting any feature script.
  globalThis.__blbSuiteGuardedEntryRequestedV1 = true;
  try {
    const request = globalThis.chrome?.runtime?.sendMessage?.({
      type: 'blbSuiteGuardedContentEntryRequestV1'
    });
    if (request && typeof request.catch === 'function') {
      request.catch(() => {
        // Fail closed: never fall back to direct script injection.
        globalThis.__blbSuiteGuardedEntryRequestFailedV1 = true;
      });
    }
  } catch (_) {
    globalThis.__blbSuiteGuardedEntryRequestFailedV1 = true;
  }
})();
