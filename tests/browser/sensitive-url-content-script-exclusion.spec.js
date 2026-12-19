const { test, expect } = require('./fixtures');

test('Bible-related hostnames are never classified as sensitive or pre-injection-excluded', async ({ extensionWorker }) => {
  const hosts = [
    'www.blueletterbible.org',
    'biblegateway.com',
    'www.christianity.com',
    'church.example.org',
    'grace.example.org',
    'faith.example.org',
    'subdomain.bible.example.org'
  ];
  const results = await extensionWorker.evaluate(hostnames => hostnames.map(hostname => ({
    hostname,
    sensitive: isSensitiveSiteHostname(hostname),
    sensitiveUrl: isSensitiveSiteUrl('https://' + hostname + '/medical-records/?topic=tax'),
    exclusions: sensitiveUrlExclusionPatternsForMatchPattern('https://' + hostname + '/*')
  })), hosts);
  for (const result of results) {
    expect(result.sensitive, result.hostname).toBe(false);
    expect(result.sensitiveUrl, result.hostname).toBe(false);
    expect(result.exclusions, result.hostname).toEqual([]);
  }
});

test('persistent host registrations exclude sensitive path and query URLs before script execution', async ({
  page, extensionStorage, extensionWorker
}) => {
  const normalUrl = 'https://example.com/ordinary-script-exclusion-check/';
  const sensitiveUrls = [
    'https://example.com/medical-records/overview/',
    'https://example.com/account/medical-records/overview/',
    'https://example.com/MEDICAL-RECORDS/overview/',
    'https://example.com/account/?topic=tax',
    'https://example.com/account/?topic=tax%20claim',
    'https://example.com/account/?topic=medical%20record',
    'https://example.com/account/?topic=medical+record',
    'https://example.com/articles/tamil-content/'
  ];
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {}
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Registration exclusion fixture</title></head><body>John 3:16</body></html>'
  }));

  const hasContentScriptExecuted = async url => extensionWorker.evaluate(async targetUrl => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(item => item.url === targetUrl);
    if (!Number.isInteger(tab?.id)) return null;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => window.__blbSuiteContentScriptFileExecutedV3 === true
    });
    return result?.result === true;
  }, url);

  await page.goto(normalUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => hasContentScriptExecuted(normalUrl), { timeout: 15000 }).toBe(true);

  for (const ordinaryPath of ['syntax', 'label', 'hospitality', 'clinical', 'medicalization']) {
    const ordinaryFalsePositiveUrl = 'https://example.com/' + ordinaryPath + '/';
    await page.goto(ordinaryFalsePositiveUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => hasContentScriptExecuted(ordinaryFalsePositiveUrl), { timeout: 10000 }).toBe(true);
  }

  const registrations = await extensionWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  const registration = registrations.find(item => (item.matches || []).includes('https://example.com/*'));
  expect(registration, 'example.com dynamic registration should exist').toBeTruthy();
  expect(registration.excludeMatches).toContain('https://example.com/*/medical-*');
  expect(registration.excludeMatches).toContain('https://example.com/medical-*/*');
  expect(registration.excludeMatches).toContain('https://example.com/*/medical-*/*');
  expect(registration.excludeMatches).toContain('https://example.com/*/MEDICAL-*');
  expect(registration.excludeMatches).toContain('https://example.com/*=medical-*');
  expect(registration.excludeMatches).toContain('https://example.com/*=tax');
  expect(registration.excludeMatches).toContain('https://example.com/*tamil*');
  expect(registration.excludeMatches).toContain('https://example.com/*tamizh*');

  for (const sensitiveUrl of sensitiveUrls) {
    await page.goto(sensitiveUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => hasContentScriptExecuted(sensitiveUrl), {
      message: 'content script must not execute on ' + sensitiveUrl,
      timeout: 5000
    }).toBe(false);
  }

  await page.goto(normalUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => hasContentScriptExecuted(normalUrl), { timeout: 10000 }).toBe(true);
});

test('registration reconciliation upgrades existing isolated and MAIN-world registrations', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled: false,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {},
    redirectEnabled: false
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());

  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {},
    redirectEnabled: false
  });

  await extensionWorker.evaluate(async () => {
    const registrations = [
      {
        pattern: 'https://example.com/*',
        files: BLB_CONTENT_SCRIPT_FILES,
        id: runtimeContentScriptIdForPattern('https://example.com/*')
      },
      {
        pattern: 'https://www.gotquestions.org/*',
        files: BLB_CONTENT_SCRIPT_FILES,
        id: runtimeContentScriptIdForPattern('https://www.gotquestions.org/*')
      }
    ];
    const mainId = registrations[1].id + '-main-world';
    await chrome.scripting.unregisterContentScripts({ids:[
      registrations[0].id,
      registrations[1].id,
      mainId
    ]}).catch(() => {});
    for (const item of registrations) {
      await chrome.scripting.registerContentScripts([{
        id: item.id,
        matches: [item.pattern],
        js: item.files,
        runAt: 'document_start',
        persistAcrossSessions: true
      }]);
    }
    await chrome.scripting.registerContentScripts([{
      id: mainId,
      matches: [registrations[1].pattern],
      js: ['redirect-christianity-main-world.js'],
      runAt: 'document_start',
      world: 'MAIN',
      persistAcrossSessions: true
    }]);
    await reconcileRuntimeContentScriptRegistrations();
  });

  const registrations = await extensionWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  const isolated = registrations.find(item => (item.matches || []).includes('https://example.com/*'));
  const christianity = registrations.find(item => (item.matches || []).includes('https://www.gotquestions.org/*') &&
    !(item.world === 'MAIN'));
  const mainWorld = registrations.find(item => String(item.id || '').endsWith('-main-world') &&
    (item.matches || []).includes('https://www.gotquestions.org/*'));

  expect(isolated?.excludeMatches).toContain('https://example.com/*/medical-*');
  expect(christianity?.excludeMatches).toContain('https://www.gotquestions.org/*/medical-*');
  expect(mainWorld?.excludeMatches).toContain('https://www.gotquestions.org/*/medical-*');
});

test('optional MAIN-world click guard also excludes sensitive URL paths', async ({
  page, extensionStorage, extensionWorker
}) => {
  const ordinaryUrl = 'https://www.gotquestions.org/ordinary-article/';
  const sensitiveUrl = 'https://www.gotquestions.org/medical-records/';

  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'gotquestions.org': true },
    doubleClickBlbSites: {},
    redirectEnabled: false
  });
  await page.route('https://www.gotquestions.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><body>John 3:16</body></html>'
  }));

  const mainWorldGuardInstalled = async url => extensionWorker.evaluate(async targetUrl => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(item => item.url === targetUrl);
    if (!Number.isInteger(tab?.id)) return null;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: () => window.__blbSourcePassageClickGuardInstalled === true
    });
    return result?.result === true;
  }, url);

  await page.goto(ordinaryUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => mainWorldGuardInstalled(ordinaryUrl), { timeout: 15000 }).toBe(true);

  const registrations = await extensionWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  const mainRegistration = registrations.find(item => String(item.id || '').endsWith('-main-world') &&
    (item.matches || []).includes('https://www.gotquestions.org/*'));
  expect(mainRegistration).toBeTruthy();
  expect(mainRegistration.excludeMatches).toContain('https://www.gotquestions.org/*/medical-*');

  await page.goto(sensitiveUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => mainWorldGuardInstalled(sensitiveUrl), { timeout: 5000 }).toBe(false);

  await page.goto(ordinaryUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => mainWorldGuardInstalled(ordinaryUrl), { timeout: 10000 }).toBe(true);
});

test('global redirect-only registration still activates on ordinary paths and excludes sensitive paths', async ({
  page, extensionStorage, extensionWorker
}) => {
  const ordinaryUrl = 'https://example.com/stale-scripttagger/';
  const sensitiveUrl = 'https://example.com/stale-scripttagger/medical-records/';

  await extensionStorage.set({
    masterEnabled: true,
    redirectEnabled: true,
    pageSelectionButtonSites: {},
    doubleClickBlbSites: {}
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><body><a href="https://www.blueletterbible.org/kjv/jhn/3/16/" class="BLBST_a">John 3:16</a></body></html>'
  }));

  const redirectScriptLoaded = async url => extensionWorker.evaluate(async targetUrl => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(item => item.url === targetUrl);
    if (!Number.isInteger(tab?.id)) return null;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => globalThis.__blbSuiteScriptTaggerRedirectReady === true
    });
    return result?.result === true;
  }, url);

  await page.goto(ordinaryUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => redirectScriptLoaded(ordinaryUrl), { timeout: 15000 }).toBe(true);

  const registrations = await extensionWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  const registration = registrations.find(item => (item.matches || []).includes('https://example.com/*'));
  expect(registration).toBeTruthy();
  expect(registration.js).toContain('redirect-scripttagger.js');
  expect(registration.excludeMatches).toContain('https://example.com/*/medical-*');

  await page.goto(sensitiveUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => redirectScriptLoaded(sensitiveUrl), { timeout: 5000 }).toBe(false);

  await page.goto(ordinaryUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => redirectScriptLoaded(ordinaryUrl), { timeout: 10000 }).toBe(true);
});
