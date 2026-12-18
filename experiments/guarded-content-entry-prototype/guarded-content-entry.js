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

  // Preserve physical double-clicks while the feature bundle is being
  // activated asynchronously. Do not cancel the page's event: queue a small
  // immutable gesture snapshot and call the extension's own handler directly
  // once the real feature listener has been installed.
  const pendingDoubleClicks = [];
  const maxPendingDoubleClicks = 4;
  const captureDoubleClick = event => {
    if (!event || !event.target || !globalThis.document?.documentElement?.contains(event.target)) return;
    const selection = String(globalThis.getSelection?.()?.toString?.() || '');
    pendingDoubleClicks.push({
      target:event.target,
      clientX:Number(event.clientX) || 0,
      clientY:Number(event.clientY) || 0,
      detail:Number(event.detail) || 2,
      selection
    });
    if (pendingDoubleClicks.length > maxPendingDoubleClicks) pendingDoubleClicks.shift();
  };
  globalThis.document?.addEventListener?.('dblclick', captureDoubleClick, true);

  const replayPendingDoubleClicks = async () => {
    // chrome.scripting.executeScript() resolves when content.js has evaluated,
    // not when its asynchronous initializer has installed the real listener.
    // Keep capturing physical gestures until that listener is actually ready.
    const readyDeadline = (globalThis.performance?.now?.() ?? 0) + 5000;
    let handler = globalThis.__blbSuiteDoubleClickBoundV2;
    while (typeof handler !== 'function' &&
           (globalThis.performance?.now?.() ?? readyDeadline) < readyDeadline) {
      await new Promise(resolve => globalThis.setTimeout(resolve, 50));
      handler = globalThis.__blbSuiteDoubleClickBoundV2;
    }
    globalThis.document?.removeEventListener?.('dblclick', captureDoubleClick, true);
    if (typeof handler !== 'function') {
      pendingDoubleClicks.length = 0;
      try {
        globalThis.document.documentElement.dataset.blbGuardedEntryHandlerReady = 'false';
      } catch (_) {}
      return;
    }
    try {
      globalThis.document.documentElement.dataset.blbGuardedEntryHandlerReady = 'true';
    } catch (_) {}
    for (const snapshot of pendingDoubleClicks.splice(0)) {
      if (!snapshot.target?.isConnected) continue;
      try {
        handler({
          type:'dblclick',
          target:snapshot.target,
          clientX:snapshot.clientX,
          clientY:snapshot.clientY,
          detail:snapshot.detail,
          __blbSelectionSnapshot:snapshot.selection
        });
      } catch (_) {}
    }
  };

  // A page can navigate between the guard check and background dispatch.
  // The background handler independently validates sender.url and the live
  // tab before injecting any feature script.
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
        if (response?.ok === true) void replayPendingDoubleClicks();
        else {
          pendingDoubleClicks.length = 0;
          globalThis.document?.removeEventListener?.('dblclick', captureDoubleClick, true);
          root.dataset.blbGuardedEntryResponseReason = String(response?.reason || 'rejected');
        }
      }).catch(() => {
        pendingDoubleClicks.length = 0;
        globalThis.document?.removeEventListener?.('dblclick', captureDoubleClick, true);
        // Fail closed: never fall back to direct script injection.
        globalThis.__blbSuiteGuardedEntryRequestFailedV1 = true;
      });
    } else {
      globalThis.document?.removeEventListener?.('dblclick', captureDoubleClick, true);
    }
  } catch (_) {
    pendingDoubleClicks.length = 0;
    globalThis.document?.removeEventListener?.('dblclick', captureDoubleClick, true);
    globalThis.__blbSuiteGuardedEntryRequestFailedV1 = true;
  }
})();
