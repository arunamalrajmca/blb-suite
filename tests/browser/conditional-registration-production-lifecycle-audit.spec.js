const { test: extensionTest } = require('./fixtures');
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const extensionPath = path.resolve(__dirname, '../../extension');
const manifest = JSON.parse(fs.readFileSync(path.join(extensionPath, 'manifest.json'), 'utf8'));
const background = fs.readFileSync(path.join(extensionPath, 'background.js'), 'utf8');
const contentScriptEntry = manifest.content_scripts?.find(entry =>
  Array.isArray(entry.js) && entry.js.includes('content.js')
);

extensionTest('master OFF still loads the static 22-file BLB bundle in the current production manifest', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: false });
  const targetUrl = 'https://www.blueletterbible.org/__blb_master_off_static_bundle_audit__/';
  await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Master OFF static bundle audit</title></head><body><main>John 3:16</main></body></html>'
  }));
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  const readBundleState = () => extensionWorker.evaluate(async url => {
    const [tab] = await chrome.tabs.query({ url });
    if (!Number.isInteger(tab?.id)) return null;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => ({
        fileExecuted: globalThis.__blbSuiteContentScriptFileExecutedV3 === true,
      })
    });
    return result?.result ?? null;
  }, targetUrl);
  await expect.poll(readBundleState, { timeout: 10000 }).toMatchObject({
    fileExecuted: true
  });
});

test.describe('conditional-registration production lifecycle characterization', () => {
  test('the current manifest statically loads the complete bundle on BLB and local files', () => {
    expect(contentScriptEntry, 'production manifest entry containing content.js').toBeTruthy();
    expect(contentScriptEntry.js).toHaveLength(22);
    expect(contentScriptEntry.run_at).toBe('document_start');
    expect(contentScriptEntry.matches).toEqual(expect.arrayContaining([
      'https://www.blueletterbible.org/*',
      'https://blueletterbible.org/*',
      'file:///*.pdf',
      'file:///*.html',
      'file:///*.htm'
    ]));
    // Declarative manifest injection is independent of masterEnabled storage.
    expect(background).toContain("chrome.storage.onChanged.addListener((changes, area) => {");
    expect(background).toContain("if (changes.masterEnabled?.newValue === true)");
    expect(background).toContain("if (changes.masterEnabled || changes.redirectEnabled || changes.pageSelectionButtonSites || changes.doubleClickBlbSites)");
  });

  test('the existing runtime registration reconciliation is HTTP-origin-only', () => {
    expect(background).toContain("if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';");
    expect(background).toContain("const pattern = originPatternForUrl(tab?.url);");
    expect(background).toContain("const configuredHosts = new Set([");
    expect(background).toContain(".map(([hostname]) => hostname)");
    // BLB is treated as always eligible by shouldInjectContentScriptForTab,
    // but it is not independently added to the reconciliation candidate set.
    const reconciliationStart = background.indexOf('async function reconcileRuntimeContentScriptRegistrationsNow()');
    const reconciliationEnd = background.indexOf('// Serialize settings-driven reconciliation', reconciliationStart);
    const reconciliation = background.slice(reconciliationStart, reconciliationEnd);
    expect(reconciliation).not.toContain("patterns.add('https://www.blueletterbible.org/*')");
    expect(reconciliation).not.toContain("patterns.add('https://blueletterbible.org/*')");
    expect(reconciliation).not.toContain("file:///*.pdf");
  });

  test('current-tab and update recovery explicitly skip local-file and PDF viewer URLs', () => {
    expect(background).toContain("if (!tab?.url || !isHttpPageUrl(tab.url) || isSensitiveSiteUrl(tab.url)) return false;");
    expect(background).toContain("if (!isHttpPageUrl(tab?.url) || isSensitiveSiteUrl(tab.url)) return false;");
    const updateStart = background.indexOf('async function injectConfiguredTabsAfterExtensionUpdate()');
    const updateEnd = background.indexOf('// Chrome can revoke optional host access', updateStart);
    const updateRecovery = background.slice(updateStart, updateEnd);
    expect(updateRecovery).toContain('if (!tab?.id || !isHttpPageUrl(tab.url)) continue;');
    expect(updateRecovery).not.toContain('file://');
  });

  test('extension-update handler retains the configured-tab recovery hook', () => {
    const installedStart = background.indexOf('chrome.runtime.onInstalled.addListener(async details => {');
    const installedEnd = background.indexOf('chrome.storage.onChanged.addListener', installedStart);
    const installedHandler = background.slice(installedStart, installedEnd);
    expect(installedStart).toBeGreaterThanOrEqual(0);
    expect(installedHandler).toContain("if (details.reason === 'update')");
    expect(installedHandler).toContain('injectConfiguredTabsAfterExtensionUpdate().catch');
  });

  test('navigation-driven dynamic registration only runs for HTTP(S) destinations', () => {
    const listenerStart = background.indexOf('chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {');
    const listenerEnd = background.indexOf('async function handleBlbSelectionContextMenuClick', listenerStart);
    const listener = background.slice(listenerStart, listenerEnd);
    expect(listener).toContain('activationTab?.url && isHttpPageUrl(activationTab.url)');
    expect(listener).toContain('if (normalizeSiteHostname(hostnameFromTabUrl(activationTab.url)) === BLB_HOSTNAME) return null;');
  });
});
