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
    .toContain('https://www.blueletterbible.org/kjv/php/2/12/');

  await page.bringToFront();
  await runSelection(extensionWorker, 'the word of the LORD');
  await expect.poll(async () => (await getBlbUrls(extensionWorker)).some(url => {
    try { return new URL(url).pathname.toLowerCase().startsWith('/tools/multiverse.cfm'); }
    catch (_) { return false; }
  })).toBe(true);

  await page.bringToFront();
  await runSelection(extensionWorker, 'ordinary words absent from the KJV corpus');
  await expect.poll(async () => (await getBlbUrls(extensionWorker)).some(url => {
    try {
      const parsed = new URL(url);
      return parsed.pathname.toLowerCase().includes('/search/search.cfm')
        && parsed.searchParams.get('Criteria') === 'ordinary words absent from the KJV corpus';
    } catch (_) { return false; }
  })).toBe(true);
});
