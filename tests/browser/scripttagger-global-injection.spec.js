const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const background = fs.readFileSync(path.resolve(__dirname, '../../extension/background.js'), 'utf8');
const sharedRegexPatterns = fs.readFileSync(path.resolve(__dirname, '../../extension/regex-patterns.js'), 'utf8');
const sourcePageCollectorSites = fs.readFileSync(path.resolve(__dirname, '../../extension/source-page-collector-sites.js'), 'utf8');
const scriptTaggerScript = fs.readFileSync(path.resolve(__dirname, '../../extension/redirect-scripttagger.js'), 'utf8');

function runBlbUrlNormalizer() {
  const start = scriptTaggerScript.indexOf('function normalizeBlbDestinationUrl(');
  const end = scriptTaggerScript.indexOf('\n  function isModifiedLinkActivation(', start);
  if (start < 0 || end < 0) throw new Error('Could not extract normalizeBlbDestinationUrl from extension/redirect-scripttagger.js');
  const context = { URL };
  vm.runInNewContext(scriptTaggerScript.slice(start, end), context);
  return context.normalizeBlbDestinationUrl;
}

function extractFunction(name, nextMarker) {
  const start = background.indexOf(`async function ${name}(`);
  const end = background.indexOf(nextMarker, start);
  if (start < 0 || end < 0) throw new Error(`Could not extract ${name} from extension/background.js`);
  return background.slice(start, end).trim();
}

function runInjectionHelper(functionNames, { settings, tabs }) {
  const injected = [];
  const chrome = {
    storage: { local: { get: async () => settings } },
    tabs: { query: async () => tabs }
  };
  const context = {
    chrome,
    URL,
    BLB_HOSTNAME: 'blueletterbible.org',
    injected,
    isHttpPageUrl: url => /^https?:\/\//i.test(String(url || '')),
    originPatternForUrl: url => {
      try {
        const parsed = new URL(String(url || ''));
        return parsed.protocol === 'http:' || parsed.protocol === 'https:'
          ? `${parsed.protocol}//${parsed.hostname}/*`
          : '';
      } catch (_) { return ''; }
    },
    normalizeSiteHostname: value => String(value || '').toLowerCase(),
    hostnameFromTabUrl: value => {
      try { return new URL(String(value || '')).hostname; } catch (_) { return ''; }
    },
    hasHostAccessForTab: async tab => tab.hostAccess === true,
    ensureContentScriptInTab: async id => { injected.push(id); return true; },
    ensureContentScriptInTabWithRetry: async id => { injected.push(id); return true; }
  };
  context.globalThis = context;
  vm.runInNewContext(sharedRegexPatterns, context);
  context.isSensitiveSiteHostname = value => context.BLBShared.isSensitiveSiteHostname(value);
  context.isSensitiveSiteUrl = value => context.BLBShared.isSensitiveSiteUrl(value);
  const snippets = [];
  for (const name of functionNames) {
    if (name === 'injectEnabledTabsForGrantedOrigins') {
      snippets.push(extractFunction(name, '\nasync function injectRedirectEnabledTabs'));
    } else if (name === 'shouldInjectContentScriptForTab') {
      snippets.push(extractFunction(name, '\nchrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {'));
    } else if (name === 'injectRedirectEnabledTabs') {
      snippets.push(extractFunction(name, '\n// Content scripts cannot be unloaded from already-open documents'));
    } else {
      snippets.push(extractFunction(name, '\nchrome.tabs.onUpdated.addListener'));
    }
  }
  vm.runInNewContext(snippets.join('\n\n'), context);
  return { context, injected };
}

test.describe('ScriptTagger legacy BLB destination URLs', () => {
  test('accepts legacy .com links and canonicalizes them to HTTPS .org', () => {
    const normalize = runBlbUrlNormalizer();
    expect(normalize('https://www.blueletterbible.com/romans/3/23')).toBe('https://www.blueletterbible.org/romans/3/23');
    expect(normalize('http://www.blueletterbible.com/romans/3/23?x=1')).toBe('https://www.blueletterbible.org/romans/3/23?x=1');
    expect(normalize('https://www.blueletterbible.org/romans/3/23')).toBe('https://www.blueletterbible.org/romans/3/23');
    expect(normalize('https://example.com/romans/3/23')).toBe('');
  });
});

test.describe('global ScriptTagger content-script injection', () => {
  test('wildcard host grant activates an already-open unlisted website', async () => {
    const { context, injected } = runInjectionHelper(['injectEnabledTabsForGrantedOrigins'], {
      settings: { redirectEnabled: true, pageSelectionButtonSites: {}, doubleClickBlbSites: {} },
      tabs: [{ id: 42, url: 'https://sagacityweb.com/bible-reftagger-activated-for-sagacityweb/', hostAccess: true }]
    });

    await context.injectEnabledTabsForGrantedOrigins(['http://*/*', 'https://*/*']);
    expect(injected).toEqual([42]);
  });


  test('newly loaded unlisted website receives redirect handler when global redirect and host access are enabled', async () => {
    const { context } = runInjectionHelper(['shouldInjectContentScriptForTab'], {
      settings: { redirectEnabled: true, pageSelectionButtonSites: {}, doubleClickBlbSites: {} },
      tabs: []
    });

    const tab = {
      id: 51,
      url: 'https://sagacityweb.com/bible-reftagger-activated-for-sagacityweb/',
      hostAccess: true
    };
    const settings = {
      redirectEnabled: true,
      pageSelectionButtonSites: {},
      doubleClickBlbSites: {}
    };

    expect(await context.shouldInjectContentScriptForTab(tab, settings)).toBe(true);
    expect(await context.shouldInjectContentScriptForTab(
      { ...tab, hostAccess: false },
      settings
    )).toBe(false);
    expect(await context.shouldInjectContentScriptForTab(
      tab,
      { ...settings, redirectEnabled: false }
    )).toBe(false);
    expect(await context.shouldInjectContentScriptForTab(
      { ...tab, url: 'https://chrome.google.com/webstore/devconsole/40905445-1efc-480e-bbeb-d65a863d2c1c' },
      settings
    )).toBe(false);
  });

  test('turning the global toggle on injects all already-open tabs with granted host access', async () => {
    const { context, injected } = runInjectionHelper(['injectRedirectEnabledTabs'], {
      settings: { redirectEnabled: true },
      tabs: [
        { id: 11, url: 'https://sagacityweb.com/article', hostAccess: true },
        { id: 12, url: 'https://example.org/article', hostAccess: true },
        { id: 13, url: 'https://restricted.example/article', hostAccess: false },
        { id: 14, url: 'chrome://settings', hostAccess: false },
      { id: 15, url: 'https://chrome.google.com/webstore/devconsole/40905445-1efc-480e-bbeb-d65a863d2c1c', hostAccess: true }
      ]
    });

    await context.injectRedirectEnabledTabs();
    expect(injected).toEqual([11, 12]);
    // Sensitive destinations are excluded even when global redirects and host access are enabled.
  });
});

test('global redirect uses the minimal handlers on ordinary sites and the full bundle on supported Bible sites', () => {
  const start = background.indexOf('const BLB_CONTENT_SCRIPT_FILES = [');
  const end = background.indexOf('\nfunction isHttpPageUrl(', start);
  if (start < 0 || end < 0) throw new Error('Could not extract content script selection helpers');
  const context = {
    URL,
    BLB_HOSTNAME: 'blueletterbible.org',
    hostnameFromTabUrl: value => { try { return new URL(String(value || '')).hostname; } catch (_) { return ''; } },
    normalizeSiteHostname: value => String(value || '').toLowerCase().replace(/^www\./, '')
  };
  context.globalThis = context;
  vm.runInNewContext(sharedRegexPatterns, context);
  vm.runInNewContext(sourcePageCollectorSites, context);
  context.isSensitiveSiteUrl = value => context.BLBShared.isSensitiveSiteUrl(value);
  vm.runInNewContext(background.slice(start, end), context);

  const collectorHosts = Object.keys(context.BLBSourcePageCollectorSites);
  expect(collectorHosts.length).toBeGreaterThan(0);
  for (const host of collectorHosts) {
    const files = Array.from(context.contentScriptFilesForTab(
      {url:`https://${host}/article`},
      {redirectEnabled:false,pageSelectionButtonSites:{},doubleClickBlbSites:{}}
    ));
    expect(files, `${host} must receive the shared collector bundle without per-site toggles`)
      .toContain('source-page-collector.js');
  }
  expect(context.BLBSourcePageCollectorSites['sermonindex.net'].mainWorldClickGuard).not.toBe(true);
  expect(context.BLBSourcePageCollectorSites['gotquestions.org'].mainWorldClickGuard).toBe(true);

  // Rediscover and Sagacity use the existing full content bundle because it
  // contains the current-page MultiVerse collector. They still use dynamic,
  // optional host access rather than manifest-wide site permissions.
  expect(Array.from(context.contentScriptFilesForTab(
    {url:'https://sagacityweb.com/article'},
    {redirectEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{}}
  ))).toEqual([
    'regex-patterns.js','kjv-corpus-word-index.js','books.js','book-aliases.js','reference-core.js','source-page-collector-sites.js','kings-bible-collector.js','webster-collector.js','source-page-collector.js','source-bible-redirect.js','multiverse-copy.js','study-reference-capture.js','criteria-search-navigation.js','blb-auto-hyperlinker.js','blb-passive-new-tab-targets.js', 'blb-draggable-button.js','blb-parse-popup.js','blb-verse-link-navigation.js','blb-page-selection-button.js','multiverse-handoff.js','multiverse-tool-view.js','content.js','redirect-scripttagger.js','redirect-bibleref-ranges.js'
  ]);

  expect(Array.from(context.contentScriptFilesForTab(
    {url:'https://www.biblegateway.com/passage/?search=John+3%3A16'},
    {redirectEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{}}
  ))).toEqual([
    'regex-patterns.js','kjv-corpus-word-index.js','books.js','book-aliases.js','reference-core.js','source-page-collector-sites.js','kings-bible-collector.js','webster-collector.js','source-page-collector.js','source-bible-redirect.js','multiverse-copy.js','study-reference-capture.js','criteria-search-navigation.js','blb-auto-hyperlinker.js','blb-passive-new-tab-targets.js', 'blb-draggable-button.js','blb-parse-popup.js','blb-verse-link-navigation.js','blb-page-selection-button.js','multiverse-handoff.js','multiverse-tool-view.js','content.js','redirect-scripttagger.js','redirect-bibleref-ranges.js'
  ]);

  expect(Array.from(context.contentScriptFilesForTab(
    {url:'https://sagacityweb.com/article'},
    {redirectEnabled:false,pageSelectionButtonSites:{'sagacityweb.com':true},doubleClickBlbSites:{}}
  ))).toEqual(['regex-patterns.js','kjv-corpus-word-index.js','books.js','book-aliases.js','reference-core.js','source-page-collector-sites.js','kings-bible-collector.js','webster-collector.js','source-page-collector.js','source-bible-redirect.js','multiverse-copy.js','study-reference-capture.js','criteria-search-navigation.js','blb-auto-hyperlinker.js','blb-passive-new-tab-targets.js', 'blb-draggable-button.js','blb-parse-popup.js','blb-verse-link-navigation.js','blb-page-selection-button.js','multiverse-handoff.js','multiverse-tool-view.js','content.js','redirect-scripttagger.js','redirect-bibleref-ranges.js']);

  expect(Array.from(context.contentScriptFilesForTab(
    {url:'https://chrome.google.com/webstore/devconsole/40905445-1efc-480e-bbeb-d65a863d2c1c'},
    {redirectEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{}}
  ))).toEqual([]);
});

async function runMinimalScriptTaggerClick(settings, eventOverrides = {}) {
  const listeners = {};
  const messages = [];
  const context = {
    URL,
    chrome: {
      storage: {
        local: { get: async defaults => ({ ...defaults, ...settings }) },
        onChanged: { addListener: listener => { context.storageChanged = listener; } }
      },
      runtime: { sendMessage: async message => { messages.push(message); return {ok:true}; } }
    },
    document: { addEventListener: (type, listener) => { listeners[type] = listener; } },
    window: { addEventListener() {}, location: { href:'https://example.com/source', assign() {} } }
  };
  context.globalThis = context;
  vm.runInNewContext(scriptTaggerScript, context);
  await new Promise(resolve => setTimeout(resolve, 0));
  const link = {
    href:'https://www.blueletterbible.com/kjv/jhn/3/16/',
    closest: selector => selector === 'a.BLBST_a[href]' ? link : null
  };
  const event = {
    button:0, metaKey:false, ctrlKey:false, shiftKey:false, altKey:false,
    target:{closest: selector => selector === 'a.BLBST_a[href]' ? link : null},
    prevented:false, stopped:false,
    preventDefault(){ this.prevented = true; },
    stopImmediatePropagation(){ this.stopped = true; },
    ...eventOverrides
  };
  listeners.click(event);
  await Promise.resolve();
  return { event, messages };
}

test('minimal ScriptTagger handler redirects only when master and global redirect are enabled', async () => {
  const enabled = await runMinimalScriptTaggerClick({masterEnabled:true,redirectEnabled:true});
  expect(enabled.event.prevented).toBe(true);
  expect(enabled.event.stopped).toBe(true);
  expect(enabled.messages).toEqual([{
    type:'blbSuiteOpenScriptTaggerUrl',
    url:'https://www.blueletterbible.org/kjv/jhn/3/16/',
    activeIfNew:true,
    activateExisting:true
  }]);

  const disabled = await runMinimalScriptTaggerClick({masterEnabled:true,redirectEnabled:false});
  expect(disabled.event.prevented).toBe(false);
  expect(disabled.messages).toEqual([]);

  const masterOff = await runMinimalScriptTaggerClick({masterEnabled:false,redirectEnabled:true});
  expect(masterOff.event.prevented).toBe(false);
  expect(masterOff.messages).toEqual([]);
});

test('ScriptTagger destination keys keep distinct verses separate and coalesce repeats', async () => {
  const start = background.indexOf('// ScriptTagger has a stricter destination identity');
  const end = background.indexOf('async function openBlbDestination(', start);
  if (start < 0 || end < 0) throw new Error('Could not extract ScriptTagger destination manager');

  const tabs = [];
  let nextId = 1;
  let queue = Promise.resolve();
  const chrome = {
    tabs: {
      query: async () => tabs,
      create: async options => {
        const tab = { id: nextId++, url: options.url, pendingUrl: options.url, windowId: 1, active: options.active };
        tabs.push(tab);
        return tab;
      },
      update: async (id, changes) => {
        const tab = tabs.find(item => item.id === id);
        if (tab) Object.assign(tab, changes);
        return tab;
      }
    },
    windows: { update: async () => ({ focused: true }) }
  };
  const context = {
    URL,
    URLSearchParams,
    Map,
    chrome,
    getLiveTabById: async id => tabs.find(tab => tab.id === id) || null,
    enqueueBlbTabCreation: operation => {
      const result = queue.then(operation, operation);
      queue = result.catch(() => {});
      return result;
    }
  };
  vm.runInNewContext(background.slice(start, end), context);

  const first = await context.openScriptTaggerDestination('https://www.blueletterbible.org/kjv/jhn/3/16/');
  const second = await context.openScriptTaggerDestination('https://www.blueletterbible.org/kjv/jhn/3/17/');
  const firstAgain = await context.openScriptTaggerDestination('https://www.blueletterbible.org/kjv/jhn/3/16/');
  expect(first.id).not.toBe(second.id);
  expect(firstAgain.id).toBe(first.id);
  expect(tabs).toHaveLength(2);

  const concurrent = await Promise.all([
    context.openScriptTaggerDestination('https://www.blueletterbible.org/kjv/rom/8/28/'),
    context.openScriptTaggerDestination('https://www.blueletterbible.org/kjv/rom/8/28/')
  ]);
  expect(concurrent[0].id).toBe(concurrent[1].id);
  expect(tabs).toHaveLength(3);
});


function createScriptTaggerDestinationManager({ tabs = [], failCreateCount = 0 } = {}) {
  const start = background.indexOf('// ScriptTagger has a stricter destination identity');
  const end = background.indexOf('async function openBlbDestination(', start);
  if (start < 0 || end < 0) throw new Error('Could not extract ScriptTagger destination manager');

  let nextId = tabs.reduce((max, tab) => Math.max(max, Number(tab.id) || 0), 0) + 1;
  let queue = Promise.resolve();
  const chrome = {
    tabs: {
      query: async () => tabs,
      create: async options => {
        if (failCreateCount > 0) {
          failCreateCount -= 1;
          throw new Error('transient tabs.create failure');
        }
        const tab = {
          id: nextId++,
          url: options.url,
          pendingUrl: options.url,
          windowId: 1,
          active: options.active
        };
        tabs.push(tab);
        return tab;
      },
      update: async (id, changes) => {
        const tab = tabs.find(item => item.id === id);
        if (!tab) throw new Error('No tab with id: ' + id);
        Object.assign(tab, changes);
        return tab;
      }
    },
    windows: { update: async () => ({ focused: true }) }
  };
  const context = {
    URL,
    URLSearchParams,
    Map,
    BLB_HOSTNAME: 'blueletterbible.org',
    chrome,
    getLiveTabById: async id => tabs.find(tab => tab.id === id) || null,
    enqueueBlbTabCreation: operation => {
      const result = queue.then(operation, operation);
      queue = result.catch(() => {});
      return result;
    }
  };
  vm.runInNewContext(background.slice(start, end), context);
  return context;
}

test('ScriptTagger pre-search and final search URLs reuse the same Criteria destination', async () => {
  const tabs = [];
  const worker = createScriptTaggerDestinationManager({ tabs });
  const preSearch = 'https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Revelation+17.4&t=NLT';
  const first = await worker.openScriptTaggerDestination(preSearch);
  expect(tabs).toHaveLength(1);

  // BLB may complete its pre-search route at search.cfm and normalize
  // presentation parameters. A later click for the same Criteria must reuse it.
  Object.assign(tabs[0], {
    url: 'https://www.blueletterbible.org/search/search.cfm?Criteria=Revelation%2017.4',
    pendingUrl: ''
  });
  const repeated = await worker.openScriptTaggerDestination(preSearch);

  expect(repeated.id).toBe(first.id);
  expect(tabs).toHaveLength(1);
});

test('ScriptTagger destination tabs are rediscovered after an MV3 service-worker restart', async () => {
  const tabs = [];
  const firstWorker = createScriptTaggerDestinationManager({ tabs });
  const url = 'https://www.blueletterbible.org/kjv/jhn/3/16/';
  const first = await firstWorker.openScriptTaggerDestination(url);
  expect(tabs).toHaveLength(1);

  // A restarted worker has fresh in-memory destination maps but sees the
  // same browser tabs. It must rediscover and activate the existing passage.
  const restartedWorker = createScriptTaggerDestinationManager({ tabs });
  const recovered = await restartedWorker.openScriptTaggerDestination(url);

  expect(recovered.id).toBe(first.id);
  expect(tabs).toHaveLength(1);
  expect(tabs[0].active).toBe(true);
});

test('ScriptTagger destination can be reopened after its remembered tab is closed', async () => {
  const tabs = [];
  const worker = createScriptTaggerDestinationManager({ tabs });
  const url = 'https://www.blueletterbible.org/kjv/rom/8/28/';
  const first = await worker.openScriptTaggerDestination(url);

  // Model Chrome removing the destination tab before the next source-link click.
  tabs.splice(tabs.findIndex(tab => tab.id === first.id), 1);
  const reopened = await worker.openScriptTaggerDestination(url);

  expect(reopened.id).not.toBe(first.id);
  expect(tabs).toHaveLength(1);
  expect(tabs[0].id).toBe(reopened.id);
});

test('ScriptTagger destination creation releases its pending reservation after failure so a retry can succeed', async () => {
  const tabs = [];
  const worker = createScriptTaggerDestinationManager({ tabs, failCreateCount: 1 });
  const url = 'https://www.blueletterbible.org/kjv/1co/13/4/';

  let creationError = null;
  try {
    await worker.openScriptTaggerDestination(url);
  } catch (error) {
    creationError = error;
  }
  expect(String(creationError)).toContain('transient tabs.create failure');
  expect(vm.runInNewContext('pendingScriptTaggerDestinations.size', worker)).toBe(0);
  expect(tabs).toHaveLength(0);

  const retried = await worker.openScriptTaggerDestination(url);
  expect(retried.id).toBe(1);
  expect(tabs).toHaveLength(1);
  expect(vm.runInNewContext('pendingScriptTaggerDestinations.size', worker)).toBe(0);
});


test('ScriptTagger destination manager does not reuse a remembered tab after it navigates away', async () => {
  const tabs = [];
  const worker = createScriptTaggerDestinationManager({ tabs });
  const url = 'https://www.blueletterbible.org/kjv/gal/2/20/';
  const first = await worker.openScriptTaggerDestination(url);
  const unrelatedUrl = 'https://example.com/an-unrelated-page';
  Object.assign(tabs[0], { url: unrelatedUrl, pendingUrl: unrelatedUrl });

  const reopened = await worker.openScriptTaggerDestination(url);

  expect(reopened.id).not.toBe(first.id);
  expect(tabs).toHaveLength(2);
  expect(tabs[0].url).toBe(unrelatedUrl);
  expect(tabs[1].url).toBe(url);
});


test('Sagacity source-page click reuses the normalized BLB Criteria tab with global redirects OFF', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  const sourceUrl = 'https://sagacityweb.com/the-digital-harlot-resisting-the-seduction-of-modern-babylon/';
  const preSearchUrl = 'https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Revelation+17.4&t=NLT';
  const finalSearchUrl = 'https://www.blueletterbible.org/search/search.cfm?Criteria=Revelation+17%3A4&t=NLT';
  const existingSearchUrl = 'https://blueletterbible.org/search/search.cfm?Criteria=Revelation+17%3A4&t=NLT';

  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{}
  });

  const serveSagacityFixture = route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>Sagacity direct BLB link test</title></head><body>' +
      '<a id="blb-search" target="_blank" href="__PRESEARCH__">Revelation 17:4</a>' +
      '</body></html>'.replace('__PRESEARCH__', preSearchUrl)
  });
  await context.route('https://sagacityweb.com/**', serveSagacityFixture);
  await context.route('https://www.sagacityweb.com/**', serveSagacityFixture);
  await context.route('https://www.blueletterbible.org/search/preSearch.cfm**', route =>
    route.fulfill({
      status:302,
      headers:{location:finalSearchUrl}
    })
  );
  await context.route('https://blueletterbible.org/search/search.cfm**', route =>
    route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><head><title>BLB Search</title></head><body>Revelation 17:4</body></html>'
    })
  );
  await context.route('https://www.blueletterbible.org/search/search.cfm**', route =>
    route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><head><title>BLB Search</title></head><body>Revelation 17:4</body></html>'
    })
  );

  const existingSearchTab = await extensionWorker.evaluate(async url =>
    chrome.tabs.create({url, active:false}), existingSearchUrl
  );
  await page.goto(sourceUrl, {waitUntil:'domcontentloaded'});
  await expect.poll(() => page.evaluate(() =>
    window.__blbSourcePassageClickGuardInstalled === true
  )).toBe(true);

  const matchingSearchTabs = () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({url:[
      'https://www.blueletterbible.org/*',
      'https://blueletterbible.org/*'
    ]});
    return tabs.filter(tab => {
      try {
        const url = new URL(tab.pendingUrl || tab.url || '');
        return /^\/search\/(?:preSearch|search)\.cfm$/i.test(url.pathname) &&
          (url.searchParams.get('Criteria') || '').trim().replace(/\s+/g, ' ').replace(/(\d+)\s*\.\s*(\d+(?:-\d+)?)/g, '$1:$2').toLowerCase() ===
            'revelation 17:4';
      } catch (_) {
        return false;
      }
    }).map(tab => ({id:tab.id,url:tab.url,pendingUrl:tab.pendingUrl || ''}));
  });

  await page.locator('#blb-search').click();
  await expect.poll(async () => {
    const tabs = await matchingSearchTabs();
    return tabs.some(tab => {
      try { return new URL(tab.url || tab.pendingUrl).pathname.toLowerCase() === '/search/search.cfm'; }
      catch (_) { return false; }
    });
  }, {timeout:10000}).toBe(true);
  const firstTabs = await matchingSearchTabs();
  expect(firstTabs).toHaveLength(1);
  expect(firstTabs[0].id).toBe(existingSearchTab.id);

  await page.locator('#blb-search').click();
  await expect.poll(async () => (await matchingSearchTabs()).length, {timeout:10000}).toBe(1);
  expect(await matchingSearchTabs()).toHaveLength(1);
  expect(page.url()).toBe(sourceUrl);
});


test('Sagacity source-page click reuses the normalized BLB Criteria tab with global redirects ON', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  const sourceUrl = 'https://sagacityweb.com/the-digital-harlot-resisting-the-seduction-of-modern-babylon/';
  const preSearchUrl = 'https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Revelation+17.4&t=NLT';
  const finalSearchUrl = 'https://www.blueletterbible.org/search/search.cfm?Criteria=Revelation+17%3A4&t=NLT';
  const existingSearchUrl = 'https://blueletterbible.org/search/search.cfm?Criteria=Revelation+17%3A4&t=NLT';

  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{}
  });

  const serveSagacityFixture = route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>Sagacity direct BLB link test</title></head><body>' +
      '<a id="blb-search" target="_blank" href="__PRESEARCH__">Revelation 17:4 (NLT)</a>' +
      '</body></html>'.replace('__PRESEARCH__', preSearchUrl)
  });
  await context.route('https://sagacityweb.com/**', serveSagacityFixture);
  await context.route('https://www.sagacityweb.com/**', serveSagacityFixture);
  await context.route('https://www.blueletterbible.org/search/preSearch.cfm**', route =>
    route.fulfill({status:302,headers:{location:finalSearchUrl}})
  );
  await context.route('https://blueletterbible.org/search/search.cfm**', route =>
    route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><head><title>BLB Search</title></head><body>Revelation 17:4</body></html>'
    })
  );
  await context.route('https://www.blueletterbible.org/search/search.cfm**', route =>
    route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><head><title>BLB Search</title></head><body>Revelation 17:4</body></html>'
    })
  );

  const existingSearchTab = await extensionWorker.evaluate(async url =>
    chrome.tabs.create({url, active:false}), existingSearchUrl
  );
  await page.goto(sourceUrl, {waitUntil:'domcontentloaded'});
  await expect.poll(() => page.evaluate(() =>
    window.__blbSourcePassageClickGuardInstalled === true
  )).toBe(true);
  await expect.poll(() => page.evaluate(() =>
    document.documentElement?.getAttribute('data-blb-source-redirect-settings-ready') === 'true'
  )).toBe(true);

  const matchingSearchTabs = () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({url:[
      'https://www.blueletterbible.org/*',
      'https://blueletterbible.org/*'
    ]});
    return tabs.filter(tab => {
      try {
        const url = new URL(tab.pendingUrl || tab.url || '');
        return /^\/search\/(?:preSearch|search)\.cfm$/i.test(url.pathname) &&
          (url.searchParams.get('Criteria') || '').trim().replace(/\s+/g, ' ').replace(/(\d+)\s*\.\s*(\d+(?:-\d+)?)/g, '$1:$2').toLowerCase() ===
            'revelation 17:4';
      } catch (_) {
        return false;
      }
    }).map(tab => ({id:tab.id,url:tab.url,pendingUrl:tab.pendingUrl || ''}));
  });

  await page.locator('#blb-search').click();
  await expect.poll(async () => {
    const tabs = await matchingSearchTabs();
    return tabs.some(tab => {
      try { return new URL(tab.url || tab.pendingUrl).pathname.toLowerCase() === '/search/search.cfm'; }
      catch (_) { return false; }
    });
  }, {timeout:10000}).toBe(true);
  expect(await matchingSearchTabs()).toHaveLength(1);
  expect((await matchingSearchTabs())[0].id).toBe(existingSearchTab.id);

  await page.locator('#blb-search').click();
  await expect.poll(async () => (await matchingSearchTabs()).length, {timeout:10000}).toBe(1);
  expect((await matchingSearchTabs())[0].id).toBe(existingSearchTab.id);
  expect(page.url()).toBe(sourceUrl);
});
