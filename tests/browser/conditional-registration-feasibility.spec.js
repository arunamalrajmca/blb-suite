const { test, expect, chromium } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');

test('conditional registration prototype: production background lifecycle for BLB, sensitive and ordinary sites', async ({}, testInfo) => {
  test.setTimeout(10 * 60 * 1000);
  const sourceExtensionPath = path.resolve(__dirname, '../../extension');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-production-lifecycle-prototype-'));
  const extensionPath = path.join(tempRoot, 'extension');
  const profilePath = path.join(tempRoot, 'profile');
  const manifestPath = path.join(extensionPath, 'manifest.json');
  const backgroundPath = path.join(extensionPath, 'background.js');
  const contentPath = path.join(extensionPath, 'content.js');
  const sourceManifest = JSON.parse(fs.readFileSync(path.join(sourceExtensionPath, 'manifest.json'), 'utf8'));
  const originalEntry = sourceManifest.content_scripts?.find(entry =>
    Array.isArray(entry.js) && entry.js.includes('content.js')
  );
  if (!originalEntry) throw new Error('Production 22-file content-script manifest entry was not found');
  const productionFiles = [...originalEntry.js];
  const total = 10;
  let completed = 0;
  let context;
  let worker;

  const progress = (phase, status) => console.log('BLB_CONDITIONAL_LIFECYCLE_PROTOTYPE ' + JSON.stringify({
    completed, total, remaining: total - completed, phase, status
  }));
  const finish = phase => { completed += 1; progress(phase, 'passed'); };
  const launch = async () => {
    context = await chromium.launchPersistentContext(profilePath, {
      channel: 'chromium',
      headless: true,
      args: [
        '--disable-extensions-except=' + extensionPath,
        '--load-extension=' + extensionPath,
        '--no-first-run'
      ]
    });
    worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
  };
  const getRegistrations = () => worker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  const readMarker = url => worker.evaluate(async targetUrl => {
    const [tab] = await chrome.tabs.query({ url: targetUrl });
    if (!Number.isInteger(tab?.id)) return null;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, world: 'ISOLATED',
      func: () => ({
        fileExecuted: globalThis.__blbSuiteContentScriptFileExecutedV3 === true,
        initialized: globalThis.__blbSuiteContentScriptLoadedV2 === true
      })
    });
    return result?.result?.fileExecuted ? result.result : null;
  }, url);
  const expectRegistration = async pattern => {
    await expect.poll(async () => (await getRegistrations()).some(item =>
      (item.matches || []).includes(pattern)
    ), { timeout: 15000 }).toBe(true);
    return (await getRegistrations()).find(item => (item.matches || []).includes(pattern));
  };
  const expectNoRegistration = async pattern => {
    await expect.poll(async () => (await getRegistrations()).some(item =>
      (item.matches || []).includes(pattern)
    ), { timeout: 15000 }).toBe(false);
  };

  try {
    fs.cpSync(sourceExtensionPath, extensionPath, { recursive: true });
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.content_scripts = [];
    manifest.host_permissions = [...new Set([
      ...(manifest.host_permissions || []),
      'https://example.com/*',
      'https://myaccount.google.com/*',
      'file:///*'
    ])];
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

    // Test-only adapter: use the real production reconciliation queue and
    // registration helpers, but add BLB to the candidate patterns that the
    // current manifest used to supply statically.
    let background = fs.readFileSync(backgroundPath, 'utf8');
    const reconcileStart = background.indexOf('async function reconcileRuntimeContentScriptRegistrationsNow()');
    const reconcileEnd = background.indexOf('// Serialize settings-driven reconciliation', reconcileStart);
    if (reconcileStart < 0 || reconcileEnd <= reconcileStart) throw new Error('Could not locate production reconciliation');
    let reconciliation = background.slice(reconcileStart, reconcileEnd);
    const patternAnchor = '  const patterns = new Set();';
    if (!reconciliation.includes(patternAnchor)) throw new Error('Could not locate registration pattern set');
    reconciliation = reconciliation.replace(patternAnchor, patternAnchor +
      "\n  if (data.masterEnabled !== false) {\n    patterns.add('https://www.blueletterbible.org/*');\n    patterns.add('https://blueletterbible.org/*');\n  }");
    const filesAnchor = '    const files = contentScriptFilesForTab(tab, data);';
    if (!reconciliation.includes(filesAnchor)) throw new Error('Could not locate bundle selection');
    reconciliation = reconciliation.replace(filesAnchor,
      "    const configuredFiles = contentScriptFilesForTab(tab, data);\n" +
      "    const isBlbDestination = normalizeSiteHostname(hostnameFromTabUrl(tab.url)) === BLB_HOSTNAME;\n" +
      "    const files = configuredFiles.length ? configuredFiles : (isBlbDestination ? BLB_CONTENT_SCRIPT_FILES : []);");
    const reconciliationClose = reconciliation.lastIndexOf('\n}');
    if (reconciliationClose < 0) throw new Error('Could not locate end of production reconciliation');
    reconciliation = reconciliation.slice(0, reconciliationClose) + `
  const localFileRegistrationId = runtimeContentScriptIdForPattern('file:///*');
  const localFilePatterns = ['file:///*.pdf', 'file:///*.html', 'file:///*.htm'];
  const [existingLocalFileRegistration] = await chrome.scripting.getRegisteredContentScripts({
    ids: [localFileRegistrationId]
  });
  if (data.masterEnabled !== false && await isLocalFileSchemeAccessAllowedForTest()) {
    const localFileRegistration = {
      id: localFileRegistrationId,
      matches: localFilePatterns,
      js: BLB_CONTENT_SCRIPT_FILES,
      runAt: 'document_start',
      persistAcrossSessions: true
    };
    if (!existingLocalFileRegistration) {
      await chrome.scripting.registerContentScripts([localFileRegistration]);
    } else if (JSON.stringify(existingLocalFileRegistration.js || []) !== JSON.stringify(BLB_CONTENT_SCRIPT_FILES) ||
               existingLocalFileRegistration.persistAcrossSessions !== true) {
      await chrome.scripting.updateContentScripts([{
        id: localFileRegistrationId,
        js: BLB_CONTENT_SCRIPT_FILES,
        runAt: 'document_start',
        persistAcrossSessions: true
      }]);
    }
  } else if (existingLocalFileRegistration) {
    await chrome.scripting.unregisterContentScripts({ ids: [localFileRegistrationId] });
  }
` + reconciliation.slice(reconciliationClose);
    background = background.slice(0, reconcileStart) + reconciliation + background.slice(reconcileEnd);

    const fileHelper = `
async function isLocalFileSchemeAccessAllowedForTest() {
  try {
    return await new Promise(resolve => chrome.extension.isAllowedFileSchemeAccess(resolve));
  } catch (_) {
    return false;
  }
}

async function activateLocalFileTabForTest(tabId) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch (_) { return false; }
  if (!/^file:\\/\\//i.test(String(tab?.url || '')) ||
      !/\\.(?:pdf|html?|htm)(?:$|[?#])/i.test(String(tab.url || ''))) return false;
  const settings = await chrome.storage.local.get({ masterEnabled: true });
  if (settings.masterEnabled === false || !(await isLocalFileSchemeAccessAllowedForTest())) return false;

  let alreadyExecuted = false;
  try {
    const [probe] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'ISOLATED',
      func: () => globalThis.__blbSuiteContentScriptFileExecutedV3 === true
    });
    alreadyExecuted = probe?.result === true;
  } catch (_) {}

  if (!alreadyExecuted) {
    await chrome.scripting.executeScript({ target: { tabId }, files: BLB_CONTENT_SCRIPT_FILES });
  }
  for (let attempt = 0; attempt < 36; attempt++) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 100));
    try {
      const response = await chrome.tabs.sendMessage(tabId, { type: 'blbSuiteRefreshSiteFeatures' });
      if (response?.ok === true) return true;
    } catch (_) {}
  }
  return false;
}
`;
    const updateStart = background.indexOf('async function injectConfiguredTabsAfterExtensionUpdate()');
    const updateEnd = background.indexOf('// Chrome can revoke optional host access', updateStart);
    if (updateStart < 0 || updateEnd <= updateStart) throw new Error('Could not locate configured-tab recovery function');
    let updateRecovery = background.slice(updateStart, updateEnd);
    const loopAnchor = `  for (const tab of tabs) {
    if (!tab?.id || !isHttpPageUrl(tab.url)) continue;
    if (await shouldInjectContentScriptForTab(tab, data)) eligibleTabs.push(tab);
  }`;
    const loopReplacement = `  for (const tab of tabs) {
    if (!tab?.id) continue;
    if (/^file:\\/\\//i.test(String(tab.url || ''))) {
      if (/\\.(?:pdf|html?|htm)(?:$|[?#])/i.test(String(tab.url || '')) &&
          await isLocalFileSchemeAccessAllowedForTest()) eligibleTabs.push(tab);
      continue;
    }
    if (!isHttpPageUrl(tab.url)) continue;
    if (await shouldInjectContentScriptForTab(tab, data)) eligibleTabs.push(tab);
  }`;
    if (!updateRecovery.includes(loopAnchor)) throw new Error('Could not locate configured-tab eligibility loop');
    updateRecovery = updateRecovery.replace(loopAnchor, loopReplacement);
    const outcomeAnchor = `  const outcomes = await Promise.all(eligibleTabs.map(async tab => ({
    tabId:tab.id,
    ok:await ensureContentScriptInTabWithRetry(tab.id, tab.url)
  })));
`;
    const outcomeReplacement = `  const outcomes = await Promise.all(eligibleTabs.map(async tab => ({
    tabId:tab.id,
    ok:/^file:\\/\\//i.test(String(tab.url || ''))
      ? await activateLocalFileTabForTest(tab.id)
      : await ensureContentScriptInTabWithRetry(tab.id, tab.url)
  })));
`;
    if (!updateRecovery.includes(outcomeAnchor)) throw new Error('Could not locate configured-tab activation outcomes');
    updateRecovery = updateRecovery.replace(outcomeAnchor, outcomeReplacement);
    background = background.slice(0, updateStart) + fileHelper + '\n' + updateRecovery + background.slice(updateEnd);

    fs.writeFileSync(backgroundPath, background);

    const contentMarker = 'try { window.__blbSuiteContentScriptFileExecutedV3 = true; } catch (_) {}';
    let content = fs.readFileSync(contentPath, 'utf8');
    if (!content.includes(contentMarker)) throw new Error('Could not locate content-script entry marker');
    content = content.replace(contentMarker, contentMarker +
      "\ntry { document.documentElement?.setAttribute('data-blb-dynamic-bundle-at-document-start', '1'); } catch (_) {}");
    fs.writeFileSync(contentPath, content);

    execFileSync(process.execPath, [
      path.resolve(__dirname, '../../scripts/generate-kjv-gzip-assets.cjs'),
      extensionPath
    ], { stdio: 'pipe' });
    finish('prepared production worker with static manifest content scripts removed');

    await launch();
    await expect.poll(() => worker.evaluate(async () => (await chrome.storage.local.get({ masterEnabled: null })).masterEnabled), { timeout: 10000 }).toBe(true);
    await expectRegistration('https://www.blueletterbible.org/*');
    const initialLocalRegistration = await expectRegistration('file:///*.html');
    expect(initialLocalRegistration.matches).toEqual(expect.arrayContaining(['file:///*.pdf', 'file:///*.html', 'file:///*.htm']));
    expect(initialLocalRegistration.js).toEqual(productionFiles);
    finish('production service worker started with initial BLB and local-file registrations settled');

    await worker.evaluate(() => chrome.storage.local.set({
      masterEnabled: false,
      pageSelectionButtonSites: { 'myaccount.google.com': true },
      doubleClickBlbSites: {}
    }));
    await expectNoRegistration('https://www.blueletterbible.org/*');
    await expectNoRegistration('file:///*.html');
    const localHtmlOffPath = path.join(tempRoot, 'local-master-off.html');
    fs.writeFileSync(localHtmlOffPath, '<!doctype html><html><body>Local HTML while OFF</body></html>');
    const localHtmlOffUrl = pathToFileURL(localHtmlOffPath).href;
    const localFilePage = await context.newPage();
    await localFilePage.goto(localHtmlOffUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(localHtmlOffUrl), { timeout: 5000 }).toBeNull();
    const offUrl = 'https://www.blueletterbible.org/__conditional_lifecycle_master_off__/';
    const page = await context.newPage();
    await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200, contentType: 'text/html',
      body: '<!doctype html><html><head><title>Master OFF</title></head><body>John 3:16</body></html>'
    }));
    await page.goto(offUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(offUrl), { timeout: 5000 }).toBeNull();
    finish('master OFF removed BLB/local-file registrations and suppressed both new-page bundles');

    // Exercise the real production current-tab activation path on the tab
    // that was already open while master was OFF.
    await worker.evaluate(() => chrome.storage.local.set({
      masterEnabled: true, pageSelectionButtonSites: {}, doubleClickBlbSites: {}
    }));
    await expect.poll(() => readMarker(offUrl), { timeout: 20000 }).toMatchObject({ fileExecuted: true });
    await expect.poll(() => readMarker(localHtmlOffUrl), { timeout: 20000 }).toMatchObject({ fileExecuted: true });
    const blbRegistration = await expectRegistration('https://www.blueletterbible.org/*');
    expect(blbRegistration.js).toEqual(productionFiles);
    expect(blbRegistration.runAt).toBe('document_start');
    expect(blbRegistration.persistAcrossSessions).toBe(true);
    const localOnRegistration = await expectRegistration('file:///*.html');
    expect(localOnRegistration.persistAcrossSessions).toBe(true);
    finish('master OFF-to-ON activated existing BLB/local tabs and registered the 22-file bundle persistently');

    const onUrl = 'https://www.blueletterbible.org/__conditional_lifecycle_master_on__/';
    await page.unroute('https://www.blueletterbible.org/**');
    await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200, contentType: 'text/html',
      body: '<!doctype html><html><head><script>window.__bundlePresentAtFirstInlineScript = document.documentElement.getAttribute("data-blb-dynamic-bundle-at-document-start") === "1";</script></head><body>John 3:16</body></html>'
    }));
    await page.goto(onUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(onUrl), { timeout: 10000 }).toMatchObject({ fileExecuted: true });
    expect(await page.evaluate(() => window.__bundlePresentAtFirstInlineScript)).toBe(true);
    const localHtmlNextPath = path.join(tempRoot, 'local-master-on-next.html');
    fs.writeFileSync(localHtmlNextPath, '<!doctype html><html><head><script>window.__bundlePresentAtFirstInlineScript = document.documentElement.getAttribute(\"data-blb-dynamic-bundle-at-document-start\") === \"1\";</script></head><body>Local HTML while ON</body></html>');
    const localHtmlNextUrl = pathToFileURL(localHtmlNextPath).href;
    await localFilePage.goto(localHtmlNextUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(localHtmlNextUrl), { timeout: 10000 }).toMatchObject({ fileExecuted: true });
    expect(await localFilePage.evaluate(() => window.__bundlePresentAtFirstInlineScript)).toBe(true);
    finish('BLB and local HTML navigations received the full bundle before their first inline scripts');

    await worker.evaluate(() => chrome.storage.local.set({
      pageSelectionButtonSites: { 'myaccount.google.com': true }
    }));
    await expectNoRegistration('https://myaccount.google.com/*');
    const sensitivePage = await context.newPage();
    await sensitivePage.route('https://myaccount.google.com/**', route => route.fulfill({
      status: 200, contentType: 'text/html', body: '<!doctype html><html><body>Account fixture</body></html>'
    }));
    await sensitivePage.goto('https://myaccount.google.com/', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker('https://myaccount.google.com/'), { timeout: 5000 }).toBeNull();
    finish('sensitive-site policy blocked both registration and script execution');

    const pdfObjects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << >> >>',
      '<< /Length 0 >>\\nstream\\n\\nendstream'
    ];
    let pdf = '%PDF-1.4\\n';
    const offsets = [0];
    for (let index = 0; index < pdfObjects.length; index++) {
      offsets.push(Buffer.byteLength(pdf, 'utf8'));
      pdf += (index + 1) + ' 0 obj\\n' + pdfObjects[index] + '\\nendobj\\n';
    }
    const xrefOffset = Buffer.byteLength(pdf, 'utf8');
    pdf += 'xref\\n0 ' + (pdfObjects.length + 1) + '\\n0000000000 65535 f \\n';
    for (const offset of offsets.slice(1)) pdf += String(offset).padStart(10, '0') + ' 00000 n \\n';
    pdf += 'trailer\\n<< /Size ' + (pdfObjects.length + 1) + ' /Root 1 0 R >>\\nstartxref\\n' + xrefOffset + '\\n%%EOF';
    const localPdfPath = path.join(tempRoot, 'local-master-on.pdf');
    fs.writeFileSync(localPdfPath, pdf);
    const localPdfUrl = pathToFileURL(localPdfPath).href;
    const pdfPage = await context.newPage();
    await pdfPage.goto(localPdfUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(localPdfUrl), { timeout: 15000 }).toMatchObject({ fileExecuted: true });
    finish('local PDF navigation received the full dynamically registered production bundle');

    await worker.evaluate(() => chrome.storage.local.set({
      pageSelectionButtonSites: { 'example.com': true }
    }));
    const ordinaryRegistration = await expectRegistration('https://example.com/*');
    expect(ordinaryRegistration.js).toEqual(productionFiles);
    const ordinaryPage = await context.newPage();
    await ordinaryPage.route('https://example.com/**', route => route.fulfill({
      status: 200, contentType: 'text/html', body: '<!doctype html><html><body>Ordinary site fixture</body></html>'
    }));
    const ordinaryUrl = 'https://example.com/conditional-registration/';
    await ordinaryPage.goto(ordinaryUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(ordinaryUrl), { timeout: 10000 }).toMatchObject({ fileExecuted: true });
    finish('ordinary-site registration and injection remained operational');

    await worker.evaluate(() => chrome.storage.local.set({ masterEnabled: false }));
    await expectNoRegistration('https://www.blueletterbible.org/*');
    await expectNoRegistration('https://example.com/*');
    await expectNoRegistration('file:///*.html');
    const offAgainUrl = 'https://www.blueletterbible.org/__conditional_lifecycle_master_off_again__/';
    await page.goto(offAgainUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(offAgainUrl), { timeout: 5000 }).toBeNull();
    const localHtmlOffAgainPath = path.join(tempRoot, 'local-master-off-again.html');
    fs.writeFileSync(localHtmlOffAgainPath, '<!doctype html><html><body>Local HTML after OFF</body></html>');
    const localHtmlOffAgainUrl = pathToFileURL(localHtmlOffAgainPath).href;
    await localFilePage.goto(localHtmlOffAgainUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(localHtmlOffAgainUrl), { timeout: 5000 }).toBeNull();
    finish('master OFF removed BLB/local/ordinary registrations before future navigations');

    await worker.evaluate(() => chrome.storage.local.set({
      masterEnabled: true, pageSelectionButtonSites: {}, doubleClickBlbSites: {}
    }));
    await expectRegistration('https://www.blueletterbible.org/*');
    await expectRegistration('file:///*.html');
    await context.close();
    context = null;
    worker = null;
    await launch();
    const restartRegistration = await expectRegistration('https://www.blueletterbible.org/*');
    expect(restartRegistration.js).toEqual(productionFiles);
    const restartLocalRegistration = await expectRegistration('file:///*.html');
    expect(restartLocalRegistration.js).toEqual(productionFiles);
    finish('browser restart preserved or recovered persistent BLB and local-file registrations');

    await testInfo.attach('conditional-registration-lifecycle-prototype.json', {
      body: JSON.stringify({
        completed, total, productionScriptCount: productionFiles.length,
        registrations: await getRegistrations()
      }, null, 2),
      contentType: 'application/json'
    });
  } finally {
    if (context) await context.close().catch(() => {});
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});


test('conditional registration feasibility: BLB document_start and local-file match patterns', async ({}, testInfo) => {
  test.setTimeout(10 * 60 * 1000);
  const sourceExtensionPath = path.resolve(__dirname, '../../extension');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-conditional-registration-'));
  const extensionPath = path.join(tempRoot, 'extension');
  const profilePath = path.join(tempRoot, 'profile');
  const probeFile = 'conditional-registration-probe.js';
  const blbProbeId = 'blb-feasibility-document-start-probe';
  const localProbeId = 'blb-feasibility-local-file-probe';
  const existingTabProbeId = 'blb-feasibility-existing-tab-probe';
  const localHtmlPath = path.join(tempRoot, 'local-feasibility.html');
  const localPdfPath = path.join(tempRoot, 'local-feasibility.pdf');
  const total = 10;
  let completed = 0;
  let context;
  let worker;

  const progress = (phase, status) => {
    console.log('BLB_CONDITIONAL_REGISTRATION_FEASIBILITY ' + JSON.stringify({
      completed, total, remaining: total - completed, phase, status
    }));
  };
  const finish = (phase) => {
    completed += 1;
    progress(phase, 'passed');
  };

  try {
    fs.cpSync(sourceExtensionPath, extensionPath, { recursive: true });
    const manifestPath = path.join(extensionPath, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const originalContentScript = manifest.content_scripts?.find(entry =>
      Array.isArray(entry.js) && entry.js.includes('content.js')
    );
    if (!originalContentScript) throw new Error('Original manifest content-script entry containing content.js was not found');
    manifest.content_scripts = [];
    // Keep the production background worker out of this primitive test: its
    // current BLB recovery path assumes manifest-static coverage and may
    // inject a fallback bundle when that coverage is deliberately removed.
    // Integration with the revised background lifecycle is tested separately.
    manifest.background = { service_worker: 'feasibility-background.js' };
    fs.writeFileSync(path.join(extensionPath, 'feasibility-background.js'), '// Test-only worker; registration is driven explicitly by this spec.\\n');
    const copiedContentScriptPath = path.join(extensionPath, 'content.js');
    const copiedContentScriptSource = fs.readFileSync(copiedContentScriptPath, 'utf8');
    fs.writeFileSync(copiedContentScriptPath,
      "(() => { const __doc = document; const __count = (__doc.__blbSuiteBundleEvaluationCountV1 || 0) + 1; __doc.__blbSuiteBundleEvaluationCountV1 = __count; const __details = __doc.__blbSuiteBundleEvaluationDetailsV1 || []; __details.push({ countAtEntry: __count, href: location.href, timeOrigin: performance.timeOrigin, stack: new Error('bundle-entry').stack }); __doc.__blbSuiteBundleEvaluationDetailsV1 = __details; })();\n" + copiedContentScriptSource
    );
    manifest.host_permissions = [...new Set([
      ...(manifest.host_permissions || []),
      'https://www.blueletterbible.org/*',
      'file:///*'
    ])];
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(path.join(extensionPath, probeFile),
      "globalThis.__blbConditionalRegistrationProbe = (globalThis.__blbConditionalRegistrationProbe || 0) + 1;\nif (document.documentElement) document.documentElement.setAttribute('data-blb-conditional-probe', '1');\n");
    execFileSync(process.execPath, [
      path.resolve(__dirname, '../../scripts/generate-kjv-gzip-assets.cjs'),
      extensionPath
    ], { stdio: 'pipe' });
    finish('temporary extension prepared without static manifest content scripts');

    progress('launch Chromium extension context', 'starting');
    context = await chromium.launchPersistentContext(profilePath, {
      channel: 'chromium',
      headless: true,
      args: [
        '--disable-extensions-except=' + extensionPath,
        '--load-extension=' + extensionPath,
        '--no-first-run'
      ]
    });
    worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
    finish('Chromium extension service worker started');

    progress('BLB dynamic document_start registration', 'starting');
    await worker.evaluate(async ({ id, file }) => {
      await chrome.scripting.registerContentScripts([{
        id,
        matches: ['https://www.blueletterbible.org/*'],
        js: [file],
        runAt: 'document_start',
        persistAcrossSessions: false
      }]);
    }, { id: blbProbeId, file: probeFile });

    const page = await context.newPage();
    await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>BLB registration feasibility</title></head><body><script>window.__probeAtFirstInlineScript = document.documentElement.getAttribute("data-blb-conditional-probe") === "1" ? 1 : 0;</script><main>John 3:16</main></body></html>'
    }));
    await page.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', { waitUntil: 'domcontentloaded' });

    const readProbe = () => worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: 'https://www.blueletterbible.org/kjv/jhn/3/16/' });
      if (!Number.isInteger(tab?.id)) return null;
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        world: 'ISOLATED',
        func: () => globalThis.__blbConditionalRegistrationProbe || 0
      });
      return results.find(result => result.frameId === 0)?.result ?? null;
    });
    await expect.poll(readProbe).toBe(1);
    expect(await page.evaluate(() => window.__probeAtFirstInlineScript)).toBe(1);
    finish('BLB dynamic script executed before the first inline page script at document_start');

    await worker.evaluate(async id => {
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    }, blbProbeId);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect.poll(readProbe).toBe(0);
    finish('BLB unregistration prevented injection on next navigation');

    progress('already-open BLB tab activation behavior', 'starting');
    const existingPage = await context.newPage();
    await existingPage.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body>Already open before registration</body></html>'
    }));
    await existingPage.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', { waitUntil: 'domcontentloaded' });
    const existingTabId = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: 'https://www.blueletterbible.org/kjv/jhn/3/16/' });
      return tab?.id;
    });
    const readExistingProbe = () => worker.evaluate(async tabId => {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId }, world: 'ISOLATED',
        func: () => globalThis.__blbConditionalRegistrationProbe || 0
      });
      return result?.result ?? null;
    }, existingTabId);
    await expect.poll(readExistingProbe).toBe(0);
    await worker.evaluate(async ({ id, file }) => {
      await chrome.scripting.registerContentScripts([{
        id, matches: ['https://www.blueletterbible.org/*'], js: [file],
        runAt: 'document_start', persistAcrossSessions: false
      }]);
    }, { id: existingTabProbeId, file: probeFile });
    await expect.poll(readExistingProbe).toBe(0);
    await worker.evaluate(async tabId => {
      await chrome.scripting.executeScript({
        target: { tabId }, files: ['conditional-registration-probe.js']
      });
    }, existingTabId);
    await expect.poll(readExistingProbe).toBe(1);
    finish('new registrations do not backfill existing documents; explicit tab injection activates them');

    progress('local-file match-pattern registration', 'starting');
    await worker.evaluate(async ({ id, file }) => {
      await chrome.scripting.registerContentScripts([{
        id,
        matches: ['file:///*.pdf', 'file:///*.html', 'file:///*.htm'],
        js: [file],
        runAt: 'document_start',
        persistAcrossSessions: false
      }]);
    }, { id: localProbeId, file: probeFile });
    const localRegistration = await worker.evaluate(async id => {
      const [item] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      return item ? { matches: item.matches, js: item.js, runAt: item.runAt } : null;
    }, localProbeId);
    expect(localRegistration).not.toBeNull();
    expect(localRegistration.js).toEqual([probeFile]);
    expect(localRegistration.runAt).toBe('document_start');
    expect([...localRegistration.matches].sort()).toEqual([
      'file:///*.pdf', 'file:///*.html', 'file:///*.htm'
    ].sort());
    finish('local-file match patterns accepted by Chromium API');

    progress('actual local HTML file injection', 'starting');
    const fileAccessAllowed = await worker.evaluate(() =>
      new Promise(resolve => chrome.extension.isAllowedFileSchemeAccess(resolve))
    );
    expect(fileAccessAllowed).toBe(true);
    fs.writeFileSync(localHtmlPath, '<!doctype html><html><body>Local file probe</body></html>\\n');
    const localPage = await context.newPage();
    const localFileUrl = pathToFileURL(localHtmlPath).href;
    await localPage.goto(localFileUrl, { waitUntil: 'domcontentloaded' });
    const readLocalProbe = () => worker.evaluate(async fileUrl => {
      const [tab] = await chrome.tabs.query({ url: fileUrl });
      if (!Number.isInteger(tab?.id)) return null;
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'ISOLATED',
        func: () => globalThis.__blbConditionalRegistrationProbe || 0
      });
      return result?.result ?? null;
    }, localFileUrl);
    await expect.poll(readLocalProbe, { timeout: 8000 }).toBe(1);
    finish('registered content script injected into an actual local HTML file');
    
    progress('actual local PDF viewer injection', 'starting');
    const pdfObjects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << >> >>',
      '<< /Length 0 >>\nstream\n\nendstream'
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (let index = 0; index < pdfObjects.length; index++) {
      offsets.push(Buffer.byteLength(pdf, 'utf8'));
      pdf += (index + 1) + ' 0 obj\n' + pdfObjects[index] + '\nendobj\n';
    }
    const xrefOffset = Buffer.byteLength(pdf, 'utf8');
    pdf += 'xref\n0 ' + (pdfObjects.length + 1) + '\n0000000000 65535 f \n';
    for (const offset of offsets.slice(1)) pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
    pdf += 'trailer\n<< /Size ' + (pdfObjects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF';
    fs.writeFileSync(localPdfPath, pdf);
    const pdfPage = await context.newPage();
    const localPdfUrl = pathToFileURL(localPdfPath).href;
    await pdfPage.goto(localPdfUrl, { waitUntil: 'domcontentloaded' });
    const readPdfProbe = () => worker.evaluate(async fileUrl => {
      const [tab] = await chrome.tabs.query({ url: fileUrl });
      if (!Number.isInteger(tab?.id)) return null;
      try {
        const [result] = await chrome.scripting.executeScript({
          target: { tabId: tab.id }, world: 'ISOLATED',
          func: () => globalThis.__blbConditionalRegistrationProbe || 0
        });
        return result?.result ?? null;
      } catch (error) {
        return { error: String(error) };
      }
    }, localPdfUrl);
    await expect.poll(readPdfProbe, { timeout: 10000 }).toBe(1);
    finish('registered content script injected into a real local PDF navigation');

    progress('complete 22-file dynamic bundle activation', 'starting');
    const bundleRegistrationId = 'blb-feasibility-complete-bundle';
    await worker.evaluate(async ({ id, matches, js, runAt }) => {
      await chrome.scripting.registerContentScripts([{
        id, matches, js, runAt, persistAcrossSessions: false
      }]);
    }, {
      id: bundleRegistrationId,
      matches: ['https://www.blueletterbible.org/*'],
      js: originalContentScript.js,
      runAt: originalContentScript.run_at
    });
    const [registeredBundle] = await worker.evaluate(async id =>
      chrome.scripting.getRegisteredContentScripts({ ids: [id] }), bundleRegistrationId
    );
    expect(registeredBundle?.js).toEqual(originalContentScript.js);
    expect(registeredBundle?.matches).toContain('https://www.blueletterbible.org/*');
    expect(registeredBundle?.runAt).toBe('document_start');
    const bundlePage = await context.newPage();
    const bundlePageErrors = [];
    const bundleConsoleErrors = [];
    bundlePage.on('pageerror', error => bundlePageErrors.push(String(error)));
    bundlePage.on('console', message => {
      if (message.type() === 'error') bundleConsoleErrors.push(message.text());
    });
    await bundlePage.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>Full bundle registration</title></head><body><main>John 3:16</main></body></html>'
    }));
    await bundlePage.goto('https://www.blueletterbible.org/__blb_feasibility_bundle_unique__/', { waitUntil: 'domcontentloaded' });
    const readBundleState = () => worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: 'https://www.blueletterbible.org/__blb_feasibility_bundle_unique__/' });
      if (!Number.isInteger(tab?.id)) return null;
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        world: 'ISOLATED',
        func: () => ({
          contentFileExecuted: globalThis.__blbSuiteContentScriptFileExecutedV3 === true,
          contentInitializerReached: globalThis.__blbSuiteContentScriptLoadedV2 === true,
          bundleEvaluationCount: globalThis.__blbSuiteContentBundleEvaluationCountV1 || 0,
          bundleEvaluationDetails: globalThis.__blbSuiteContentBundleEvaluationDetailsV1 || [],
          documentBundleEvaluationCount: document.__blbSuiteBundleEvaluationCountV1 || 0,
          documentBundleEvaluationDetails: document.__blbSuiteBundleEvaluationDetailsV1 || []
        })
      });
      return {
        frames: results.map(result => ({ frameId: result.frameId, documentId: result.documentId, result: result.result })),
        mainFrame: results.find(result => result.frameId === 0)?.result ?? null
      };
    });
    const bundleState = await expect.poll(readBundleState, { timeout: 10000 }).toMatchObject({
      mainFrame: {
        contentFileExecuted: true,
        contentInitializerReached: true,
        bundleEvaluationCount: 1,
        documentBundleEvaluationCount: 1
      }
    }).catch(async error => {
      const registered = await worker.evaluate(async id => {
        const [item] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
        return item ? { id: item.id, js: item.js, matches: item.matches, runAt: item.runAt } : null;
      }, bundleRegistrationId);
      const observed = await readBundleState();
      throw new Error(error.message + '\\nObserved bundle state: ' + JSON.stringify(observed) + '\\nBundle registration diagnostic: ' + JSON.stringify(registered) + '\\nPage console errors: ' + JSON.stringify(bundleConsoleErrors) + '\\nPage errors: ' + JSON.stringify(bundlePageErrors));
    });
    expect(originalContentScript.js).toHaveLength(22);
    expect(originalContentScript.run_at).toBe('document_start');
    expect(bundlePageErrors).toEqual([]);
    finish('all 22 production content scripts dynamically registered in manifest order and initialized exactly once');

    // Decision gate: compare a true no-content-script navigation against the
    // exact same 22-file bundle, using paired alternating repetitions.
    progress('31-pair no-script versus 22-file bundle profile', 'starting');
    const profileCdp = await context.newCDPSession(bundlePage);
    const profileExtensionId = await worker.evaluate(() => chrome.runtime.id);
    const profileSamples = [];
    const profileScenarios = [
      { name: 'no content scripts', enabled: false },
      { name: '22-file bundle', enabled: true }
    ];
    const profileRegistrationId = bundleRegistrationId;
    const medianValue = values => {
      const sorted = [...values].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    };
    try {
      await profileCdp.send('Profiler.enable');
      await profileCdp.send('HeapProfiler.enable');
      for (let sample = 1; sample <= 31; sample++) {
        const offset = (sample - 1) % profileScenarios.length;
        const ordered = [...profileScenarios.slice(offset), ...profileScenarios.slice(0, offset)];
        for (const scenario of ordered) {
          const registered = await worker.evaluate(async ({ id, enabled, js }) => {
            const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
            if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [id] });
            if (enabled) {
              await chrome.scripting.registerContentScripts([{
                id,
                matches: ['https://www.blueletterbible.org/*'],
                js,
                runAt: 'document_start',
                persistAcrossSessions: false
              }]);
            }
            return (await chrome.scripting.getRegisteredContentScripts({ ids: [id] })).length === (enabled ? 1 : 0);
          }, { id: profileRegistrationId, enabled: scenario.enabled, js: originalContentScript.js });
          expect(registered, 'registration state for ' + scenario.name).toBe(true);

          await profileCdp.send('Profiler.setSamplingInterval', { interval: 250 });
          await profileCdp.send('Profiler.start');
          const startedAt = Date.now();
          await bundlePage.reload({ waitUntil: 'domcontentloaded' });
          await bundlePage.waitForTimeout(250);
          const stopped = await profileCdp.send('Profiler.stop');
          const elapsedMs = Date.now() - startedAt;

          const [profileTab] = await worker.evaluate(async url =>
            chrome.tabs.query({ url }), bundlePage.url());
          const [probe] = await worker.evaluate(async tabId => chrome.scripting.executeScript({
            target: { tabId },
            world: 'ISOLATED',
            func: () => ({
              fileExecuted: window.__blbSuiteContentScriptFileExecutedV3 === true,
              initialized: window.__blbSuiteContentScriptLoadedV2 === true,
              evaluationCount: globalThis.__blbSuiteContentBundleEvaluationCountV1 || 0
            })
          }), profileTab.id);
          const state = probe?.result || null;
          if (scenario.enabled) {
            expect(state, 'bundle should initialize for profile sample ' + sample).toMatchObject({
              fileExecuted: true, initialized: true, evaluationCount: 1
            });
          } else {
            expect(state, 'no-script state for profile sample ' + sample).toMatchObject({
              fileExecuted: false, initialized: false, evaluationCount: 0
            });
          }

          let extensionSampleCount = 0;
          let sampledExtensionCpuUs = 0;
          for (let index = 0; index < (stopped.profile.samples || []).length; index++) {
            const node = stopped.profile.nodes.find(item => item.id === stopped.profile.samples[index]);
            const url = node?.callFrame?.url || '';
            if (!url.startsWith('chrome-extension://' + profileExtensionId + '/')) continue;
            extensionSampleCount++;
            sampledExtensionCpuUs += Number((stopped.profile.timeDeltas || [])[index] || 0);
          }
          await profileCdp.send('HeapProfiler.collectGarbage');
          const heap = await profileCdp.send('Runtime.getHeapUsage');
          const record = {
            pair: sample,
            scenario: scenario.name,
            elapsedMs,
            extensionSampleCount,
            sampledExtensionCpuMs: Number((sampledExtensionCpuUs / 1000).toFixed(3)),
            rendererUsedHeapMiB: Number((heap.usedSize / 1048576).toFixed(3)),
            rendererTotalHeapMiB: Number((heap.totalSize / 1048576).toFixed(3))
          };
          profileSamples.push(record);
          const completedSamples = profileSamples.length;
          console.log('BLB_CONDITIONAL_REGISTRATION_PROFILE_PROGRESS ' + JSON.stringify({
            completed: completedSamples, total: 62, remaining: 62 - completedSamples,
            pair: sample, pairsTotal: 31, scenario: scenario.name
          }));
          console.log('BLB_CONDITIONAL_REGISTRATION_PROFILE_SAMPLE ' + JSON.stringify(record));
        }
      }
    } finally {
      await profileCdp.detach().catch(() => {});
    }

    const profileSummary = {};
    for (const scenario of profileScenarios) {
      const records = profileSamples.filter(record => record.scenario === scenario.name);
      expect(records).toHaveLength(31);
      profileSummary[scenario.name] = {
        samples: records.length,
        medianElapsedMs: Number(medianValue(records.map(record => record.elapsedMs)).toFixed(1)),
        medianSampledExtensionCpuMs: Number(medianValue(records.map(record => record.sampledExtensionCpuMs)).toFixed(3)),
        medianRendererUsedHeapMiB: Number(medianValue(records.map(record => record.rendererUsedHeapMiB)).toFixed(3)),
        medianRendererTotalHeapMiB: Number(medianValue(records.map(record => record.rendererTotalHeapMiB)).toFixed(3))
      };
    }
    const noScripts = profileSummary['no content scripts'];
    const fullBundle = profileSummary['22-file bundle'];
    const profileReport = {
      scenario: 'synthetic BLB navigation with no registered content scripts versus exact 22-file dynamic bundle',
      pairs: 31,
      samples: 62,
      summaries: profileSummary,
      bundleMinusNoScripts: {
        sampledExtensionCpuMs: Number((fullBundle.medianSampledExtensionCpuMs - noScripts.medianSampledExtensionCpuMs).toFixed(3)),
        rendererUsedHeapMiB: Number((fullBundle.medianRendererUsedHeapMiB - noScripts.medianRendererUsedHeapMiB).toFixed(3)),
        elapsedMs: Number((fullBundle.medianElapsedMs - noScripts.medianElapsedMs).toFixed(1))
      },
      caveats: [
        'Synthetic BLB-origin fixture; not a full live BLB page.',
        'CPU samples cover a fixed 250 ms post-navigation window and are statistical estimates.',
        'Renderer heap includes page and isolated-world overhead, not extension-only allocations.',
        'The no-script path excludes all content scripts; this is an upper-bound comparison, not a proposed production implementation.'
      ]
    };
    console.log('BLB_CONDITIONAL_REGISTRATION_PROFILE_SUMMARY ' + JSON.stringify(profileReport));
    await testInfo.attach('conditional-registration-profile.json', {
      body: JSON.stringify(profileReport, null, 2),
      contentType: 'application/json'
    });
    finish('31 paired no-script versus 22-file bundle profile completed (62/62 samples)');
  } finally {
    if (worker) {
      await worker.evaluate(async ids => {
        const registrations = await chrome.scripting.getRegisteredContentScripts();
        const present = registrations.filter(item => ids.includes(item.id)).map(item => item.id);
        if (present.length) await chrome.scripting.unregisterContentScripts({ ids: present });
      }, [blbProbeId, localProbeId, existingTabProbeId, 'blb-feasibility-complete-bundle']).catch(() => {});
    }
    if (context) await context.close().catch(() => {});
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
