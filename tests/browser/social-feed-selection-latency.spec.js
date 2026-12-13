const { test, expect } = require('./fixtures');

test('ordinary vocabulary skips DOM scans while ambiguous book-name selections are measured on social-feed layouts', async ({
  page, extensionStorage, extensionWorker, testInfo
}) => {
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: { 'example.com': true }
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Social feed selection latency fixture</title></head><body></body></html>'
  }));
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

  const contentScriptReady = () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    if (!Number.isInteger(tab?.id)) return false;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => window.__blbSuiteContentScriptLoadedV2 === true
    });
    return result?.result === true;
  });
  await expect.poll(contentScriptReady, { timeout: 15000 }).toBe(true);

  const measurement = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    if (!Number.isInteger(tab?.id)) throw new Error('Expected the social-feed fixture tab');

    const prepare = async (token, suffix) => {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'ISOLATED',
        args: [token, suffix],
        func: (selectedToken, selectedSuffix) => {
          if (!window.__blbSocialFeedStyleProbeInstalled) {
            const originalGetComputedStyle = window.getComputedStyle;
            window.__blbSocialFeedComputedStyleCalls = 0;
            window.getComputedStyle = function (...args) {
              window.__blbSocialFeedComputedStyleCalls++;
              return originalGetComputedStyle.apply(this, args);
            };
            window.__blbSocialFeedStyleProbeInstalled = true;
          }
          window.__blbSocialFeedComputedStyleCalls = 0;
          document.querySelector('#blb-social-feed-probe')?.remove();
          const article = document.createElement('article');
          article.id = 'blb-social-feed-probe';
          const paragraph = document.createElement('p');
          const selected = document.createElement('span');
          selected.textContent = selectedToken;
          paragraph.append(selected, document.createTextNode(selectedSuffix));
          // Model a deeply nested, virtualized social-feed caption. A needless
          // context pass would compute styles for every descendant.
          for (let index = 0; index < 240; index++) {
            const wrapper = document.createElement('div');
            const inline = document.createElement('span');
            inline.textContent = ' feed item ' + index;
            wrapper.appendChild(inline);
            paragraph.appendChild(wrapper);
          }
          article.appendChild(paragraph);
          document.body.appendChild(article);

          const range = document.createRange();
          range.selectNodeContents(selected);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        }
      });
    };

    const run = async (token, suffix) => {
      await prepare(token, suffix);
      const started = performance.now();
      const response = await chrome.tabs.sendMessage(tab.id, {
        type: 'blbSuiteResolveContextualSelection',
        selectionText: token
      });
      const durationMs = performance.now() - started;
      const [probe] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'ISOLATED',
        func: () => ({
          styleCalls: window.__blbSocialFeedComputedStyleCalls || 0,
          loveIsKjv: KJV_CORPUS_WORD_INDEX.has('love'),
          quuxIsKjv: KJV_CORPUS_WORD_INDEX.has('quux')
        })
      });
      return {
        token,
        durationMs: Number(durationMs.toFixed(3)),
        styleCalls: probe?.result?.styleCalls ?? -1,
        url: response?.reference?.url || null,
        loveIsKjv: probe?.result?.loveIsKjv,
        quuxIsKjv: probe?.result?.quuxIsKjv
      };
    };

    const kjvWord = await run('love', ' is a KJV vocabulary word.');
    const nonKjvWord = await run('quux', ' is an unrelated word.');
    const plainBookWord = await run('John', ' is a common name with no nearby verse reference.');
    const referenceWord = await run('John', ' 3:16');
    return { kjvWord, nonKjvWord, plainBookWord, referenceWord };
  });

  expect(measurement.kjvWord.loveIsKjv).toBe(true);
  expect(measurement.nonKjvWord.quuxIsKjv).toBe(false);
  expect(measurement.kjvWord.url).toBeNull();
  expect(measurement.nonKjvWord.url).toBeNull();
  expect(measurement.kjvWord.styleCalls).toBe(0);
  expect(measurement.nonKjvWord.styleCalls).toBe(0);
  expect(measurement.plainBookWord.url).toBeNull();
  // This is the candidate-token audit target: ordinary prose still enters
  // contextual layout inspection. Keep the count explicit so a later fix can
  // change this to a zero-work regression assertion.
  expect(measurement.plainBookWord.styleCalls).toBeGreaterThan(0);
  expect(measurement.referenceWord.url).toContain('/kjv/jhn/3/16/');
  expect(measurement.referenceWord.styleCalls).toBeGreaterThan(0);

  await testInfo.attach('selection-context-cost.json', {
    body: JSON.stringify(measurement, null, 2),
    contentType: 'application/json'
  });
  console.log('BLB_SOCIAL_FEED_SELECTION_LATENCY ' + JSON.stringify(measurement));
  // The plain "John" measurement deliberately records the current cost of
  // resolving a book-name token without a nearby reference. It is not yet a
  // performance threshold: this audit test establishes a reproducible baseline.
});
