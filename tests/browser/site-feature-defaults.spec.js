const { test, expect } = require('./fixtures');

async function createExtensionMessagePage(context, extensionId) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  return page;
}

test('hostname text never enables Show on BLB without an explicit site preference', async ({ extensionWorker }) => {
  const hostnames = [
    'bible.com',
    'www.bible.com',
    'mybible.example',
    'bible-host.example.org',
    'blueletterbible.org',
    'example.com'
  ];

  const results = await extensionWorker.evaluate(async (hosts) => {
    await chrome.storage.local.set({masterEnabled:true, pageSelectionButtonSites:{}});
    const output = {};
    for (const hostname of hosts) {
      output[hostname] = await isPageButtonEnabledForHostname(hostname);
    }
    return output;
  }, hostnames);

  for (const hostname of hostnames) {
    expect(results[hostname], hostname).toBe(false);
  }
});



test('every registered source-page collector host stays opted out by default', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const previous = await chrome.storage.local.get({
      masterEnabled:true,
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{}
    });
    try {
      await chrome.storage.local.set({
        masterEnabled:true,
        pageSelectionButtonSites:{},
        doubleClickBlbSites:{}
      });
      const registry = globalThis.BLBSourcePageCollectorSites || {};
      const hosts = Object.keys(registry);
      const states = [];
      for (const hostname of hosts) {
        states.push({
          hostname,
          bare: await isPageButtonEnabledForHostname(hostname),
          www: await isPageButtonEnabledForHostname('www.' + hostname)
        });
      }
      return { hosts, states };
    } finally {
      await chrome.storage.local.set(previous);
    }
  });

  expect(result.hosts.length).toBeGreaterThan(0);
  expect(new Set(result.hosts).size).toBe(result.hosts.length);
  for (const state of result.states) {
    expect(state.bare, state.hostname).toBe(false);
    expect(state.www, `www.${state.hostname}`).toBe(false);
  }
});

test('sensitive-site feature toggles are blocked even when the user has opted in', async ({ context, extensionId }) => {
  const messagePage = await createExtensionMessagePage(context, extensionId);
  const results = await messagePage.evaluate(async () => {
    const cases = [
      'https://secure.bank.example/',
      'https://www.hdfcbank.com/',
      'https://chase.com/',
      'https://online.citi.com/',
      'https://portal.mychart.com/',
      'https://member.aetna.com/',
      'https://apollohospitals.com/',
      'https://portal.hospital.example/',
      'https://member.insurance.example/',
      'https://www.gov.scot/',
      'https://www.gov.wales/',
      'https://example.com/'
    ];
    const output = {};
    for (const origin of cases) {
      output[origin] = await chrome.runtime.sendMessage({
        type: 'blbSuitePrepareSiteFeatureToggle',
        origin,
        feature: 'pageButton',
        otherFeatureEnabled: true
      });
    }
    return output;
  });
  expect(results['https://secure.bank.example/']).toMatchObject({ ok: false, blockedSensitiveSite: true });
  expect(results['https://www.hdfcbank.com/']).toMatchObject({ ok: false, blockedSensitiveSite: true });
  expect(results['https://chase.com/']).toMatchObject({ ok: false, blockedSensitiveSite: true });
  expect(results['https://online.citi.com/']).toMatchObject({ ok: false, blockedSensitiveSite: true });
  expect(results['https://portal.mychart.com/']).toMatchObject({ ok: false, blockedSensitiveSite: true });
  expect(results['https://member.aetna.com/']).toMatchObject({ ok: false, blockedSensitiveSite: true });
  expect(results['https://apollohospitals.com/']).toMatchObject({ ok: false, blockedSensitiveSite: true });
  expect(results['https://portal.hospital.example/']).toMatchObject({ ok: false, blockedSensitiveSite: true });
  expect(results['https://member.insurance.example/']).toMatchObject({ ok: false, blockedSensitiveSite: true });
  expect(results['https://www.gov.scot/']).toMatchObject({ ok: false, blockedSensitiveSite: true });
  expect(results['https://www.gov.wales/']).toMatchObject({ ok: false, blockedSensitiveSite: true });
  expect(results['https://example.com/']).not.toMatchObject({ blockedSensitiveSite: true });
});

test('BLB permits Show on BLB only and never enables Double-click', async ({ context, extensionId, extensionWorker }) => {
  const messagePage = await createExtensionMessagePage(context, extensionId);
  await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({masterEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{}});
  });
  const pageButton = await messagePage.evaluate(async () => chrome.runtime.sendMessage({
    type:'blbSuitePrepareSiteFeatureToggle',
    origin:'https://www.blueletterbible.org/*',
    feature:'pageButton',
    otherFeatureEnabled:true
  }));
  const storedBeforeGrant = await extensionWorker.evaluate(async () =>
    chrome.storage.local.get({pageSelectionButtonSites:{},doubleClickBlbSites:{},pendingSiteFeatureToggles:{}})
  );
  const committed = await extensionWorker.evaluate(() =>
    commitPendingSiteFeatureTogglesForGrantedOrigins(['https://www.blueletterbible.org/*'])
  );
  const storedAfterGrant = await extensionWorker.evaluate(async () =>
    chrome.storage.local.get({pageSelectionButtonSites:{},doubleClickBlbSites:{},pendingSiteFeatureToggles:{}})
  );
  const doubleClick = await messagePage.evaluate(async () => chrome.runtime.sendMessage({
    type:'blbSuitePrepareSiteFeatureToggle',
    origin:'https://www.blueletterbible.org/*',
    feature:'doubleClick',
    otherFeatureEnabled:true
  }));
  const result = {pageButton,storedBeforeGrant,committed,storedAfterGrant,doubleClick};
  expect(result.pageButton).toMatchObject({ok:true,pending:true});
  expect(result.storedBeforeGrant.pageSelectionButtonSites['blueletterbible.org']).toBeUndefined();
  expect(result.storedBeforeGrant.pendingSiteFeatureToggles['https://www.blueletterbible.org/*'].feature).toBe('pageButton');
  expect(result.committed.committed).toEqual([{origin:'https://www.blueletterbible.org/*',feature:'pageButton'}]);
  expect(result.storedAfterGrant.pageSelectionButtonSites['blueletterbible.org']).toBe(true);
  expect(result.storedAfterGrant.doubleClickBlbSites['blueletterbible.org']).toBe(false);
  expect(result.doubleClick).toMatchObject({ok:false,blockedBlbDoubleClick:true});
});

test('a denied site-feature permission request cancels its pending opt-in', async ({ context, extensionId, extensionWorker }) => {
  const messagePage = await createExtensionMessagePage(context, extensionId);
  try {
    await extensionWorker.evaluate(() => chrome.storage.local.set({
      masterEnabled:true,
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{},
      pendingSiteFeatureToggles:{}
    }));
    const prepared = await messagePage.evaluate(() => chrome.runtime.sendMessage({
      type:'blbSuitePrepareSiteFeatureToggle',
      origin:'https://example.com/*',
      feature:'doubleClick',
      otherFeatureEnabled:false
    }));
    expect(prepared).toMatchObject({ok:true,pending:true});
    const cancelled = await messagePage.evaluate(requestId => chrome.runtime.sendMessage({
      type:'blbSuiteCancelSiteFeatureToggle',
      origin:'https://example.com/*',
      feature:'doubleClick',
      requestId
    }), prepared.requestId);
    expect(cancelled).toMatchObject({ok:true});
    const stored = await extensionWorker.evaluate(() => chrome.storage.local.get({
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{},
      pendingSiteFeatureToggles:{}
    }));
    expect(stored.doubleClickBlbSites['example.com']).toBeUndefined();
    expect(stored.pageSelectionButtonSites['example.com']).toBeUndefined();
    expect(stored.pendingSiteFeatureToggles).toEqual({});
  } finally {
    await messagePage.close();
  }
});
test('an older popup cannot cancel a newer pending permission intent or erase another site request identity', async ({ context, extensionId, extensionWorker }) => {
  const messagePage = await createExtensionMessagePage(context, extensionId);
  try {
    await extensionWorker.evaluate(() => chrome.storage.local.set({
      masterEnabled:true,
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{},
      pendingSiteFeatureToggles:{},
      siteFeaturePreferenceRequestIds:{}
    }));
    const first = await messagePage.evaluate(() => chrome.runtime.sendMessage({
      type:'blbSuitePrepareSiteFeatureToggle',
      origin:'https://example.com/*',
      feature:'pageButton'
    }));
    const second = await messagePage.evaluate(() => chrome.runtime.sendMessage({
      type:'blbSuitePrepareSiteFeatureToggle',
      origin:'https://example.com/*',
      feature:'pageButton'
    }));
    const otherSite = await messagePage.evaluate(() => chrome.runtime.sendMessage({
      type:'blbSuitePrepareSiteFeatureToggle',
      origin:'https://other.example/*',
      feature:'doubleClick'
    }));
    expect(first).toMatchObject({ok:true,pending:true});
    expect(second).toMatchObject({ok:true,pending:true});
    expect(otherSite).toMatchObject({ok:true,pending:true});
    expect(second.requestId).not.toBe(first.requestId);

    const staleCancel = await messagePage.evaluate(requestId => chrome.runtime.sendMessage({
      type:'blbSuiteCancelSiteFeatureToggle',
      origin:'https://example.com/*',
      feature:'pageButton',
      requestId
    }), first.requestId);
    expect(staleCancel).toMatchObject({ok:true});

    const beforeGrant = await extensionWorker.evaluate(() => chrome.storage.local.get({
      pendingSiteFeatureToggles:{},
      siteFeaturePreferenceRequestIds:{}
    }));
    expect(beforeGrant.pendingSiteFeatureToggles['https://example.com/*'].requestId).toBe(second.requestId);
    expect(beforeGrant.pendingSiteFeatureToggles['https://other.example/*'].requestId).toBe(otherSite.requestId);
    expect(beforeGrant.siteFeaturePreferenceRequestIds['https://example.com/*|pageButton']).toBe(second.requestId);
    expect(beforeGrant.siteFeaturePreferenceRequestIds['https://other.example/*|doubleClick']).toBe(otherSite.requestId);

    const committed = await extensionWorker.evaluate(() =>
      commitPendingSiteFeatureTogglesForGrantedOrigins(['https://example.com/*','https://other.example/*'])
    );
    expect(committed.committed).toEqual([
      {origin:'https://example.com/*',feature:'pageButton'},
      {origin:'https://other.example/*',feature:'doubleClick'}
    ]);
    const afterGrant = await extensionWorker.evaluate(() => chrome.storage.local.get({
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{},
      pendingSiteFeatureToggles:{}
    }));
    expect(afterGrant.pageSelectionButtonSites['example.com']).toBe(true);
    expect(afterGrant.doubleClickBlbSites['other.example']).toBe(true);
    expect(afterGrant.pendingSiteFeatureToggles).toEqual({});
  } finally {
    await messagePage.close();
  }
});

test('closing the popup leaves a pending site opt-in that the matching permission grant can commit', async ({ context, extensionId, extensionWorker }) => {
  const messagePage = await createExtensionMessagePage(context, extensionId);
  await extensionWorker.evaluate(() => chrome.storage.local.set({
    masterEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{},
    pendingSiteFeatureToggles:{}
  }));
  const prepared = await messagePage.evaluate(() => chrome.runtime.sendMessage({
    type:'blbSuitePrepareSiteFeatureToggle',
    origin:'https://example.com/*',
    feature:'pageButton',
    otherFeatureEnabled:false
  }));
  expect(prepared).toMatchObject({ok:true,pending:true});
  await messagePage.close();

  const beforeGrant = await extensionWorker.evaluate(() => chrome.storage.local.get({
    pageSelectionButtonSites:{},pendingSiteFeatureToggles:{}
  }));
  expect(beforeGrant.pageSelectionButtonSites['example.com']).toBeUndefined();
  expect(beforeGrant.pendingSiteFeatureToggles['https://example.com/*'].feature).toBe('pageButton');

  const committed = await extensionWorker.evaluate(() =>
    commitPendingSiteFeatureTogglesForGrantedOrigins(['https://example.com/*'])
  );
  expect(committed.committed).toEqual([{origin:'https://example.com/*',feature:'pageButton'}]);
  const afterGrant = await extensionWorker.evaluate(() => chrome.storage.local.get({
    pageSelectionButtonSites:{},pendingSiteFeatureToggles:{}
  }));
  expect(afterGrant.pageSelectionButtonSites['example.com']).toBe(true);
  expect(afterGrant.pendingSiteFeatureToggles).toEqual({});
});
test('BLB page selection reuses a Criteria search tab and prioritizes references', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const query = `blb-suite-dedupe-${Date.now()}`;
    const firstSearch = await openBlbPageSelection(query);
    const secondSearch = await openBlbPageSelection(query);
    const tabsAfterSearch = await chrome.tabs.query({});
    const matchingSearchTabs = tabsAfterSearch.filter(tab => {
      try {
        const url = new URL(tab.url || tab.pendingUrl || '');
        return url.hostname.replace(/^www\./i, '').toLowerCase() === BLB_HOSTNAME
          && url.pathname === '/search/search.cfm'
          && url.searchParams.get('Criteria') === '"' + query + '"';
      } catch (_) {
        return false;
      }
    });
    const reference = await openBlbPageSelection('John 3:16');
    const tabsAfterReference = await chrome.tabs.query({});
    const referenceTabs = tabsAfterReference.filter(tab => /\/kjv\/(?:john|jhn)\/3\/16(?:\/|[?#]|$)/i.test(tab.url || tab.pendingUrl || ''));
    return {
      firstSearch,
      secondSearch,
      matchingSearchTabCount: matchingSearchTabs.length,
      reference,
      referenceTabCount: referenceTabs.length
    };
  });
  expect(result.firstSearch).toMatchObject({ok:true,criteriaSearch:true});
  expect(result.secondSearch).toMatchObject({ok:true,criteriaSearch:true});
  // Verify reuse by the browser's actual tab state, not the helper's `reused`
  // field: openBlbDestination returns a Chrome tab object, so that field is not
  // propagated to openBlbPageSelection's result.
  expect(result.matchingSearchTabCount).toBe(1);
  expect(result.reference).toMatchObject({ok:true,referenceNavigation:true});
  expect(result.referenceTabCount).toBeGreaterThan(0);
});

test('runtime-injected external-site features load shared regex constants before content.js', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => {
    const settings = {
      masterEnabled: true,
      pageSelectionButtonSites: {'en.wikipedia.org': true},
      doubleClickBlbSites: {'en.wikipedia.org': true},
      redirectEnabled: false
    };
    return contentScriptFilesForTab({url:'https://en.wikipedia.org/wiki/Grace'}, settings);
  });
  expect(result[0]).toBe('regex-patterns.js');
  expect(result).toContain('content.js');
  expect(result.indexOf('regex-patterns.js')).toBeLessThan(result.indexOf('content.js'));
});



test('stale saved Show on BLB preferences cannot activate context menu on sensitive hosts', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({
      masterEnabled: true,
      pageSelectionButtonSites: {
        'hdfcbank.com': true,
        'apollohospitals.com': true
      },
      doubleClickBlbSites: {}
    });

    const cases = [
      { hostname: 'www.hdfcbank.com', url: 'https://www.hdfcbank.com/' },
      { hostname: 'apollohospitals.com', url: 'https://apollohospitals.com/' },
      { hostname: 'chase.com', url: 'https://chase.com/' },
      { hostname: 'portal.mychart.com', url: 'https://portal.mychart.com/' }
    ];
    const output = [];
    for (const item of cases) {
      output.push({
        hostname: item.hostname,
        directEligibility: await isPageButtonEnabledForHostname(item.hostname),
        contextMenu: await shouldShowBlbContextMenu({ url: item.url, title: 'Test page' }, 'John 3:16')
      });
    }
    return output;
  });

  for (const item of result) {
    expect(item.directEligibility, item.hostname).toBe(false);
    expect(item.contextMenu, item.hostname).toBe(false);
  }
});


test('advertising domains remain sensitive and retain the privacy-notice popup without blocking ordinary Google sites', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const tab = (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0];
    if (!Number.isInteger(tab?.id)) throw new Error('No active tab is available for popup override testing');
    const hosts = [
      'ad.doubleclick.net', 'doubleclick.net', 'pagead2.googlesyndication.com',
      'www.googleadservices.com', 'securepubads.g.doubleclick.net',
      'www.amazon-adsystem.com', 'example.adnxs.com', 'pixel.criteo.com',
      'www.taboola.com', 'widgets.outbrain.com'
    ];
    const ordinaryHosts = ['google.com', 'www.google.co.in', 'example.com'];
    const sensitive = hosts.map(host => [host, BLBShared.isSensitiveSiteHostname(host)]);
    const ordinary = ordinaryHosts.map(host => [host, BLBShared.isSensitiveSiteHostname(host)]);
    await syncActionPopupForTab({...tab,url:'https://ad.doubleclick.net/ddm/trackclk/'});
    const sensitivePopup = await chrome.action.getPopup({tabId:tab.id});
    await syncActionPopupForTab({...tab,url:'https://example.com/'});
    const restoredPopup = await chrome.action.getPopup({tabId:tab.id});
    return {sensitive,ordinary,sensitivePopup,restoredPopup};
  });
  for (const [host, classified] of result.sensitive) expect(classified, host).toBe(true);
  for (const [host, classified] of result.ordinary) expect(classified, host).toBe(false);
  expect(new URL(result.sensitivePopup).pathname).toBe('/popup.html');
  expect(new URL(result.restoredPopup).pathname).toBe('/popup.html');
});
