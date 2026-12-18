/* Source-page Bible reference collection for supported commentary/reference sites. */
globalThis.BLBSourcePageCollectorModule = Object.freeze({
  initialize({ normalizeSelectionText, parseRef, normalizeSourceBibleBook, resolveBibleReference, blbUrl, formatSourceBibleBookName, isSuiteEnabled, isSuiteEnabledNow = isSuiteEnabled, makeBlbMultiVerseButtonDraggable }) {
    // A failed or stale content-script refresh can reinject this module into
    // the same isolated world. Tear down its previous document-scoped hooks
    // before registering replacements.
    globalThis.__blbSourcePageCollectorCleanup?.();
    const cleanupCallbacks = [];
    let collectorActive = true;
    let sourceButtonCheckFrame = 0;
    const cleanup = () => {
      if (!collectorActive) return;
      collectorActive = false;
      if (sourceButtonCheckFrame) {
        cancelAnimationFrame(sourceButtonCheckFrame);
        sourceButtonCheckFrame = 0;
      }
      for (const release of cleanupCallbacks.splice(0)) {
        try { release(); } catch (_) {}
      }
      if (globalThis.__blbSourcePageCollectorCleanup === cleanup) {
        delete globalThis.__blbSourcePageCollectorCleanup;
      }
    };
    globalThis.__blbSourcePageCollectorCleanup = cleanup;
    const addStartupListener = (eventName, listener) => {
      document.addEventListener(eventName, listener, { once:true });
      cleanupCallbacks.push(() => document.removeEventListener(eventName, listener));
    };
    const scheduleStartupRetry = (callback, delay) => {
      const timer = setTimeout(callback, delay);
      cleanupCallbacks.push(() => clearTimeout(timer));
    };
    // ---------- Christianity.com, GotQuestions.org, Crosswalk.com, and EnduringWord.com MultiVerse collection ----------
    {
      const host = location.hostname.toLowerCase().replace(/^www\./, "");
      const sourceSite = globalThis.BLBSourcePageCollectorSites?.[host]?.id || "";
      // The page-wide collection button is never shown on a site's homepage.
      // This is a universal rule, not a per-host registry option. Cover common
      // static home aliases as well as the canonical root path.
      const normalizedSourcePath = location.pathname.replace(/\/+$/, "") || "/";
      const isSourceHomepage = normalizedSourcePath === "/" ||
        /^\/(?:index(?:\.(?:html?|php|asp|aspx))?|home(?:page)?|default(?:\.(?:html?|php|asp|aspx))?)$/i.test(normalizedSourcePath);
      if (sourceSite && !isSourceHomepage) {
        const buttonId = "blb-suite-" + sourceSite + "-multiverse";
        const statusId = "blb-suite-" + sourceSite + "-multiverse-status";
        const isSensitiveCurrentPage = () =>
          globalThis.BLBShared?.isSensitiveSiteUrl?.(location.href) === true;
        const removeSourcePageMultiVerseButton = () => {
          const button = document.getElementById(buttonId);
          button?.__blbDragCleanup?.();
          button?.remove();
          document.getElementById(buttonId + "-reset-position")?.remove();
          document.getElementById(statusId)?.remove();
        };
    
        function collectSourcePageBibleReferences() {
          const refs = [];
          if (globalThis.BLBShared?.isSensitiveSiteUrl?.(location.href) === true) return refs;
          const seen = new Set();

          function parseSourceVerseUrl(href) {
            let url;
            try { url = new URL(href, location.href); } catch (_) { return null; }
            const host = url.hostname.toLowerCase().replace(/^www\./, "");
            if (sourceSite === "churchofjesuschrist" && host === "churchofjesuschrist.org") {
              const path = url.pathname.match(/^\/study\/scriptures\/(?:ot|nt)\/([^/]+)\/(\d+)\/?$/i);
              const verses = (url.searchParams.get("id") || "").match(/^p(\d+)(?:-p?(\d+))?$/i);
              if (!path || !verses) return null;
              const from = Number(verses[1]);
              const to = verses[2] ? Number(verses[2]) : null;
              if (to !== null && to < from) return null;
              return {
                book: path[1].replace(/-/g, " "),
                chapter: Number(path[2]),
                from,
                to
              };
            }
            if (sourceSite === "sarata" && host === "sarata.com") {
              const path = url.pathname.match(/^\/bible\/(?:chapter|verses)\/([^/]+)\.(\d+)\.html$/i);
              const fragment = url.hash.match(/^#(\d+):(\d+)(?:-(\d+))?$/);
              if (!path || !fragment || Number(fragment[1]) !== Number(path[2])) return null;
              const from = Number(fragment[2]);
              const to = fragment[3] ? Number(fragment[3]) : null;
              if (to !== null && to < from) return null;
              const book = path[1].replace(/-([123])$/, " $1").replace(/-/g, " ");
              return {
                book,
                chapter: Number(path[2]),
                from,
                to
              };
            }
            if (sourceSite === "mercyhouse" && host === "mercyhouseministry.com" &&
                /^\/bible\/?$/i.test(url.pathname)) {
              const book = url.searchParams.get("b");
              const chapter = Number(url.searchParams.get("c"));
              const verses = (url.searchParams.get("v") || "").match(/^(\d+)(?:[-–](\d+))?$/);
              if (!book || !Number.isInteger(chapter) || chapter < 1 || !verses) return null;
              const from = Number(verses[1]);
              const to = verses[2] ? Number(verses[2]) : null;
              if (to !== null && to < from) return null;
              return {
                book,
                chapter,
                from,
                to
              };
            }
            return null;
          }
          // Enduring Word must use only its two structured cross-reference sections.
          // Require chapter-page URLs too, so individual verse links can never enter.
          const enduringSectionAnchors = sourceSite === "enduringword"
            ? Array.from(document.querySelectorAll("aside.ew-xref .ew-xref-sec"))
                .filter(section => /^(?:Related Commentary|Referenced By)\b/i.test(
                  normalizeSelectionText(section.querySelector(".ew-xref-title")?.textContent || "")
                ))
                .flatMap(section => Array.from(section.querySelectorAll(".ew-xref-chips a[href]")))
            : null;
          const anchors = sourceSite === "enduringword"
            ? enduringSectionAnchors
            : Array.from(document.querySelectorAll("a[href]"));
          for (const anchor of anchors) {
            if (anchor.id === buttonId || anchor.closest("#" + buttonId) ||
                anchor.hasAttribute("download")) continue;
            const label = normalizeSelectionText(anchor.innerText || anchor.textContent || "");
            const dataReference = sourceSite !== "enduringword"
              ? anchor.getAttribute("data-bible-ref-link")
              : null;
            const sourceUrlReference = parseSourceVerseUrl(anchor.href);
            // Keep Sagacity's URL-derived citation as a fallback candidate only.
            // Parsing the URL first can override valid captions and regress the
            // previously working page-wide collection.
            let sagacityCriteriaReference = null;
            if (sourceSite === "sagacity") {
              try {
                const targetUrl = new URL(anchor.href, location.href);
                const targetHost = targetUrl.hostname.toLowerCase().replace(/^www\./, "");
                if (targetHost === "blueletterbible.org" &&
                    /^\/search\/preSearch\.cfm$/i.test(targetUrl.pathname)) {
                  const criteria = normalizeSelectionText(
                    String(targetUrl.searchParams.get("Criteria") || "").replace(/\+/g, " ")
                  );
                  // BLB's Sagacity links use dotted chapter/verse notation
                  // (e.g. "Matt. 12.37"). Parse that URL citation independently
                  // of the anchor caption, and canonicalize its book immediately
                  // so abbreviated source names cannot be lost in fallback logic.
                  const criteriaReference = parseRef(criteria.replace(
                    /^(.*?)\s+(\d+)\.(\d+(?:-\d+)?)$/,
                    "$1 $2:$3"
                  ));
                  if (criteriaReference) {
                    criteriaReference.book = normalizeSourceBibleBook(criteriaReference.book);
                  }
                  sagacityCriteriaReference = criteriaReference;
                }
              } catch (_) {}
            }
            // Structured metadata or a BLB URL citation can qualify anchors with
            // empty captions caused by malformed/nested HTML.
            if ((!label || label.length > 100) && !dataReference && !sagacityCriteriaReference && !sourceUrlReference) continue;
            let parsed;
            if (sourceSite === "enduringword") {
              let url;
              try { url = new URL(anchor.href, location.href); } catch (_) { continue; }
              const chapterPath = url.hostname.toLowerCase().replace(/^www\./, "") === "enduringword.com"
                ? url.pathname.match(/^\/bible-commentary\/([^/]+?)-(\d+)\/?$/i)
                : null;
              // Only chapter commentary URLs qualify; ignore verse URLs and body references.
              if (!chapterPath) continue;
              parsed = { book: chapterPath[1].replace(/-/g, " "), chapter: Number(chapterPath[2]), from: 1, to: null };
            } else {
              // These two sites encode the exact passage in their own URL:
              // ChurchofJesusChrist uses id=p16-p17; Mercy House uses b/c/v.
              // Prefer that canonical URL data over abbreviated captions.
              if (sourceUrlReference) parsed = sourceUrlReference;
              // Prefer structured Bible-reference metadata when a site's visible
              // caption is abbreviated (e.g. "3:11") or otherwise not a full
              // reference. Ignore the source translation; BLB resolves to KJV.
              if (!parsed && dataReference) {
                const rawReference = dataReference.split("|", 1)[0]
                  .replace(/_/g, " ")
                  .replace(/[–—]/g, "-")
                  .trim();
                parsed = parseRef(rawReference);
              }
              // Preserve caption-based collection. Use BLB Criteria only when the
              // caption and structured metadata do not provide a usable reference.
              if (!parsed) parsed = parseRef(label);
              if (!parsed) parsed = sagacityCriteriaReference;
            }
            let usedStructuredReference = sourceSite !== "enduringword" && Boolean(dataReference) && Boolean(parsed);
            if ((!parsed || !parsed.book || !Number.isInteger(Number(parsed.chapter)) ||
                 Number(parsed.chapter) < 1) && usedStructuredReference) {
              // Even malformed structured values should not suppress a valid caption.
              parsed = parseRef(label);
              usedStructuredReference = false;
            }
            if (!parsed || !parsed.book || !Number.isInteger(Number(parsed.chapter)) ||
                Number(parsed.chapter) < 1) continue;
            // Enduring Word chips identify chapters, not individual verses.
            let book = normalizeSourceBibleBook(parsed.book);
            let chapter = Number(parsed.chapter);
            let from = sourceSite === "enduringword" ? 1 : Number(parsed.from);
            let to = sourceSite === "enduringword" ? null : (parsed.to == null ? null : Number(parsed.to));
            if (!Number.isInteger(from) || from < 1) continue;
            let resolved = resolveBibleReference(book, chapter, from, to);
            // Metadata can be syntactically parseable yet refer to an unknown book
            // or an impossible verse. In that case, try the visible caption before
            // discarding a link that still contains a valid full Bible reference.
            if (!resolved && usedStructuredReference) {
              const captionRef = parseRef(label);
              if (captionRef) {
                book = normalizeSourceBibleBook(captionRef.book);
                chapter = Number(captionRef.chapter);
                from = Number(captionRef.from);
                to = captionRef.to == null ? null : Number(captionRef.to);
                if (Number.isInteger(from) && from >= 1) {
                  resolved = resolveBibleReference(book, chapter, from, to);
                  if (resolved) usedStructuredReference = false;
                }
              }
            }
            // A malformed caption may parse but fail actual book/verse resolution.
            // Retry the BLB Criteria citation before discarding that link.
            if (!resolved && sourceSite === "sagacity" && sagacityCriteriaReference) {
              book = normalizeSourceBibleBook(sagacityCriteriaReference.book);
              chapter = Number(sagacityCriteriaReference.chapter);
              from = Number(sagacityCriteriaReference.from);
              to = sagacityCriteriaReference.to == null ? null : Number(sagacityCriteriaReference.to);
              if (Number.isInteger(from) && from >= 1) {
                resolved = resolveBibleReference(book, chapter, from, to);
              }
            }
            if (!resolved) continue;
            const target = blbUrl(resolved.book.name, resolved.chapter, resolved.from, resolved.to);
            if (!target || seen.has(target)) continue;
            seen.add(target);
            refs.push({
              book: resolved.book.name,
              bookNumber: Number(resolved.book.bookNumber),
              chapter: resolved.chapter,
              from: resolved.from,
              to: resolved.to,
              version: "kjv",
              text: sourceSite === "enduringword"
                ? (formatSourceBibleBookName(resolved.book.name) + " " + resolved.chapter + ":1")
                : (dataReference
                    ? `${formatSourceBibleBookName(resolved.book.name)} ${resolved.chapter}:${resolved.from}${resolved.to != null && resolved.to !== resolved.from ? "-" + resolved.to : ""}`
                    : label),
              url: target
            });
          }
          return refs;
        }
    
        function showSourcePageMultiVerseStatus(message, isError = false) {
          let box = document.getElementById(statusId);
          if (!box) {
            box = document.createElement("div");
            box.id = statusId;
            box.style.cssText = "position:fixed;right:18px;bottom:72px;z-index:2147483647;background:#fff;border:1px solid #bbb;border-radius:6px;padding:9px 12px;font:13px Arial,sans-serif;color:#222;box-shadow:0 2px 10px rgba(0,0,0,.18)";
            (document.body || document.documentElement)?.appendChild(box);
          }
          if (!box) return;
          box.textContent = message;
          box.style.color = isError ? "#b00020" : "#222";
          clearTimeout(box._timer);
          box._timer = setTimeout(() => box.remove(), 3500);
        }
    
        async function openSourcePageBibleReferencesInMultiVerse() {
          if (!collectorActive || isSensitiveCurrentPage()) {
            removeSourcePageMultiVerseButton();
            return;
          }
          const refs = collectSourcePageBibleReferences();
          if (!refs.length) {
            showSourcePageMultiVerseStatus("No linked Bible references found on this page.", true);
            return;
          }
          try {
            const response = await chrome.runtime.sendMessage({
              type: "blbSuiteOpenWebsterMultiVerse",
              refs
            });
            if (!collectorActive || isSensitiveCurrentPage()) {
              removeSourcePageMultiVerseButton();
              return;
            }
            if (!response?.ok) {
              showSourcePageMultiVerseStatus("Unable to open BLB MultiVerse.", true);
              return;
            }
            showSourcePageMultiVerseStatus(`Opening ${refs.length} Bible references in BLB MultiVerse…`);
          } catch (_) {
            if (!collectorActive || isSensitiveCurrentPage()) {
              removeSourcePageMultiVerseButton();
              return;
            }
            showSourcePageMultiVerseStatus("Unable to open BLB MultiVerse.", true);
          }
        }
    
        async function ensureSourcePageMultiVerseButton() {
          if (!collectorActive) return;
          if (isSensitiveCurrentPage()) {
            removeSourcePageMultiVerseButton();
            return;
          }
          if (!(await isSuiteEnabled()) || !collectorActive ||
              !isSuiteEnabledNow() || isSensitiveCurrentPage() ||
              !document.body || document.getElementById(buttonId)) return;
          const button = document.createElement("button");
          button.id = buttonId;
          button.type = "button";
          button.textContent = "Open Bible References in BLB";
          button.title = "Collect all linked Bible references on this page and open them together in BLB MultiVerse.";
          button.style.cssText = "position:fixed;right:18px;bottom:18px;z-index:2147483647;background:#292a2d;color:#f1f3f4;border:1px solid #505257;border-radius:7px;padding:9px 12px;font:600 13px Arial,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.42)";
          const handleSourcePageMultiVerseButtonClick = event => {
            event.preventDefault();
            event.stopPropagation();
            if (isSensitiveCurrentPage()) {
              removeSourcePageMultiVerseButton();
              return;
            }
            openSourcePageBibleReferencesInMultiVerse();
          };
          button.addEventListener("click", handleSourcePageMultiVerseButtonClick);
          document.body.appendChild(button);
          makeBlbMultiVerseButtonDraggable(button);
          cleanupCallbacks.push(() => {
            button.removeEventListener("click", handleSourcePageMultiVerseButtonClick);
            button.__blbDragCleanup?.();
            button.remove();
            document.getElementById(buttonId + "-reset-position")?.remove();
            document.getElementById(statusId)?.remove();
          });
        }
    
        const ensureSourcePageButtonWhenReady = () => ensureSourcePageMultiVerseButton().catch(() => {});
        if (document.readyState === "loading") {
          addStartupListener("DOMContentLoaded", ensureSourcePageButtonWhenReady);
        } else {
          ensureSourcePageButtonWhenReady();
        }
        scheduleStartupRetry(ensureSourcePageButtonWhenReady, 500);
        scheduleStartupRetry(ensureSourcePageButtonWhenReady, 1500);
    
        const sourceStorageChangeListener = (changes, areaName) => {
          if (areaName !== "local") return;
          if (changes.masterEnabled?.newValue === false) {
            const button = document.getElementById(buttonId);
            button?.__blbDragCleanup?.();
            button?.remove();
            document.getElementById(buttonId + "-reset-position")?.remove();
            document.getElementById(statusId)?.remove();
          } else if (changes.masterEnabled?.newValue === true ||
                     changes.redirectEnabled?.newValue === true) {
            // Re-ensure the collector control when redirects are re-enabled.
            // Redirect preference does not gate visibility; this event only
            // repairs an already-open page if its control was lost.
            // This listener is registered before content.js updates its cached
            // masterEnabled state. Defer until all storage listeners have run so
            // the enable check observes the new authoritative state.
            queueMicrotask(ensureSourcePageButtonWhenReady);
          }
        };
        chrome.storage.onChanged.addListener(sourceStorageChangeListener);
        cleanupCallbacks.push(() => chrome.storage.onChanged.removeListener(sourceStorageChangeListener));

        // Recover the collector control if a supported source page replaces its
        // body after initial load. Observe only direct document-element changes;
        // page-wide subtree observation is unnecessary for this fixed control.
        let sourceButtonCheckScheduled = false;
        const scheduleSourceButtonCheck = () => {
          if (!collectorActive || sourceButtonCheckScheduled) return;
          sourceButtonCheckScheduled = true;
          sourceButtonCheckFrame = requestAnimationFrame(() => {
            sourceButtonCheckFrame = 0;
            sourceButtonCheckScheduled = false;
            if (!collectorActive) return;
            if (isSensitiveCurrentPage()) {
              removeSourcePageMultiVerseButton();
              return;
            }
            if (!document.getElementById(buttonId)) ensureSourcePageButtonWhenReady();
          });
        };
        const handleSourceRouteChange = () => scheduleSourceButtonCheck();
        window.addEventListener("popstate", handleSourceRouteChange);
        window.addEventListener("hashchange", handleSourceRouteChange);
        window.addEventListener("pageshow", handleSourceRouteChange);
        const navigationApi = globalThis.navigation;
        if (navigationApi?.addEventListener) {
          navigationApi.addEventListener("navigate", handleSourceRouteChange);
          cleanupCallbacks.push(() => navigationApi.removeEventListener("navigate", handleSourceRouteChange));
        }
        cleanupCallbacks.push(() => window.removeEventListener("popstate", handleSourceRouteChange));
        cleanupCallbacks.push(() => window.removeEventListener("hashchange", handleSourceRouteChange));
        cleanupCallbacks.push(() => window.removeEventListener("pageshow", handleSourceRouteChange));
        const sourceBodyObserver = new MutationObserver(scheduleSourceButtonCheck);
        cleanupCallbacks.push(() => sourceBodyObserver.disconnect());
        const startSourceBodyObserver = () => {
          if (document.documentElement) {
            sourceBodyObserver.observe(document.documentElement, { childList: true });
          }
        };
        if (document.readyState === "loading") {
          addStartupListener("DOMContentLoaded", startSourceBodyObserver);
        } else {
          startSourceBodyObserver();
        }
      }
    }
    
    
  }
});
