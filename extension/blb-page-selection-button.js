// Floating Show on BLB page-selection control and its lifecycle.
(function (global) {
  function initialize({ BLBShared, KJV_CORPUS_WORD_INDEX, isNumberedBookSuffixCandidate, getNumberedBookSuffixSearchText, resolveBibleReference, resolveBibleBook, resolveBibleReferenceText, normalizeSelectionText, normalizeDoubleClickToken, getContextualBibleReference, safeRuntimeSendMessage, isSensitiveSiteHostname, isSensitiveSiteUrl, refreshDoubleClickBlb, suiteSettingsReadyPromise, isSuiteEnabledNow, makeBlbMultiVerseButtonDraggable, getPageSelectionSiteKey, getInitialPageSelectionButtonSitesSnapshot }) {
    global.__blbPageSelectionButtonCleanup?.();
    // ---------- Floating page selection button ----------
    // This feature is intentionally dormant unless the user enables "Show on BLB".
    // Alt+B and right-click remain independent entry points.
    const BLB_PAGE_BUTTON_ID = 'blb-suite-page-selection-button';
    let blbPageButtonSelection = '';
    let blbPageButtonContextualReference = null;
    let blbPageButtonDirectUrl = null;
    let blbPageButtonCriteriaSearchText = '';
    let lastSelectionContextualReference = null;
    let lastSelectionContextualText = '';
    let blbPageButtonVisible = false;
    let pageButtonMonitoring = false;
    let pageButtonSettingsRefreshGeneration = 0;
    let pageButtonSelectionFrame = 0;
    let pageButtonValidationToken = 0;
    let pageButtonActionInProgress = false;
    let pageButtonRequestSequence = 0;
    let pageButtonDomObserver = null;
    let pageButtonDomValidationFrame = 0;
    let pageButtonSelectionTimer = 0;
    let pageButtonModuleActive = true;

    function isSingleTokenSelection(value) {
      const normalized = normalizeSelectionText(value).normalize('NFKC');
      return !!normalized && !/\s/.test(normalized) &&
        /^[\p{L}\p{N}][\p{L}\p{N}.'-]*$/u.test(normalized);
    }
    
    function isBlbPageButtonExcludedSite() {
      const host = String(location.hostname || '').toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
      // Exclude only BLB subdomains other than the main hostname. Ordinary external
      // sites must remain eligible when Show on BLB is explicitly enabled.
      return host !== BLBShared.hostnames.blb && host.endsWith('.' + BLBShared.hostnames.blb);
    }
    
    
    function getSelectedPageText() {
      try {
        const selection = window.getSelection?.();
        if (!selection || !selection.rangeCount || selection.isCollapsed) return '';
        const range = selection.getRangeAt(0).cloneRange();
        // Rich-text feeds such as Facebook split a post into many block-level
        // nodes. Reconstruct only the user's selected range and preserve those
        // boundaries so adjacent references do not run together.
        const blockTags = new Set(['ADDRESS','ARTICLE','ASIDE','BLOCKQUOTE','DIV','DL','DT','DD','FIELDSET','FIGCAPTION','FIGURE','FOOTER','FORM','H1','H2','H3','H4','H5','H6','HEADER','LI','MAIN','NAV','OL','P','PRE','SECTION','TABLE','TR','UL']);
        const pieces = [];
        const walk = node => {
          if (node.nodeType === Node.TEXT_NODE) { pieces.push(node.nodeValue || ''); return; }
          if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
          if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') { pieces.push('\n'); return; }
          const isBlock = node.nodeType === Node.ELEMENT_NODE && blockTags.has(node.tagName);
          if (isBlock && pieces.length && !String(pieces[pieces.length - 1]).endsWith('\n')) pieces.push('\n');
          for (const child of node.childNodes) walk(child);
          if (isBlock && pieces.length && !String(pieces[pieces.length - 1]).endsWith('\n')) pieces.push('\n');
        };
        walk(range.cloneContents());
        const reconstructed = pieces.join('')
          .replace(/\u00a0/g, ' ')
          .replace(/[ \t]*\n[ \t]*/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        return normalizeSelectionText(reconstructed || selection.toString());
      } catch (_) {
        return '';
      }
    }
    function isCurrentPageSelectionRange(expectedRange, expectedText) {
      if (!expectedRange) return false;
      try {
        const selection = window.getSelection?.();
        if (!selection || !selection.rangeCount || selection.isCollapsed) return false;
        const current = selection.getRangeAt(0);
        return current.startContainer === expectedRange.startContainer &&
          current.startOffset === expectedRange.startOffset &&
          current.endContainer === expectedRange.endContainer &&
          current.endOffset === expectedRange.endOffset &&
          normalizeSelectionText(getSelectedPageText()) === normalizeSelectionText(expectedText);
      } catch (_) {
        return false;
      }
    }

    function stopBlbPageSelectionDomObserver() {
      // A queued validation belongs to the visibility/selection state that
      // scheduled it. Do not let it run after the observer is stopped and the
      // button is subsequently shown for a different keyboard selection.
      if (pageButtonDomValidationFrame) {
        cancelAnimationFrame(pageButtonDomValidationFrame);
        pageButtonDomValidationFrame = 0;
      }
      if (!pageButtonDomObserver) return;
      pageButtonDomObserver.disconnect();
      pageButtonDomObserver = null;
    }
    
    function syncBlbPageSelectionDomObserver() {
      // Observe only while there is a visible action whose cached selection needs
      // protection. Hidden-button pages should not pay for document-wide mutation
      // notifications.
      if (!pageButtonMonitoring || !blbPageButtonVisible || !document.documentElement) {
        stopBlbPageSelectionDomObserver();
        return;
      }
      if (!pageButtonDomObserver) {
        pageButtonDomObserver = new MutationObserver(() => {
          // Mutation callbacks can run between DOM updates that belong to one
          // selection change. Validate once the browser has settled the frame.
          if (pageButtonDomValidationFrame) return;
          pageButtonDomValidationFrame = requestAnimationFrame(() => {
            pageButtonDomValidationFrame = 0;
            validateBlbPageSelectionAfterDomMutation();
          });
        });
      }
      pageButtonDomObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }
    
    function invalidateBlbPageSelectionButton() {
      blbPageButtonSelection = '';
      blbPageButtonContextualReference = null;
      blbPageButtonDirectUrl = null;
      blbPageButtonCriteriaSearchText = '';
      lastSelectionContextualReference = null;
      lastSelectionContextualText = '';
      blbPageButtonVisible = false;
      stopBlbPageSelectionDomObserver();
      const button = document.getElementById(BLB_PAGE_BUTTON_ID);
      if (button) button.style.setProperty('display', 'none', 'important');
      // Do not expose a stale selection to the context-menu entry.
    }
    
    // A page can replace or rewrite selected DOM without dispatching input,
    // keyboard, or pointer events. If that happens, the native Selection can
    // continue to reference detached nodes and the floating action must be
    // invalidated instead of acting on cached text from the old document content.
    function validateBlbPageSelectionAfterDomMutation() {
      if (!pageButtonMonitoring || !blbPageButtonVisible) return;
      try {
        const selection = window.getSelection?.();
        if (!selection || selection.rangeCount === 0) {
          invalidateBlbPageSelectionButton();
          return;
        }
        const range = selection.getRangeAt(0);
        const currentText = normalizeSelectionText(selection.toString());
        const cachedText = normalizeSelectionText(blbPageButtonSelection);
        if (!range.startContainer?.isConnected || !range.endContainer?.isConnected ||
            !currentText || currentText !== cachedText) {
          invalidateBlbPageSelectionButton();
        }
      } catch (_) {
        invalidateBlbPageSelectionButton();
      }
    }
    
    function setBlbPageButtonVisible(visible) {
      blbPageButtonVisible = !!visible;
      const button = document.getElementById(BLB_PAGE_BUTTON_ID);
      if (button) button.style.setProperty('display', blbPageButtonVisible ? 'block' : 'none', 'important');
      syncBlbPageSelectionDomObserver();
      // Keep the right-click Show on BLB item synchronized with the exact same
      // live eligibility state. The background handler also receives tab context
      // through sender.tab, so no separate classifier is needed here.
    }
    
    function removeBlbPageSelectionButton() {
      setBlbPageButtonVisible(false);
      const button = document.getElementById(BLB_PAGE_BUTTON_ID);
      button?.__blbDragCleanup?.();
      button?.__blbDragVisibilityObserver?.disconnect();
      document.getElementById(BLB_PAGE_BUTTON_ID + '-reset-position')?.remove();
      button?.remove();
      blbPageButtonSelection = '';
    }
    
    function addBlbPageSelectionButton({replaceExisting = false} = {}) {
      const existingButton = document.getElementById(BLB_PAGE_BUTTON_ID);
      if (existingButton) {
        if (!replaceExisting) return;
        // An extension reload invalidates the old content-script context but
        // can leave its DOM button behind. That button still owns the old
        // click listener, so replace it when the current bundle initializes.
        existingButton.__blbDragCleanup?.();
        existingButton.__blbDragVisibilityObserver?.disconnect();
        existingButton.remove();
        document.getElementById(BLB_PAGE_BUTTON_ID + '-reset-position')?.remove();
      }
      if (isBlbPageButtonExcludedSite()) return;
      // document.documentElement is available at document_start; do not require
      // document.body, because many sites create it later.
      const mount = document.documentElement || document.body;
      if (!mount) return;
    
      const button = document.createElement('button');
      button.id = BLB_PAGE_BUTTON_ID;
      button.type = 'button';
      button.textContent = 'Show on BLB';
      button.title = 'Open the selected Bible text or references in BLB (Alt+B)';
      button.setAttribute('aria-label', 'Show on BLB');
      const isWebsterPage = location.hostname.toLowerCase() === 'webstersdictionary1828.com';
      const buttonBottom = isWebsterPage ? 'bottom:68px' : 'bottom:20px';
      button.style.cssText = [
        'position:fixed !important','right:20px',buttonBottom,'z-index:2147483647 !important','max-width:calc(100vw - 40px) !important',
        'display:none','padding:9px 13px','border-radius:7px',
        'background:#292a2d','color:#f1f3f4','border:1px solid #505257','font:600 13px Arial,sans-serif',
        'line-height:1.2','cursor:pointer','box-shadow:0 2px 8px rgba(0,0,0,.42),inset 0 1px 0 rgba(255,255,255,.08)',
        'transition:transform .12s ease,box-shadow .12s ease,background .12s ease',
        'user-select:none'
      ].join(';');
    
      button.addEventListener('mouseenter', () => { button.style.background='#303136'; button.style.transform='translateY(-1px)'; button.style.boxShadow='0 4px 12px rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.1)'; });
      button.addEventListener('mouseleave', () => { button.style.background='#292a2d'; button.style.transform='translateY(0)'; button.style.boxShadow='0 2px 8px rgba(0,0,0,.42),inset 0 1px 0 rgba(255,255,255,.08)'; });
      button.addEventListener('mousedown', () => { button.style.transform='translateY(1px)'; button.style.boxShadow='0 1px 3px rgba(0,0,0,.38),inset 0 1px 2px rgba(0,0,0,.22)'; });
      button.addEventListener('mouseup', () => { button.style.transform='translateY(-1px)'; button.style.boxShadow='0 4px 12px rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.1)'; });
    
      button.addEventListener('mousedown', e => {
        // Preserve the page selection while the floating control is clicked.
        // The document-level selection handlers must not treat this as a new
        // selection gesture.
        e.preventDefault();
        e.stopPropagation();
        pageButtonActionInProgress = true;
      });
      button.addEventListener('click', async e => {
        e.preventDefault();
        e.stopPropagation();
        const text = blbPageButtonSelection || getSelectedPageText();
        if (!text || !isSuiteEnabledNow()) {
          pageButtonActionInProgress = false;
          return;
        }
        // Re-resolve at the moment of invocation, not only when the floating
        // button became visible. This makes the action itself use the shared
        // Double-Click positional entry point and avoids stale cached context.
        const isSingleToken = isSingleTokenSelection(text);
        // Positional context is tied to the live DOM Range. Re-resolve it at
        // click time whenever the action depends on adjacent page text; a DOM
        // mutation can leave the selected token intact while invalidating the
        // cached reference beside it. Exact full-reference selections remain
        // self-contained and can safely use their parsed direct URL.
        const needsFreshContext = isSingleToken ||
          (!!blbPageButtonContextualReference && !blbPageButtonDirectUrl);
        const actionContext = needsFreshContext ? getContextualBibleReference(text) : null;
        const actionContextualReference = needsFreshContext
          ? (actionContext?.url ? actionContext : null)
          : blbPageButtonContextualReference;
        const actionCriteriaSearchText = actionContextualReference
          ? ''
          : (getNumberedBookSuffixSearchText?.(text) ||
            (!isSingleToken ? blbPageButtonCriteriaSearchText : ''));
        const actionSelection = window.getSelection?.();
        const actionSelectionRange = actionSelection?.rangeCount
          ? actionSelection.getRangeAt(0).cloneRange()
          : null;
        const requestId = `show-on-blb-${Date.now()}-${++pageButtonRequestSequence}`;
        const message = {
          type:'blbSuiteOpenSelectionText',
          requestId,
          text,
          contextualReference: actionContextualReference || null,
          ...(actionCriteriaSearchText ? {criteriaSearchText:actionCriteriaSearchText} : {}),
          directUrl: blbPageButtonDirectUrl || null,
          // A single-token floating-button action should follow the same fast path
          // as double-click: do not re-scan page context after the selection has
          // already been accepted as a word. Multi-word selections still resolve
          // adjacent references through the normal background path.
          // The shared positional resolver was consulted for every one-token
          // action, even when it found no reference. Do not run a second,
          // competing interpretation in the background worker.
          contextualReferenceResolved: isSingleToken || !!actionContextualReference,
          tabBehavior:{activeIfNew:true,activateExisting:true}
        };
        pageButtonActionInProgress = true;
        const actionValidationToken = pageButtonValidationToken;
        const isActionCurrent = () => pageButtonModuleActive &&
          pageButtonMonitoring &&
          actionValidationToken === pageButtonValidationToken &&
          button.isConnected &&
          isSuiteEnabledNow();
        try {
          // Wait for the background result. Clearing the selection before the
          // destination is opened made a transient worker/injection failure
          // indistinguishable from a successful action and left no retry path.
          const response = await safeRuntimeSendMessage(message, error => {
            console.error('KJV Scripture Tools Show on BLB message failed: ' + JSON.stringify({
              requestId, selectedTextLength:text.length, error:String(error)
            }));
          });
          // A pending request belongs to the button instance and monitoring
          // generation that initiated it. Do not let a retired action clear a
          // newer selection after OFF, reinjection, or per-site deactivation.
          if (!isActionCurrent()) return;
          if (response?.reason === 'extension-context-invalidated') {
            // This DOM button belongs to a content script invalidated by an
            // extension reload. The current page must be refreshed before its
            // extension messaging connection can work again.
            button.textContent = 'Refresh page to reconnect';
            button.title = 'KJV Scripture Tools was reloaded. Refresh this page to reconnect Show on BLB.';
            button.setAttribute('aria-label', 'Refresh this page to reconnect KJV Scripture Tools');
            button.disabled = true;
            button.style.cursor = 'not-allowed';
          } else if (response?.ok === true) {
            // The user may begin selecting another passage while the background
            // action is still opening its destination. Clear only the exact
            // Range that initiated this action; never erase a newer selection.
            if (isCurrentPageSelectionRange(actionSelectionRange, text)) {
              clearBlbPageSelectionAfterAction();
            }
          } else {
            const diagnostic = {
              requestId, selectedTextLength:text.length, response:response || null
            };
            if (response?.reason === 'host-permission-revoked') {
              // A revoked optional host grant is an expected policy denial,
              // not a runtime failure. Keep it visible for troubleshooting
              // without polluting the console error stream.
              console.info('KJV Scripture Tools Show on BLB was blocked because host permission is revoked: ' + JSON.stringify(diagnostic));
            } else {
              console.error('KJV Scripture Tools Show on BLB action was not completed: ' + JSON.stringify(diagnostic));
            }
            // Keep the selection and control available for a retry, but only
            // while the same live selection is still present in the document.
            if (normalizeSelectionText(getSelectedPageText()) === normalizeSelectionText(text)) {
              setBlbPageButtonVisible(true);
            }
          }
        } catch (error) {
          if (!isActionCurrent()) return;
          console.error('KJV Scripture Tools Show on BLB action failed:', {
            requestId, selectedTextLength:text.length, error:String(error)
          });
          if (normalizeSelectionText(getSelectedPageText()) === normalizeSelectionText(text)) {
            setBlbPageButtonVisible(true);
          }
        } finally {
          pageButtonActionInProgress = false;
        }
      });
    
      mount.appendChild(button);
      makeBlbMultiVerseButtonDraggable(button, {
        positionKey: 'blbSuiteShowOnBLBButtonPosition',
        defaultRight: 20,
        defaultBottom: isWebsterPage ? 68 : 20
      });
    }
    
    async function updateBlbPageSelectionButtonFromSelection() {
      if (!pageButtonMonitoring || isBlbPageButtonExcludedSite() || isSensitiveSiteUrl(location.href)) return;
      let button = document.getElementById(BLB_PAGE_BUTTON_ID);
      if (!button) {
        addBlbPageSelectionButton();
        button = document.getElementById(BLB_PAGE_BUTTON_ID);
      }
      if (!button) return;
    
      const text = getSelectedPageText();
      blbPageButtonSelection = text;
      blbPageButtonContextualReference = null;
      blbPageButtonDirectUrl = null;
      blbPageButtonCriteriaSearchText = '';
      // A same-text selection elsewhere on the page must not inherit the
      // previous occurrence's positional result.
      lastSelectionContextualReference = null;
      lastSelectionContextualText = '';
      setBlbPageButtonVisible(false);
      if (!text || !isSuiteEnabledNow()) return;

      // Resolve every one-token selection through the same live-Range
      // interpretation as Double-Click before applying button-specific
      // vocabulary filtering or any text-only reference parsing.
      const isSingleToken = isSingleTokenSelection(text);
      if (isSingleToken) {
        const doubleClickEquivalent = getContextualBibleReference(text);
        if (doubleClickEquivalent?.url) {
          blbPageButtonContextualReference = doubleClickEquivalent;
          lastSelectionContextualReference = doubleClickEquivalent;
          lastSelectionContextualText = text;
        } else if (isNumberedBookSuffixCandidate?.(text)) {
          blbPageButtonCriteriaSearchText = getNumberedBookSuffixSearchText?.(text) || '';
        }
      }

      // Match the Double-Click BLB fast-reject rule for single-word selections.
      // Hide the floating button for non-ASCII tokens and English words absent
      // from the local KJV vocabulary, while allowing KJV words and book names.
      if (!/\s/.test(text) && /[^\x00-\x7F]/.test(text)) {
        blbPageButtonSelection = '';
        return;
      }
      if (/^[A-Za-z][A-Za-z'’\\-]*$/.test(text)) {
        const token = normalizeDoubleClickToken(text).replace(/’/g, "'");
        const isKjvWord = typeof KJV_CORPUS_WORD_INDEX !== 'undefined'
          && KJV_CORPUS_WORD_INDEX.has(token);
        const isBookName = !!resolveBibleBook(text);
        // Verse cues and numbered-book suffix aliases can be meaningful only
        // with their adjacent DOM context (for example, "II Th 2:1" with only
        // "Th" selected). Resolve that narrow positional case before applying
        // the single-word fast reject; ordinary unknown words remain rejected.
        const isVerseCue = /^(?:verse|verses|v|vs)$/i.test(text);
        if (!isKjvWord && !isBookName && !isVerseCue &&
            !blbPageButtonContextualReference && !blbPageButtonCriteriaSearchText) {
          // A numbered-book suffix is only actionable when the exact live
          // selection has a valid adjacent ordinal. Merely matching an alias
          // (for example, a standalone "Th") is not enough to expose the button.
          blbPageButtonSelection = '';
          return;
        }
      }
    
      if (text) {
        // Keep the text-only parser for complete nonnumeric reference text.
        // Bare numbers are positional and have already been checked only by the
        // shared live-Range resolver above; never infer a default book from them.
        const directRefs = /^\d+$/.test(normalizeSelectionText(text))
          ? []
          : resolveBibleReferenceText(normalizeSelectionText(text));
        if (!blbPageButtonContextualReference && directRefs.length === 1) {
          const direct = directRefs[0];
          const selectedNormalized = normalizeSelectionText(text).replace(/\s+/g, ' ').trim();
          const referenceNormalized = normalizeSelectionText(direct.text || '').replace(/\s+/g, ' ').trim();
          if (selectedNormalized && referenceNormalized === selectedNormalized && direct.url) {
            const contextual = {
              book: direct.book,
              chapter: direct.chapter,
              from: direct.from,
              to: direct.to,
              url: direct.url
            };
            blbPageButtonContextualReference = contextual;
            blbPageButtonDirectUrl = direct.url;
            lastSelectionContextualReference = contextual;
            lastSelectionContextualText = text;
          }
        }
        if (!blbPageButtonContextualReference && /^(?:v|vs|verse|verses)$/i.test(normalizeDoubleClickToken(text))) {
          // Resolve verse-cue context while the native selection still exists.
          // The button click clears that selection immediately after dispatching
          // its background message, so deferring this lookup until the message
          // handler runs loses the DOM range and opens no passage.
          try {
            const selection = window.getSelection?.();
            if (selection?.rangeCount && !selection.isCollapsed
                && typeof window.__blbSuiteResolveVerseCueContext === 'function') {
              const contextual = window.__blbSuiteResolveVerseCueContext(text);
              if (contextual?.url) {
                blbPageButtonContextualReference = contextual;
                lastSelectionContextualReference = contextual;
                lastSelectionContextualText = text;
              }
            }
          } catch (_) {}
        }
        if (!blbPageButtonContextualReference) {
          let contextual = null;

          // Multiword selections retain the contextual fallback. One-token
          // selections were already checked by the shared Double-Click resolver
          // above and must not enter a second interpretation path.
          if (!isSingleToken) contextual = getContextualBibleReference(text);

          // Numeric selections never fall through to the background text-only
          // parser. A bare number with no exact contextual result is rejected.
          if (contextual?.url) {
            blbPageButtonContextualReference = contextual;
            lastSelectionContextualReference = contextual;
            lastSelectionContextualText = text;
          } else if (/^\d+$/.test(normalizeSelectionText(text))) {
            // Never pass an unresolved bare number to the background parser:
            // it can be mistaken for Genesis 1:9 or another default-book ref.
            blbPageButtonSelection = '';
            return;
          }
        }
      }
      // Show the floating control for accepted selections, including multiword
      // text and partial references that need the shared background resolver.
      setBlbPageButtonVisible(true);
    }
    
    function scheduleFinalBlbPageSelectionButtonUpdate() {
      if (!pageButtonMonitoring) return;
      if (pageButtonSelectionTimer) clearTimeout(pageButtonSelectionTimer);
      if (pageButtonSelectionFrame) cancelAnimationFrame(pageButtonSelectionFrame);
      // Let the browser finish applying the selection boundary update before we
      // read document.getSelection(). This avoids validating a stale range.
      pageButtonSelectionTimer = setTimeout(() => {
        pageButtonSelectionTimer = 0;
        if (!pageButtonModuleActive || !pageButtonMonitoring) return;
        pageButtonSelectionFrame = requestAnimationFrame(() => {
          pageButtonSelectionFrame = 0;
          updateBlbPageSelectionButtonFromSelection().catch(()=>{});
        });
      }, 0);
    }
    
    function handleBlbPageSelectionMouseDown(event) {
      if (!pageButtonMonitoring || pageButtonActionInProgress) return;
      if (event?.target instanceof Element && event.target.closest(`#${BLB_PAGE_BUTTON_ID}, #${BLB_PAGE_BUTTON_ID}-reset-position`)) return;
      // Preserve an existing selection for the native right-click menu.
      if (event?.button === 2) return;
      invalidateBlbPageSelectionButton();
    }
    
    function handleBlbPageSelectionKeyDown() {
      if (!pageButtonMonitoring) return;
      invalidateBlbPageSelectionButton();
    }
    
    function handleBlbPageSelectionMouseUp() {
      if (!pageButtonMonitoring) return;
      scheduleFinalBlbPageSelectionButtonUpdate();
    }
    
    function handleBlbPageSelectionKeyUp() {
      if (!pageButtonMonitoring) return;
      scheduleFinalBlbPageSelectionButtonUpdate();
    }
    
    const PAGE_BUTTON_HANDLERS_GUARD = '__blbSuitePageButtonHandlersV2';
    function enableBlbPageButtonMonitoring() {
      if (pageButtonMonitoring || isBlbPageButtonExcludedSite() || isSensitiveSiteUrl(location.href) || !isSuiteEnabledNow()) return;
      try {
        const previous = window[PAGE_BUTTON_HANDLERS_GUARD];
        if (previous && typeof previous === 'object') {
          for (const [eventName, handler] of Object.entries(previous)) {
            if (typeof handler === 'function') document.removeEventListener(eventName, handler, true);
          }
        }
        window[PAGE_BUTTON_HANDLERS_GUARD] = {
          mousedown: handleBlbPageSelectionMouseDown,
          keydown: handleBlbPageSelectionKeyDown,
          mouseup: handleBlbPageSelectionMouseUp,
          keyup: handleBlbPageSelectionKeyUp
        };
      } catch (_) {}
      pageButtonMonitoring = true;
      // The observer is armed by setBlbPageButtonVisible(true), not for the
      // entire time this feature is enabled.
      syncBlbPageSelectionDomObserver();
      document.addEventListener('mousedown', handleBlbPageSelectionMouseDown, true);
      document.addEventListener('keydown', handleBlbPageSelectionKeyDown, true);
      document.addEventListener('mouseup', handleBlbPageSelectionMouseUp, true);
      document.addEventListener('keyup', handleBlbPageSelectionKeyUp, true);
      // Keep the native right-click item synchronized without creating the
      // floating control on every enabled page. The control is created lazily
      // when a live selection needs it, avoiding hidden DOM, drag handlers, and
      // visibility observers during ordinary page startup.
      safeRuntimeSendMessage({type:'blbSuiteSyncSelectionContextMenu'});
      // A selection can be made before asynchronous site settings finish loading,
      // while the page-button listeners are not attached yet. Reconcile only an
      // actual live selection after monitoring starts; an empty startup selection
      // must not construct the floating control.
      const liveSelection = window.getSelection?.();
      if (liveSelection?.rangeCount && !liveSelection.isCollapsed) {
        scheduleFinalBlbPageSelectionButtonUpdate();
      }
    }
    
    function disableBlbPageButtonMonitoring() {
      pageButtonValidationToken++;
      stopBlbPageSelectionDomObserver();
      if (pageButtonSelectionFrame) {
        cancelAnimationFrame(pageButtonSelectionFrame);
        pageButtonSelectionFrame = 0;
      }
      if (pageButtonMonitoring) {
        document.removeEventListener('mousedown', handleBlbPageSelectionMouseDown, true);
        document.removeEventListener('keydown', handleBlbPageSelectionKeyDown, true);
        document.removeEventListener('mouseup', handleBlbPageSelectionMouseUp, true);
        document.removeEventListener('keyup', handleBlbPageSelectionKeyUp, true);
        pageButtonMonitoring = false;
      }
      // The shared guard is only needed while these handlers are installed.
      // Retire our own references on OFF/cleanup, but never erase a replacement
      // module's guard if reinjection has already installed newer handlers.
      const registeredHandlers = window[PAGE_BUTTON_HANDLERS_GUARD];
      if (registeredHandlers &&
          registeredHandlers.mousedown === handleBlbPageSelectionMouseDown &&
          registeredHandlers.keydown === handleBlbPageSelectionKeyDown &&
          registeredHandlers.mouseup === handleBlbPageSelectionMouseUp &&
          registeredHandlers.keyup === handleBlbPageSelectionKeyUp) {
        try { delete window[PAGE_BUTTON_HANDLERS_GUARD]; }
        catch (_) { window[PAGE_BUTTON_HANDLERS_GUARD] = undefined; }
      }
      removeBlbPageSelectionButton();
    }
    
    function clearBlbPageSelectionAfterAction() {
      const measureStage = window.__blbSuiteEnableSelectionStageTiming === true;
      const clearStartedAt = measureStage ? performance.now() : null;
      // Hide synchronously before clearing the native selection; otherwise the
      // selectionchange observer can briefly re-show the floating button.
      setBlbPageButtonVisible(false);
      blbPageButtonSelection = '';
      blbPageButtonContextualReference = null;
      blbPageButtonDirectUrl = null;
      blbPageButtonCriteriaSearchText = '';
      lastSelectionContextualReference = null;
      lastSelectionContextualText = '';
      try { window.getSelection?.()?.removeAllRanges(); } catch (_) {}
      if (measureStage && typeof recordBlbSelectionStage === 'function') recordBlbSelectionStage('selection-clear-local', clearStartedAt);
    }
    
    const pageButtonRuntimeMessageHandler = (message, sender, sendResponse) => {
      if (message?.type === 'blbSuiteClearPageSelection') {
        clearBlbPageSelectionAfterAction();
        sendResponse({ok:true});
        return;
      }
      if (message?.type === 'blbSuiteRefreshSiteFeatures') {
        Promise.all([
          refreshBlbPageSelectionButton().catch(()=>{}),
          refreshDoubleClickBlb().catch(()=>{})
        ]).then(() => sendResponse({ok:true})).catch(() => sendResponse({ok:false}));
        return true;
      }
      if (message?.type === 'blbSuiteResolveContextualSelection') {
        try {
          const selected = String(message.selectionText || '').trim();
          const cached = lastSelectionContextualText === selected ? lastSelectionContextualReference : null;
          let verseCueReference = null;
          // Show on BLB, Alt+B, and right-click receive only the selected cue
          // word. Reuse the same narrowly scoped article/post resolver that
          // Double-Click uses to associate that cue with its following verse
          // number and nearest preceding explicit book/chapter reference.
          if (!cached && /^(?:v|vs|verse|verses)$/i.test(normalizeDoubleClickToken(selected))) {
            const selection = window.getSelection?.();
            if (selection?.rangeCount && !selection.isCollapsed) {
              let target = selection.getRangeAt(0).commonAncestorContainer;
              if (target?.nodeType === Node.TEXT_NODE) target = target.parentElement;
              if (target instanceof Element) {
                verseCueReference = typeof window.__blbSuiteResolveVerseCueContext === 'function'
                  ? window.__blbSuiteResolveVerseCueContext(selected)
                  : null;
              }
            }
          }
          // Every one-token selection action must enter the same positional
          // resolver, even when a previous selection-change pass populated a
          // cache. Cached context remains a fallback, never a bypass.
          const isSingleToken = isSingleTokenSelection(selected);
          const positional = isSingleToken ? getContextualBibleReference(selected) : null;
          const resolved = isSingleToken
            ? (positional || verseCueReference)
            : (cached || verseCueReference || getContextualBibleReference(selected));
          sendResponse(resolved ? {ok:true, reference:resolved} : {ok:true, reference:null});
        } catch (_) { sendResponse({ok:true, reference:null}); }
        return true;
      }
      if (message?.type === 'blbSuiteGetPageSelectionVisibility') {
        sendResponse({visible: !!(isSuiteEnabledNow() && pageButtonMonitoring && blbPageButtonVisible)});
        return;
      }
      if (message?.type === 'blbSuiteGetActiveSelectionText') {
        try {
          const selection = window.getSelection?.();
          sendResponse({ok:true, text:getSelectedPageText() || (selection ? normalizeSelectionText(selection.toString()) : '')});
        } catch (_) {
          sendResponse({ok:true, text:window.getSelection ? window.getSelection().toString() : ''});
        }
        return;
      }
    };
    chrome.runtime.onMessage.addListener(pageButtonRuntimeMessageHandler);

    async function refreshBlbPageSelectionButton(initialSitesSnapshot) {
      if (!pageButtonModuleActive) return;
      const generation = ++pageButtonSettingsRefreshGeneration;
      try {
        if (isBlbPageButtonExcludedSite() || isSensitiveSiteUrl(location.href)) {
          disableBlbPageButtonMonitoring();
          return;
        }
        const siteKey = getPageSelectionSiteKey();
        const sitesSnapshot = initialSitesSnapshot === undefined
          ? (await chrome.storage.local.get({pageSelectionButtonSites:{}})).pageSelectionButtonSites
          : initialSitesSnapshot;
        if (!pageButtonModuleActive || generation !== pageButtonSettingsRefreshGeneration) return;
        const sites = sitesSnapshot && typeof sitesSnapshot === 'object' ? sitesSnapshot : {};
        const hasExplicitPreference = Object.prototype.hasOwnProperty.call(sites, siteKey);
        // Show on BLB is OFF by default; only an explicit per-site choice enables it.
        const shouldEnable = hasExplicitPreference && sites[siteKey] === true;
        if (!pageButtonModuleActive || generation !== pageButtonSettingsRefreshGeneration) return;
        if (!isSuiteEnabledNow() || !shouldEnable) {
          // Keep the native context-menu item synchronized when monitoring is
          // disabled. The enabled path performs this sync in
          // enableBlbPageButtonMonitoring(), so sending it here would duplicate
          // the same runtime message on every enabled-site refresh.
          await safeRuntimeSendMessage({type:'blbSuiteSyncSelectionContextMenu'});
          if (!pageButtonModuleActive || generation !== pageButtonSettingsRefreshGeneration) return;
          disableBlbPageButtonMonitoring();
          return;
        }
        enableBlbPageButtonMonitoring();
      } catch (_) {
        if (!pageButtonModuleActive || generation !== pageButtonSettingsRefreshGeneration) return;
        // Fail closed if site-feature settings or defaults cannot be read.
        disableBlbPageButtonMonitoring();
        try { await safeRuntimeSendMessage({type:'blbSuiteSyncSelectionContextMenu'}); } catch (_) {}
      }
    }
    
    const cleanup = () => {
      if (!pageButtonModuleActive) return;
      pageButtonModuleActive = false;
      pageButtonSettingsRefreshGeneration++;
      pageButtonValidationToken++;
      if (pageButtonSelectionTimer) {
        clearTimeout(pageButtonSelectionTimer);
        pageButtonSelectionTimer = 0;
      }
      if (pageButtonSelectionFrame) {
        cancelAnimationFrame(pageButtonSelectionFrame);
        pageButtonSelectionFrame = 0;
      }
      stopBlbPageSelectionDomObserver();
      disableBlbPageButtonMonitoring();
      chrome.runtime.onMessage.removeListener(pageButtonRuntimeMessageHandler);
      if (global.__blbPageSelectionButtonCleanup === cleanup) {
        delete global.__blbPageSelectionButtonCleanup;
      }
    };
    global.__blbPageSelectionButtonCleanup = cleanup;

    if (!isBlbPageButtonExcludedSite() && !isSensitiveSiteUrl(location.href)) {
      suiteSettingsReadyPromise.then(() => {
        // A settings event or another refresh may have superseded startup while
        // the combined settings read was pending. Do not launch a second read.
        if (pageButtonModuleActive && pageButtonSettingsRefreshGeneration === 0) {
          const initialSitesSnapshot = typeof getInitialPageSelectionButtonSitesSnapshot === 'function'
            ? getInitialPageSelectionButtonSitesSnapshot() : undefined;
          refreshBlbPageSelectionButton(initialSitesSnapshot).catch(()=>{});
        }
      }).catch(()=>{});
    }
    
    
    
    return {
      refresh: refreshBlbPageSelectionButton,
      disable: disableBlbPageButtonMonitoring
    };
  }
  global.BLBPageSelectionButtonModule = { initialize };
})(globalThis);
