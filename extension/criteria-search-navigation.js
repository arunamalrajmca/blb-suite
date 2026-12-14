// Owns Suite-managed navigation for BLB Criteria Search result links.
(function (global) {
  function initialize({ BLB_HOSTNAME, isSuiteEnabledNow, isModifiedLinkActivation, openBlbDestinationFromContent }) {
    global.__blbCriteriaSearchNavigationCleanup?.();
    const listenerController = new AbortController();
    global.__blbCriteriaSearchNavigationCleanup = () => listenerController.abort();

    if (
      location.hostname.endsWith(BLB_HOSTNAME) &&
      location.pathname.toLowerCase() === "/search/search.cfm"
    ) {
      let clickIntentGeneration = 0;
      document.addEventListener("click", e => {
        const currentClickIntent = ++clickIntentGeneration;
        if (!isSuiteEnabledNow() || isModifiedLinkActivation(e)) return;
        const sourceDocumentUrl = location.href;

        // Parsing-popup links can open both the linked lexicon and its Strong
        // search. The linked destination remains the fallback if its request
        // fails; a later click or route change invalidates that fallback.
        const popupLink = e.target.closest?.(".parse-popup a[href], a.parse-popup[href]");
        if (popupLink) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const originalUrl = popupLink.href;
          const pending = openBlbDestinationFromContent(originalUrl);

          const lowerHref = originalUrl.toLowerCase();
          const lexiconIndex = lowerHref.indexOf("/lexicon/");
          if (lexiconIndex >= 0) {
            const tail = originalUrl.slice(lexiconIndex + "/lexicon/".length);
            const strong = tail.split(/[?#/]/)[0];
            if (/^[gh]\d+$/i.test(strong)) {
              const criteriaUrl =
                "https://www.blueletterbible.org/search/search.cfm?Criteria=" +
                encodeURIComponent(strong);
              openBlbDestinationFromContent(criteriaUrl);
            }
          }

          if (pending && typeof pending.then === "function") {
            const fallbackToOriginalLink = () => {
              if (currentClickIntent !== clickIntentGeneration ||
                  location.href !== sourceDocumentUrl || !popupLink.isConnected) return;
              try { location.assign(originalUrl); } catch (_) {}
            };
            pending.then(ok => {
              if (ok !== true) fallbackToOriginalLink();
            }).catch(fallbackToOriginalLink);
          }
          return;
        }

        // Criteria Search result verses are Suite-owned new-tab actions.
        const link = e.target.closest?.("a[href]");
        if (!link || link.closest?.(".parse-popup")) return;
        if (!/\/kjv\/[^/]+\/\d+\/\d+(?:\/|$)/i.test(link.href)) return;

        e.preventDefault();
        e.stopImmediatePropagation();
        const originalUrl = link.href;
        const pending = openBlbDestinationFromContent(originalUrl);
        if (pending && typeof pending.then === "function") {
          const fallbackToDestination = () => {
            if (currentClickIntent !== clickIntentGeneration ||
                location.href !== sourceDocumentUrl || !link.isConnected) return;
            try { location.assign(originalUrl); } catch (_) {}
          };
          pending.then(ok => {
            if (ok !== true) fallbackToDestination();
          }).catch(fallbackToDestination);
        }
      }, { capture: true, signal: listenerController.signal });
    }
  }

  global.BLBCriteriaSearchNavigationModule = Object.freeze({ initialize });
})(globalThis);
