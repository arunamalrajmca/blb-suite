// Owns BLB verse-link target behavior and ordinary nowrap-link navigation.
(function (global) {
  function initialize({
    BLB_HOSTNAME,
    isSuiteEnabledNow,
    isModifiedLinkActivation,
    openBlbDestinationFromContent,
    suiteSettingsReadyPromise
  }) {
    global.__blbVerseLinkNavigationCleanup?.();
    if (
      !location.hostname.endsWith(BLB_HOSTNAME) ||
      /(?:\/search\/(?:search|preSearch)\.cfm|\/tools\/MultiVerse\.cfm)$/i.test(location.pathname)
    ) return;

    const listenerController = new AbortController();
    const managedTargets = new Map();
    let observer = null, processScheduled = false, scheduledFrame = 0, active = true;
    let clickIntentGeneration = 0;
    let settingsReady = false;
    const pendingRoots = [];

    // Restore only target values this module changed. Preserve a site's
    // original target and leave later site-owned changes untouched.
    const restoreManagedTarget = link => {
      if (!managedTargets.has(link)) return;
      const originalTarget = managedTargets.get(link);
      if (link.getAttribute("target") === "_blank") {
        if (originalTarget === null) link.removeAttribute("target");
        else link.setAttribute("target", originalTarget);
      }
      managedTargets.delete(link);
    };
    const restoreManagedTargets = () => {
      for (const link of [...managedTargets.keys()]) restoreManagedTarget(link);
    };
    const releaseRemovedVerseLinks = root => {
      const links = [];
      if (root.matches?.("a[href]")) links.push(root);
      root.querySelectorAll?.("a[href]").forEach(link => links.push(link));
      for (const link of links) {
        if (
          !link.isConnected ||
          !link.closest('div[id^="bVerse_"]') ||
          link.closest(".parse-popup")
        ) restoreManagedTarget(link);
      }
    };

    const cleanup = () => {
      if (!active) return;
      active = false;
      clickIntentGeneration++;
      observer?.disconnect();
      listenerController.abort();
      if (scheduledFrame) cancelAnimationFrame(scheduledFrame);
      scheduledFrame = 0;
      processScheduled = false;
      pendingRoots.length = 0;
      restoreManagedTargets();
      if (global.__blbVerseLinkNavigationCleanup === cleanup) {
        delete global.__blbVerseLinkNavigationCleanup;
      }
    };
    global.__blbVerseLinkNavigationCleanup = cleanup;

    function manageVerseLink(link) {
      if (!link?.matches?.("a") || !link.href || link.closest(".parse-popup") ||
          !link.closest('div[id^="bVerse_"]')) return;
      if (!managedTargets.has(link)) {
        managedTargets.set(link, link.getAttribute("target"));
      }
      link.target = "_blank";
    }

    function modifyLinks(container) {
      if (container.matches?.("a")) manageVerseLink(container);
      container.querySelectorAll("a").forEach(manageVerseLink);
    }

    const process = (root = document) => {
      if (!active) return;
      if (!isSuiteEnabledNow()) {
        restoreManagedTargets();
        return;
      }
      if (root.matches?.('div[id^="bVerse_"], .parse-popup')) modifyLinks(root);
      // A mutation may add an anchor (or a subtree) inside an existing verse
      // container. Process that owning container too; searching only below the
      // added node misses its bVerse ancestor.
      const owningContainer = root.closest?.('div[id^="bVerse_"], .parse-popup');
      if (owningContainer && owningContainer !== root) modifyLinks(owningContainer);
      root.querySelectorAll?.('div[id^="bVerse_"], .parse-popup').forEach(modifyLinks);
    };

    const scheduleProcess = (root = null) => {
      if (!active) return;
      if (!isSuiteEnabledNow()) {
        restoreManagedTargets();
        pendingRoots.length = 0;
        if (scheduledFrame) cancelAnimationFrame(scheduledFrame);
        scheduledFrame = 0;
        processScheduled = false;
        return;
      }
      if (root) pendingRoots.push(root);
      if (processScheduled) return;
      processScheduled = true;
      scheduledFrame = requestAnimationFrame(() => {
        scheduledFrame = 0;
        processScheduled = false;
        if (!active) return;
        if (!isSuiteEnabledNow()) {
          restoreManagedTargets();
          pendingRoots.length = 0;
          return;
        }
        if (!pendingRoots.length) { process(); return; }
        const roots = pendingRoots.splice(0, pendingRoots.length);
        const seen = new Set();
        for (const root of roots) {
          if (!root || seen.has(root) || !root.isConnected) continue;
          seen.add(root);
          process(root);
        }
      });
    };

    observer = new MutationObserver(mutations => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === 1) scheduleProcess(node);
        }
        for (const node of mutation.removedNodes) {
          if (node.nodeType === 1) releaseRemovedVerseLinks(node);
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener("click", event => {
      const currentClickIntent = ++clickIntentGeneration;
      // Preserve the synchronous new-tab target for verse links inserted and
      // clicked before the MutationObserver's next animation frame.
      const clickedLink = event.target.closest?.("a");
      if (isSuiteEnabledNow() && clickedLink) manageVerseLink(clickedLink);
      if (isModifiedLinkActivation(event)) return;

      // On a newly opened BLB tab, the content bundle can install its listeners
      // before the initial storage read has resolved. A verse link clicked in
      // that interval would otherwise follow its native same-tab behavior.
      // Defer only bVerse links until the authoritative setting is known; the
      // background destination manager can then open the new tab without relying
      // on a delayed window.open gesture. If Master is OFF, retain native
      // same-tab navigation.
      const isVerseContainerLink = clickedLink &&
        clickedLink.closest('div[id^="bVerse_"]') &&
        !clickedLink.closest(".parse-popup");
      if (!settingsReady && isVerseContainerLink && !isSuiteEnabledNow()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const sourceDocumentUrl = location.href;
        const targetUrl = clickedLink.href;
        Promise.resolve(suiteSettingsReadyPromise).catch(() => {}).then(() => {
          if (location.href !== sourceDocumentUrl || !clickedLink.isConnected) return;
          if (!active || !isSuiteEnabledNow()) {
            try { location.assign(targetUrl); } catch (_) {}
            return;
          }
          let pending;
          try { pending = openBlbDestinationFromContent(targetUrl); }
          catch (_) { try { location.assign(targetUrl); } catch (_) {} return; }
          if (pending && typeof pending.then === "function") {
            pending.then(ok => {
              if (ok !== true && location.href === sourceDocumentUrl && clickedLink.isConnected) {
                try { location.assign(targetUrl); } catch (_) {}
              }
            }).catch(() => {
              if (location.href === sourceDocumentUrl && clickedLink.isConnected) {
                try { location.assign(targetUrl); } catch (_) {}
              }
            });
          } else if (pending !== true) {
            try { location.assign(targetUrl); } catch (_) {}
          }
        });
        return;
      }

      if (!isSuiteEnabledNow() || isModifiedLinkActivation(event)) return;
      const link = event.target.closest?.("a.nowrap");
      if (!link) return;
      // Criteria Search owns ordinary KJV verse links on its results page.
      if (
        location.pathname.toLowerCase() === "/search/search.cfm" &&
        /\/kjv\/[^/]+\/\d+\/\d+(?:\/|$)/i.test(link.href)
      ) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const sourceDocumentUrl = location.href;
      const targetUrl = link.href;
      const pending = openBlbDestinationFromContent(targetUrl);
      if (pending && typeof pending.then === "function") {
        const fallbackToDestination = () => {
          if (!active || currentClickIntent !== clickIntentGeneration ||
              location.href !== sourceDocumentUrl || !link.isConnected) return;
          try { location.assign(targetUrl); } catch (_) {}
        };
        pending.then(ok => {
          if (ok !== true) fallbackToDestination();
        }).catch(fallbackToDestination);
      }
    }, { capture: true, signal: listenerController.signal });

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => process(), {
        once: true,
        signal: listenerController.signal
      });
    } else {
      process();
    }

    // Runtime injection can occur after DOMContentLoaded. Wait for the
    // authoritative initial settings read, then process the already-existing
    // BLB links without requiring the user to reload the page.
    Promise.resolve(suiteSettingsReadyPromise).catch(() => {}).then(() => {
      if (!active) return;
      settingsReady = true;
      if (isSuiteEnabledNow()) scheduleProcess();
      else restoreManagedTargets();
    });

    return Object.freeze({
      refresh() {
        if (!active) return;
        if (!isSuiteEnabledNow()) {
          restoreManagedTargets();
          pendingRoots.length = 0;
          if (scheduledFrame) cancelAnimationFrame(scheduledFrame);
          scheduledFrame = 0;
          processScheduled = false;
          return;
        }
        scheduleProcess();
      },
      cleanup
    });
  }

  global.BLBVerseLinkNavigationModule = { initialize };
})(globalThis);
