/* EXPERIMENT ONLY: first-stage dynamic content-script guard.
 * Load after regex-patterns.js and instead of the feature bundle.
 * Do not add this file to the production manifest or registrations yet.
 * The disposable benchmark builder instruments copied feature files to isolate per-file execution cost; production sources remain unchanged.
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
  const guardStartedAt = globalThis.performance?.now?.() ?? 0;
  try {
    const request = globalThis.chrome?.runtime?.sendMessage?.({
      type: 'blbSuiteGuardedContentEntryRequestV1'
    });
    if (request && typeof request.then === 'function') {
      request.then(response => {
        const root = globalThis.document?.documentElement;
        if (!root) return;
        const now = globalThis.performance?.now?.() ?? guardStartedAt;
        root.dataset.blbGuardedBridgeRoundTripMs = (now - guardStartedAt).toFixed(3);
        if (response?.timing) {
          for (const [key, value] of Object.entries(response.timing)) {
            if (Number.isFinite(value)) root.dataset['blbGuarded' + key[0].toUpperCase() + key.slice(1)] = value.toFixed(3);
          }
        }
        if (response?.ok === false) {
          root.dataset.blbGuardedEntryResponseReason = String(response.reason || 'rejected');
        }
      }).catch(() => {
        // Fail closed: never fall back to direct script injection.
        globalThis.__blbSuiteGuardedEntryRequestFailedV1 = true;
      });
    }
  } catch (_) {
    globalThis.__blbSuiteGuardedEntryRequestFailedV1 = true;
  }
})();
