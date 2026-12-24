const { test, expect } = require('./fixtures');

// Exercise the user's real Show on BLB selection control on multiple unrelated
// webpage origins. The pages are deterministic HTML fixtures served at distinct
// HTTPS origins; no live publisher content or curated topical source is required.
async function waitForPageContentScript(extensionWorker, sourceUrl) {
  await expect.poll(() => extensionWorker.evaluate(async url => {
    const [tab] = await chrome.tabs.query({ url });
    if (!Number.isInteger(tab?.id)) return false;
    try {
      const [injected] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'ISOLATED',
        func: () => window.__blbSuiteContentScriptLoadedV2 === true
      });
      return injected?.result === true;
    } catch (_) {
      return false;
    }
  }, sourceUrl), {
    timeout: 15000,
    message: 'The extension content script should activate on ' + sourceUrl
  }).toBe(true);
}

const directVerseCases = [
  {
    hostname: 'www.gov.scot',
    path: '/news/selection-fixture',
    siteKey: 'gov.scot',
    title: 'Public information article',
    before: 'A general article includes this historical quotation:',
    selectedHtml: 'A soft answer turneth away wrath',
    expectedPath: '/kjv/pro/15/1/'
  },
  {
    hostname: 'www.gotquestions.org',
    path: '/article/selection-fixture',
    siteKey: 'gotquestions.org',
    title: 'Question and answer article',
    before: 'The article quotes a familiar line:',
    selectedHtml: 'The LORD is my shepherd; I shall not want',
    expectedPath: '/kjv/psa/23/1/'
  },
  {
    hostname: 'www.dailyverses.net',
    path: '/topic/selection-fixture',
    siteKey: 'dailyverses.net',
    title: 'Daily reading article',
    before: 'The selected clause is split by inline formatting:',
    selectedHtml: 'My grace is <em>sufficient</em> for thee',
    expectedPath: '/kjv/2co/12/9/'
  },
  {
    hostname: 'www.openbible.info',
    path: '/topics/selection-fixture',
    siteKey: 'openbible.info',
    title: 'Reference collection article',
    before: 'A separate article quotes:',
    selectedHtml: 'I am the way, the truth, and the life',
    expectedPath: '/kjv/jhn/14/6/'
  },
  {
    hostname: 'www.crossway.org',
    path: '/articles/selection-fixture',
    siteKey: 'crossway.org',
    title: 'Publisher article with a partial quotation',
    before: 'The quotation appears inside a blockquote:',
    selectedHtml: 'that he gave his <em>only begotten</em> <strong>Son</strong>',
    expectedPath: '/kjv/jhn/3/16/'
  }
];

for (const scenario of directVerseCases) {
  test('real Show on BLB selection opens the unique verse from ' + scenario.hostname, async ({
    page, extensionStorage, extensionWorker
  }) => {
    await extensionStorage.clear();
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { [scenario.siteKey]: true }
    });

    const sourceUrl = 'https://' + scenario.hostname + scenario.path;
    await page.route('https://' + scenario.hostname + '/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: [
        '<!doctype html><html><head><title>', scenario.title, '</title></head><body>',
        '<main><article><p>', scenario.before, '</p>',
        '<blockquote><p id="arbitrary-selection-target">', scenario.selectedHtml, '</p></blockquote>',
        '<p>This surrounding text is ordinary webpage content.</p>',
        '</article></main></body></html>'
      ].join('')
    }));

    await page.goto(sourceUrl, { waitUntil: 'domcontentloaded' });
    await waitForPageContentScript(extensionWorker, sourceUrl);

    const selectedText = await page.evaluate(() => {
      const target = document.getElementById('arbitrary-selection-target');
      if (!target) throw new Error('The arbitrary webpage selection fixture did not load');
      const range = document.createRange();
      range.selectNodeContents(target);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return selection.toString();
    });
    expect(selectedText.length).toBeGreaterThan(10);

    // Trigger the same document selection event used by the floating control.
    await page.dispatchEvent('body', 'mouseup');
    const showOnBlb = page.locator('#blb-suite-page-selection-button');
    await expect(showOnBlb).toBeVisible({ timeout: 15000 });

    // Invoke the actual injected control's click listener, not the background
    // shared-action helper. This covers selection capture, button state,
    // runtime messaging, routing, and destination-tab activation together.
    await showOnBlb.evaluate(button => button.click());

    await expect.poll(async () => extensionWorker.evaluate(expectedPath => {
      return chrome.tabs.query({}).then(tabs => {
        const matching = tabs.filter(tab => {
          const raw = String(tab.url || tab.pendingUrl || '');
          try {
            const url = new URL(raw);
            return url.hostname.endsWith('blueletterbible.org') &&
              url.pathname === expectedPath;
          } catch (_) {
            return false;
          }
        });
        return matching.map(tab => ({ url: tab.url || tab.pendingUrl || '', active: !!tab.active }));
      });
    }, scenario.expectedPath), {
      timeout: 15000,
      message: 'Show on BLB should open the expected unique verse from ' + scenario.hostname
    }).toContainEqual(expect.objectContaining({ active: true }));
  });
}

test('real Show on BLB selection keeps an ambiguous exact KJV quotation in Criteria Search on another origin', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'sermonindex.net': true }
  });

  const sourceUrl = 'https://www.sermonindex.net/articles/selection-fixture';
  await page.route('https://www.sermonindex.net/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><body><main><article>' +
      '<p>An article quotes a short KJV clause:</p>' +
      '<blockquote><p id="ambiguous-kjv-selection">The just shall live by faith</p></blockquote>' +
      '</article></main></body></html>'
  }));
  await page.goto(sourceUrl, { waitUntil: 'domcontentloaded' });
  await waitForPageContentScript(extensionWorker, sourceUrl);

  const selectedText = await page.evaluate(() => {
    const target = document.getElementById('ambiguous-kjv-selection');
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });
  expect(selectedText).toBe('The just shall live by faith');

  await page.dispatchEvent('body', 'mouseup');
  const showOnBlb = page.locator('#blb-suite-page-selection-button');
  await expect(showOnBlb).toBeVisible({ timeout: 15000 });
  await showOnBlb.evaluate(button => button.click());

  await expect.poll(async () => extensionWorker.evaluate(() => {
    return chrome.tabs.query({}).then(tabs => {
      const base = BLB_SEARCH_URL;
      return tabs
        .map(tab => ({ url: tab.url || tab.pendingUrl || '', active: !!tab.active }))
        .filter(tab => tab.url.startsWith(base) && new URL(tab.url).searchParams.has('Criteria'));
    });
  }), {
    timeout: 15000,
    message: 'Ambiguous exact KJV wording should open Criteria Search, not guess a verse'
  }).toEqual(expect.arrayContaining([expect.objectContaining({ active: true })]));
});
