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

  const REQUEST_TIMEOUT_MS = 30000;
  const HANDLER_READY_TIMEOUT_MS = 15000;

  const releaseRequestMarker = () => {
    try { delete globalThis.__blbSuiteGuardedEntryRequestedV1; }
    catch (_) { globalThis.__blbSuiteGuardedEntryRequestedV1 = false; }
  };

  // Preserve physical double-clicks only while the real handler is absent.
  // If it is already installed, its document listener will process this same
  // event; queueing it here would replay it a second time after the bridge reply.
  const pendingDoubleClicks = [];
  const maxPendingDoubleClicks = 4;
  const captureDoubleClick = event => {
    if (typeof globalThis.__blbSuiteDoubleClickBoundV2 === 'function') return;
    if (!event || !event.target || !globalThis.document?.documentElement?.contains(event.target)) return;
    const target = event.target?.nodeType === 1 ? event.target : null;
    const selection = String(globalThis.getSelection?.()?.toString?.() || '');
    let replayTarget = null;
    let contextText = '';
    if (target) {
      // Verse cues can inherit a nearby number from another paragraph in the
      // same post. Preserve that containing post, not just the cue paragraph.
      // Other gestures use the smallest semantic block to limit clone cost.
      const targetToken = String(target.textContent || '').trim();
      const isVerseCue = /^(?:verse|verses|v\.?)$/i.test(selection.trim() || targetToken);
      const postContext = isVerseCue
        ? target.closest(
          '[data-ad-comet-preview="message"], [role="article"], article, main, [role="main"], ' +
          '[itemprop="articleBody"], .dt-post-body, .body.markup, .available-content, .post-content, ' +
          '.entry-content, .article-body, .article-content, .content-body'
        )
        : null;
      const contextBlock = postContext ||
        target.closest('article,[role="article"],section,blockquote') ||
        target.closest('p,li,td,th,div');
      if (contextBlock && contextBlock !== document.body &&
          contextBlock !== document.documentElement) {
        const originalContextText = String(contextBlock.textContent || '');
        if (originalContextText.length <= 8000) {
          try {
            const clone = contextBlock.cloneNode(true);
            const path = [];
            let current = target;
            while (current && current !== contextBlock) {
              const parent = current.parentNode;
              if (!parent) { path.length = 0; break; }
              path.unshift(Array.prototype.indexOf.call(parent.childNodes, current));
              current = parent;
            }
            if (current === contextBlock) {
              let clonedTarget = clone;
              for (const index of path) clonedTarget = clonedTarget?.childNodes?.[index] || null;
              if (clonedTarget?.nodeType === 1) {
                replayTarget = clonedTarget;
                contextText = originalContextText.replace(/\s+/g, ' ').trim();
              }
            }
          } catch (_) {}
        }
      }
    }
    const snapshot = {
      target:event.target,
      replayTarget,
      contextText,
      clientX:Number(event.clientX) || 0,
      clientY:Number(event.clientY) || 0,
      detail:Number(event.detail) || 2,
      selection
    };
    pendingDoubleClicks.push(snapshot);
    if (pendingDoubleClicks.length > maxPendingDoubleClicks) pendingDoubleClicks.shift();
    const publishSelectionSnapshot = () => {
      try {
        if (globalThis.document?.documentElement) {
          globalThis.document.documentElement.dataset.blbGuardedSelectionSnapshot = snapshot.selection;
          globalThis.document.documentElement.dataset.blbGuardedSelectionContextSnapshot = snapshot.contextText;
        }
      } catch (_) {}
    };
    publishSelectionSnapshot();
    // Chromium may dispatch dblclick before the new native Range is exposed.
    // Capture it once more after the event task, before a page re-render can
    // clear the selection; the queued snapshot is intentionally mutable.
    if (!snapshot.selection) {
      globalThis.setTimeout?.(() => {
        if (snapshot.selection) return;
        snapshot.selection = String(globalThis.getSelection?.()?.toString?.() || '');
        publishSelectionSnapshot();
      }, 0);
    }
  };
  globalThis.document?.addEventListener?.('dblclick', captureDoubleClick, true);

  const removeCaptureListener = () => {
    globalThis.document?.removeEventListener?.('dblclick', captureDoubleClick, true);
  };

  const replayPendingDoubleClicks = async () => {
    // executeScript resolves after content.js evaluation, not necessarily after
    // its asynchronous initializer installs the real listener. Retain gestures
    // until that listener is ready, including on slower/low-resource devices.
    const readyDeadline = (globalThis.performance?.now?.() ?? 0) + HANDLER_READY_TIMEOUT_MS;
    let handler = globalThis.__blbSuiteDoubleClickBoundV2;
    while (typeof handler !== 'function' &&
           (globalThis.performance?.now?.() ?? readyDeadline) < readyDeadline) {
      await new Promise(resolve => globalThis.setTimeout(resolve, 50));
      handler = globalThis.__blbSuiteDoubleClickBoundV2;
    }
    removeCaptureListener();
    if (typeof handler !== 'function') {
      pendingDoubleClicks.length = 0;
      releaseRequestMarker();
      try {
        globalThis.document.documentElement.dataset.blbGuardedEntryHandlerReady = 'false';
      } catch (_) {}
      globalThis.__blbSuiteGuardedEntryRequestFailedV1 = true;
      return;
    }
    try {
      globalThis.document.documentElement.dataset.blbGuardedEntryHandlerReady = 'true';
    } catch (_) {}
    for (const snapshot of pendingDoubleClicks.splice(0)) {
      const originalTarget = snapshot.target;
      if (!originalTarget) continue;
      let replayTarget = snapshot.replayTarget || originalTarget;
      if (!originalTarget.isConnected) {
        // Social feeds may replace a comment node while the background bridge
        // injects the full feature bundle. Re-resolve the target at the
        // original pointer coordinates, but only replay if the replacement
        // still contains the original target's text.
        const pointTarget = Number.isFinite(snapshot.clientX) && Number.isFinite(snapshot.clientY)
          ? globalThis.document.elementFromPoint(snapshot.clientX, snapshot.clientY)
          : null;
        if (!pointTarget || pointTarget.nodeType !== 1 ||
            pointTarget === document.body || pointTarget === document.documentElement) continue;
        const originalText = String(originalTarget.textContent || '').replace(/\s+/g, ' ').trim();
        const pointText = String(pointTarget.textContent || '').replace(/\s+/g, ' ').trim();
        if (originalText && pointText &&
            !pointText.includes(originalText) && !originalText.includes(pointText)) continue;
        if (!snapshot.replayTarget) replayTarget = pointTarget;
      }
      // A handler may have been replaced during bundle reinitialization.
      const currentHandler = globalThis.__blbSuiteDoubleClickBoundV2;
      if (typeof currentHandler !== 'function') break;
      try {
        currentHandler({
          type:'dblclick',
          target:replayTarget,
          // A cloned context target is authoritative for replay. Do not
          // let the old screen coordinates resolve against the mutated live
          // node and overwrite the original selected token.
          clientX:snapshot.replayTarget ? undefined : snapshot.clientX,
          clientY:snapshot.replayTarget ? undefined : snapshot.clientY,
          detail:snapshot.detail,
          __blbSelectionSnapshot:snapshot.selection
        });
      } catch (_) {}
    }
  };

  // The background independently validates sender URL, top frame, document
  // identity, host permission, master toggle, and feature eligibility.
  globalThis.__blbSuiteGuardedEntryRequestedV1 = true;
  const guardStartedAt = globalThis.performance?.now?.() ?? 0;
  let requestTimeoutId = null;
  try {
    const request = globalThis.chrome?.runtime?.sendMessage?.({
      type: 'blbSuiteGuardedContentEntryRequestV1'
    });
    if (request && typeof request.then === 'function') {
      const boundedRequest = Promise.race([
        Promise.resolve(request),
        new Promise((_, reject) => {
          requestTimeoutId = globalThis.setTimeout(
            () => reject(new Error('Guarded-entry background response timed out')),
            REQUEST_TIMEOUT_MS
          );
        })
      ]);
      boundedRequest.then(response => {
        const root = globalThis.document?.documentElement;
        if (!root) {
          pendingDoubleClicks.length = 0;
          removeCaptureListener();
          releaseRequestMarker();
          return;
        }
        const now = globalThis.performance?.now?.() ?? guardStartedAt;
        root.dataset.blbGuardedBridgeRoundTripMs = (now - guardStartedAt).toFixed(3);
        if (response?.timing) {
          for (const [key, value] of Object.entries(response.timing)) {
            if (Number.isFinite(value)) root.dataset['blbGuarded' + key[0].toUpperCase() + key.slice(1)] = value.toFixed(3);
          }
        }
        if (response?.optionalRedirectInjectionError) {
          root.dataset.blbGuardedOptionalRedirectInjectionError = String(response.optionalRedirectInjectionError);
        }
        if (response?.mainWorldInjectionError) {
          root.dataset.blbGuardedMainWorldInjectionError = String(response.mainWorldInjectionError);
        }
        if (response?.ok === true) void replayPendingDoubleClicks();
        else {
          pendingDoubleClicks.length = 0;
          removeCaptureListener();
          releaseRequestMarker();
          root.dataset.blbGuardedEntryResponseReason = String(response?.reason || 'rejected');
        }
      }).catch(() => {
        pendingDoubleClicks.length = 0;
        removeCaptureListener();
        releaseRequestMarker();
        // Fail closed and permit a later guarded reinjection to retry the bridge.
        globalThis.__blbSuiteGuardedEntryRequestFailedV1 = true;
      }).finally(() => {
        if (requestTimeoutId !== null) globalThis.clearTimeout(requestTimeoutId);
      });
    } else {
      pendingDoubleClicks.length = 0;
      removeCaptureListener();
      releaseRequestMarker();
    }
  } catch (_) {
    pendingDoubleClicks.length = 0;
    removeCaptureListener();
    releaseRequestMarker();
    globalThis.__blbSuiteGuardedEntryRequestFailedV1 = true;
  }
})();
