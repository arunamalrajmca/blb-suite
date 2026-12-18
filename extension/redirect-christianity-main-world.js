// MAIN-world click guard for supported Bible-reference source sites. This script deliberately does
// not resolve Bible references or call extension APIs; it asks the isolated
// content script to handle a candidate passage and cancels native navigation
// only when that script confirms a valid BLB destination.
(() => {
  // Persistent MAIN-world registrations are origin-wide. Reclassify the live
  // URL at document_start so sensitive paths/queries on an otherwise supported
  // host never receive the click guard.
  const isSensitive = globalThis.__blbIsSensitiveSiteUrlMainWorldV1;
  if (typeof isSensitive !== 'function' || isSensitive(location.href)) return;
  if (window.__blbSourcePassageClickGuardInstalled) return;
  window.__blbSourcePassageClickGuardInstalled = true;

  let clickGeneration = 0;
  let pendingSourcePassageFallback = null;

  window.addEventListener("blb-suite-source-passage-result", event => {
    let result = null;
    try { result = JSON.parse(typeof event.detail === "string" ? event.detail : ""); } catch (_) {}
    const pending = pendingSourcePassageFallback;
    if (!pending || result?.requestId !== pending.requestId) return;
    pendingSourcePassageFallback = null;
    if (result.ok === true || clickGeneration !== pending.clickGeneration ||
        location.href !== pending.sourceUrl || !pending.anchor.isConnected) return;
    try { location.assign(pending.href); } catch (_) {}
  }, true);

  window.addEventListener("click", event => {
    const currentClickGeneration = ++clickGeneration;
    pendingSourcePassageFallback = null;
    // Persistent registrations survive same-document SPA route changes. Recheck
    // the current URL for every click so a newly sensitive route is never intercepted.
    if (isSensitive(location.href)) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey) return;

    const node = event.target instanceof Element
      ? event.target
      : event.target && event.target.parentElement;
    const anchor = node && node.closest ? node.closest("a[href]") : null;
    if (!anchor || anchor.hasAttribute("download")) return;

    let url;
    try { url = new URL(anchor.href, location.href); } catch (_) { return; }
    const host = location.hostname.toLowerCase().replace(/^www\./, "");
    const label = String(anchor.innerText || anchor.textContent || "").replace(/\s+/g, " ").trim();
    const targetHost = url.hostname.toLowerCase().replace(/^www\./, "");
    // This script is registered only for hosts whose shared site-registry
    // entry enables mainWorldClickGuard. Do not re-read that registry in the
    // page world: registration itself is the authoritative host gate.
    const isChristianityPassage = host === "christianity.com" &&
      targetHost === "christianity.com" &&
      /^\/bible\/[^/]+\/[^/]+\/\d+(?:-\d+(?:-\d+)?)?\/?$/i.test(url.pathname);
    const isChurchOfJesusChristVerse = host === "churchofjesuschrist.org" &&
      targetHost === "churchofjesuschrist.org" &&
      /^\/study\/scriptures\/(?:ot|nt)\/[^/]+\/\d+\/?$/i.test(url.pathname) &&
      /^p\d+(?:-p?\d+)?$/i.test(url.searchParams.get("id") || "");
    const isMercyHouseVerse = host === "mercyhouseministry.com" &&
      targetHost === "mercyhouseministry.com" &&
      /^\/bible\/?$/i.test(url.pathname) &&
      Boolean(url.searchParams.get("b") && url.searchParams.get("c") &&
        /^\d+(?:[-–]\d+)?$/.test(url.searchParams.get("v") || ""));
    const isSarataVerse = host === "sarata.com" && targetHost === "sarata.com" &&
      /^\/bible\/(?:chapter|verses)\/[^/]+\.\d+\.html$/i.test(url.pathname) &&
      /^#\d+:\d+(?:-\d+)?$/.test(url.hash);
    const isReferenceLabel = /^(?:[1-3]\s*)?[A-Za-z][A-Za-z .'-]*\s+\d+(?::\d+[a-z]?(?:[-–]\d+[a-z]?)?|\s+\d+[a-z]?(?:[-–]\d+[a-z]?)?)?(?:\s*\((?:KJV|NKJV|ESV|NIV|NASB|CSB|NLT|WEB|AMP|RSV|ASV)\))?$/i.test(label);
    const isBlbReferenceDestination = ["rediscover.bible", "sagacityweb.com"].includes(host) &&
      ["blueletterbible.org", "blueletterbible.com"].includes(targetHost) &&
      (/^\/search\/preSearch\.cfm$/i.test(url.pathname) ||
       /^\/kjv\/[^/]+\/\d+(?:\/\d+(?:-\d+)?)?\/?$/i.test(url.pathname));
    if (!isChristianityPassage && !isChurchOfJesusChristVerse &&
        !isMercyHouseVerse && !isSarataVerse && !isReferenceLabel && !isBlbReferenceDestination) return;

    const requestId = String(currentClickGeneration);
    const request = new CustomEvent("blb-suite-source-passage-click", {
      detail: JSON.stringify({ href:url.href, label, requestId }),
      cancelable: true
    });
    const handled = !window.dispatchEvent(request);
    if (!handled) return;

    pendingSourcePassageFallback = {
      requestId,
      clickGeneration:currentClickGeneration,
      sourceUrl:location.href,
      href:anchor.href,
      anchor
    };
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }, true);
})();
