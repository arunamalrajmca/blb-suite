const { test, expect } = require('./fixtures');

test('ordinary vocabulary skips DOM scans while ambiguous book-name selections are measured on social-feed layouts', async ({
  page, extensionStorage, extensionWorker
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

  console.log('BLB_SOCIAL_FEED_SELECTION_LATENCY ' + JSON.stringify(measurement));
  // The plain "John" measurement deliberately records the current cost of
  // resolving a book-name token without a nearby reference. It is not yet a
  // performance threshold: this audit test establishes a reproducible baseline.
});


test('ordinary double-clicks measure coordinate-local reference-token fallback scans on feed-like blocks', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled: true,
    doubleClickBlbSites: { 'example.com': true }
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Double-click feed scan fixture</title></head><body></body></html>'
  }));
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

  const doubleClickReady = () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    if (!Number.isInteger(tab?.id)) return false;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => typeof window.__blbSuiteDoubleClickBoundV2 === 'function'
    });
    return result?.result === true;
  });
  await expect.poll(doubleClickReady, { timeout: 15000 }).toBe(true);

  const measurement = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    if (!Number.isInteger(tab?.id)) throw new Error('Expected the double-click fixture tab');

    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: async () => {
        document.querySelector('#blb-doubleclick-feed-probe')?.remove();
        const block = document.createElement('p');
        block.id = 'blb-doubleclick-feed-probe';
        block.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;margin:0;padding:0;z-index:2147483647;background:white;color:black;';
        const text = document.createTextNode('ordinary ');
        block.appendChild(text);
        for (let index = 0; index < 240; index++) {
          const wrapper = document.createElement('div');
          const token = document.createElement('span');
          token.setAttribute('data-index', String(index));
          token.textContent = 'feedtoken' + index;
          wrapper.appendChild(token);
          block.appendChild(wrapper);
        }
        document.body.appendChild(block);

        let querySelectorCalls = 0;
        let matchedTokenCount = 0;
        let tokenRectReads = 0;
        const originalQuerySelectorAll = Element.prototype.querySelectorAll;
        const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect;
        Element.prototype.querySelectorAll = function (selector) {
          const result = originalQuerySelectorAll.call(this, selector);
          if (this === block && selector === '[data-index], .reference-token') {
            querySelectorCalls++;
            matchedTokenCount += result.length;
          }
          return result;
        };
        Element.prototype.getBoundingClientRect = function () {
          if (this.hasAttribute?.('data-index') || this.classList?.contains('reference-token')) tokenRectReads++;
          return originalGetBoundingClientRect.call(this);
        };

        try {
          const range = document.createRange();
          range.setStart(text, 0);
          range.setEnd(text, 'ordinary'.length);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          block.dispatchEvent(new MouseEvent('dblclick', {
            bubbles: true, cancelable: true, detail: 2, clientX: 1, clientY: 1
          }));
          await new Promise(resolve => requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          ));
        } finally {
          Element.prototype.querySelectorAll = originalQuerySelectorAll;
          Element.prototype.getBoundingClientRect = originalGetBoundingClientRect;
        }

        return { querySelectorCalls, matchedTokenCount, tokenRectReads };
      }
    });
    return result?.result || null;
  });

  expect(measurement).toBeTruthy();
  // Audit baseline only: the ordinary word should not resolve a Bible URL,
  // but the current coordinate fallback may still scan every token in the block.
  expect(measurement.querySelectorCalls).toBeGreaterThan(0);
  // The handler can perform multiple bounded passes while resolving the
  // physical target. Each pass sees the same 240 descendants; record the
  // actual pass count rather than assuming exactly one traversal.
  expect(measurement.matchedTokenCount).toBeGreaterThanOrEqual(240);
  expect(measurement.matchedTokenCount % 240).toBe(0);
  expect(measurement.tokenRectReads).toBeGreaterThanOrEqual(240);
  expect(measurement.tokenRectReads % 240).toBe(0);
  console.log('BLB_DOUBLECLICK_FEED_SCAN ' + JSON.stringify(measurement));
});
