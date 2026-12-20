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

test('single-word selections stay in Criteria Search even when the KJV match is unique', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await expect(page.locator('body')).toBeVisible();

  const match = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return findSingleKjvPhraseMatch('salvation')?.slice(0,3).map(Number) || null;
  });
  expect(match).toBeTruthy();

  await runSelection(extensionWorker, 'salvation');
  await expect.poll(getBlbUrls.bind(null, extensionWorker)).toContain(
    'https://www.blueletterbible.org/search/search.cfm?Criteria=salvation'
  );
  const urls = await getBlbUrls(extensionWorker);
  expect(urls.some(url => /MultiVerse\.cfm/i.test(url))).toBe(false);
  expect(urls.some(url => /\/kjv\//i.test(new URL(url).pathname))).toBe(false);
});

test('a single word outside the KJV vocabulary also stays in Criteria Search', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await expect(page.locator('body')).toBeVisible();

  const decision = await extensionWorker.evaluate(() => classifySelectionForBlb('quasar'));
  expect(decision).toMatchObject({valid:true, type:'KJV_WORD', text:'quasar'});

  await runSelection(extensionWorker, 'quasar');
  await expect.poll(async () => (await getBlbUrls(extensionWorker)).some(url => {
    try { return new URL(url).searchParams.get('Criteria') === 'quasar'; }
    catch (_) { return false; }
  })).toBe(true);
  const urls = await getBlbUrls(extensionWorker);
  expect(urls.some(url => /MultiVerse\\.cfm/i.test(url))).toBe(false);
  expect(urls.some(url => /\\/kjv\\//i.test(new URL(url).pathname))).toBe(false);
});

test('multi-match KJV phrases and paragraph-derived terms remain Criteria Search', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await expect(page.locator('body')).toBeVisible();

  await runSelection(extensionWorker, 'the word of the LORD');
  await expect.poll(async () => (await getBlbUrls(extensionWorker)).some(url => {
    try { return new URL(url).searchParams.has('Criteria'); }
    catch (_) { return false; }
  })).toBe(true);

  const urls = await getBlbUrls(extensionWorker);
  expect(urls.some(url => /MultiVerse\.cfm/i.test(url))).toBe(false);
  expect(urls.some(url => /\/kjv\//i.test(new URL(url).pathname))).toBe(false);
});

test('MultiVerse is reserved for multiple Bible references extracted from the selection', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await expect(page.locator('body')).toBeVisible();

  await runSelection(extensionWorker, 'Romans 3:10, Romans 3:28 and Romans 5:8');
  await expect.poll(async () => (await getBlbUrls(extensionWorker)).some(url => {
    try { return /MultiVerse\.cfm/i.test(new URL(url).pathname); }
    catch (_) { return false; }
  })).toBe(true);
});
