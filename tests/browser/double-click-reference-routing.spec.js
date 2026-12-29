const { test, expect } = require('./fixtures');
const { waitForBlbTabPath } = require('./extension-test-helpers');

async function prepareDoubleClickPage(page, extensionStorage, extensionWorker, html) {
  await extensionStorage.set({
    masterEnabled: true,
    doubleClickBlbSites: { 'example.com': true }
  });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

  // Content scripts run in Chromium's isolated world. Playwright page.evaluate()
  // runs in the page's main world and cannot see the content script's window
  // properties, even when the listener is correctly installed. Use the
  // production activation path, then inspect the isolated world explicitly.
  const tabId = await extensionWorker.evaluate(async url => {
    const tabs = await chrome.tabs.query({ url });
    if (!tabs.length) throw new Error('Could not locate the double-click regression source tab');
    return tabs[0].id;
  }, 'https://example.com/');

  const activated = await extensionWorker.evaluate(id => ensureContentScriptInTab(id), tabId);
  expect(activated).toBe(true);
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: id },
      world: 'ISOLATED',
      func: () => typeof window.__blbSuiteDoubleClickBoundV2 === 'function'
    });
    return injected?.result === true;
  }, tabId), { timeout: 15000 }).toBe(true);

  await page.evaluate(markup => {
    const fixture = document.createElement('main');
    fixture.id = 'blb-double-click-routing-fixture';
    fixture.innerHTML = markup;
    document.body.appendChild(fixture);
  }, html);
}

async function expectExactBlbDestination(page, extensionWorker, selector, expectedPath) {
  await page.locator(selector).scrollIntoViewIfNeeded();
  await page.locator(selector).dblclick();
  const tab = await waitForBlbTabPath(extensionWorker, expectedPath);
  expect(new URL(tab.url).hostname).toBe('www.blueletterbible.org');
  expect(new URL(tab.url).pathname).toBe(expectedPath);
}

async function expectNoNewBlbDestination(extensionWorker, beforeIds) {
  await expect.poll(async () => extensionWorker.evaluate(ids =>
    chrome.tabs.query({}).then(tabs => tabs.filter(tab => !ids.includes(tab.id)).some(tab => {
      try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
      catch (_) { return false; }
    })), beforeIds
  ), { timeout: 1800 }).toBe(false);
}

test.describe('Double-click reference routing regression coverage', () => {
  test('ordinary book-name double-click opens the exact contextual verse range', async ({ page, extensionStorage, extensionWorker }) => {
    await prepareDoubleClickPage(page, extensionStorage, extensionWorker,
      '<article><p>Mary said these words: <strong id="book-token">Luke</strong> 1:46–47.</p></article>');
    await expectExactBlbDestination(page, extensionWorker, '#book-token', '/kjv/luk/1/46-47/');
  });

  test('chapter-number double-click preserves the exact reference context', async ({ page, extensionStorage, extensionWorker }) => {
    await prepareDoubleClickPage(page, extensionStorage, extensionWorker,
      '<article><p>Consider Luke <strong id="chapter-token">1</strong>:46–47 in context.</p></article>');
    await expectExactBlbDestination(page, extensionWorker, '#chapter-token', '/kjv/luk/1/46-47/');
  });

  test('verse-range double-click opens the exact range rather than the chapter first verse', async ({ page, extensionStorage, extensionWorker }) => {
    await prepareDoubleClickPage(page, extensionStorage, extensionWorker,
      '<article><p>Read Luke 1:<span id="verse-range-token">46–47</span> carefully.</p></article>');
    await expectExactBlbDestination(page, extensionWorker, '#verse-range-token', '/kjv/luk/1/46-47/');
  });

  test('abbreviated book-name double-click resolves the exact chapter and verse', async ({ page, extensionStorage, extensionWorker }) => {
    await prepareDoubleClickPage(page, extensionStorage, extensionWorker,
      '<article><p>Jesus teaches in <strong id="abbreviated-book-token">Mt</strong> 5:16.</p></article>');
    await expectExactBlbDestination(page, extensionWorker, '#abbreviated-book-token', '/kjv/mat/5/16/');
  });

  test('nested bold and italic markup does not change the clicked book token', async ({ page, extensionStorage, extensionWorker }) => {
    await prepareDoubleClickPage(page, extensionStorage, extensionWorker,
      '<article><p>Compare <em><strong><span id="nested-book-token">Luke</span></strong></em> 1:46–47.</p></article>');
    await expectExactBlbDestination(page, extensionWorker, '#nested-book-token', '/kjv/luk/1/46-47/');
  });

  test('ordinary prose words and unrelated numbers do not open Bible tabs', async ({ page, extensionStorage, extensionWorker }) => {
    await prepareDoubleClickPage(page, extensionStorage, extensionWorker,
      '<article><p><span id="ordinary-word">beautiful</span> creation was discussed in <span id="unrelated-number">2026</span>.</p></article>');
    const beforeIds = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
      tabs.filter(tab => {
        try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
        catch (_) { return false; }
      }).map(tab => tab.id)
    ));
    await page.locator('#ordinary-word').dblclick();
    await expectNoNewBlbDestination(extensionWorker, beforeIds);
    await page.locator('#unrelated-number').dblclick();
    await expectNoNewBlbDestination(extensionWorker, beforeIds);
  });
});
