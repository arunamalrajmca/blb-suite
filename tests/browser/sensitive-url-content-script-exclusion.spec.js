const { test, expect } = require('./fixtures');

test('persistent host registrations exclude sensitive path and query URLs before script execution', async ({
  page, extensionStorage, extensionWorker
}) => {
  const normalUrl = 'https://example.com/ordinary-script-exclusion-check/';
  const sensitiveUrls = [
    'https://example.com/medical-records/overview/',
    'https://example.com/MEDICAL-RECORDS/overview/',
    'https://example.com/account/?topic=tax',
    'https://example.com/account/?topic=tax%20claim',
    'https://example.com/account/?topic=medical%20record',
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

  const registrations = await extensionWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  const registration = registrations.find(item => (item.matches || []).includes('https://example.com/*'));
  expect(registration, 'example.com dynamic registration should exist').toBeTruthy();
  expect(registration.excludeMatches).toContain('https://example.com/*medical-record*');
  expect(registration.excludeMatches).toContain('https://example.com/*MEDICAL-RECORD*');
  expect(registration.excludeMatches).toContain('https://example.com/*tax*');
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

test('registration reconciliation upgrades existing host registrations with sensitive URL exclusions', () => {
  const background = require('node:fs').readFileSync(
    require('node:path').resolve(__dirname, '../../extension/background.js'), 'utf8'
  );
  expect(background).toContain('sensitiveUrlExclusionPatternsForMatchPattern(pattern)');
  expect(background).toContain('JSON.stringify(existing[0].excludeMatches || [])');
  expect(background).toContain('JSON.stringify(registeredMain[0].excludeMatches || [])');
});

test('optional MAIN-world click guard also excludes sensitive URL paths', async ({
  page, extensionStorage, extensionWorker
}) => {
  const ordinaryUrl = 'https://www.christianity.com/ordinary-article/';
  const sensitiveUrl = 'https://www.christianity.com/medical-records/';

  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'christianity.com': true },
    doubleClickBlbSites: {},
    redirectEnabled: false
  });
  await page.route('https://www.christianity.com/**', route => route.fulfill({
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
    (item.matches || []).includes('https://www.christianity.com/*'));
  expect(mainRegistration).toBeTruthy();
  expect(mainRegistration.excludeMatches).toContain('https://www.christianity.com/*medical-record*');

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
      func: () => globalThis.__blbSuiteScriptTaggerRedirectLoaded === true
    });
    return result?.result === true;
  }, url);

  await page.goto(ordinaryUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => redirectScriptLoaded(ordinaryUrl), { timeout: 15000 }).toBe(true);

  const registrations = await extensionWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  const registration = registrations.find(item => (item.matches || []).includes('https://example.com/*'));
  expect(registration).toBeTruthy();
  expect(registration.js).toContain('redirect-scripttagger.js');
  expect(registration.excludeMatches).toContain('https://example.com/*medical-record*');

  await page.goto(sensitiveUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => redirectScriptLoaded(sensitiveUrl), { timeout: 5000 }).toBe(false);

  await page.goto(ordinaryUrl, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => redirectScriptLoaded(ordinaryUrl), { timeout: 10000 }).toBe(true);
});
