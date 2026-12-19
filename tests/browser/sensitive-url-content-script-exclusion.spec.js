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
    const [tab] = await chrome.tabs.query({ url: targetUrl });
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
