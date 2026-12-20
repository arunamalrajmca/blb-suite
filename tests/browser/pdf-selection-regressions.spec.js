const { test, expect } = require('./fixtures');

test.describe('PDF selection context-menu regressions', () => {
  test('recognizes local PDFs and browser PDF-viewer URLs without treating ordinary pages as PDFs', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(() => {
      const cases = [
        { tab: { url: 'file:///C:/Bible/notes.pdf', title: 'notes.pdf' }, key: '__blb_local_pdf__', pdf: true },
        { tab: { url: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html?file=file%3A%2F%2F%2FC%3A%2FBible%2Fnotes.pdf', title: 'PDF Viewer' }, key: '__blb_pdf_viewer__', pdf: true },
        { tab: { url: 'https://storage.snappages.site/75QP7C/assets/files/The-Big-Picture.pdf', title: 'The Big Picture.pdf' }, key: '__blb_pdf_viewer__', pdf: true },
        { tab: { url: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html', title: 'The Big Picture.pdf' }, key: '__blb_pdf_viewer__', pdf: true },
        { tab: { url: 'brave://pdf-internals/', title: 'PDF internals' }, key: '__blb_pdf_viewer__', pdf: true },
        { tab: { url: 'https://example.com/notes.pdf', title: 'Notes' }, key: '__blb_pdf_viewer__', pdf: true },
        { tab: { url: 'https://example.com/article', title: 'Article' }, key: 'example.com', pdf: false }
      ];
      return cases.map(({ tab, key, pdf }) => ({
        url: tab.url,
        key: pageSelectionSettingKeyFromTab(tab),
        expectedKey: key,
        isPdf: isPdfViewerTab(tab),
        expectedPdf: pdf
      }));
    });

    for (const item of result) {
      expect(item.key, item.url).toBe(item.expectedKey);
      expect(item.isPdf, item.url).toBe(item.expectedPdf);
    }
  });

  test('PDF menu visibility requires a PDF tab, master switch, and explicit Show on BLB preference', async ({ extensionWorker, extensionStorage }) => {
    await extensionStorage.clear();
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { '__blb_local_pdf__': true, '__blb_pdf_viewer__': true }
    });

    // Let the storage.onChanged reconciliation started by the setup write
    // finish before measuring the helper's synthetic-tab updates.
    await extensionWorker.evaluate(async () => {
      let previous = pdfSelectionVisibilitySyncGeneration;
      let stableSamples = 0;
      for (let attempt = 0; attempt < 40 && stableSamples < 3; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 25));
        if (pdfSelectionVisibilitySyncGeneration === previous) stableSamples += 1;
        else {
          previous = pdfSelectionVisibilitySyncGeneration;
          stableSamples = 0;
        }
      }
    });

    const result = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.contextMenus.update;
      const originalTabsQuery = chrome.tabs.query;
      const originalKnownPresent = pdfSelectionMenuKnownPresent;
      const updates = [];
      try {
        pdfSelectionMenuKnownPresent = true;
        // Keep real activation/storage listeners from superseding these
        // synthetic-tab assertions with the browser's unrelated active tab.
        chrome.tabs.query = async () => [];
        chrome.contextMenus.update = async (id, details) => {
          updates.push({ id, visible: details.visible });
        };

        const localPdf = { url: 'file:///C:/Bible/notes.pdf', title: 'notes.pdf' };
        const browserPdf = { url: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html?file=notes.pdf', title: 'PDF Viewer' };
        const hostedPdf = { url: 'https://storage.snappages.site/75QP7C/assets/files/The-Big-Picture.pdf', title: 'The Big Picture.pdf' };
        const titleOnlyViewer = { url: 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html', title: 'The Big Picture.pdf' };
        const ordinaryPage = { url: 'https://example.com/article', title: 'Article' };

        await syncPdfSelectionContextMenuVisibility(localPdf);
        await syncPdfSelectionContextMenuVisibility(browserPdf);
        await syncPdfSelectionContextMenuVisibility(hostedPdf);
        await syncPdfSelectionContextMenuVisibility(titleOnlyViewer);
        await syncPdfSelectionContextMenuVisibility(ordinaryPage);

        await chrome.storage.local.set({ masterEnabled: false });
        await syncPdfSelectionContextMenuVisibility(localPdf);

        await chrome.storage.local.set({ masterEnabled: true, pageSelectionButtonSites: { '__blb_local_pdf__': false, '__blb_pdf_viewer__': true } });
        await syncPdfSelectionContextMenuVisibility(localPdf);
        await syncPdfSelectionContextMenuVisibility(browserPdf);
        await chrome.storage.local.set({ pageSelectionButtonSites: { '__blb_local_pdf__': false, '__blb_pdf_viewer__': false } });
        await syncPdfSelectionContextMenuVisibility(localPdf);
        await syncPdfSelectionContextMenuVisibility(browserPdf);
        await syncPdfSelectionContextMenuVisibility(hostedPdf);
        await syncPdfSelectionContextMenuVisibility(titleOnlyViewer);

        return updates;
      } finally {
        chrome.contextMenus.update = originalUpdate;
        chrome.tabs.query = originalTabsQuery;
        pdfSelectionMenuKnownPresent = originalKnownPresent;
      }
    });

    const pdfUpdates = result.filter(update => update.id === 'blb-suite-web-selection');
    expect(pdfUpdates.some(update => update.visible === true)).toBe(true);
    expect(pdfUpdates.at(-1).visible).toBe(false);
    expect(pdfUpdates.filter(update => update.visible === true).length).toBeGreaterThanOrEqual(2);
    expect(pdfUpdates.slice(-4).every(update => update.visible === false)).toBe(true);
    expect(pdfUpdates.some(update => update.visible === true)).toBe(true);
  });
});


test('local PDF context-menu handoff opens a selected full Bible reference through the PDF-safe path', async ({
  extensionWorker
}) => {
  const previous = await extensionWorker.evaluate(async () => chrome.storage.local.get({
    masterEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{},
    redirectEnabled:false
  }));
  const beforeTabs = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({})).map(tab => tab.id)
  );
  const sourceTabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );

  try {
    await extensionWorker.evaluate(async () => {
      await chrome.storage.local.set({
        masterEnabled:true,
        pageSelectionButtonSites:{'__blb_local_pdf__':true},
        doubleClickBlbSites:{},
        redirectEnabled:false
      });
    });

    const eligibility = await extensionWorker.evaluate(async tabId => {
      const pdfTab = {id:tabId,url:'file:///C:/Bible/notes.pdf',title:'notes.pdf'};
      return {
        siteKey:pageSelectionSettingKeyFromTab(pdfTab),
        webMenuVisible:await shouldShowBlbContextMenu(pdfTab,'John 3:16'),
        pdfMenuVisible:await shouldShowPdfSelectionContextMenu(pdfTab)
      };
    }, sourceTabId);
    expect(eligibility.siteKey).toBe('__blb_local_pdf__');
    expect(eligibility.webMenuVisible).toBe(false);
    expect(eligibility.pdfMenuVisible).toBe(true);

    await extensionWorker.evaluate(async tabId => {
      await handleBlbSelectionContextMenuClick({
        menuItemId:'blb-suite-web-selection',
        selectionText:'John 3:16'
      }, {
        id:tabId,
        url:'file:///C:/Bible/notes.pdf',
        title:'notes.pdf'
      });
    }, sourceTabId);

    // The shared BLB destination manager intentionally reuses an existing
    // John 3:16 tab when one is already open. Verify the destination is active,
    // rather than requiring every successful handoff to create a new tab.
    await expect.poll(() => extensionWorker.evaluate(async () => {
      const tabs=await chrome.tabs.query({});
      return tabs.some(tab => tab.active &&
        String(tab.url || tab.pendingUrl || '').includes('/kjv/jhn/3/16/'));
    }), {timeout:15000}).toBe(true);
  } finally {
    await extensionWorker.evaluate(async ({settings,before}) => {
      const tabs=await chrome.tabs.query({});
      const created=tabs.filter(tab => !before.includes(tab.id) &&
        String(tab.url || '').includes('blueletterbible.org'));
      await Promise.all(created.map(tab => chrome.tabs.remove(tab.id).catch(() => {})));
      await chrome.storage.local.set(settings);
    }, {
      settings:previous,
      before:beforeTabs
    });
  }
});


const mixedReferenceGraceLifeSelection = 'The Exercise of Godliness\n\nScripture tells us to “exercise thyself unto godliness” (1 Timothy 4:7). This isn’t a passive suggestion—it’s an active command. Godliness requires work, effort, and intentionality. Just as someone committed to physical fitness doesn’t accidentally stumble into peak condition, believers don’t accidentally grow in spiritual maturity.\n\nThe Apostle Paul instructs us to “work out your own salvation with fear and trembling” (Philippians 2:12). This isn’t about earning salvation—that’s a free gift of God’s grace—but about taking the life Christ has placed within us and manifesting it outwardly through our actions, attitudes, and relationships.';

async function captureMixedReferenceDestinations(extensionWorker, selection) {
  return extensionWorker.evaluate(async selectionText => {
    const decision = await classifySelectionForBlb(selectionText);
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({url, activeIfNew, activateExisting});
      return {ok:true};
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs(selectionText, {activeIfNew:true, activateExisting:true});
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
    return {
      decisionType:decision.type,
      classifierQuery:decision.kjvPassageQuery || '',
      destinations,
      multiVerseCalls
    };
  }, selection);
}

function mixedReferenceCriteriaQueryFromUrl(url) {
  return new URL(url).searchParams.get('Criteria') || '';
}

test('Grace Life mixed-reference Criteria destination matches the classifier query', async ({ extensionWorker }) => {
  const result = await captureMixedReferenceDestinations(extensionWorker, mixedReferenceGraceLifeSelection);
  expect(result.decisionType).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/1ti/4/7/'),
    expect.stringContaining('/kjv/phl/2/12/')
  ]));

  const criteria = result.destinations.find(item => item.url.includes('Criteria='));
  expect(criteria).toBeTruthy();
  const actualQuery = mixedReferenceCriteriaQueryFromUrl(criteria.url);
  expect(actualQuery).not.toMatch(/\\+\\+\\+|\\(\\s*\\)/);
  expect(actualQuery).toBe(result.classifierQuery);
});


test('mixed references with trailing prose preserve the complete free gift Criteria query', async ({ extensionWorker }) => {
  const selection = 'Philippians 2:12 and John 3:16 — free gift';
  const result = await captureMixedReferenceDestinations(extensionWorker, selection);
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/phl/2/12/'),
    expect.stringContaining('/kjv/jhn/3/16/')
  ]));
  expect(result.destinations.filter(item => item.url.includes('Criteria='))).toHaveLength(1);
  const actualQuery = mixedReferenceCriteriaQueryFromUrl(result.destinations.find(item => item.url.includes('Criteria=')).url);
  expect(actualQuery).not.toBe('');
  expect(actualQuery).toBe(result.classifierQuery);
  expect(actualQuery).toContain('free gift');
});

test('ambiguous mixed-reference residual wording retains the classifier Criteria query', async ({ extensionWorker }) => {
  const selection = 'Romans 3:23, John 3:16, and the Lord Jesus Christ';
  const result = await captureMixedReferenceDestinations(extensionWorker, selection);
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.destinations.filter(item => item.url.includes('Criteria='))).toHaveLength(1);
  const actualQuery = mixedReferenceCriteriaQueryFromUrl(result.destinations.find(item => item.url.includes('Criteria=')).url);
  expect(actualQuery).not.toBe('');
  expect(actualQuery).toBe(result.classifierQuery);
  expect(actualQuery).not.toMatch(/\\+\\+\\+|\\(\\s*\\)/);
});
