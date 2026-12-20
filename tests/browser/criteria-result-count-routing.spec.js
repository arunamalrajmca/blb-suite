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

async function getNewBlbUrls(extensionWorker, beforeIds) {
  return extensionWorker.evaluate(async ids => {
    const before = new Set(ids);
    const tabs = await chrome.tabs.query({});
    return tabs
      .filter(tab => !before.has(tab.id))
      .map(tab => tab.pendingUrl || tab.url || '')
      .filter(url => {
        try { return new URL(url).hostname.endsWith('blueletterbible.org'); }
        catch (_) { return false; }
      });
  }, beforeIds);
}

test('KJV selection routing follows matching verse count, regardless of phrase length', async ({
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
      multipleCount:multiple.length
    };
  });
  expect(corpusAudit.single).toEqual([[50, 2, 12]]);
  expect(corpusAudit.multipleCount).toBeGreaterThan(1);

  const beforeSingle = await extensionWorker.evaluate(() =>
    chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
  );
  await runSelection(extensionWorker, 'your own salvation');
  await expect.poll(async () => getNewBlbUrls(extensionWorker, beforeSingle))
    .toContain('https://www.blueletterbible.org/kjv/php/2/12/');

  await page.bringToFront();
  const afterSingle = await extensionWorker.evaluate(() =>
    chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
  );
  const beforeMultiple = [...afterSingle];
  await runSelection(extensionWorker, 'the word of the LORD');
  await expect.poll(async () => {
    const urls = await getNewBlbUrls(extensionWorker, beforeMultiple);
    return urls.some(url => {
      try { return new URL(url).pathname.toLowerCase().startsWith('/tools/multiverse.cfm'); }
      catch (_) { return false; }
    });
  }).toBe(true);
});
