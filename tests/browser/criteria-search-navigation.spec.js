const { test, expect } = require('./fixtures');

const SEARCH_URL = 'https://www.blueletterbible.org/search/search.cfm?Criteria=grace';
const STRONG_URL = 'https://www.blueletterbible.org/lexicon/g25/kjv/tr/0-1/';
const STRONG_SEARCH_URL = 'https://www.blueletterbible.org/search/search.cfm?Criteria=g25';

async function serveCriteriaSearch(context, suppressNativeClick = false) {
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html><head><title>Criteria Search fixture</title></head><body>
      <div class="parse-popup"><a id="strong-popup-link" href="${STRONG_URL}" ${suppressNativeClick ? 'onclick="event.preventDefault()"' : ''}>Strong's G25</a></div>
    </body></html>`
  }));
}

async function getBlbTabs(extensionWorker) {
  return extensionWorker.evaluate(async () => chrome.tabs.query({ url: 'https://www.blueletterbible.org/*' }));
}

test('enabled Criteria Search Strong popup opens the lexicon and its Strong search in new tabs', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await serveCriteriaSearch(context);
  await page.goto(SEARCH_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  const sourceUrl = page.url();
  const before = await getBlbTabs(extensionWorker);
  await page.locator('#strong-popup-link').click();

  await expect.poll(async () => {
    const tabs = await getBlbTabs(extensionWorker);
    return {
      lexicon: tabs.some(tab =>
        !before.some(item => item.id === tab.id) &&
        new URL(tab.url || tab.pendingUrl || '').pathname === '/lexicon/g25/kjv/tr/0-1/'
      ),
      strongSearch: tabs.some(tab =>
        !before.some(item => item.id === tab.id) &&
        new URL(tab.url || tab.pendingUrl || '').href === STRONG_SEARCH_URL
      )
    };
  }, { timeout: 10000 }).toEqual({ lexicon: true, strongSearch: true });

  expect(page.url()).toBe(sourceUrl);
});

test('global Suite OFF preserves native same-tab Criteria Search popup navigation', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  // The persistent extension test context can retain tabs opened by the
  // preceding case. Close those first so their content scripts cannot race
  // with this global-OFF setting check.
  await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://www.blueletterbible.org/*' });
    await Promise.all(tabs.map(tab => chrome.tabs.remove(tab.id).catch(() => {})));
  });
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: false });
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({ masterEnabled: true })).masterEnabled
  )).toBe(false);
  await serveCriteriaSearch(context);
  await page.goto(SEARCH_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({ masterEnabled: true })).masterEnabled
  )).toBe(false);

  const before = await getBlbTabs(extensionWorker);
  const sourceTab = before.find(tab => tab.url === SEARCH_URL);
  expect(sourceTab).toBeTruthy();

  await page.locator('#strong-popup-link').click();
  await page.waitForTimeout(500);
  const diagnostics = await extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get({ masterEnabled: true });
    const tabs = await chrome.tabs.query({ url: 'https://www.blueletterbible.org/*' });
    return {
      masterEnabled: state.masterEnabled,
      tabs: tabs.map(tab => ({ id: tab.id, url: tab.url || tab.pendingUrl || '' }))
    };
  });
  console.log('Criteria Search global-OFF navigation diagnostics:', JSON.stringify(diagnostics));
  await expect(page).toHaveURL(STRONG_URL);

  const after = await getBlbTabs(extensionWorker);
  expect(after.some(tab =>
    tab.id === sourceTab.id &&
    new URL(tab.url || tab.pendingUrl || '').pathname === '/lexicon/g25/kjv/tr/0-1/'
  )).toBe(true);
  expect(after.some(tab => (tab.url || tab.pendingUrl || '') === STRONG_SEARCH_URL)).toBe(false);
});


test('enabled Criteria Search opens ordinary KJV verse results in a new tab but leaves unrelated links native', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html><head><title>Criteria Search results fixture</title></head><body>
      <a id="verse-result" href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a>
      <a id="ordinary-link" href="https://www.blueletterbible.org/about/">About BLB</a>
    </body></html>`
  }));
  await page.goto(SEARCH_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);

  const sourceUrl = page.url();
  const before = await getBlbTabs(extensionWorker);
  await page.locator('#verse-result').click();

  await expect.poll(async () => {
    const tabs = await getBlbTabs(extensionWorker);
    return tabs.some(tab =>
      !before.some(item => item.id === tab.id) &&
      new URL(tab.url || tab.pendingUrl || '').pathname === '/kjv/jhn/3/16/'
    );
  }, { timeout: 10000 }).toBe(true);
  expect(page.url()).toBe(sourceUrl);

  await page.locator('#ordinary-link').click();
  await expect(page).toHaveURL('https://www.blueletterbible.org/about/');
});

test('Criteria Search navigation resumes on the same page after the global master switch is re-enabled', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: false });
  await serveCriteriaSearch(context, true);
  await page.goto(SEARCH_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  const sourceUrl = page.url();
  const before = await getBlbTabs(extensionWorker);
  await page.locator('#strong-popup-link').click();
  await expect(page).toHaveURL(sourceUrl);
  await page.waitForTimeout(250);
  expect(await getBlbTabs(extensionWorker)).toHaveLength(before.length);

  await extensionStorage.set({ masterEnabled: true });
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({ masterEnabled: false })).masterEnabled
  )).toBe(true);
  await page.waitForTimeout(150);

  await page.locator('#strong-popup-link').click();
  await expect.poll(async () => {
    const tabs = await getBlbTabs(extensionWorker);
    const opened = tabs.filter(tab => !before.some(item => item.id === tab.id));
    return {
      lexicon: opened.some(tab =>
        new URL(tab.url || tab.pendingUrl || '').pathname === '/lexicon/g25/kjv/tr/0-1/'
      ),
      strongSearch: opened.some(tab =>
        new URL(tab.url || tab.pendingUrl || '').href === STRONG_SEARCH_URL
      )
    };
  }, { timeout: 10000 }).toEqual({ lexicon: true, strongSearch: true });
  expect(page).toHaveURL(sourceUrl);
});

test('Criteria Search Strong popup falls back to its lexicon link when background opening fails', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  await serveCriteriaSearch(context);
  await page.goto(SEARCH_URL,{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(1000);
  const tabId=await extensionWorker.evaluate(async url =>
    (await chrome.tabs.query({url}))[0]?.id, SEARCH_URL);
  expect(Number.isInteger(tabId)).toBe(true);
  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},world:'ISOLATED',func:() => Object.defineProperty(chrome.runtime,'sendMessage',{
      configurable:true,value:() => Promise.reject(new Error('simulated runtime disconnect'))
    })
  }),tabId);
  await page.locator('#strong-popup-link').click();
  await expect(page).toHaveURL(STRONG_URL);
});

test('Criteria Search verse result falls back to native destination when background opening fails', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  const targetUrl='https://www.blueletterbible.org/kjv/jhn/3/16/';
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status:200,contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>Criteria result fallback</title></head><body><a id="verse-result" href="'+targetUrl+'">John 3:16</a></body></html>'
  }));
  await page.goto(SEARCH_URL,{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(1000);
  const tabId=await extensionWorker.evaluate(async url =>
    (await chrome.tabs.query({url}))[0]?.id, SEARCH_URL);
  expect(Number.isInteger(tabId)).toBe(true);
  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},world:'ISOLATED',func:() => Object.defineProperty(chrome.runtime,'sendMessage',{
      configurable:true,value:() => Promise.reject(new Error('simulated runtime disconnect'))
    })
  }),tabId);
  await page.locator('#verse-result').click();
  await expect(page).toHaveURL(targetUrl);
  await expect(page).toHaveTitle('Criteria result fallback');
});


test('Criteria Search pending fallback is canceled when its listener is replaced', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  const targetUrl='https://www.blueletterbible.org/kjv/jhn/3/16/';
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status:200,contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>Criteria reinjection fallback</title></head><body><a id="verse-result" href="'+targetUrl+'">John 3:16</a></body></html>'
  }));
  await page.goto(SEARCH_URL,{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(1000);
  const tabId=await extensionWorker.evaluate(async url =>
    (await chrome.tabs.query({url}))[0]?.id, SEARCH_URL);
  expect(Number.isInteger(tabId)).toBe(true);

  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},world:'ISOLATED',func:() => {
      globalThis.__blbCriteriaFallbackResolvers = [];
      globalThis.__blbCriteriaFallbackSendMessageDescriptor =
        Object.getOwnPropertyDescriptor(chrome.runtime,'sendMessage');
      Object.defineProperty(chrome.runtime,'sendMessage',{
        configurable:true,
        value:() => new Promise(resolve => globalThis.__blbCriteriaFallbackResolvers.push(resolve))
      });
    }
  }),tabId);

  await page.locator('#verse-result').click();
  await expect.poll(async () => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => globalThis.__blbCriteriaFallbackResolvers?.length || 0
    });
    return result.result;
  },tabId)).toBe(1);

  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},world:'ISOLATED',func:() => {
      globalThis.BLBCriteriaSearchNavigationModule.initialize({
        BLB_HOSTNAME:'blueletterbible.org',
        isSuiteEnabledNow:() => true,
        isModifiedLinkActivation:() => false,
        openBlbDestinationFromContent:() => Promise.resolve(true)
      });
      for (const resolve of globalThis.__blbCriteriaFallbackResolvers.splice(0)) {
        resolve({ok:false});
      }
      const descriptor = globalThis.__blbCriteriaFallbackSendMessageDescriptor;
      if (descriptor) Object.defineProperty(chrome.runtime,'sendMessage',descriptor);
      else delete chrome.runtime.sendMessage;
      delete globalThis.__blbCriteriaFallbackSendMessageDescriptor;
    }
  }),tabId);

  await page.waitForTimeout(500);
  await expect(page).toHaveURL(SEARCH_URL);
});


// Selection routing regressions: Criteria Search results must never be
// converted into MultiVerse references; only extracted Bible references do that.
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
    return findSingleKjvPhraseMatch('Eutychus')?.slice(0,3).map(Number) || null;
  });
  expect(match).toBeTruthy();

  await runSelection(extensionWorker, 'Eutychus');
  await expect.poll(getBlbUrls.bind(null, extensionWorker)).toContain(
    'https://www.blueletterbible.org/search/search.cfm?Criteria=Eutychus'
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

  const paragraph = 'The word of the LORD endureth for ever. Believers should work out your own salvation with fear and trembling.';
  await runSelection(extensionWorker, paragraph);
  await expect.poll(async () => (await getBlbUrls(extensionWorker)).some(url => {
    try { return new URL(url).searchParams.has('Criteria'); }
    catch (_) { return false; }
  })).toBe(true);
  const paragraphUrls = await getBlbUrls(extensionWorker);
  expect(paragraphUrls.some(url => /MultiVerse\\.cfm/i.test(url))).toBe(false);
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
