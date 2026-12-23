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


test('BLB Criteria URL builder quotes each text clause once and leaves commands separate', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => ({
    plain: buildBlbCriteriaSearchUrl('that I may make it manifest, as I ought to speak'),
    alreadyQuoted: buildBlbCriteriaSearchUrl('"that I may make it manifest, as I ought to speak"'),
    escapedQuoted: buildBlbCriteriaSearchUrl('"say \\"faith\\" plainly"'),
    escapedPhrase: extractSingleOuterQuotedPhrase('"say \\"faith\\" plainly"'),
    boolean: buildBlbCriteriaSearchUrl('faith AND hope OR "two words"'),
    lowercaseAnd: buildBlbCriteriaSearchUrl('the Lord and Saviour Jesus Christ'),
    lowercaseOr: buildBlbCriteriaSearchUrl('faith or hope'),
    lowercaseNot: buildBlbCriteriaSearchUrl('not of works'),
    punctuationAdjacent: buildBlbCriteriaSearchUrl('faith,OR,hope'),
    unaryNot: buildBlbCriteriaSearchUrl('NOT hope'),
    andNot: buildBlbCriteriaSearchUrl('faith AND NOT hope'),
    quotedBooleanWord: buildBlbCriteriaSearchUrl('"faith AND hope"'),
    apostrophe: buildBlbCriteriaSearchUrl("the LORD'S word"),
    reservedCharacters: buildBlbCriteriaSearchUrl('grace & truth + love #hope'),
    malformed: buildBlbCriteriaSearchUrl('"unclosed phrase'),
    nestedQuotes: buildBlbCriteriaSearchUrl('"faith" "hope"'),
    multiClauseInput: extractSingleOuterQuotedPhrase('"faith" OR "hope"'),
    caseSensitive: caseSensitiveNativeSearchUrl('that I may make it manifest, as I ought to speak'),
    source: BLB_SEARCH_URL
  }));
  expect(result.plain).toBe(
    result.source + '?Criteria=%22that+I+may+make+it+manifest%2C+as+I+ought+to+speak%22&t=KJV#s=s_primary_0_1'
  );
  expect(result.alreadyQuoted).toBe(result.plain);
  expect(result.escapedQuoted).toBe(
    result.source + '?Criteria=%22say+%5C%22faith%5C%22+plainly%22&t=KJV#s=s_primary_0_1'
  );
  expect(result.escapedPhrase).toBe('say \\"faith\\" plainly');
  expect(result.boolean).toBe(
    result.source + '?Criteria=%22faith%22+AND+%22hope%22+OR+%22two+words%22&t=KJV#s=s_primary_0_1'
  );
  expect(result.lowercaseAnd).toBe(
    result.source + '?Criteria=%22the+Lord+and+Saviour+Jesus+Christ%22&t=KJV#s=s_primary_0_1'
  );
  expect(result.lowercaseOr).toBe(
    result.source + '?Criteria=%22faith+or+hope%22&t=KJV#s=s_primary_0_1'
  );
  expect(result.lowercaseNot).toBe(
    result.source + '?Criteria=%22not+of+works%22&t=KJV#s=s_primary_0_1'
  );
  expect(result.punctuationAdjacent).toBe(
    result.source + '?Criteria=%22faith%2COR%2Chope%22&t=KJV#s=s_primary_0_1'
  );
  expect(result.unaryNot).toBe(result.source + '?Criteria=NOT+%22hope%22&t=KJV#s=s_primary_0_1');
  expect(result.andNot).toBe(result.source + '?Criteria=%22faith%22+AND+NOT+%22hope%22&t=KJV#s=s_primary_0_1');
  expect(result.quotedBooleanWord).toBe(
    result.source + '?Criteria=%22faith+AND+hope%22&t=KJV#s=s_primary_0_1'
  );
  expect(result.apostrophe).toBe(
    result.source + '?Criteria=%22the+LORD%27S+word%22&t=KJV#s=s_primary_0_1'
  );
  expect(result.reservedCharacters).toBe(
    result.source + '?Criteria=%22grace+%26+truth+%2B+love+%23hope%22&t=KJV#s=s_primary_0_1'
  );
  expect(result.malformed).toBe(null);
  expect(result.nestedQuotes).toBe(null);
  expect(result.multiClauseInput).toBe(null);
  expect(result.caseSensitive).toBe(result.plain);
  expect(result.plain).toContain('&t=KJV');
  expect(result.plain).toContain('#s=s_primary_0_1');
});
