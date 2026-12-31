// Isolated PDF URL, file-access, and menu-eligibility helpers for the MV3 worker.
// Browser event wiring and the shared native context-menu lifecycle remain in background.js.
(function (global) {
  function createPdfBackgroundHelpers({
    chrome,
    hostnameFromTabUrl,
    isPageButtonEnabledForHostname
  }) {
    function isSupportedLocalFileUrl(url) {
      const value = String(url || '');
      return /^file:\/\//i.test(value) && /\.pdf(?:$|[?#])/i.test(value);
    }

    async function isLocalFileSchemeAccessAllowed() {
      try {
        return await new Promise(resolve => {
          chrome.extension.isAllowedFileSchemeAccess(allowed => resolve(allowed === true));
        });
      } catch (_) {
        return false;
      }
    }

    function pageSelectionSettingKeyFromTab(tab) {
      const raw = String(tab?.url || tab?.pendingUrl || '');
      const title = String(tab?.title || '');
      let decoded = raw;
      try { decoded = decodeURIComponent(raw); } catch (_) {}
      const looksPdf = /\.pdf(?:$|[?#&\/])/i.test(decoded) || /\.pdf(?:$|\s|[?#[\]])/i.test(title);
      // Match popup.js getSiteKey(): hosted PDFs use one shared PDF preference,
      // not a preference attached to the hostname serving the PDF bytes.
      if (/^file:/i.test(raw) && looksPdf) return '__blb_local_pdf__';
      if (/^https?:/i.test(raw) && looksPdf) return '__blb_pdf_viewer__';
      if (/^(?:chrome|brave)-extension:/i.test(raw) && (looksPdf || /pdf/i.test(raw))) return '__blb_pdf_viewer__';
      if (/^(?:brave|chrome):\/\//i.test(raw) && (looksPdf || /pdf/i.test(raw))) return '__blb_pdf_viewer__';
      return hostnameFromTabUrl(raw);
    }

    function isPdfViewerTab(tab) {
      const key = pageSelectionSettingKeyFromTab(tab);
      return key === '__blb_local_pdf__' || key === '__blb_pdf_viewer__';
    }

    async function shouldShowPdfSelectionContextMenu(tab) {
      if (!tab || !isPdfViewerTab(tab)) return false;
      // The shared site-preference helper also checks masterEnabled, so do not
      // perform a separate storage read before calling it.
      return await isPageButtonEnabledForHostname(
        pageSelectionSettingKeyFromTab(tab),
        tab.title || ''
      );
    }

    return Object.freeze({
      isSupportedLocalFileUrl,
      isLocalFileSchemeAccessAllowed,
      pageSelectionSettingKeyFromTab,
      isPdfViewerTab,
      shouldShowPdfSelectionContextMenu
    });
  }

  global.BLBPDFBackgroundHelpersModule = Object.freeze({createPdfBackgroundHelpers});
})(globalThis);
