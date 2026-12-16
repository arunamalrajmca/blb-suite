/*
 * Webster's 1828 dictionary collection feature.
 * Shared content-script helpers are injected explicitly by content.js.
 */
globalThis.BLBWebsterCollectorModule = Object.freeze({
  initialize({ normalizeSelectionText, parseRef, blbUrl, isSuiteEnabled, isSuiteEnabledNow, suiteSettingsReadyPromise, getInitialRedirectEnabledSnapshot, isModifiedLinkActivation, makeBlbMultiVerseButtonDraggable }) {
    globalThis.__blbWebsterCollectorCleanup?.();
    const cleanupCallbacks = [];
    let collectorActive = true;
    let websterButtonCheckFrame = 0;
    let websterCollectorApi = null;
    const cleanup = () => {
      if (!collectorActive) return;
      collectorActive = false;
      if (websterButtonCheckFrame) {
        cancelAnimationFrame(websterButtonCheckFrame);
        websterButtonCheckFrame = 0;
      }
      for (const release of cleanupCallbacks.splice(0)) {
        try { release(); } catch (_) {}
      }
      if (globalThis.__blbWebsterCollectorCleanup === cleanup) {
        delete globalThis.__blbWebsterCollectorCleanup;
      }
      if (websterCollectorApi && globalThis.BLBWebsterCollector === websterCollectorApi) {
        delete globalThis.BLBWebsterCollector;
      }
    };
    globalThis.__blbWebsterCollectorCleanup = cleanup;
    const addStartupListener = (eventName, listener) => {
      document.addEventListener(eventName, listener, { once:true });
      cleanupCallbacks.push(() => document.removeEventListener(eventName, listener));
    };
    const scheduleStartupRetry = (callback, delay) => {
      const timer = setTimeout(callback, delay);
      cleanupCallbacks.push(() => clearTimeout(timer));
    };
    // ---------- Webster's 1828 ----------
    const websterCollectorConfig = globalThis.BLBSourcePageCollectorSites?.[
      location.hostname?.toLowerCase().replace(/^www\./, "")
    ];
    if (websterCollectorConfig?.collectorModule === "webster") {
      const isWebsterHomepage = () => {
        const normalizedPath = location.pathname.replace(/\/+$/, "") || "/";
        return normalizedPath === "/" ||
          /^\/(?:index(?:\.(?:html?|php|asp|aspx))?|home(?:page)?|default(?:\.(?:html?|php|asp|aspx))?)$/i.test(normalizedPath);
      };
      async function captureWebsterWord() {
        async function sendCaptureMessage(message) {
          let lastError = null;
          for (let attempt = 0; attempt < 2 && collectorActive; attempt++) {
            try {
              const response = await chrome.runtime.sendMessage(message);
              if (!collectorActive) return null;
              if (response?.ok !== false) return response;
              lastError = new Error(response.error || 'Webster Study capture request was rejected');
            } catch (error) {
              if (!collectorActive) return null;
              lastError = error;
            }
            if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 100));
          }
          if (!collectorActive) return null;
          throw lastError || new Error('Webster Study capture message failed');
        }

        try {
          if (!collectorActive || !(await isSuiteEnabled()) || !collectorActive || !isSuiteEnabledNow()) return;
          const active = await sendCaptureMessage({type:'blbSuiteStudyCaptureActive'});
          if (!collectorActive || !active?.active || !isSuiteEnabledNow()) return;
          const parts = location.pathname.split('/').filter(Boolean);
          if (parts.length !== 2 || parts[0].toLowerCase() !== 'dictionary') return;
          const word = normalizeSelectionText(decodeURIComponent(parts[1]).replace(/[-_]+/g,' '));
          if (!word || /^(search|index|browse|title-page)$/i.test(word)) return;
          if (!collectorActive) return;
          await sendCaptureMessage({type:'blbSuiteCaptureStudySearchTerm', term:word});
        } catch (_) {}
      }
      captureWebsterWord();
    
      function collectWebsterBibleRefs() {
        const refs=[];
        const seen=new Set();
        document.querySelectorAll("a.bible").forEach(a=>{
          const ref=parseRef(normalizeSelectionText(a.innerText||a.textContent||""));
          if (!ref) return;
          const target=blbUrl(ref.book,ref.chapter,ref.from,ref.to);
          if (!target || seen.has(target)) return;
          seen.add(target);
          refs.push({book:ref.book,chapter:ref.chapter,from:ref.from,to:ref.to,text:normalizeSelectionText(a.innerText||a.textContent||""),url:target});
        });
        return refs;
      }
    
      function showWebsterStatus(message, isError=false) {
        let box=document.getElementById("blb-suite-webster-status");
        if (!box) {
          box=document.createElement("div");
          box.id="blb-suite-webster-status";
          box.style.cssText="position:fixed;right:18px;bottom:72px;z-index:2147483647;background:#fff;border:1px solid #bbb;border-radius:6px;padding:9px 12px;font:13px Arial,sans-serif;color:#222;box-shadow:0 2px 10px rgba(0,0,0,.18);";
          document.body.appendChild(box);
        }
        box.textContent=message;
        box.style.color=isError ? "#b00020" : "#222";
        clearTimeout(box._timer);
        box._timer=setTimeout(()=>box.remove(),3500);
      }
    
      function openAllWebsterRefs() {
        const refs=collectWebsterBibleRefs();
        if (!refs.length) {
          showWebsterStatus("No Bible references found on this page.", true);
          return;
        }
        if (refs.length === 1) {
          // A single Webster reference is opened directly by the background tab manager.
          // Do not display a client-side failure toast here: the tab operation can succeed
          // even when the one-shot response channel closes before the content script
          // receives its acknowledgement.
          chrome.runtime.sendMessage({
            type:'blbSuiteOpenBackgroundUrl',
            url:refs[0].url,
            activeIfNew:true,
            activateExisting:true
          }).catch(()=>{});
          return;
        }
        chrome.runtime.sendMessage({type:'blbSuiteOpenWebsterMultiVerse', refs}).then(response=>{
          // The request may outlive this collector instance. Do not recreate
          // status UI after cleanup has removed the button and its UI.
          if (!collectorActive) return;
          if (!response?.ok) {
            showWebsterStatus("Unable to open BLB MultiVerse.", true);
            return;
          }
          showWebsterStatus(`Opening ${refs.length} Bible references in BLB MultiVerse…`);
        }).catch(()=>{
          if (collectorActive) showWebsterStatus("Unable to open BLB MultiVerse.", true);
        });
      }
    
      async function addWebsterMultiVerseButton() {
        if (!collectorActive) return;
        if (isWebsterHomepage()) return;
        if (!(await isSuiteEnabled()) || !collectorActive || !isSuiteEnabledNow()) return;
        if (!document.body || document.getElementById("blb-suite-webster-multiverse")) return;
        const mount=document.body || document.documentElement;
        if (!mount) return;
        const button=document.createElement("button");
        button.id="blb-suite-webster-multiverse";
        button.type="button";
        button.textContent="Open Bible References in BLB";
        button.title="Collect all Bible-reference links on this Webster's 1828 page and open them together in BLB MultiVerse.";
        button.style.cssText="position:fixed;right:18px;bottom:18px;z-index:2147483647;background:#292a2d;color:#f1f3f4;border:1px solid #505257;border-radius:7px;padding:10px 13px;font:600 13px Arial,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.42),inset 0 1px 0 rgba(255,255,255,.08);transition:transform .12s ease,box-shadow .12s ease,background .12s ease;"; button.addEventListener("mouseenter",()=>{button.style.background="#303136";button.style.transform="translateY(-1px)";button.style.boxShadow="0 4px 12px rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.1)";}); button.addEventListener("mouseleave",()=>{button.style.background="#292a2d";button.style.transform="translateY(0)";button.style.boxShadow="0 2px 8px rgba(0,0,0,.42),inset 0 1px 0 rgba(255,255,255,.08)";}); button.addEventListener("mousedown",()=>{button.style.transform="translateY(1px)";button.style.boxShadow="0 1px 3px rgba(0,0,0,.38),inset 0 1px 2px rgba(0,0,0,.22)";}); button.addEventListener("mouseup",()=>{button.style.transform="translateY(-1px)";button.style.boxShadow="0 4px 12px rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.1)";});
        button.addEventListener("click",e=>{e.preventDefault();e.stopPropagation();openAllWebsterRefs();});
        mount.appendChild(button);
        makeBlbMultiVerseButtonDraggable(button);
        cleanupCallbacks.push(() => {
          button.__blbDragCleanup?.();
          button.remove();
          document.getElementById("blb-suite-webster-multiverse-reset-position")?.remove();
          document.getElementById("blb-suite-webster-status")?.remove();
        });
      }
    
      // Global external redirects default OFF. Reuse the content script's
      // combined startup settings read instead of issuing another storage read.
      // If that read failed, retain the independent fail-closed fallback.
      let websterRedirectEnabled = false;
      let redirectSettingsGeneration = 0;
      const initialRedirectSettingsGeneration = redirectSettingsGeneration;
      void suiteSettingsReadyPromise.then(async () => {
        if (initialRedirectSettingsGeneration !== redirectSettingsGeneration) return;
        const snapshot = getInitialRedirectEnabledSnapshot();
        if (typeof snapshot === 'boolean') {
          websterRedirectEnabled = snapshot;
          return;
        }
        try {
          const data = await chrome.storage.local.get({redirectEnabled:false});
          if (initialRedirectSettingsGeneration !== redirectSettingsGeneration) return;
          websterRedirectEnabled = data.redirectEnabled === true;
        } catch (_) {}
      });

      const websterStorageChangeListener = (changes, area) => {
        if (area === "local" && changes.redirectEnabled) {
          redirectSettingsGeneration += 1;
          websterRedirectEnabled = changes.redirectEnabled.newValue === true;
        }
      };
      chrome.storage.onChanged.addListener(websterStorageChangeListener);
      cleanupCallbacks.push(() => chrome.storage.onChanged.removeListener(websterStorageChangeListener));

      const websterBibleLinkClickListener = e=>{
        if (!isSuiteEnabledNow() || !websterRedirectEnabled || isModifiedLinkActivation(e)) return;
        const a=e.target.closest?.("a.bible");
        if (!a) return;
        const ref=parseRef(normalizeSelectionText(a.innerText||a.textContent||""));
        if (!ref) return;
        const target=blbUrl(ref.book,ref.chapter,ref.from,ref.to);
        if (!target) return;
        e.preventDefault(); e.stopImmediatePropagation();
        const fallbackToOriginalLink = () => {
          if (!collectorActive) return;
          const originalUrl = a.href || a.getAttribute?.("href");
          if (originalUrl) {
            try { location.assign(originalUrl); } catch (_) {}
          }
        };
        chrome.runtime.sendMessage({
          type:'blbSuiteOpenBackgroundUrl',
          url:target,
          activeIfNew:true,
          activateExisting:true
        }).then(response => {
          if (response?.ok !== true) fallbackToOriginalLink();
        }).catch(fallbackToOriginalLink);
      };
      document.addEventListener("click", websterBibleLinkClickListener, true);
      cleanupCallbacks.push(() => document.removeEventListener("click", websterBibleLinkClickListener, true));
    
      // Webster pages can restore/rebuild their body during a normal refresh.
      // Retry after DOM readiness so the button is present without requiring a
      // hard refresh. The duplicate guard inside addWebsterMultiVerseButton()
      // keeps these retries harmless.
      const ensureWebsterButton=()=>{
        if (!collectorActive) return;
        if (isWebsterHomepage()) {
          const button=document.getElementById("blb-suite-webster-multiverse");
          button?.__blbDragCleanup?.();
          button?.remove();
          document.getElementById("blb-suite-webster-multiverse-reset-position")?.remove();
          document.getElementById("blb-suite-webster-status")?.remove();
          return;
        }
        if (!isSuiteEnabledNow()) return;
        addWebsterMultiVerseButton().catch(()=>{});
      };
      websterCollectorApi = Object.freeze({ ensureButton: ensureWebsterButton });
      globalThis.BLBWebsterCollector = websterCollectorApi;
      if (document.readyState==="loading") {
        addStartupListener("DOMContentLoaded", ensureWebsterButton);
      } else {
        ensureWebsterButton();
      }
      scheduleStartupRetry(ensureWebsterButton, 250);
      scheduleStartupRetry(ensureWebsterButton, 1000);
      scheduleStartupRetry(ensureWebsterButton, 2000);
      let websterButtonCheckScheduled=false;
      const scheduleWebsterButtonCheck=()=>{
        if (!collectorActive || websterButtonCheckScheduled) return;
        websterButtonCheckScheduled=true;
        websterButtonCheckFrame=requestAnimationFrame(()=>{
          websterButtonCheckFrame=0;
          websterButtonCheckScheduled=false;
          if (!collectorActive) return;
          if (!document.getElementById("blb-suite-webster-multiverse")) ensureWebsterButton();
        });
      };
      // Only watch direct document-element changes so we can recover if the page
      // replaces its <body>. Watching the entire Webster DOM is unnecessary and
      // would wake the extension for unrelated page mutations.
      const websterBodyObserver=new MutationObserver(scheduleWebsterButtonCheck);
      cleanupCallbacks.push(()=>websterBodyObserver.disconnect());
      const startWebsterObserver=()=>{
        if (document.documentElement) websterBodyObserver.observe(document.documentElement,{childList:true});
      };
      if (document.readyState==="loading") addStartupListener("DOMContentLoaded", startWebsterObserver);
      else startWebsterObserver();
    }
    
    
  }
});
