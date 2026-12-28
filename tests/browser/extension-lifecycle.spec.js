const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const vm = require('node:vm');
const {
  removeTabById,
  waitForBlbTabPath,
  waitForNewMultiVerseTab,
  waitForNewBlbTabPathOnEvent,
  activateBlbTabForPath
} = require('./extension-test-helpers');

async function createLiveSelectionForPageButton(page, paragraphId) {
  await page.evaluate(id => {
    const paragraph = document.createElement('p');
    paragraph.id = id;
    paragraph.textContent = 'John 3:16';
    document.body.appendChild(paragraph);
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
  }, paragraphId);
}

test('MV3 service worker starts', async ({ context, extensionId }) => {
  expect(extensionId).toMatch(/^[a-z]{32}$/);
  expect(context.serviceWorkers().length).toBeGreaterThan(0);
});

test('KJV phrase candidate index loads only when Criteria phrase matching needs it', async ({ extensionWorker, extensionStorage }) => {
  await extensionStorage.set({ masterEnabled: true });
  const initial = await extensionWorker.evaluate(() => ({
    loaded: KJV_CORPUS_PHRASE_INDEX !== null,
    keys: KJV_CORPUS_PHRASE_INDEX ? Object.keys(KJV_CORPUS_PHRASE_INDEX).length : 0
  }));
  expect(initial).toEqual({ loaded: false, keys: 0 });

  const directReference = await extensionWorker.evaluate(async () => classifySelectionForBlb('John 3:16'));
  expect(directReference.valid).toBe(true);
  expect(directReference.type).toBe('REFERENCE');
  expect(await extensionWorker.evaluate(() => KJV_CORPUS_PHRASE_INDEX)).toBeNull();

  const bookOnly = await extensionWorker.evaluate(async () => classifySelectionForBlb('Psalms'));
  expect(bookOnly.valid).toBe(true);
  expect(bookOnly.type).toBe('BOOK');
  expect(await extensionWorker.evaluate(() => KJV_CORPUS_PHRASE_INDEX)).toBeNull();

  const singleWord = await extensionWorker.evaluate(async () => classifySelectionForBlb('Jesus'));
  expect(singleWord.valid).toBe(true);
  expect(singleWord.type).toBe('KJV_WORD');
  expect(await extensionWorker.evaluate(() => KJV_CORPUS_PHRASE_INDEX)).toBeNull();

  const directRange = await extensionWorker.evaluate(async () => classifySelectionForBlb('For God so loved the world'));
  expect(directRange.valid).toBe(true);
  expect(directRange.type).toBe('KJV_REFERENCE_RANGE');
  expect(directRange.directRef.url).toContain('/kjv/jhn/3/16');
  expect(await extensionWorker.evaluate(() => KJV_CORPUS_PHRASE_INDEX)).toBeNull();

  // A mixed explicit-reference + unquoted KJV phrase reaches the actual
  // Criteria phrase-index path without being consumed by contiguous-range
  // classification or the short-phrase whitelist.
  const mixedSelection = await extensionWorker.evaluate(async () =>
    classifySelectionForBlb('John 3:16 — called to be saints')
  );
  expect(mixedSelection.valid).toBe(true);
  expect(mixedSelection.type).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(mixedSelection.refs).toHaveLength(1);
  expect(mixedSelection.kjvPassageQuery).toContain('"called to be saints"');

  // Mixed explicit-reference selections use the residual-prose corpus scanner
  // and deliberately do not load the generated phrase candidate index.
  const afterMixedSelection = await extensionWorker.evaluate(() => ({
    loaded: KJV_CORPUS_PHRASE_INDEX !== null,
    keys: Object.keys(KJV_CORPUS_PHRASE_INDEX || {}).length
  }));
  expect(afterMixedSelection).toEqual({ loaded: false, keys: 0 });

  // An ordinary short KJV phrase outside the whitelist needs the generated
  // candidate index, so verify that the deferred asset loads on this path.
  const ordinaryPhrase = await extensionWorker.evaluate(async () =>
    classifySelectionForBlb('grace and peace')
  );
  expect(ordinaryPhrase.valid).toBe(true);
  expect(ordinaryPhrase.type).toBe('KJV_PASSAGE');
  expect(ordinaryPhrase.kjvPassageQuery).toContain('"grace and peace"');

  const loaded = await extensionWorker.evaluate(() => ({
    loaded: KJV_CORPUS_PHRASE_INDEX !== null,
    keys: Object.keys(KJV_CORPUS_PHRASE_INDEX || {}).length
  }));
  expect(loaded.loaded).toBe(true);
  expect(loaded.keys).toBeGreaterThan(0);
});
test('MultiVerse preserves all 4,201 unique verses across 22 batches', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const refs = [];
    for (const book of bookData) {
      for (let chapter = 1; chapter <= Number(book.chapterCount); chapter++) {
        const verseCount = Number(book.verses?.[chapter - 1] || 0);
        // Alternate verses so the input cannot collapse into one continuous
        // same-chapter range; stop at the exact stress-case size.
        for (let verse = 1; verse <= verseCount; verse += 2) {
          refs.push({ book: book.name, chapter, from: verse, to: verse });
          if (refs.length === 4201) break;
        }
        if (refs.length === 4201) break;
      }
      if (refs.length === 4201) break;
    }
    if (refs.length !== 4201) {
      throw new Error('Could not construct 4,201 valid unique KJV verses; built ' + refs.length);
    }

    const captured = [];
    const originalOpenBatch = openBlbMultiVerseRefsSingleBatch;
    openBlbMultiVerseRefsSingleBatch = async (_refs, _active, _allowSingleVerseBatch, _preferredTabId, preparedVerses) => {
      captured.push(Array.isArray(preparedVerses) ? preparedVerses.map(verse => ({...verse})) : []);
      return { ok: true, tabId: captured.length };
    };
    try {
      const opened = await openBlbMultiVerseRefs(refs, false);
      return {
        opened,
        batchSizes: captured.map(batch => batch.length),
        flattened: captured.flat().map(verse => [verse.bookNumber, verse.chapter, verse.from, verse.version]),
        inputCount: refs.length
      };
    } finally {
      openBlbMultiVerseRefsSingleBatch = originalOpenBatch;
    }
  });

  expect(result.inputCount).toBe(4201);
  expect(result.opened).toMatchObject({ ok: true, count: 4201, batchCount: 22, truncated: false });
  expect(result.batchSizes).toEqual([...Array(21).fill(200), 1]);
  expect(result.flattened).toHaveLength(4201);
  expect(new Set(result.flattened.map(verse => verse.join('|'))).size).toBe(4201);
});
 
test('popup loads from extension package', async ({ page, extensionId }) => {
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(page).toHaveTitle('KJV Scripture Tools');
  await expect(page.locator('body')).toBeVisible();
});

async function expectSourceCollectorAfterSiteOptIn({ page, extensionStorage, extensionWorker, site }) {
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { [site.host]: true },
    doubleClickBlbSites: {}
  });

  // The browser fixture adds these hosts to a worker-scoped test copy before
  // Chromium starts, so this checks the user-facing collector under real injection.
  await page.route(`https://www.${site.host}/**`, route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html><head><title>Fixture article</title></head><body><main><h1>Fixture article</h1><a href="https://www.${site.host}/John-3-16.html">John 3:16</a></main></body></html>`
  }));
  await page.goto(`https://www.${site.host}/fixture-article.html`, { waitUntil: 'domcontentloaded' });

  await expect.poll(async () => extensionWorker.evaluate(host => chrome.storage.local.get({
    pageSelectionButtonSites: {}
  }).then(saved => saved.pageSelectionButtonSites?.[host] === true), site.host
  ), { timeout: 10000 }).toBe(true);

  const button = page.locator(`#blb-suite-${site.key}-multiverse`);
  try {
    await expect(button).toBeVisible({ timeout: 10000 });
  } catch (error) {
    // Content scripts run in Chrome's isolated world, so page.evaluate() cannot
    // see their window markers. Inspect that same isolated world via scripting
    // to distinguish injection, module loading, and collector initialization.
    const diagnostics = await extensionWorker.evaluate(async ({ host, expectedButtonId }) => {
      const url = `https://www.${host}/fixture-article.html`;
      const tabs = await chrome.tabs.query({ url });
      const stored = await chrome.storage.local.get({ masterEnabled: true });
      const permissions = await chrome.permissions.getAll();
      if (!tabs[0]?.id) return { tabFound: false, stored, permissions };
      try {
        const [injected] = await chrome.scripting.executeScript({
          target: { tabId: tabs[0].id },
          world: 'ISOLATED',
          func: ({ expectedButtonId }) => ({
            fileExecuted: window.__blbSuiteContentScriptFileExecutedV3 === true,
            initializerEntered: window.__blbSuiteContentScriptLoadedV2 === true,
            collectorModuleType: typeof globalThis.BLBSourcePageCollectorModule,
            buttonPresent: Boolean(document.getElementById(expectedButtonId)),
            readyState: document.readyState,
            hostname: location.hostname,
            pathname: location.pathname
          }),
          args: [{ expectedButtonId }]
        });
        return { tabFound: true, stored, permissions, isolatedWorld: injected?.result };
      } catch (injectionError) {
        return { tabFound: true, stored, permissions, diagnosticInjectionError: String(injectionError) };
      }
    }, { host: site.host, expectedButtonId: `blb-suite-${site.key}-multiverse` });
    throw new Error(`${error.message}\nSource-page collector diagnostics: ${JSON.stringify(diagnostics)}`);
  }
  await expect(button).toHaveText('Open Bible References in BLB');
}
for (const site of [
  { host: 'gotquestions.org', key: 'gotquestions' },
  { host: 'christianity.com', key: 'christianity' },
  { host: 'crosswalk.com', key: 'crosswalk' },
  { host: 'enduringword.com', key: 'enduringword' }
]) {
  test(`source-page collector initializes on ${site.host} after site access is enabled`, async ({ page, context, extensionId, extensionStorage, extensionWorker }) => {
    await expectSourceCollectorAfterSiteOptIn({ page, context, extensionId, extensionStorage, extensionWorker, site });
  });
}


test.describe('Alt+B toggle enforcement', () => {
  async function selectReference(page) {
    await page.evaluate(() => {
      const el = document.createElement('p');
      el.id = 'blb-e2e-altb-reference';
      el.textContent = 'John 3:16';
      document.body.appendChild(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      el.focus?.();
    });
  }

  async function expectNoBlbReferenceTab(extensionWorker, timeout = 1500) {
    await new Promise(resolve => setTimeout(resolve, timeout));
    const found = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
      tabs.some(tab => {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          return url.hostname === 'www.blueletterbible.org' && url.pathname === '/kjv/jhn/3/16/';
        } catch (_) { return false; }
      })
    ));
    expect(found).toBe(false);
  }

  test('Alt+B toggle enforcement — OFF blocks the action on an external page', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'example.com': false }
    });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await selectReference(page);
    await page.bringToFront();
    // Playwright keyboard events do not reliably dispatch Chrome extension
    // command shortcuts in headless Chromium. Invoke the exact handler wired
    // to chrome.commands.onCommand so this test exercises its real gate.
    await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
    await expectNoBlbReferenceTab(extensionWorker);
  });

  test('Alt+B toggle enforcement — ON opens the selected reference on an external page', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'example.com': true }
    });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await selectReference(page);
    await page.bringToFront();
    // Invoke the same handler registered for Alt+B; keyboard simulation does
    // not trigger browser-level extension commands in headless Chromium.
    await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
    const blb = await waitForBlbTabPath(extensionWorker, '/kjv/jhn/3/16/');
    expect(new URL(blb.url).pathname).toBe('/kjv/jhn/3/16/');
  });

  test('Alt+B on BLB opens the selected reference without duplicating the passage tab', async ({ page, extensionStorage, extensionWorker }) => {
    await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>Controlled BLB test page</title></head><body><main>Controlled BLB test page</main></body></html>'
    }));
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'blueletterbible.org': true }
    });
    await page.goto('https://www.blueletterbible.org/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);
    await selectReference(page);
    await page.bringToFront();
    await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
    const blb = await waitForBlbTabPath(extensionWorker, '/kjv/jhn/3/16/');
    expect(new URL(blb.url).pathname).toBe('/kjv/jhn/3/16/');
    const matchingTabs = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
      tabs.filter(tab => {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          return url.hostname.replace(/^www\./i, '').toLowerCase() === 'blueletterbible.org'
            && url.pathname.replace(/\/$/, '') === '/kjv/jhn/3/16';
        } catch (_) { return false; }
      }).length
    ));
    expect(matchingTabs).toBe(1);
  });

  test('Facebook nested dir-auto reference resolves from book, chapter, and verse-range gestures', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const fixture = document.createElement('div');
      fixture.id = 'blb-e2e-facebook-dir-auto-reference';
      fixture.innerHTML = '<div role="article"><div data-ad-comet-preview="message"><div><div dir="auto"><span><span id="fb-book-luke">Luke</span></span> <span><span id="fb-chapter-luke" style="display:inline-block;padding:0 3px">1</span>:<span id="fb-range-luke">46–47</span></span>; <span><span id="fb-book-romans">Romans</span></span> <span><span id="fb-chapter-romans" style="display:inline-block;padding:0 3px">1</span>:<span id="fb-range-romans">3–4</span></span></div></div></div>';
      document.body.appendChild(fixture);
    });

    // Capture the page-world double-click target and native Selection at dispatch time.
    // These diagnostics help distinguish browser selection timing from resolver logic.
    await page.evaluate(() => {
      window.__blbDblClickDiagnostics = [];
      document.addEventListener('dblclick', event => {
        const selection = window.getSelection?.();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        const target = document.elementFromPoint(event.clientX, event.clientY) || event.target;
        const ancestors = [];
        let node = target;
        for (let depth = 0; node && depth < 8; depth++, node = node.parentElement) {
          ancestors.push({ tag: node.tagName, id: node.id || '', text: (node.textContent || '').slice(0, 240), html: node.outerHTML?.slice(0, 600) || '' });
        }
        window.__blbDblClickDiagnostics.push({
          target: { tag: event.target?.tagName, id: event.target?.id || '', text: event.target?.textContent || '' },
          pointTarget: { tag: target?.tagName, id: target?.id || '', text: target?.textContent || '' },
          client: { x: event.clientX, y: event.clientY },
          selection: selection?.toString() || '',
          collapsed: range?.collapsed ?? null,
          range: range ? { startNode: range.startContainer?.nodeName, startText: range.startContainer?.textContent || '', startOffset: range.startOffset, endNode: range.endContainer?.nodeName, endText: range.endContainer?.textContent || '', endOffset: range.endOffset } : null,
          ancestors
        });
      }, true);
    });

    // The uploaded Facebook DOM showed dir="auto" containers and deeply nested
    // spans. Exercise each visible token, while keeping both references adjacent.
    const gestures = [
      ['#fb-book-luke', '/kjv/luk/1/46-47/'],
      ['#fb-chapter-luke', '/kjv/luk/1/46-47/'],
      ['#fb-range-luke', '/kjv/luk/1/46-47/'],
      ['#fb-book-romans', '/kjv/rom/1/3-4/'],
      ['#fb-chapter-romans', '/kjv/rom/1/3-4/'],
      ['#fb-range-romans', '/kjv/rom/1/3-4/']
    ];

    for (const [selector, expectedPath] of gestures) {
      const before = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
        tabs.filter(tab => {
          try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
          catch (_) { return false; }
        }).map(tab => tab.id)
      ));
      await page.locator(selector).dblclick();
      try {
        await activateBlbTabForPath(extensionWorker, expectedPath, {
          fragment: selector,
          selector: '#blb-e2e-facebook-dir-auto-reference',
          selectedText: await page.evaluate(() => window.getSelection?.().toString() || '')
        });
      } catch (error) {
        console.error('Facebook double-click DOM/Selection diagnostics: ' + JSON.stringify({
          gesture: selector,
          expectedPath,
          fixture: await page.locator('#blb-e2e-facebook-dir-auto-reference').evaluate(el => el.outerHTML),
          events: await page.evaluate(() => window.__blbDblClickDiagnostics || []),
          finalSelection: await page.evaluate(() => window.getSelection?.().toString() || '')
        }));
        throw error;
      }
      const openedPaths = await extensionWorker.evaluate((beforeIds) => chrome.tabs.query({}).then(tabs =>
        tabs.filter(tab => !beforeIds.includes(tab.id)).map(tab => {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
          } catch (_) { return ''; }
        }).filter(Boolean)
      ), before);
      expect(openedPaths, selector + ': missing intended passage').toContain(expectedPath);
      const otherPassage = expectedPath === '/kjv/luk/1/46-47/' ? '/kjv/rom/1/3-4/' : '/kjv/luk/1/46-47/';
      expect(openedPaths, selector + ': opened the adjacent passage instead').not.toContain(otherPassage);

      await extensionWorker.evaluate((path) => chrome.tabs.query({}).then(async tabs => {
        for (const tab of tabs) {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            if (url.hostname.endsWith('blueletterbible.org') && url.pathname === path && tab.id != null) {
              await chrome.tabs.remove(tab.id);
            }
          } catch (_) {}
        }
      }), expectedPath);
    }
  });


  test('Facebook verse cues resolve complete ranges with lettered verse subdivisions', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    // Reproduce the article structure: the book/chapter citation precedes
    // several later "Verses" cues inside one Facebook-style message.
    await page.evaluate(() => {
      const fixture = document.createElement('div');
      fixture.id = 'blb-e2e-facebook-verse-cue-ranges';
      fixture.innerHTML = '<div class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl"><div><div tabindex="-1" class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl"><div><span class="x193iq5w xeuugli x13faqbe x1vvkbs x1xmvt09 x1f6kntn xvq8zen xo1l8bm xzsf02u">After having instructed Titus to hold fast the faithful word (<span class="html-span xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs"><em>Titus 1:9</em></span>), Paul continues:</span></div></div><div tabindex="-1" class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl"><div><span class="x193iq5w xeuugli x13faqbe x1vvkbs x1xmvt09 x1f6kntn xvq8zen xo1l8bm xzsf02u">“For there are many unruly and vain talkers and deceivers...”</span></div></div><div tabindex="-1" class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl"><div><span class="x193iq5w xeuugli x13faqbe x1vvkbs x1xmvt09 x1f6kntn xvq8zen xo1l8bm xzsf02u">Let’s break this down:</span></div></div><ul class="html-ul xexx8yu x18d9i69 x14z9mp x1lziwak xtaz4m5 x1e56ztr x1xmf6yo xyri2b x1mfogq2"><div tabindex="-1" class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl"><li class="html-li xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1n2onr6 x1sle589"><div><span class="x193iq5w xeuugli x13faqbe x1vvkbs x1xmvt09 x1f6kntn xvq8zen xo1l8bm xzsf02u">In what are <span class="html-span xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs"><em id="fb-titus-cue-10" class="html-em xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs x1k4tb9n">Verses 10-11</em></span> Paul follows with the potential need from the faithful word.</span></div></li></div><div tabindex="-1" class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl"><li><div><span class="x193iq5w xeuugli x13faqbe x1vvkbs x1xmvt09 x1f6kntn xvq8zen xo1l8bm xzsf02u">Paul’s instruction regarding those continuing to preach this message.</span></div></li></div><div tabindex="-1" class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl"><li><div><span class="x193iq5w xeuugli x13faqbe x1vvkbs x1xmvt09 x1f6kntn xvq8zen xo1l8bm xzsf02u">In what are <span class="html-span xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs"><em id="fb-titus-cue-12" class="html-em xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs x1k4tb9n">Verses 12-13a</em></span>, Paul makes a very odd statement about the Cretian prophet.</span></div></li></div><div tabindex="-1" class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl"><li><div><span class="x193iq5w xeuugli x13faqbe x1vvkbs x1xmvt09 x1f6kntn xvq8zen xo1l8bm xzsf02u">Following in what are <span class="html-span xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs"><em id="fb-titus-cue-13" class="html-em xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs x1k4tb9n">Verses 13b-14</em></span>, Paul provides the remedy.</span></div></li></div><div tabindex="-1" class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl"><li><div><span class="x193iq5w xeuugli x13faqbe x1vvkbs x1xmvt09 x1f6kntn xvq8zen xo1l8bm xzsf02u">In what are <span class="html-span xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs"><em id="fb-titus-cue-vs-upper" class="html-em xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs x1k4tb9n">VS. 10-11</em></span> the same range is referenced.</span></div></li></div><div tabindex="-1" class="html-div xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl"><li><div><span class="x193iq5w xeuugli x13faqbe x1vvkbs x1xmvt09 x1f6kntn xvq8zen xo1l8bm xzsf02u">In what are <span class="html-span xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs"><em id="fb-titus-cue-vs-lower" class="html-em xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b x18d9i69 x1c1uobl x1hl2dhg x16tdsg8 x1vvkbs x1k4tb9n">vs 12-13</em></span> the next range is referenced.</span></div></li></div></ul></div></div>';
      document.body.appendChild(fixture);
    });

    const gestures = [
      ['#fb-titus-cue-10', '/kjv/tit/1/10-11/'],
      ['#fb-titus-cue-12', '/kjv/tit/1/12-13/'],
      ['#fb-titus-cue-13', '/kjv/tit/1/13-14/'],
      ['#fb-titus-cue-vs-upper', '/kjv/tit/1/10-11/'],
      ['#fb-titus-cue-vs-lower', '/kjv/tit/1/12-13/']
    ];

    for (const [selector, expectedPath] of gestures) {
      if (selector === '#fb-titus-cue-10') {
        // Force Chromium's element-boundary caret shape seen with nested
        // Facebook inline wrappers; physical-token lookup must descend to
        // the text node rather than silently losing the clicked cue word.
        await page.evaluate(() => {
          const original = document.caretRangeFromPoint?.bind(document);
          document.caretRangeFromPoint = (x, y) => {
            const cue = document.querySelector('#fb-titus-cue-10');
            if (cue) {
              const range = document.createRange();
              range.setStart(cue, 0);
              range.collapse(true);
              return range;
            }
            return original?.(x, y) || null;
          };
        });
      }
      const before = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
        tabs.filter(tab => {
          try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
          catch (_) { return false; }
        }).map(tab => tab.id)
      ));
      // Facebook wraps the entire cue and range in one <em>, not a
      // dedicated element around the word. Scroll it into the viewport before
      // deriving physical coordinates; otherwise the pointer can hit earlier
      // page content when the fixture is appended below the fold.
      await page.locator(selector).scrollIntoViewIfNeeded();
      // Double-click the first word's actual text Range, matching the
      // supplied live Facebook markup.
      const cuePoint = await page.locator(selector).evaluate(element => {
        const textNode = [...element.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
        if (!textNode) throw new Error('Expected Facebook-style cue text node');
        const value = String(textNode.nodeValue || '');
        const end = value.search(/\s/);
        const wordEnd = end < 0 ? value.length : end;
        const range = document.createRange();
        range.setStart(textNode, 0);
        range.setEnd(textNode, wordEnd);
        const rect = range.getBoundingClientRect();
        return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
      });
      await page.mouse.dblclick(cuePoint.x, cuePoint.y);
      const clickedWord = await page.evaluate(() => window.getSelection?.().toString() || '');
      expect(clickedWord.trim().toLowerCase(), selector + ': physical double-click must select the cue word')
        .toBe(selector.includes('vs-') ? 'vs' : 'verses');
      if (selector === '#fb-titus-cue-10') {
        // Restore the real caret API after exercising the forced element-
        // boundary case; later gestures must resolve their own pointer target.
        await page.evaluate(() => {
          delete document.caretRangeFromPoint;
        });
      }
      await activateBlbTabForPath(extensionWorker, expectedPath, {
        fragment: selector,
        selector: '#blb-e2e-facebook-verse-cue-ranges',
        selectedText: await page.evaluate(() => window.getSelection?.().toString() || '')
      });
      const openedPaths = await extensionWorker.evaluate((beforeIds) => chrome.tabs.query({}).then(tabs =>
        tabs.filter(tab => !beforeIds.includes(tab.id)).map(tab => {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
          } catch (_) { return ''; }
        }).filter(Boolean)
      ), before);
      expect(openedPaths, selector + ': must open the complete contextual verse range').toContain(expectedPath);
      await extensionWorker.evaluate((path) => chrome.tabs.query({}).then(async tabs => {
        for (const tab of tabs) {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            if (url.hostname.endsWith('blueletterbible.org') && url.pathname === path && tab.id != null) {
              await chrome.tabs.remove(tab.id);
            }
          } catch (_) {}
        }
      }), expectedPath);
    }
  });

  test('Facebook verse cue context resolves a trusted double-click without mutating the live selection', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    await page.evaluate(() => {
      const fixture = document.createElement('div');
      fixture.id = 'blb-e2e-facebook-verse-cue-whitespace';
      fixture.innerHTML = '<div role="article"><div data-ad-comet-preview="message"><div><div dir="auto"><p><em>Context (<strong>Titus 1:9</strong>) continues.</em></p><p id="fb-cue-whitespace-line">In <strong><span id="fb-cue-whitespace-word">Verses</span></strong> 10–11 Paul identifies the false teachers.</p></div></div></div></div>';
      document.body.appendChild(fixture);
    });

    const before = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
      tabs.filter(tab => {
        try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
        catch (_) { return false; }
      }).map(tab => tab.id)
    ));

    await page.locator('#fb-cue-whitespace-word').dblclick();
    const selectionAfterGesture = await page.evaluate(() => window.getSelection()?.toString() || '');

    await activateBlbTabForPath(extensionWorker, '/kjv/tit/1/10-11/', {
      fragment: '#trusted-whitespace-cue',
      selector: '#blb-e2e-facebook-verse-cue-whitespace',
      selectedText: selectionAfterGesture
    });

    const selectionAfterResolution = await page.evaluate(() => window.getSelection()?.toString() || '');
    expect(selectionAfterResolution, 'range normalization must not mutate the browser selection')
      .toBe(selectionAfterGesture);

    await extensionWorker.evaluate((beforeIds) => chrome.tabs.query({}).then(async tabs => {
      for (const tab of tabs) {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          if (!beforeIds.includes(tab.id) && url.hostname.endsWith('blueletterbible.org') && tab.id != null) {
            await chrome.tabs.remove(tab.id);
          }
        } catch (_) {}
      }
    }), before);
  });

  test('Supply of Grace Substack Ephesians chapter context does not fall back to Ephesians 1:1', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    // Model the supplied Substack DOM: the sentence and adjacent chapter number
    // are inside one span, with the earlier Eph 5:19 reference in another paragraph.
    // The clicked book name must resolve against its local chapter context.
    await page.evaluate(() => {
      const fixture = document.createElement('div');
      fixture.id = 'blb-e2e-supplyofgrace-substack';
      fixture.innerHTML = '<div class="reader-content"><article><div class="body"><p class="paragraph">Eph 5:19 Speaking to yourselves in psalms and hymns and spiritual songs.</p><p class="paragraph"><span>the result of being filled with the Spirit. (Yes, there is truth in that — a Spirit-filled believer will naturally be like this with praise in his heart.) However, I think Paul is continuing to instruct us on things we are TO DO, as he has been doing throughout <span id="sog-ephesians">Ephesians</span> <span id="sog-chapter">5</span>.</span></p></div></article></div>';
      document.body.appendChild(fixture);
    });

    const before = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
      tabs.filter(tab => {
        try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
        catch (_) { return false; }
      }).map(tab => tab.id)
    ));

    await page.locator('#sog-ephesians').dblclick();
    try {
      await activateBlbTabForPath(extensionWorker, '/kjv/eph/5/', {
        fragment: '#sog-ephesians',
        selector: '#blb-e2e-supplyofgrace-substack',
        selectedText: await page.evaluate(() => window.getSelection?.().toString() || '')
      });
    } catch (error) {
      console.error('Supply of Grace Ephesians chapter-context diagnostics: ' + JSON.stringify({
        fixture: await page.locator('#blb-e2e-supplyofgrace-substack').evaluate(el => el.outerHTML),
        selectedText: await page.evaluate(() => window.getSelection?.().toString() || ''),
        tabs: await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs => tabs.map(tab => ({ id: tab.id, url: tab.url, pendingUrl: tab.pendingUrl }))))
      }));
      throw error;
    }

    const openedPaths = await extensionWorker.evaluate((beforeIds) => chrome.tabs.query({}).then(tabs =>
      tabs.filter(tab => !beforeIds.includes(tab.id)).map(tab => {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
        } catch (_) { return ''; }
      }).filter(Boolean)
    ), before);
    expect(
      openedPaths,
      'double-clicking Ephesians in "throughout Ephesians 5" must open chapter 5; diagnostics: ' +
        JSON.stringify({
          selectedText: await page.evaluate(() => window.getSelection?.().toString() || ''),
          articleDiagnostic: await page.locator('#blb-e2e-supplyofgrace-substack').getAttribute('data-blb-double-click-diagnostic'),
          openedPaths
        })
    ).toContain('/kjv/eph/5/');
    expect(openedPaths, 'must not fall back to Ephesians 1:1').not.toContain('/kjv/eph/1/1/');

    await extensionWorker.evaluate((paths) => chrome.tabs.query({}).then(async tabs => {
      for (const tab of tabs) {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          if (url.hostname.endsWith('blueletterbible.org') && paths.includes(url.pathname) && tab.id != null) {
            await chrome.tabs.remove(tab.id);
          }
        } catch (_) {}
      }
    }), ['/kjv/eph/5/', '/kjv/eph/1/1/']);
  });


  test('Facebook directional-format Revelation 20:1-10 resolves the whole range from book-name double-click', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    // Facebook can expose Bible references with directional-format controls and
    // nested spans. Reproduce the visible text: Revelation 20:1-10 KJV.
    await page.evaluate(() => {
      const fixture = document.createElement('div');
      fixture.id = 'blb-e2e-facebook-revelation-bidi';
      fixture.innerHTML = '<div dir="auto" id="fb-revelation-line"><span>\u202D\u202D</span><span id="fb-revelation-book">Revelation</span><span>\u202C </span><span id="fb-revelation-chapter">20</span><span>:</span><span id="fb-revelation-start">1</span><span>–</span><span id="fb-revelation-end">10</span><span> \u202D</span><span>KJV</span><span>\u202C</span></div>';
      document.body.appendChild(fixture);
    });

    const before = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
      tabs.filter(tab => {
        try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
        catch (_) { return false; }
      }).map(tab => tab.id)
    ));

    await page.locator('#fb-revelation-book').dblclick();
    try {
      await activateBlbTabForPath(extensionWorker, '/kjv/rev/20/1-10/', {
        fragment: '#fb-revelation-book',
        selector: '#blb-e2e-facebook-revelation-bidi',
        selectedText: await page.evaluate(() => window.getSelection?.().toString() || '')
      });
    } catch (error) {
      console.error('Facebook Revelation directional-format diagnostics: ' + JSON.stringify({
        fixture: await page.locator('#blb-e2e-facebook-revelation-bidi').evaluate(el => el.outerHTML),
        selectedText: await page.evaluate(() => window.getSelection?.().toString() || ''),
        tabs: await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs => tabs.map(tab => ({ id: tab.id, url: tab.url, pendingUrl: tab.pendingUrl }))))
      }));
      throw error;
    }

    const openedPaths = await extensionWorker.evaluate((beforeIds) => chrome.tabs.query({}).then(tabs =>
      tabs.filter(tab => !beforeIds.includes(tab.id)).map(tab => {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
        } catch (_) { return ''; }
      }).filter(Boolean)
    ), before);
    expect(openedPaths, 'double-clicking Revelation must resolve the entire 20:1-10 range').toContain('/kjv/rev/20/1-10/');
    expect(openedPaths, 'must not open the book default or a partial passage').not.toContain('/kjv/rev/1/1/');

    await extensionWorker.evaluate((paths) => chrome.tabs.query({}).then(async tabs => {
      for (const tab of tabs) {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          if (url.hostname.endsWith('blueletterbible.org') && paths.includes(url.pathname) && tab.id != null) {
            await chrome.tabs.remove(tab.id);
          }
        } catch (_) {}
      }
    }), ['/kjv/rev/20/1-10/', '/kjv/rev/1/1/']);
  });
});

test('Double-clicking the Mt abbreviation opens its complete chapter-and-verse range', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const paragraph = document.createElement('p');
    paragraph.id = 'blb-e2e-mt-abbreviation-range';
    paragraph.innerHTML = '<span id="target-mt-abbreviation">Mt</span>.10:32-33';
    document.body.appendChild(paragraph);
  });

  const beforeIds = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
    tabs.filter(tab => {
      try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
      catch (_) { return false; }
    }).map(tab => tab.id)
  ));

  await page.locator('#target-mt-abbreviation').dblclick();
  await activateBlbTabForPath(extensionWorker, '/kjv/mat/10/32-33/', {
    fragment: 'Mt',
    selector: '#blb-e2e-mt-abbreviation-range',
    selectedText: 'Mt'
  });

  const openedPaths = await extensionWorker.evaluate(ids => chrome.tabs.query({}).then(tabs =>
    tabs.filter(tab => !ids.includes(tab.id)).map(tab => {
      try {
        const url = new URL(String(tab.url || tab.pendingUrl || ''));
        return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
      } catch (_) { return ''; }
    }).filter(Boolean)
  ), beforeIds);
  expect(openedPaths).toContain('/kjv/mat/10/32-33/');
});

test('runtime content-script registrations update using the supported scripts-array API', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    // Use the statically granted BLB host and explicitly enable its site
    // feature. Reconciliation requires host access as well as a site setting;
    // Christianity.com's collector registration alone does not grant access.
    const settings = await chrome.storage.local.get({ pageSelectionButtonSites: {} });
    const previousSites = settings.pageSelectionButtonSites;
    const siteKey = normalizeSiteHostname(BLB_HOSTNAME);
    await chrome.storage.local.set({
      pageSelectionButtonSites: { ...previousSites, [siteKey]: true }
    });
    await reconcileRuntimeContentScriptRegistrations();

    const item = {
      url: 'https://www.blueletterbible.org/example',
      first: ['content.js'],
      second: ['content.js', 'redirect-scripttagger.js']
    };
    const pattern = originPatternForUrl(item.url);
    const id = runtimeContentScriptIdForPattern(pattern);
    try {
      await chrome.scripting.unregisterContentScripts({ ids: [id] }).catch(() => {});
      const firstRegistered = await ensureRuntimeContentScriptRegistered({ url: item.url, id: 1 }, item.first);
      const afterFirst = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      const secondRegistered = await ensureRuntimeContentScriptRegistered({ url: item.url, id: 1 }, item.second);
      const afterSecond = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      return {
        firstRegistered,
        secondRegistered,
        firstScripts: afterFirst[0]?.js || [],
        secondScripts: afterSecond[0]?.js || []
      };
    } finally {
      await chrome.scripting.unregisterContentScripts({ ids: [id] }).catch(() => {});
      await chrome.storage.local.set({ pageSelectionButtonSites: previousSites });
    }
  });

  expect(result).toMatchObject({
    firstRegistered: true,
    secondRegistered: true,
    firstScripts: ['content.js'],
    secondScripts: ['content.js', 'redirect-scripttagger.js']
  });
});

test('concurrent tabs serialize runtime script registration for the same origin', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const url = 'https://www.blueletterbible.org/kjv/jhn/3/16/';
    const pattern = originPatternForUrl(url);
    const id = runtimeContentScriptIdForPattern(pattern);
    const files = ['redirect-scripttagger.js'];
    const settings = await chrome.storage.local.get({pageSelectionButtonSites:{}});
    const previousSites = settings.pageSelectionButtonSites;
    const siteKey = normalizeSiteHostname(BLB_HOSTNAME);
    await chrome.storage.local.set({
      pageSelectionButtonSites:{...previousSites,[siteKey]:true}
    });
    await chrome.scripting.unregisterContentScripts({ids:[id]}).catch(() => {});
    try {
      const [first, second] = await Promise.all([
        ensureRuntimeContentScriptRegistered({url,id:101},files),
        ensureRuntimeContentScriptRegistered({url,id:102},files)
      ]);
      const registered = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
      return {first,second,scripts:registered[0]?.js || []};
    } finally {
      await chrome.scripting.unregisterContentScripts({ids:[id]}).catch(() => {});
      await chrome.storage.local.set({pageSelectionButtonSites:previousSites});
    }
  });

  expect(result).toEqual({
    first:true,
    second:true,
    scripts:['redirect-scripttagger.js']
  });
});

test('tab lifecycle errors are classified as benign injection races', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => ({
    closedTab:isTabUnavailableError(new Error('No tab with id: 1145301837')),
    missingTab:isTabUnavailableError(new Error('Tab 42 not found')),
    realInjectionFailure:isTabUnavailableError(new Error('Could not load file: content.js'))
  }));
  expect(result).toEqual({
    closedTab:true,
    missingTab:true,
    realInjectionFailure:false
  });
});

test('persisted runtime content-script registration audit reports missing files without changing registrations', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const before = await chrome.scripting.getRegisteredContentScripts();
    const audit = await auditPersistedRuntimeContentScriptRegistrations([
      {
        id:'blb-suite-audit-valid',
        matches:['https://example.com/*'],
        js:['content.js']
      },
      {
        id:'blb-suite-audit-stale',
        matches:['https://stale.example/*'],
        js:['content.js', 'missing-after-update.js']
      }
    ]);
    const after = await chrome.scripting.getRegisteredContentScripts();
    return {
      audit,
      beforeIds:before.map(script => script.id).sort(),
      afterIds:after.map(script => script.id).sort()
    };
  });

  expect(result.audit.registrationCount).toBe(2);
  expect(result.audit.checkedFileCount).toBe(2);
  expect(result.audit.invalidRegistrations).toEqual([{
    id:'blb-suite-audit-stale',
    matches:['https://stale.example/*'],
    world:'ISOLATED',
    missingFiles:['missing-after-update.js']
  }]);
  expect(result.beforeIds).toEqual(result.afterIds);
});

test('persisted registration audit runs only on install/update and browser startup events', () => {
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../../extension/background.js'), 'utf8');
  const startupAuditCall = source.lastIndexOf('schedulePersistedRuntimeContentScriptAudit();');
  const startupListenerStart = source.lastIndexOf('chrome.runtime.onStartup.addListener(', startupAuditCall);
  const installListener = 'chrome.runtime.onInstalled.addListener(() => schedulePersistedRuntimeContentScriptAudit());';
  const installListenerStart = source.indexOf(installListener, startupAuditCall);
  const installListenerEnd = source.indexOf(';', installListenerStart);
  expect(startupAuditCall).toBeGreaterThan(startupListenerStart);
  expect(installListenerStart).toBeGreaterThan(startupListenerStart);
  expect(installListenerEnd).toBeGreaterThan(installListenerStart);

  const listenerSource = source.slice(startupListenerStart, installListenerEnd + 1);
  const startupListeners = [];
  const installListeners = [];
  const scheduledAudits = [];
  const recoveredTabs = [];

  vm.runInNewContext(listenerSource, {
    chrome: {
      runtime: {
        onStartup: { addListener: listener => startupListeners.push(listener) },
        onInstalled: { addListener: listener => installListeners.push(listener) }
      }
    },
    recoverConfiguredTabsOnStartup: () => {
      recoveredTabs.push(true);
      return Promise.resolve();
    },
    schedulePersistedRuntimeContentScriptAudit: () => scheduledAudits.push(true),
    console: { error() {} }
  });

  expect(startupListeners).toHaveLength(1);
  expect(installListeners).toHaveLength(1);
  expect(scheduledAudits).toHaveLength(0);
  startupListeners[0]();
  expect(recoveredTabs).toHaveLength(1);
  expect(scheduledAudits).toHaveLength(1);
  installListeners[0]();
  expect(scheduledAudits).toHaveLength(2);
});

test('overlapping startup and install events share one persisted-registration audit', async ({ extensionWorker }) => {
  const count = await extensionWorker.evaluate(async () => {
    // Let any initial browser startup audit settle before installing a deferred
    // API response. Keep the next audit pending while the two explicit calls
    // overlap, so a late onStartup/onInstalled callback also joins that same
    // in-flight operation instead of making this assertion timing-sensitive.
    if (persistedRuntimeContentScriptAuditPromise) {
      await persistedRuntimeContentScriptAuditPromise;
    }

    const originalGetRegistered = chrome.scripting.getRegisteredContentScripts;
    let calls = 0;
    let releaseAudit;
    const wrappedGetRegistered = (...args) => {
      calls++;
      return new Promise((resolve, reject) => {
        releaseAudit = () => Promise.resolve(originalGetRegistered.apply(chrome.scripting, args))
          .then(resolve, reject);
      });
    };
    chrome.scripting.getRegisteredContentScripts = wrappedGetRegistered;
    if (chrome.scripting.getRegisteredContentScripts !== wrappedGetRegistered) {
      chrome.scripting.getRegisteredContentScripts = originalGetRegistered;
      throw new Error('Unable to instrument getRegisteredContentScripts for audit deduplication test');
    }

    try {
      const first = schedulePersistedRuntimeContentScriptAudit();
      const second = schedulePersistedRuntimeContentScriptAudit();
      await Promise.resolve();
      await Promise.resolve();
      const observedCalls = calls;
      if (typeof releaseAudit === 'function') releaseAudit();
      await Promise.all([first, second]);
      return observedCalls;
    } finally {
      if (typeof releaseAudit === 'function') releaseAudit();
      chrome.scripting.getRegisteredContentScripts = originalGetRegistered;
    }
  });

  expect(count).toBe(1);
});

test('extension update reconciliation reactivates configured existing tabs', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionWorker.evaluate(() => {
    globalThis.__blbSuiteUpdateReconciliationCalls = [];
    globalThis.__blbSuiteOriginalEnsureContentScriptInTab = ensureContentScriptInTab;
    globalThis.ensureContentScriptInTab = async tabId => {
      globalThis.__blbSuiteUpdateReconciliationCalls.push(tabId);
      return true;
    };
  });

  try {
    await extensionStorage.set({
      masterEnabled:true,
      pageSelectionButtonSites:{'example.com':true},
      doubleClickBlbSites:{},
      redirectEnabled:false
    });
    await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});

    const result = await extensionWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({url:'https://example.com/*'});
      const tabIds = tabs.map(tab => tab.id).filter(Number.isInteger);
      const reconciliation = await injectConfiguredTabsAfterExtensionUpdate();
      return {
        tabIds,
        reconciliation,
        calls:globalThis.__blbSuiteUpdateReconciliationCalls.slice()
      };
    });

    expect(result.tabIds.length).toBeGreaterThan(0);
    expect(result.reconciliation.eligibleTabIds).toEqual(expect.arrayContaining(result.tabIds));
    expect(result.reconciliation.activatedTabIds).toEqual(expect.arrayContaining(result.tabIds));
    expect(result.calls).toEqual(expect.arrayContaining(result.tabIds));
  } finally {
    await extensionWorker.evaluate(() => {
      if (globalThis.__blbSuiteOriginalEnsureContentScriptInTab) {
        globalThis.ensureContentScriptInTab = globalThis.__blbSuiteOriginalEnsureContentScriptInTab;
      }
      delete globalThis.__blbSuiteOriginalEnsureContentScriptInTab;
      delete globalThis.__blbSuiteUpdateReconciliationCalls;
    });
  }
});

test('selection messaging retries only deduplicated requests after a transient No SW error', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{}
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await page.waitForTimeout(1000);

  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  const injectedResults = await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},
    world:'ISOLATED',
    func:async () => {
      let selectionAttempts = 0;
      const selectionResponse = await sendRuntimeMessageWithRetry(
        {type:'blbSuiteOpenSelectionText', requestId:'e2e-no-sw-retry', text:'John 3:16'},
        async () => {
          selectionAttempts++;
          if (selectionAttempts === 1) throw new Error('No SW');
          return {ok:true};
        }
      );

      let ordinaryAttempts = 0;
      await sendRuntimeMessageWithRetry(
        {type:'blbSuiteSyncSelectionContextMenu'},
        async () => {
          ordinaryAttempts++;
          throw new Error('No SW');
        }
      );
      return {selectionAttempts, selectionResponse, ordinaryAttempts};
    }
  }), tabId);
  expect(injectedResults).toHaveLength(1);
  const {result} = injectedResults[0];

  expect(result).toEqual({
    selectionAttempts:2,
    selectionResponse:{ok:true},
    ordinaryAttempts:1
  });
});


test('reinjecting the current content bundle replaces a stale Show on BLB control and restores messaging', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{}
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  // The floating control is created lazily only after a live selection.
  await createLiveSelectionForPageButton(page, 'blb-e2e-pre-reload-show-on-blb');
  const button = page.locator('#blb-suite-page-selection-button');
  await expect(button).toBeAttached({timeout:10000});
  await page.evaluate(() => {
    window.__blbSuitePreReloadButton = document.getElementById('blb-suite-page-selection-button');
  });

  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  await extensionWorker.evaluate(async id => {
    // This is the same reinjection path used when the background worker finds
    // that an already-open tab no longer answers its content-script refresh.
    await chrome.scripting.executeScript({
      target:{tabId:id},
      files:BLB_CONTENT_SCRIPT_FILES
    });
  }, tabId);

  await page.waitForFunction(() => {
    const previous = window.__blbSuitePreReloadButton;
    const current = document.getElementById('blb-suite-page-selection-button');
    return !!previous && !previous.isConnected && !!current && current !== previous;
  }, null, {timeout:10000});

  await page.evaluate(() => {
    const paragraph = document.createElement('p');
    paragraph.id = 'blb-e2e-reinjected-show-on-blb';
    paragraph.textContent = 'John 3:16';
    document.body.appendChild(paragraph);
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
  });
  await expect(button).toBeVisible({timeout:10000});
  await button.click();
  await activateBlbTabForPath(extensionWorker, '/kjv/jhn/3/16/', {
    fragment:'John 3:16',
    selector:'#blb-e2e-reinjected-show-on-blb',
    selectedText:'John 3:16'
  });
});

test('@failure-first MultiVerse reports a failed batch and succeeds when the transient batch failure is retried', async ({ extensionWorker }) => {
  const outcome = await extensionWorker.evaluate(async () => {
    const refs = [];
    for (const book of bookData) {
      for (let chapter = 1; chapter <= Number(book.chapterCount); chapter++) {
        const verseCount = Number(book.verses?.[chapter - 1] || 0);
        for (let verse = 1; verse <= verseCount; verse += 2) {
          refs.push({ book: book.name, chapter, from: verse, to: verse });
          if (refs.length === 201) break;
        }
        if (refs.length === 201) break;
      }
      if (refs.length === 201) break;
    }
    if (refs.length !== 201) {
      throw new Error('Could not construct 201 valid unique KJV verses; built ' + refs.length);
    }

    const originalOpenBatch = openBlbMultiVerseRefsSingleBatch;
    let failSecondBatchOnce = true;
    const attempts = [];
    openBlbMultiVerseRefsSingleBatch = async (_refs, _active, _allowSingleVerseBatch, _preferredTabId, preparedVerses) => {
      const batchSize = Array.isArray(preparedVerses) ? preparedVerses.length : 0;
      attempts.push(batchSize);
      if (batchSize === 1 && failSecondBatchOnce) {
        failSecondBatchOnce = false;
        return { ok: false, reason: 'injected-transient-batch-failure' };
      }
      return { ok: true, tabId: attempts.length };
    };

    try {
      const first = await openBlbMultiVerseRefs(refs, false);
      const attemptsAfterFirst = [...attempts];
      const second = await openBlbMultiVerseRefs(refs, false);
      return {
        first,
        second,
        attemptsAfterFirst,
        allAttempts: attempts
      };
    } finally {
      openBlbMultiVerseRefsSingleBatch = originalOpenBatch;
    }
  });

  expect(outcome.attemptsAfterFirst).toEqual([200, 1]);
  expect(outcome.first).toMatchObject({
    ok: false,
    reason: 'injected-transient-batch-failure',
    count: 200,
    batchCount: 1,
    failedBatch: 2
  });
  expect(outcome.allAttempts).toEqual([200, 1, 200, 1]);
  expect(outcome.second).toMatchObject({
    ok: true,
    count: 201,
    batchCount: 2,
    truncated: false
  });
});


test('@failure-first Right-click preserves a selected reference after transient failure and succeeds on retry', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{},
    redirectEnabled:false
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  // Wait for the resident page-selection message handler before exercising
  // the failure/retry path; DOM fallback reads must not hide an unready bundle.
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) return false;
    try {
      const response = await chrome.tabs.sendMessage(tab.id,{type:'blbSuiteRefreshSiteFeatures'});
      return response?.ok === true;
    } catch (_) {
      return false;
    }
  }), {timeout:10000}).toBe(true);
  await page.evaluate(() => {
    const p=document.createElement('p');
    p.id='right-click-recovery-reference';
    p.textContent='John 3:16';
    document.body.appendChild(p);
    const range=document.createRange();
    range.selectNodeContents(p);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const outcome=await extensionWorker.evaluate(async () => {
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const original=openSharedSelectionAction;
    let failOnce=true;
    let calls=0;
    openSharedSelectionAction=async (...args) => {
      calls++;
      if (failOnce) {
        failOnce=false;
        throw new Error('injected transient right-click destination failure');
      }
      return original(...args);
    };
    const info={menuItemId:'blb-suite-web-selection',selectionText:'John 3:16'};
    const tabInfo={id:tab.id,url:tab.url,title:tab.title};
    try {
      await handleBlbSelectionContextMenuClick(info,tabInfo);
      const afterFailure=await getActiveTabSelection(tab.id);
      await handleBlbSelectionContextMenuClick(info,tabInfo);
      const afterRetry=await getActiveTabSelection(tab.id);
      return {calls,afterFailure,afterRetry};
    } finally {
      openSharedSelectionAction=original;
    }
  });
  expect(outcome.calls).toBe(2);
  expect(outcome.afterFailure).toBe('John 3:16');
  expect(outcome.afterRetry).toBe('');
  await activateBlbTabForPath(extensionWorker,'/kjv/jhn/3/16/',{
    fragment:'John 3:16',
    selector:'#right-click-recovery-reference',
    selectedText:'John 3:16'
  });
});

test('@failure-first Alt+B preserves a selected reference after transient failure and succeeds on retry', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{},
    redirectEnabled:false
  });
  await page.goto('https://example.com/',{waitUntil:'domcontentloaded'});
  // The retry path must be exercised only after the content script has installed
  // its selection-clear message listener in this document.
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) return false;
    try {
      const response = await chrome.tabs.sendMessage(tab.id,{type:'blbSuiteRefreshSiteFeatures'});
      return response?.ok === true;
    } catch (_) {
      return false;
    }
  }), {timeout:10000}).toBe(true);
  await page.evaluate(() => {
    const p=document.createElement('p');
    p.id='alt-b-recovery-reference';
    p.textContent='John 3:16';
    document.body.appendChild(p);
    const range=document.createRange();
    range.selectNodeContents(p);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const outcome=await extensionWorker.evaluate(async () => {
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const original=openSharedSelectionAction;
    let failOnce=true;
    let calls=0;
    openSharedSelectionAction=async (...args) => {
      calls++;
      if (failOnce) {
        failOnce=false;
        throw new Error('injected transient Alt+B destination failure');
      }
      return original(...args);
    };
    try {
      const first=await handleOpenBibleSelectionCommand();
      const afterFailure=await getActiveTabSelection(tab.id);
      const second=await handleOpenBibleSelectionCommand();
      const afterRetry=await getActiveTabSelection(tab.id);
      return {calls,first,second,afterFailure,afterRetry};
    } finally {
      openSharedSelectionAction=original;
    }
  });
  expect(outcome.calls).toBe(2);
  expect(outcome.first.ok).toBe(false);
  expect(outcome.afterFailure).toBe('John 3:16');
  expect(outcome.second.ok).toBe(true);
  expect(outcome.afterRetry).toBe('');
  await activateBlbTabForPath(extensionWorker,'/kjv/jhn/3/16/',{
    fragment:'John 3:16',
    selector:'#alt-b-recovery-reference',
    selectedText:'John 3:16'
  });
});

test('@failure-first Double-click reports a transient destination failure and succeeds on a fresh retry', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{'example.com':true},
    redirectEnabled:false
  });
  await page.goto('https://example.com/',{waitUntil:'domcontentloaded'});
  await page.evaluate(() => {
    const p=document.createElement('p');
    p.id='double-click-recovery-reference';
    p.textContent='John 3:16';
    document.body.appendChild(p);
    const range=document.createRange();
    range.selectNodeContents(p);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const tabId=await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  const outcome=await extensionWorker.evaluate(async id => {
    const original=openBlbDestination;
    let failOnce=true;
    let calls=0;
    openBlbDestination=async (...args) => {
      calls++;
      if (failOnce) {
        failOnce=false;
        throw new Error('injected transient Double-click destination failure');
      }
      return original(...args);
    };
    const send=async requestId => {
      const [injected]=await chrome.scripting.executeScript({
        target:{tabId:id},
        world:'ISOLATED',
        func:async payload => chrome.runtime.sendMessage(payload),
        args:[{
          type:'blbSuiteOpenDoubleClickSelectionText',
          text:'John 3:16',
          contextualReference:{url:'https://www.blueletterbible.org/kjv/jhn/3/16/'},
          contextualReferenceResolved:true,
          requestId,
          tabBehavior:{activeIfNew:true,activateExisting:true}
        }]
      });
      return injected?.result;
    };
    try {
      const first=await send('dblclick-recovery-first-'+Date.now());
      const second=await send('dblclick-recovery-second-'+Date.now());
      return {calls,first,second};
    } finally {
      openBlbDestination=original;
    }
  },tabId);
  expect(outcome.calls).toBe(2);
  expect(outcome.first).toMatchObject({ok:false});
  expect(outcome.second).toMatchObject({ok:true,contextual:true,actionSource:'double-click'});
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() || '')).toBe('John 3:16');
  await activateBlbTabForPath(extensionWorker,'/kjv/jhn/3/16/',{
    fragment:'John 3:16',
    selector:'#double-click-recovery-reference',
    selectedText:'John 3:16'
  });
});

test('tab replacement preserves BLB, ScriptTagger, and MultiVerse destination identity', async ({ extensionWorker, extensionStorage }) => {
  await extensionStorage.clear();
  const outcome = await extensionWorker.evaluate(async () => {
    // The replacement migration now verifies that the destination tab is
    // still live before retaining migrated state. Use real browser tab IDs
    // rather than synthetic IDs so this test exercises that production guard.
    const removedTab = await chrome.tabs.create({url:'about:blank',active:false});
    const addedTab = await chrome.tabs.create({url:'about:blank',active:false});
    const removed = removedTab.id;
    const added = addedTab.id;
    try {
      blbLogicalTabRegistry.clear();
      intentionalNewBlbTabs.clear();
      scriptTaggerDestinationTabs.clear();
      rememberBlbTab('blb|kjv|john|3|16', removed);
      intentionalNewBlbTabs.add(removed);
      scriptTaggerDestinationTabs.set('script-tagger|kjv|jhn|3|16', removed);
      await chrome.storage.local.set({
        blbSuiteMultiVerseTabSets: {
          [String(removed)]: {key:'multiverse|genesis|1', refs:[{book:'Genesis',chapter:1,from:1,to:1}]}
        },
        blbSuitePendingMultiVerseRefsByTab: {
          [String(removed)]: [{book:'Genesis',chapter:1,from:1,to:1}]
        }
      });

      await handleReplacedTabIdentity(added, removed);
      const storage = await chrome.storage.local.get({
        blbSuiteMultiVerseTabSets:{},
        blbSuitePendingMultiVerseRefsByTab:{}
      });
      return {
        ids:{removed,added},
        blbTab:blbLogicalTabRegistry.get('blb|kjv|john|3|16'),
        intentional: intentionalNewBlbTabs.has(added) && !intentionalNewBlbTabs.has(removed),
        scriptTagger:scriptTaggerDestinationTabs.get('script-tagger|kjv|jhn|3|16'),
        multiVerse:storage.blbSuiteMultiVerseTabSets,
        pendingRefs:storage.blbSuitePendingMultiVerseRefsByTab
      };
    } finally {
      await Promise.all([removed, added].map(tabId =>
        chrome.tabs.remove(tabId).catch(() => {})
      ));
    }
  });
  const ids = outcome.ids;
  const result = outcome;

  expect(result.blbTab).toBe(ids.added);
  expect(result.intentional).toBe(true);
  expect(result.scriptTagger).toBe(ids.added);
  expect(result.multiVerse[String(ids.added)]).toMatchObject({key:'multiverse|genesis|1'});
  expect(result.multiVerse[String(ids.removed)]).toBeUndefined();
  expect(result.pendingRefs[String(ids.added)]).toHaveLength(1);
  expect(result.pendingRefs[String(ids.removed)]).toBeUndefined();
});

test('closing remembered BLB and ScriptTagger destination tabs clears their mappings and permits fresh opens', async ({
  extensionWorker
}) => {
  const result = await extensionWorker.evaluate(async () => {
    const blbUrl = 'https://www.blueletterbible.org/kjv/jhn/3/16/';
    const scriptTaggerUrl = 'https://www.blueletterbible.org/kjv/rom/8/28/';
    const blbKey = canonicalBlbTabKey(blbUrl);
    const scriptTaggerKey = canonicalScriptTaggerDestinationKey(scriptTaggerUrl);
    const createdTabIds = [];

    try {
      const firstBlb = await openBlbDestination(blbUrl, true, true);
      createdTabIds.push(firstBlb.id);
      const firstScriptTagger = await openScriptTaggerDestination(scriptTaggerUrl);
      createdTabIds.push(firstScriptTagger.id);

      if (blbLogicalTabRegistry.get(blbKey) !== firstBlb.id) {
        throw new Error('BLB destination was not recorded in its reuse registry');
      }
      if (scriptTaggerDestinationTabs.get(scriptTaggerKey) !== firstScriptTagger.id) {
        throw new Error('ScriptTagger destination was not recorded in its reuse registry');
      }

      await chrome.tabs.remove(firstBlb.id);
      await chrome.tabs.remove(firstScriptTagger.id);

      // onRemoved must clear both independent registries before a later
      // selection can accidentally reuse a closed destination.
      for (let attempt = 0; attempt < 40; attempt++) {
        if (!blbLogicalTabRegistry.has(blbKey) &&
            !scriptTaggerDestinationTabs.has(scriptTaggerKey)) break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      const mappingsCleared =
        !blbLogicalTabRegistry.has(blbKey) &&
        !scriptTaggerDestinationTabs.has(scriptTaggerKey);

      const secondBlb = await openBlbDestination(blbUrl, true, true);
      createdTabIds.push(secondBlb.id);
      const secondScriptTagger = await openScriptTaggerDestination(scriptTaggerUrl);
      createdTabIds.push(secondScriptTagger.id);

      const tabs = await chrome.tabs.query({});
      const secondBlbTab = tabs.find(tab => tab.id === secondBlb.id);
      const secondScriptTaggerTab = tabs.find(tab => tab.id === secondScriptTagger.id);
      return {
        mappingsCleared,
        blbReopenedWithFreshTab: secondBlb.id !== firstBlb.id &&
          canonicalBlbTabKey(secondBlbTab?.url || secondBlbTab?.pendingUrl || '') === blbKey,
        scriptTaggerReopenedWithFreshTab: secondScriptTagger.id !== firstScriptTagger.id &&
          canonicalScriptTaggerDestinationKey(secondScriptTaggerTab?.url || secondScriptTaggerTab?.pendingUrl || '') === scriptTaggerKey
      };
    } finally {
      await Promise.all(createdTabIds.map(id => chrome.tabs.remove(id).catch(() => {})));
    }
  });

  expect(result).toEqual({
    mappingsCleared: true,
    blbReopenedWithFreshTab: true,
    scriptTaggerReopenedWithFreshTab: true
  });
});

test('closing multiple MultiVerse tabs clears only their persisted reservations and pending references', async ({
  extensionWorker
}) => {
  const result = await extensionWorker.evaluate(async () => {
    const first = await chrome.tabs.create({url:'about:blank',active:false});
    const second = await chrome.tabs.create({url:'about:blank',active:false});
    const survivor = await chrome.tabs.create({url:'about:blank',active:false});
    const refs = id => [{book:'Genesis',chapter:1,from:1,to:1,requestId:`close-cleanup-${id}`}];

    await chrome.storage.local.set({
      blbSuiteMultiVerseTabSets: {
        [String(first.id)]: {key:'multiverse|genesis|1|first',refs:refs(first.id)},
        [String(second.id)]: {key:'multiverse|genesis|1|second',refs:refs(second.id)},
        [String(survivor.id)]: {key:'multiverse|genesis|1|survivor',refs:refs(survivor.id)}
      },
      blbSuitePendingMultiVerseRefsByTab: {
        [String(first.id)]: refs(first.id),
        [String(second.id)]: refs(second.id),
        [String(survivor.id)]: refs(survivor.id)
      }
    });

    // Close both destinations in the same turn. Each onRemoved callback
    // performs asynchronous read-modify-write cleanup; the serialized queues
    // must not let one callback restore the other tab's stale reservation.
    await chrome.tabs.remove([first.id,second.id]);

    try {
      for (let attempt=0; attempt<80; attempt++) {
        const data=await chrome.storage.local.get({
          blbSuiteMultiVerseTabSets:{},
          blbSuitePendingMultiVerseRefsByTab:{}
        });
        const tracked=data.blbSuiteMultiVerseTabSets || {};
        const pending=data.blbSuitePendingMultiVerseRefsByTab || {};
        if (!tracked[String(first.id)] && !tracked[String(second.id)] &&
            !pending[String(first.id)] && !pending[String(second.id)]) {
          return {
            firstCleared:!tracked[String(first.id)] && !pending[String(first.id)],
            secondCleared:!tracked[String(second.id)] && !pending[String(second.id)],
            survivorPreserved:tracked[String(survivor.id)]?.key==='multiverse|genesis|1|survivor' &&
              pending[String(survivor.id)]?.[0]?.requestId===`close-cleanup-${survivor.id}`
          };
        }
        await new Promise(resolve=>setTimeout(resolve,25));
      }
      throw new Error('Timed out waiting for closed MultiVerse tab reservations to be removed');
    } finally {
      await chrome.tabs.remove(survivor.id).catch(()=>{});
    }
  });

  expect(result).toEqual({
    firstCleared:true,
    secondCleared:true,
    survivorPreserved:true
  });
});


test('source-page collector tears down prior observers and storage listeners on bundle reinjection', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'gotquestions.org': true },
    doubleClickBlbSites: {}
  });
  await page.route('https://www.gotquestions.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>Collector reinjection</title></head><body><main>John 3:16</main></body></html>'
  }));
  await page.goto('https://www.gotquestions.org/fixture-article.html', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#blb-suite-gotquestions-multiverse')).toBeVisible();

  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  for (let iteration = 1; iteration <= 2; iteration++) {
    const wrapped = await extensionWorker.evaluate(async id => {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: id },
        world: 'ISOLATED',
        func: () => {
          const cleanup = globalThis.__blbSourcePageCollectorCleanup;
          if (typeof cleanup !== 'function') throw new Error('Source collector cleanup was not registered');
          globalThis.__blbPreviousSourceCollectorButton = document.getElementById('blb-suite-gotquestions-multiverse');
          globalThis.__blbSourceCollectorCleanupCalls = 0;
          globalThis.__blbSourcePageCollectorCleanup = () => {
            globalThis.__blbSourceCollectorCleanupCalls++;
            cleanup();
          };
          return true;
        }
      });
      return result.result;
    }, tabId);
    expect(wrapped).toBe(true);
    await extensionWorker.evaluate(async id => {
      await chrome.scripting.executeScript({ target: { tabId: id }, files: BLB_CONTENT_SCRIPT_FILES });
    }, tabId);
    const cleanupCalls = await extensionWorker.evaluate(async id => {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: id }, world: 'ISOLATED',
        func: () => globalThis.__blbSourceCollectorCleanupCalls
      });
      return result.result;
    }, tabId);
    expect(cleanupCalls).toBe(1);
    await expect(page.locator('#blb-suite-gotquestions-multiverse')).toHaveCount(1);
    const buttonOwnership = await extensionWorker.evaluate(async id => {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: id }, world: 'ISOLATED',
        func: () => ({
          previousDisconnected: globalThis.__blbPreviousSourceCollectorButton?.isConnected === false,
          replacementExists: !!document.getElementById('blb-suite-gotquestions-multiverse'),
          replacementIsNew: globalThis.__blbPreviousSourceCollectorButton !== document.getElementById('blb-suite-gotquestions-multiverse')
        })
      });
      return result.result;
    }, tabId);
    expect(buttonOwnership).toEqual({
      previousDisconnected: true,
      replacementExists: true,
      replacementIsNew: true
    });
  }

  // The replacement observer must still recover the control after the site
  // replaces <body>; teardown must not disable the active collector instance.
  await page.evaluate(() => {
    document.body.replaceWith(document.createElement('body'));
  });
  await expect(page.locator('#blb-suite-gotquestions-multiverse')).toBeVisible({ timeout: 10000 });
});


test('dictionary collectors clean up prior listeners and observers on bundle reinjection', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true, pageSelectionButtonSites: {}, doubleClickBlbSites: {} });
  const cases = [
    {
      url: 'https://www.thekingsbible.com/dictionary/faith',
      route: 'https://www.thekingsbible.com/**',
      button: '#blb-suite-kingsbible-multiverse',
      cleanupKey: '__blbKingsBibleCollectorCleanup',
      body: '<!doctype html><html><head><title>King James Bible dictionary</title></head><body><main><a class="bible" data-bible="43003016">John 3:16</a></main></body></html>'
    },
    {
      url: 'https://webstersdictionary1828.com/dictionary/faith',
      route: 'https://webstersdictionary1828.com/**',
      button: '#blb-suite-webster-multiverse',
      cleanupKey: '__blbWebsterCollectorCleanup',
      body: '<!doctype html><html><head><title>Webster dictionary</title></head><body><main><a class="bible" href="/Bible/43/3">John 3:16</a></main></body></html>'
    }
  ];

  for (const fixture of cases) {
    await page.route(fixture.route, route => route.fulfill({
      status: 200, contentType: 'text/html; charset=utf-8', body: fixture.body
    }));
    await page.goto(fixture.url, { waitUntil: 'domcontentloaded' });
    await expect(page.locator(fixture.button)).toBeVisible({ timeout: 10000 });
    const tabId = await extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id
    );
    expect(Number.isInteger(tabId)).toBe(true);

    for (let iteration = 0; iteration < 2; iteration++) {
      const wrapped = await extensionWorker.evaluate(async ({ id, cleanupKey, button }) => {
        const [result] = await chrome.scripting.executeScript({
          target: { tabId: id }, world: 'ISOLATED',
          func: (key, buttonSelector) => {
            const cleanup = globalThis[key];
            if (typeof cleanup !== 'function') throw new Error('Missing collector cleanup: ' + key);
            globalThis.__blbPreviousDictionaryCollectorButton = document.querySelector(buttonSelector);
            globalThis.__blbDictionaryCollectorCleanupCalls = 0;
            globalThis[key] = () => { globalThis.__blbDictionaryCollectorCleanupCalls++; cleanup(); };
            return true;
          }, args: [cleanupKey, button]
        });
        return result.result;
      }, { id: tabId, cleanupKey: fixture.cleanupKey, button: fixture.button });
      expect(wrapped).toBe(true);

      await extensionWorker.evaluate(async id => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: BLB_CONTENT_SCRIPT_FILES });
      }, tabId);
      const cleanupCalls = await extensionWorker.evaluate(async id => {
        const [result] = await chrome.scripting.executeScript({
          target: { tabId: id }, world: 'ISOLATED',
          func: () => globalThis.__blbDictionaryCollectorCleanupCalls
        });
        return result.result;
      }, tabId);
      expect(cleanupCalls).toBe(1);
      await expect(page.locator(fixture.button)).toHaveCount(1);
      const buttonOwnership = await extensionWorker.evaluate(async ({ id, buttonSelector }) => {
        const [result] = await chrome.scripting.executeScript({
          target: { tabId: id }, world: 'ISOLATED',
          func: selector => ({
            previousDisconnected: globalThis.__blbPreviousDictionaryCollectorButton?.isConnected === false,
            replacementExists: !!document.querySelector(selector),
            replacementIsNew: globalThis.__blbPreviousDictionaryCollectorButton !== document.querySelector(selector)
          }),
          args: [buttonSelector]
        });
        return result.result;
      }, { id: tabId, buttonSelector: fixture.button });
      expect(buttonOwnership).toEqual({
        previousDisconnected: true,
        replacementExists: true,
        replacementIsNew: true
      });
    }

    await page.evaluate(() => document.body.replaceWith(document.createElement('body')));
    await expect(page.locator(fixture.button)).toBeVisible({ timeout: 10000 });
  }
});



test('source and Webster collectors ignore observer callbacks queued before cleanup', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled: true,
    redirectEnabled: false,
    pageSelectionButtonSites: {},
    doubleClickBlbSites: {}
  });
  const cases = [
    {
      url: 'https://www.gotquestions.org/stale-observer-callback.html',
      route: 'https://www.gotquestions.org/**',
      button: '#blb-suite-gotquestions-multiverse',
      cleanupKey: '__blbSourcePageCollectorCleanup'
    },
    {
      url: 'https://webstersdictionary1828.com/dictionary/stale-observer-callback',
      route: 'https://webstersdictionary1828.com/**',
      button: '#blb-suite-webster-multiverse',
      cleanupKey: '__blbWebsterCollectorCleanup'
    }
  ];

  for (const fixture of cases) {
    await context.route(fixture.route, route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>Stale observer callback</title></head><body><main>John 3:16</main></body></html>'
    }));
    await page.goto(fixture.url, { waitUntil: 'domcontentloaded' });
    await expect(page.locator(fixture.button)).toBeVisible({ timeout: 10000 });

    const tabId = await extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id
    );
    await extensionWorker.evaluate(async id => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        world: 'ISOLATED',
        func: () => {
          const callbacks = new Map();
          let nextId = 0;
          globalThis.__blbTestQueuedAnimationFrames = callbacks;
          globalThis.requestAnimationFrame = callback => {
            const id = ++nextId;
            callbacks.set(id, callback);
            return id;
          };
          globalThis.cancelAnimationFrame = id => callbacks.delete(id);
        }
      });
    }, tabId);

    // Replacing <body> notifies the collectors' direct-child observers and
    // queues their button-recovery callback. Retire the collector before
    // manually delivering the already-captured callback, modelling a callback
    // that had crossed the browser's cancellation boundary.
    await page.evaluate(() => {
      document.body.remove();
      const replacement = document.createElement('body');
      replacement.innerHTML = '<main>Replacement article</main>';
      document.documentElement.appendChild(replacement);
    });
    await expect.poll(async () => extensionWorker.evaluate(async id => {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: id },
        world: 'ISOLATED',
        func: () => globalThis.__blbTestQueuedAnimationFrames?.size || 0
      });
      return result.result;
    }, tabId), { timeout: 5000 }).toBeGreaterThan(0);

    const delivered = await extensionWorker.evaluate(async ({ id, cleanupKey }) => {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: id },
        world: 'ISOLATED',
        func: key => {
          const queued = Array.from(globalThis.__blbTestQueuedAnimationFrames.values());
          globalThis[key]?.();
          queued.forEach(callback => callback(0));
          return queued.length;
        },
        args: [cleanupKey]
      });
      return result.result;
    }, { id: tabId, cleanupKey: fixture.cleanupKey });
    expect(delivered, fixture.cleanupKey + ' queued observer callback').toBeGreaterThan(0);
    await expect(page.locator(fixture.button)).toHaveCount(0, { timeout: 1000 });
  }
});


test('BLB navigation and copy modules clean up prior observers and listeners on bundle reinjection', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({
    masterEnabled: true,
    redirectEnabled: false,
    pageSelectionButtonSites: {},
    doubleClickBlbSites: {}
  });
  await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>BLB reinjection fixture</title></head><body><main><div id="bVerse_1"><a class="nowrap" href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a></div><div class="parse-popup"><a id="parse-popup-link" href="https://www.blueletterbible.org/lexicon/g26/kjv/tr/0-1/">Strong G26</a></div><button id="copyButton" data-clipboard-text="(John 3:16)">Copy</button></main></body></html>'
  }));

  const cases = [
    {
      url: 'https://www.blueletterbible.org/kjv/jhn/3/16/',
      cleanupKeys: [
        '__blbPassiveNewTabTargetsCleanup',
        '__blbVerseLinkNavigationCleanup',
        '__blbParsePopupCleanup'
      ]
    },
    {
      url: 'https://www.blueletterbible.org/search/search.cfm',
      cleanupKeys: ['__blbCriteriaSearchNavigationCleanup']
    },
    {
      url: 'https://www.blueletterbible.org/tools/MultiVerse.cfm',
      cleanupKeys: ['__blbMultiVerseCopyCleanup']
    }
  ];

  for (const fixture of cases) {
    await page.goto(fixture.url, { waitUntil: 'domcontentloaded' });
    for (const cleanupKey of fixture.cleanupKeys) {
      for (let iteration = 0; iteration < 2; iteration++) {
        const wrapped = await extensionWorker.evaluate(async ({ url, cleanupKey }) => {
          const tabs = await chrome.tabs.query({ url });
          const tabId = tabs[0]?.id;
          if (!Number.isInteger(tabId)) throw new Error('Could not locate BLB fixture tab: ' + url);
          const [result] = await chrome.scripting.executeScript({
            target: { tabId },
            world: 'ISOLATED',
            func: key => {
              const cleanup = globalThis[key];
              if (typeof cleanup !== 'function') throw new Error('Missing module cleanup: ' + key);
              globalThis.__blbReinjectionCleanupCalls = 0;
              globalThis[key] = () => {
                globalThis.__blbReinjectionCleanupCalls++;
                cleanup();
              };
              return true;
            },
            args: [cleanupKey]
          });
          if (!result?.result) throw new Error('Could not wrap module cleanup: ' + cleanupKey);
          await chrome.scripting.executeScript({ target: { tabId }, files: BLB_CONTENT_SCRIPT_FILES });
          const [count] = await chrome.scripting.executeScript({
            target: { tabId },
            world: 'ISOLATED',
            func: () => globalThis.__blbReinjectionCleanupCalls
          });
          return count?.result;
        }, { url: fixture.url, cleanupKey });
        expect(wrapped, cleanupKey + ' must clean up exactly one previous instance').toBe(1);
      }
    }
  }
});


test('global setting toggles clean up and recreate source collector draggable controls', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true });
  await page.route('https://www.dailyverses.net/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>Collector toggle lifecycle</title></head><body><main>John 3:16</main></body></html>'
  }));
  await page.goto('https://www.dailyverses.net/fixture-toggle-lifecycle.html', { waitUntil: 'domcontentloaded' });
  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({ url: 'https://www.dailyverses.net/fixture-toggle-lifecycle.html' }))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);
  const button = page.locator('#blb-suite-dailyverses-multiverse');
  await expect(button).toBeVisible();

  const captureDraggable = async () => extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: id },
      world: 'ISOLATED',
      func: () => {
        const button = document.getElementById('blb-suite-dailyverses-multiverse');
        if (!button) return { present: false };
        globalThis.__blbToggleLifecyclePreviousButton = button;
        return { present: true, cleanupAvailable: typeof button.__blbDragCleanup === 'function' };
      }
    });
    return injected.result;
  }, tabId);

  expect(await captureDraggable()).toEqual({ present: true, cleanupAvailable: true });
  await extensionStorage.set({ masterEnabled: false });
  await expect(button).toHaveCount(0);
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: id },
      world: 'ISOLATED',
      func: () => globalThis.__blbToggleLifecyclePreviousButton?.__blbDragCleanup === null
    });
    return injected.result;
  }, tabId)).toBe(true);

  await extensionStorage.set({ masterEnabled: true });
  await expect(button).toBeVisible();
  expect(await captureDraggable()).toEqual({ present: true, cleanupAvailable: true });
  await extensionStorage.set({ masterEnabled: false });
  await expect(button).toHaveCount(0);
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: id },
      world: 'ISOLATED',
      func: () => globalThis.__blbToggleLifecyclePreviousButton?.__blbDragCleanup === null
    });
    return injected.result;
  }, tabId)).toBe(true);
});


test('BLB navigation modules rescan links added while the master switch is OFF', async ({ page, extensionStorage }) => {
  await extensionStorage.set({
    masterEnabled: true,
    redirectEnabled: false,
    pageSelectionButtonSites: {},
    doubleClickBlbSites: {}
  });
  await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>BLB master reactivation</title></head><body><main></main></body></html>'
  }));
  await page.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', { waitUntil: 'domcontentloaded' });

  for (let iteration = 1; iteration <= 3; iteration++) {
    await extensionStorage.set({ masterEnabled: false });
    await page.evaluate(index => {
      const verse = document.createElement('div');
      verse.id = 'bVerse_master_off_' + index;
      verse.innerHTML = '<a id="verse-link-' + index + '" href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a>';
      const popup = document.createElement('div');
      popup.className = 'parse-popup';
      popup.innerHTML = '<a id="popup-link-' + index + '" href="https://www.blueletterbible.org/lexicon/g26/kjv/tr/0-1/">Strong G26</a>';
      document.querySelector('main').append(verse, popup);
    }, iteration);

    await expect.poll(() => page.evaluate(index => ({
      verseTarget: document.querySelector('#verse-link-' + index)?.getAttribute('target'),
      popupBound: document.querySelector('#popup-link-' + index)?.dataset.blbSuitePopup || null
    }), iteration)).toEqual({ verseTarget: null, popupBound: null });

    await extensionStorage.set({ masterEnabled: true });
    await expect.poll(() => page.evaluate(index => ({
      verseTarget: document.querySelector('#verse-link-' + index)?.getAttribute('target'),
      popupBound: document.querySelector('#popup-link-' + index)?.dataset.blbSuitePopup || null
    }), iteration)).toEqual({ verseTarget: '_blank', popupBound: '1' });
  }
});




test('source-page redirect listeners are retired on content bundle reinjection', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{}
  });
  await page.route('https://www.christianity.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>Christianity source redirect lifecycle</title></head><body><main>John 3:16</main></body></html>'
  }));
  await page.goto('https://www.christianity.com/wiki/bible/fixture.html', {waitUntil:'domcontentloaded'});
  await expect(page.locator('html')).toHaveAttribute('data-blb-source-redirect-settings-ready','true',{timeout:10000});

  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  const dispatchPassageClick = () => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => {
        globalThis.__blbSourceRedirectMessages ||= [];
        if (!globalThis.__blbSourceRedirectOriginalSendMessage) {
          globalThis.__blbSourceRedirectOriginalSendMessage = chrome.runtime.sendMessage;
        }
        chrome.runtime.sendMessage = message => {
          if (message?.type === 'blbSuiteOpenBackgroundUrl') {
            globalThis.__blbSourceRedirectMessages.push(message.url);
          }
          return Promise.resolve({ok:true});
        };
        const before = globalThis.__blbSourceRedirectMessages.length;
        window.dispatchEvent(new CustomEvent('blb-suite-source-passage-click',{
          detail:JSON.stringify({
            href:'https://www.christianity.com/bible/kjv/john/3-16/',
            label:'John 3:16'
          })
        }));
        return {
          calls:globalThis.__blbSourceRedirectMessages.length-before,
          urls:globalThis.__blbSourceRedirectMessages.slice(before)
        };
      }
    });
    return result.result;
  }, tabId);

  const expectSingleRedirect = async () => {
    const result = await dispatchPassageClick();
    expect(result.calls).toBe(1);
    expect(result.urls[0]).toContain('/kjv/jhn/3/16/');
  };
  await expectSingleRedirect();

  for (let iteration = 0; iteration < 3; iteration++) {
    await extensionWorker.evaluate(async id => {
      await chrome.scripting.executeScript({
        target:{tabId:id},
        files:BLB_CONTENT_SCRIPT_FILES
      });
    }, tabId);
    await expectSingleRedirect();
  }

  await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => {
        chrome.runtime.sendMessage = globalThis.__blbSourceRedirectOriginalSendMessage;
        delete globalThis.__blbSourceRedirectOriginalSendMessage;
      }
    });
    return result?.result;
  }, tabId);
});


test("The King's Bible click redirect listener is removed when the content bundle is replaced", async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{}
  });
  await page.route('https://www.thekingsbible.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>King James Bible redirect lifecycle</title></head><body><a id="kings-bible-reference" class="bible" data-bible="43003016" href="/Bible/43/3">John 3:16</a></body></html>'
  }));
  await page.goto('https://www.thekingsbible.com/dictionary/faith', {waitUntil:'domcontentloaded'});
  await page.waitForTimeout(250);

  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  const dispatchReferenceClick = () => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => {
        globalThis.__blbKingsBibleRedirectMessages ||= [];
        if (!globalThis.__blbKingsBibleRedirectOriginalSendMessage) {
          globalThis.__blbKingsBibleRedirectOriginalSendMessage = chrome.runtime.sendMessage;
        }
        chrome.runtime.sendMessage = message => {
          if (message?.type === 'blbSuiteOpenBackgroundUrl') {
            globalThis.__blbKingsBibleRedirectMessages.push(message.url);
          }
          return Promise.resolve({ok:true});
        };
        const before = globalThis.__blbKingsBibleRedirectMessages.length;
        // Keep the synthetic click in this document: when the redirect feature is
        // OFF, the anchor's native default action would otherwise navigate away
        // before the test can restore its temporary runtime-message stub.
        document.addEventListener('click', event => {
          if (event.target?.closest?.('#kings-bible-reference')) event.preventDefault();
        }, {capture:true,once:true});
        document.querySelector('#kings-bible-reference').dispatchEvent(new MouseEvent('click',{
          bubbles:true,
          cancelable:true,
          button:0
        }));
        return {
          calls:globalThis.__blbKingsBibleRedirectMessages.length-before,
          urls:globalThis.__blbKingsBibleRedirectMessages.slice(before)
        };
      }
    });
    return result.result;
  }, tabId);

  const initial = await dispatchReferenceClick();
  expect(initial.calls).toBe(1);
  expect(initial.urls[0]).toContain('/kjv/jhn/3/16/');

  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({target:{tabId:id},files:BLB_CONTENT_SCRIPT_FILES});
  }, tabId);
  await extensionStorage.set({redirectEnabled:false});
  await page.waitForTimeout(250);

  // The replaced bundle's handler must not retain its old enabled snapshot.
  // The new bundle sees OFF, so the click must remain native and unopened.
  const afterDisable = await dispatchReferenceClick();
  expect(afterDisable).toEqual({calls:0,urls:[]});

  await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        chrome.runtime.sendMessage = globalThis.__blbKingsBibleRedirectOriginalSendMessage;
        delete globalThis.__blbKingsBibleRedirectOriginalSendMessage;
      }
    });
    return result?.result;
  }, tabId);
});

test('content settings listener is replaced exactly once on repeated bundle reinjection', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{}
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await createLiveSelectionForPageButton(page, 'blb-e2e-content-settings-reinjection');
  await expect(page.locator('#blb-suite-page-selection-button')).toBeAttached({timeout:10000});

  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  for (let iteration = 1; iteration <= 3; iteration++) {
    const wrapped = await extensionWorker.evaluate(async id => {
      const [result] = await chrome.scripting.executeScript({
        target:{tabId:id},
        world:'ISOLATED',
        func:() => {
          const cleanup = globalThis.__blbContentSettingsCleanup;
          if (typeof cleanup !== 'function') throw new Error('Content settings cleanup was not registered');
          globalThis.__blbContentSettingsCleanupCalls = 0;
          globalThis.__blbContentSettingsCleanup = () => {
            globalThis.__blbContentSettingsCleanupCalls++;
            cleanup();
          };
          return true;
        }
      });
      return result.result;
    }, tabId);
    expect(wrapped).toBe(true);

    await extensionWorker.evaluate(async id => {
      await chrome.scripting.executeScript({target:{tabId:id},files:BLB_CONTENT_SCRIPT_FILES});
    }, tabId);

    const state = await extensionWorker.evaluate(async id => {
      const [result] = await chrome.scripting.executeScript({
        target:{tabId:id},
        world:'ISOLATED',
        func:() => ({
          previousCleanupCalls:globalThis.__blbContentSettingsCleanupCalls,
          replacementCleanupRegistered:typeof globalThis.__blbContentSettingsCleanup === 'function'
        })
      });
      return result.result;
    }, tabId);
    expect(state).toEqual({previousCleanupCalls:1,replacementCleanupRegistered:true});
    await expect(page.locator('#blb-suite-page-selection-button')).toHaveCount(1);
  }
});


test('a delayed settings callback from the replaced content bundle cannot reclaim the Double-click listener', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{'example.com':false}
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => {
        const originalGet = chrome.storage.local.get.bind(chrome.storage.local);
        let signalStarted;
        let signalFinished;
        let releaseRead;
        globalThis.__blbDelayedSettingsReadStarted = new Promise(resolve => { signalStarted = resolve; });
        globalThis.__blbDelayedSettingsReadFinished = new Promise(resolve => { signalFinished = resolve; });
        globalThis.__blbReleaseDelayedSettingsRead = () => releaseRead?.();
        let delayed = false;
        chrome.storage.local.get = function(keys, callback) {
          if (!delayed && keys && Object.keys(keys).length === 1 &&
              Object.prototype.hasOwnProperty.call(keys, 'doubleClickBlbSites')) {
            delayed = true;
            signalStarted();
            return new Promise((resolve, reject) => {
              releaseRead = () => originalGet(keys).then(value => {
                // Resolve the storage read first. Its awaiting refresh callback
                // must run before the test observes completion; otherwise the
                // test can assert in the microtask gap before the stale callback
                // has actually resumed.
                resolve(value);
                queueMicrotask(signalFinished);
              }, reject);
            });
          }
          return originalGet(keys, callback);
        };
        globalThis.__blbRestoreSettingsGet = () => { chrome.storage.local.get = originalGet; };
      }
    });
  }, tabId);

  await extensionWorker.evaluate(() =>
    chrome.storage.local.set({doubleClickBlbSites:{'example.com':true}})
  );
  await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:async () => { await globalThis.__blbDelayedSettingsReadStarted; return true; }
    });
    return result.result;
  }, tabId);

  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({target:{tabId:id},files:BLB_CONTENT_SCRIPT_FILES});
  }, tabId);

  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const handler = window.__blbSuiteDoubleClickBoundV2;
        if (typeof handler !== 'function') return false;
        globalThis.__blbReplacementDoubleClickHandler = handler;
        return true;
      }
    });
    return result.result;
  }, tabId)).toBe(true);

  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:async () => {
        globalThis.__blbReleaseDelayedSettingsRead();
        await globalThis.__blbDelayedSettingsReadFinished;
      }
    });
  }, tabId);

  const handlerPreserved = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const preserved = window.__blbSuiteDoubleClickBoundV2 ===
          globalThis.__blbReplacementDoubleClickHandler;
        globalThis.__blbRestoreSettingsGet();
        delete globalThis.__blbRestoreSettingsGet;
        delete globalThis.__blbReleaseDelayedSettingsRead;
        delete globalThis.__blbDelayedSettingsReadStarted;
        delete globalThis.__blbDelayedSettingsReadFinished;
        delete globalThis.__blbReplacementDoubleClickHandler;
        return preserved;
      }
    });
    return result.result;
  }, tabId);
  expect(handlerPreserved).toBe(true);
});


test('a delayed host-permission snapshot from a retired bundle cannot disable the replacement Show on BLB control', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{},
    siteHostAccessRevokedSites:{}
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await createLiveSelectionForPageButton(page, 'blb-e2e-permission-snapshot-reinjection');
  await expect(page.locator('#blb-suite-page-selection-button')).toBeAttached({timeout:10000});
  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  // Delay one startup permission read, but capture its value at invocation.
  // The old bundle will therefore resume with the stale "revoked" snapshot
  // even after the replacement bundle has observed the later "granted" state.
  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const originalGet = chrome.storage.local.get.bind(chrome.storage.local);
        let releaseRead;
        let signalStarted;
        let signalFinished;
        let delayed = false;
        globalThis.__blbPermissionReadStarted = new Promise(resolve => { signalStarted = resolve; });
        globalThis.__blbPermissionReadFinished = new Promise(resolve => { signalFinished = resolve; });
        globalThis.__blbReleasePermissionRead = () => releaseRead?.();
        chrome.storage.local.get = function(keys, callback) {
          if (!delayed && keys &&
              Object.prototype.hasOwnProperty.call(keys, 'siteHostAccessRevokedSites')) {
            delayed = true;
            const snapshot = originalGet(keys);
            signalStarted();
            return new Promise((resolve, reject) => {
              snapshot.then(value => {
                releaseRead = () => {
                  resolve(value);
                  queueMicrotask(signalFinished);
                };
              }, reject);
            });
          }
          return originalGet(keys, callback);
        };
        globalThis.__blbRestorePermissionGet = () => { chrome.storage.local.get = originalGet; };
      }
    });
  }, tabId);

  // Bundle A captures "revoked" in its pending read.
  await extensionStorage.set({siteHostAccessRevokedSites:{'https://example.com/*':true}});
  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({target:{tabId:id},files:BLB_CONTENT_SCRIPT_FILES});
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:async () => { await globalThis.__blbPermissionReadStarted; return true; }
    });
    return result.result;
  }, tabId);

  // Bundle A is first told that access is restored, then is retired by B.
  await extensionStorage.set({siteHostAccessRevokedSites:{}});
  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({target:{tabId:id},files:BLB_CONTENT_SCRIPT_FILES});
  }, tabId);
  await expect(page.locator('#blb-suite-page-selection-button')).toHaveCount(1);

  // The retired bundle's stale "revoked" callback must not remove B's button.
  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:async () => {
        globalThis.__blbReleasePermissionRead();
        await globalThis.__blbPermissionReadFinished;
      }
    });
  }, tabId);
  await expect(page.locator('#blb-suite-page-selection-button')).toHaveCount(1);

  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        globalThis.__blbRestorePermissionGet();
        delete globalThis.__blbRestorePermissionGet;
        delete globalThis.__blbReleasePermissionRead;
        delete globalThis.__blbPermissionReadStarted;
        delete globalThis.__blbPermissionReadFinished;
      }
    });
  }, tabId);
});

test('queued double-click callbacks stop after feature OFF and content bundle retirement', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{'example.com':true}
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>Double-click retirement</title></head><body><p><span id="token">faith</span></p></body></html>'
  }));
  await page.goto('https://example.com/double-click-retirement.html', {waitUntil:'domcontentloaded'});
  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({url:'https://example.com/double-click-retirement.html'}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => typeof window.__blbSuiteDoubleClickBoundV2 === 'function'
    });
    return result.result;
  }, tabId)).toBe(true);

  const instrumented = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const pending = new Map();
        let nextId = 1;
        const originalRequestAnimationFrame = window.requestAnimationFrame;
        const originalCancelAnimationFrame = window.cancelAnimationFrame;
        const originalSendMessage = chrome.runtime.sendMessage;
        const sentMessages = [];
        const cancelledIds = [];
        window.requestAnimationFrame = callback => {
          const id = nextId++;
          pending.set(id, callback);
          return id;
        };
        window.cancelAnimationFrame = id => {
          cancelledIds.push(id);
          pending.delete(id);
        };
        chrome.runtime.sendMessage = (...args) => {
          sentMessages.push(args[0]);
          return Promise.resolve({ok:true});
        };
        globalThis.__blbDoubleClickRetirementAudit = {
          pending, sentMessages, cancelledIds,
          originalRequestAnimationFrame, originalCancelAnimationFrame, originalSendMessage,
          restore:() => {
            window.requestAnimationFrame = originalRequestAnimationFrame;
            window.cancelAnimationFrame = originalCancelAnimationFrame;
            chrome.runtime.sendMessage = originalSendMessage;
          }
        };
        return true;
      }
    });
    return result.result;
  }, tabId);
  expect(instrumented).toBe(true);

  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const token = document.getElementById('token');
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(token);
        selection.removeAllRanges();
        selection.addRange(range);
        token.dispatchEvent(new MouseEvent('dblclick', {
          bubbles:true,cancelable:true,clientX:2,clientY:2
        }));
      }
    });
  }, tabId);

  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => globalThis.__blbDoubleClickRetirementAudit?.pending.size || 0
    });
    return result.result;
  }, tabId)).toBe(1);

  const callbackCaptured = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const audit = globalThis.__blbDoubleClickRetirementAudit;
        const [frameId, callback] = [...audit.pending.entries()][0] || [];
        audit.frameId = frameId;
        audit.callback = callback;
        return typeof callback === 'function';
      }
    });
    return result.result;
  }, tabId);
  expect(callbackCaptured).toBe(true);

  // A per-site OFF transition must cancel pending work, and a callback already
  // dequeued before cancellation must still fail its live eligibility check.
  await extensionStorage.set({doubleClickBlbSites:{'example.com':false}});
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const audit = globalThis.__blbDoubleClickRetirementAudit;
        return audit.cancelledIds.includes(audit.frameId);
      }
    });
    return result.result;
  }, tabId)).toBe(true);

  const featureOffDispatch = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const audit = globalThis.__blbDoubleClickRetirementAudit;
        audit.sentMessages.length = 0;
        audit.callback();
        return audit.sentMessages.slice();
      }
    });
    return result.result;
  }, tabId);
  expect(featureOffDispatch).toEqual([]);

  // Re-enable and queue a fresh gesture so the second half independently
  // verifies that reinjection retires the new bundle's outstanding callback.
  await extensionStorage.set({doubleClickBlbSites:{'example.com':true}});
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => typeof window.__blbSuiteDoubleClickBoundV2 === 'function'
    });
    return result.result;
  }, tabId)).toBe(true);

  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const token = document.getElementById('token');
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(token);
        selection.removeAllRanges();
        selection.addRange(range);
        token.dispatchEvent(new MouseEvent('dblclick', {
          bubbles:true,cancelable:true,clientX:2,clientY:2
        }));
      }
    });
  }, tabId);

  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => globalThis.__blbDoubleClickRetirementAudit?.pending.size || 0
    });
    return result.result;
  }, tabId)).toBe(1);

  const secondCallbackCaptured = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const audit = globalThis.__blbDoubleClickRetirementAudit;
        const [frameId, callback] = [...audit.pending.entries()][0] || [];
        audit.frameId = frameId;
        audit.callback = callback;
        return typeof callback === 'function';
      }
    });
    return result.result;
  }, tabId);
  expect(secondCallbackCaptured).toBe(true);

  // Registration may settle asynchronously after the feature is re-enabled.
  // Wait for the full bundle registration before using it to retire the bundle.
  await expect.poll(() => extensionWorker.evaluate(async () => {
    const registrations = await chrome.scripting.getRegisteredContentScripts();
    return registrations.find(item =>
      (item.matches || []).includes('https://example.com/*') &&
      item.js?.includes('content.js')
    )?.js || [];
  })).toContain('content.js');

  const scripts = await extensionWorker.evaluate(async () => {
    // Production now uses persistent runtime registrations for the full bundle;
    // the static manifest intentionally contains only the passive MultiVerse entry.
    const registrations = await chrome.scripting.getRegisteredContentScripts();
    return registrations.find(item =>
      (item.matches || []).includes('https://example.com/*') &&
      item.js?.includes('content.js')
    )?.js || [];
  });
  expect(scripts).toContain('content.js');
  await extensionWorker.evaluate(async ({id, files}) => {
    await chrome.scripting.executeScript({target:{tabId:id},files});
  }, {id:tabId,files:scripts});

  const retiredDispatch = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const audit = globalThis.__blbDoubleClickRetirementAudit;
        const frameWasCancelled = audit.cancelledIds.includes(audit.frameId);
        audit.sentMessages.length = 0;
        // Model a frame callback that was dequeued immediately before cleanup:
        // cancelAnimationFrame cannot retract a callback already in the queue.
        audit.callback();
        const messages = audit.sentMessages.slice();
        audit.restore();
        delete globalThis.__blbDoubleClickRetirementAudit;
        return {messages,frameWasCancelled};
      }
    });
    return result.result;
  }, tabId);

  expect(retiredDispatch).toEqual({messages:[],frameWasCancelled:true});
});



test('a pending source-Bible redirect from a retired content bundle is discarded after reinjection', async ({
  page, extensionStorage, extensionWorker
}) => {
  const sourceUrl = 'https://www.bible.com/bible/1/John.3.16';
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{},
    siteHostAccessRevokedSites:{}
  });
  await page.route('https://www.bible.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Source Bible passage</title></head><body>John 3:16</body></html>'
  }));
  await page.goto(sourceUrl, {waitUntil:'domcontentloaded'});
  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  // Hold the first combined suite-settings read with a stale enabled redirect
  // snapshot. The source-redirect refresh now reuses this initial snapshot
  // rather than issuing a separate redirectEnabled-only read.
  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => {
        const originalGet = chrome.storage.local.get.bind(chrome.storage.local);
        let redirectReadCount = 0;
        let releasePending = null;
        let signalStarted;
        const started = new Promise(resolve => { signalStarted = resolve; });
        chrome.storage.local.get = function(keys, callback) {
          const initialSettingsRead = keys && typeof keys === 'object' && !Array.isArray(keys) &&
            Object.prototype.hasOwnProperty.call(keys, 'masterEnabled') &&
            Object.prototype.hasOwnProperty.call(keys, 'redirectEnabled') &&
            Object.prototype.hasOwnProperty.call(keys, 'pageSelectionButtonSites');
          if (!initialSettingsRead) return originalGet(keys, callback);
          redirectReadCount += 1;
          if (redirectReadCount !== 1) return originalGet(keys, callback);
          let snapshotReady = false;
          let releaseRequested = false;
          let heldSnapshot = null;
          let resolveHeld;
          const held = new Promise((resolve, reject) => {
            resolveHeld = resolve;
            (async () => {
              try {
                heldSnapshot = await originalGet(keys);
                snapshotReady = true;
                if (releaseRequested) resolveHeld({...heldSnapshot,redirectEnabled:true});
              } catch (error) {
                reject(error);
              }
            })();
          });
          releasePending = () => {
            releaseRequested = true;
            if (snapshotReady) resolveHeld({...heldSnapshot,redirectEnabled:true});
          };
          signalStarted();
          return held;
        };
        globalThis.__blbSourceRedirectRetirementRace = {
          started,
          release() { releasePending?.(); },
          get redirectReadCount() { return redirectReadCount; },
          restore() { chrome.storage.local.get = originalGet; }
        };
      }
    });
  }, tabId);

  try {
    // Injecting the bundle starts its initial settings read, which pauses on
    // the deliberately stale enabled snapshot.
    await extensionWorker.evaluate(async id => {
      await chrome.scripting.executeScript({target:{tabId:id},files:BLB_CONTENT_SCRIPT_FILES});
      const [result] = await chrome.scripting.executeScript({
        target:{tabId:id},
        world:'ISOLATED',
        func:async () => {
          await globalThis.__blbSourceRedirectRetirementRace.started;
          return true;
        }
      });
      return result.result;
    }, tabId);

    // Reinjecting the same bundle retires the old refresh. The replacement's
    // initial settings read then receives the real disabled setting.
    await extensionWorker.evaluate(async id => {
      await chrome.scripting.executeScript({target:{tabId:id},files:BLB_CONTENT_SCRIPT_FILES});
    }, tabId);
    await expect.poll(() => page.locator('html').getAttribute('data-blb-source-redirect-settings-ready'), {
      timeout:15000
    }).toBe('true');

    // Once the retired bundle resumes, its captured enabled snapshot must be
    // rejected by the cleanup generation change rather than redirecting the tab.
    await extensionWorker.evaluate(async id => {
      await chrome.scripting.executeScript({
        target:{tabId:id},
        world:'ISOLATED',
        func:() => globalThis.__blbSourceRedirectRetirementRace.release()
      });
    }, tabId);
    await page.waitForTimeout(500);
    expect(page.url()).toBe(sourceUrl);
  } finally {
    await extensionWorker.evaluate(async id => {
      try {
        await chrome.scripting.executeScript({
          target:{tabId:id},
          world:'ISOLATED',
          func:() => {
            const race = globalThis.__blbSourceRedirectRetirementRace;
            race?.release();
            race?.restore();
            delete globalThis.__blbSourceRedirectRetirementRace;
          }
        });
      } catch (_) {}
    }, tabId);
  }
});


test('Show on BLB cleanup releases its global page-selection handler references', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{}
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await createLiveSelectionForPageButton(page, 'blb-e2e-page-button-handler-cleanup');
  await expect(page.locator('#blb-suite-page-selection-button')).toBeAttached({timeout:10000});

  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  const before = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => ({
        cleanupAvailable:typeof globalThis.__blbPageSelectionButtonCleanup === 'function',
        guardPresent:!!window.__blbSuitePageButtonHandlersV2,
        mouseupHandler:typeof window.__blbSuitePageButtonHandlersV2?.mouseup === 'function'
      })
    });
    return result.result;
  }, tabId);
  expect(before).toEqual({
    cleanupAvailable:true,
    guardPresent:true,
    mouseupHandler:true
  });

  const after = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => {
        globalThis.__blbPageSelectionButtonCleanup();
        return {
          cleanupAvailable:typeof globalThis.__blbPageSelectionButtonCleanup === 'function',
          guardPresent:Object.prototype.hasOwnProperty.call(window,'__blbSuitePageButtonHandlersV2'),
          buttonPresent:!!document.getElementById('blb-suite-page-selection-button')
        };
      }
    });
    return result.result;
  }, tabId);
  expect(after).toEqual({
    cleanupAvailable:false,
    guardPresent:false,
    buttonPresent:false
  });
});
