const { test, expect } = require('./fixtures');

test('ordinary one-word selections skip expensive DOM context scans on social-feed layouts', async ({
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
      func: () => typeof getContextualBibleReference === 'function'
    });
    return result?.result === true;
  });
  await expect.poll(contentScriptReady, { timeout: 15000 }).toBe(true);

  const measurement = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    if (!Number.isInteger(tab?.id)) throw new Error('Expected the social-feed fixture tab');
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => {
        const originalGetComputedStyle = window.getComputedStyle;
        let computedStyleCalls = 0;
        window.getComputedStyle = function (...args) {
          computedStyleCalls++;
          return originalGetComputedStyle.apply(this, args);
        };

        const run = (token, suffix) => {
          const article = document.createElement('article');
          const paragraph = document.createElement('p');
          const selected = document.createElement('span');
          selected.textContent = token;
          paragraph.append(selected, document.createTextNode(suffix));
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

          const before = computedStyleCalls;
          const started = performance.now();
          const reference = getContextualBibleReference(token);
          const durationMs = performance.now() - started;
          const styleCalls = computedStyleCalls - before;
          article.remove();
          selection.removeAllRanges();
          return { token, durationMs: Number(durationMs.toFixed(3)), styleCalls, url: reference?.url || null };
        };

        const kjvWord = run('love', ' is a KJV vocabulary word.');
        const nonKjvWord = run('quux', ' is an unrelated word.');
        const referenceWord = run('John', ' 3:16');

        window.getComputedStyle = originalGetComputedStyle;
        return {
          kjvWord,
          nonKjvWord,
          referenceWord,
          loveIsKjv: KJV_CORPUS_WORD_INDEX.has('love'),
          quuxIsKjv: KJV_CORPUS_WORD_INDEX.has('quux')
        };
      }
    });
    return result?.result;
  });

  expect(measurement.loveIsKjv).toBe(true);
  expect(measurement.quuxIsKjv).toBe(false);
  expect(measurement.kjvWord.url).toBeNull();
  expect(measurement.nonKjvWord.url).toBeNull();
  expect(measurement.kjvWord.styleCalls).toBe(0);
  expect(measurement.nonKjvWord.styleCalls).toBe(0);
  expect(measurement.referenceWord.url).toContain('/kjv/jhn/3/16/');
  expect(measurement.referenceWord.styleCalls).toBeGreaterThan(0);

  console.log('BLB_SOCIAL_FEED_SELECTION_LATENCY ' + JSON.stringify(measurement));
});
