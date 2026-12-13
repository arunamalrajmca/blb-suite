// Owns dynamic BLB parsing-popup links and canonical destination opening.
(function (global) {
  function initialize({
    BLB_HOSTNAME,
    BLBShared,
    isSuiteEnabledNow,
    isModifiedLinkActivation,
    openBlbDestinationFromContent
  }) {
    global.__blbParsePopupCleanup?.();
    if (
      !location.hostname.endsWith(BLB_HOSTNAME) ||
      /(?:\/search\/(?:search|preSearch)\.cfm|\/tools\/MultiVerse\.cfm)$/i.test(location.pathname)
    ) return;

    // Keep only links that are still part of a parse popup. Each link owns its
    // listener controller so detached or relocated anchors can be released
    // without leaving an old handler behind if BLB later reinserts them.
    const boundLinks = new Map();
    let parsePopupObserver = null;
    const cleanup = () => {
      parsePopupObserver?.disconnect();
      for (const [link, controller] of boundLinks) {
        controller.abort();
        delete link.dataset.blbSuitePopup;
      }
      boundLinks.clear();
      if (global.__blbParsePopupCleanup === cleanup) {
        delete global.__blbParsePopupCleanup;
      }
    };
    global.__blbParsePopupCleanup = cleanup;
    const releaseParsePopupLink = link => {
      const controller = boundLinks.get(link);
      if (!controller) return;
      controller.abort();
      boundLinks.delete(link);
      delete link.dataset.blbSuitePopup;
    };
    const handleParsePopupLink = link => {
      if (!link || !link.href || !link.closest?.(".parse-popup")) return;
      if (boundLinks.has(link)) return;
      const controller = new AbortController();
      link.dataset.blbSuitePopup = "1";
      boundLinks.set(link, controller);
      link.addEventListener("click", event => {
        if (!isSuiteEnabledNow() || isModifiedLinkActivation(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();

        openBlbDestinationFromContent(link.href);

        const match = link.href.match(/lexicon\/(g|h)\d+/i);
        if (match) {
          const criteriaUrl =
            `${BLBShared.urls.blbSearch}?Criteria=${match[0].split("/").pop()}`;
          openBlbDestinationFromContent(criteriaUrl);
        }
      }, { capture: true, signal: controller.signal });
    };

    const processParsePopups = (root = document) => {
      if (!isSuiteEnabledNow()) return;
      // MutationObserver may report the anchor itself when BLB appends a new
      // link directly into an existing popup. querySelectorAll() excludes the
      // root node, so process matching root anchors explicitly as well.
      if (root.matches?.("a[href]")) handleParsePopupLink(root);
      root.querySelectorAll?.(".parse-popup a[href]").forEach(handleParsePopupLink);
    };
    const releaseRemovedParsePopups = root => {
      const candidates = [];
      if (root.matches?.("a[href]")) candidates.push(root);
      root.querySelectorAll?.("a[href]").forEach(link => candidates.push(link));
      for (const link of candidates) {
        if (!link.isConnected || !link.closest?.(".parse-popup")) {
          releaseParsePopupLink(link);
        }
      }
    };

    parsePopupObserver = new MutationObserver(mutations => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === 1) processParsePopups(node);
        }
        for (const node of mutation.removedNodes) {
          if (node.nodeType === 1) releaseRemovedParsePopups(node);
        }
      }
    });
    parsePopupObserver.observe(document.documentElement, { childList: true, subtree: true });
    processParsePopups();
    return Object.freeze({ cleanup, refresh() { processParsePopups(); } });
  }

  global.BLBParsePopupModule = { initialize };
})(globalThis);
