const { test, expect } = require('./fixtures');

async function runSelection(extensionWorker, text) {
  return extensionWorker.evaluate(async selectionText => {
    const [tab] = await chrome.tabs.query({ active:true, currentWindow:true });
    if (!tab?.id) throw new Error('No active source tab');
    return openSharedSelectionAction({
      tabId:tab.id,
      tabUrl:tab.url || '',
      text:selectionText,
      behavior:{activeIfNew:true, activateExisting:true}
    });
  }, text);
}

async function getBlbUrls(extensionWorker) {
  return extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs.map(tab => tab.pendingUrl || tab.url || '').filter(url => {
      try { return new URL(url).hostname.endsWith('blueletterbible.org'); }
      catch (_) { return false; }
    });
  });
}

test('selection routing shares the omnibox exact KJV matcher and routes by verse count', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await expect(page.locator('body')).toBeVisible();

  const corpusAudit = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const single = findKjvPhraseMatches('your own salvation');
    const multiple = findKjvPhraseMatches('the word of the LORD');
    return {
      single:single.map(entry => entry.slice(0,3).map(Number)),
      multipleCount:multiple.length,
      omniboxSingle:findSingleKjvPhraseMatch('your own salvation')?.slice(0,3).map(Number) || null,
      omniboxMultiple:findSingleKjvPhraseMatch('the word of the LORD')
    };
  });
  expect(corpusAudit.single).toEqual([[50, 2, 12]]);
  expect(corpusAudit.multipleCount).toBeGreaterThan(1);
  expect(corpusAudit.omniboxSingle).toEqual([50, 2, 12]);
  expect(corpusAudit.omniboxMultiple).toBeNull();

  await runSelection(extensionWorker, 'your own salvation');
  await expect.poll(getBlbUrls.bind(null, extensionWorker))
    .toContain('https://www.blueletterbible.org/kjv/phl/2/12/');

  await page.bringToFront();
  await runSelection(extensionWorker, 'the word of the LORD');
  await expect.poll(async () => (await getBlbUrls(extensionWorker)).some(url => {
    try { return new URL(url).pathname.toLowerCase().startsWith('/tools/multiverse.cfm'); }
    catch (_) { return false; }
  })).toBe(true);

});

test('large paragraph selections route all extracted KJV terms together', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await expect(page.locator('body')).toBeVisible();

  const paragraph = 'Believers should work out your own salvation with fear and trembling. The word of the LORD endureth for ever.';
  const extraction = await extensionWorker.evaluate(async selectedText => {
    await ensureKjvVerseCorpusLoaded();
    const query = extractKjvPassageSearchQuery(selectedText);
    const decision = await classifySelectionForBlb(selectedText);
    const terms = [...String(query || '').matchAll(/"([^"]+)"/g)].map(match => match[1]);
    const termMatches = terms.map(term => ({
      term,
      refs:findKjvPhraseMatches(term).map(entry => entry.slice(0,3).map(Number))
    }));
    const uniqueRefs = new Map();
    for (const item of termMatches) {
      for (const ref of item.refs) uniqueRefs.set(ref.join(':'), ref);
    }
    return {query, decisionType:decision.type, terms, termMatches, refs:[...uniqueRefs.values()]};
  }, paragraph);

  expect(extraction.query).toBeTruthy();
  expect(extraction.decisionType).toBe('KJV_PASSAGE');
  expect(extraction.terms.length).toBeGreaterThan(1);
  expect(extraction.termMatches.every(item => item.refs.length > 0)).toBe(true);
  expect(extraction.refs).toContainEqual([50, 2, 12]);
  expect(extraction.refs).toContainEqual([60, 1, 25]);

  await runSelection(extensionWorker, paragraph);
  await expect.poll(async () => (await getBlbUrls(extensionWorker)).some(url => {
    try { return new URL(url).pathname.toLowerCase().startsWith('/tools/multiverse.cfm'); }
    catch (_) { return false; }
  })).toBe(true);
});

test('paragraph Criteria fallback is preserved when any extracted term is unmatched', async ({
  extensionWorker
}) => {
  const destinations = await extensionWorker.evaluate(async () => {
    const originalClassifier = classifySelectionForBlb;
    const originalOpenDestination = openBlbDestination;
    const originalOpenMultiVerse = openBlbMultiVerseRefs;
    const opened = [];
    classifySelectionForBlb = async () => ({
      valid:true,
      type:'KJV_PASSAGE',
      text:'paragraph selection',
      kjvPassageQuery:'"your own salvation" OR "phrase not found in the KJV corpus"'
    });
    openBlbDestination = async url => {
      opened.push(String(url));
      return {ok:true};
    };
    openBlbMultiVerseRefs = async () => {
      throw new Error('MultiVerse must not replace an incomplete Criteria query');
    };
    try {
      await openSelectedPdfBibleRefs(
        'A long paragraph with extracted KJV terms and additional prose.',
        {activeIfNew:true, activateExisting:true}
      );
      return opened;
    } finally {
      classifySelectionForBlb = originalClassifier;
      openBlbDestination = originalOpenDestination;
      openBlbMultiVerseRefs = originalOpenMultiVerse;
    }
  });

  expect(destinations).toHaveLength(1);
  const criteria = new URL(destinations[0]).searchParams.get('Criteria');
  expect(criteria).toBe('"your own salvation" OR "phrase not found in the KJV corpus"');
});
