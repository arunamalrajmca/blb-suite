const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const { chromium, expect, test } = require('@playwright/test');

test('production conditional content-script registration lifecycle for BLB and local PDFs', async ({}, testInfo) => {
  test.setTimeout(10 * 60 * 1000);
  const sourceExtensionPath = path.resolve(__dirname, '../../extension');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-production-lifecycle-prototype-'));
  const extensionPath = path.join(tempRoot, 'extension');
  const profilePath = path.join(tempRoot, 'profile');
  const manifestPath = path.join(extensionPath, 'manifest.json');
  const contentPath = path.join(extensionPath, 'content.js');
  const backgroundSource = fs.readFileSync(path.join(sourceExtensionPath, 'background.js'), 'utf8');
  const bundleStart = backgroundSource.indexOf('const BLB_CONTENT_SCRIPT_FILES = [');
  const bundleEnd = backgroundSource.indexOf('\n];', bundleStart);
  if (bundleStart < 0 || bundleEnd <= bundleStart) throw new Error('Production BLB content-script file list was not found');
  const productionFiles = [...backgroundSource.slice(bundleStart, bundleEnd).matchAll(/'([^']+)'/g)].map(match => match[1]);
  if (productionFiles.length !== 22 || !productionFiles.includes('content.js')) {
    throw new Error('Production full content-script bundle does not contain the expected 22 files');
  }
  const total = 11;
  let completed = 0;
  let context;
  let worker;

  const progress = (phase, status) => console.log('BLB_CONDITIONAL_CONTENT_SCRIPT_LIFECYCLE ' + JSON.stringify({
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
        initialized: globalThis.__blbSuiteContentScriptLoadedV2 === true,
        bundleEvaluationCount: Number(document.documentElement?.getAttribute('data-blb-suite-test-bundle-count') || 0)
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
    expect(manifest.content_scripts || []).toEqual([{
      matches: [
        'https://www.blueletterbible.org/tools/MultiVerse.cfm*',
        'https://blueletterbible.org/tools/MultiVerse.cfm*'
      ],
      js: ['multiverse-tool-view.js', 'multiverse-default-tool-view-entry.js'],
      run_at: 'document_start',
      exclude_matches: expect.arrayContaining([
        'https://*.blueletterbible.org/tools/MultiVerse.cfm*=tax',
        'https://*.blueletterbible.org/tools/MultiVerse.cfm*=medical-*',
        'https://*.blueletterbible.org/tools/MultiVerse.cfm*tamil*'
      ])
    }]);
    expect(manifest.host_permissions).toContain('file:///*');
    manifest.host_permissions = [...new Set([
      ...(manifest.host_permissions || []),
      'https://example.com/*',
      'https://myaccount.google.com/*'
    ])];
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

    const contentMarker = 'try { window.__blbSuiteContentScriptFileExecutedV3 = true; } catch (_) {}';
    let content = fs.readFileSync(contentPath, 'utf8');
    if (!content.includes(contentMarker)) throw new Error('Could not locate content-script entry marker');
    content = content.replace(contentMarker, contentMarker +
      "\ntry {\n  const root = document.documentElement;\n  root?.setAttribute('data-blb-dynamic-bundle-at-document-start', '1');\n  const count = Number(root?.getAttribute('data-blb-suite-test-bundle-count') || 0) + 1;\n  root?.setAttribute('data-blb-suite-test-bundle-count', String(count));\n} catch (_) {}");
    fs.writeFileSync(contentPath, content);

    execFileSync(process.execPath, [
      path.resolve(__dirname, '../../scripts/generate-kjv-gzip-assets.cjs'),
      extensionPath
    ], { stdio: 'pipe' });
    finish('prepared production worker with static manifest content scripts removed');

    await launch();
    await expect.poll(() => worker.evaluate(async () => (await chrome.storage.local.get({ masterEnabled: null })).masterEnabled), { timeout: 10000 }).toBe(true);
    await expectRegistration('https://www.blueletterbible.org/*');
    await expectRegistration('https://blueletterbible.org/*');
    const initialLocalRegistration = await expectRegistration('file:///*.pdf');
    expect(initialLocalRegistration.matches).toEqual(['file:///*.pdf']);
    await expectNoRegistration('file:///*.html');
    await expectNoRegistration('file:///*.htm');
    expect(initialLocalRegistration.js).toEqual(productionFiles);
    finish('production service worker started with initial BLB and local-file registrations settled');

    await worker.evaluate(() => chrome.storage.local.set({
      masterEnabled: false,
      pageSelectionButtonSites: { 'myaccount.google.com': true },
      doubleClickBlbSites: {}
    }));
    await expectNoRegistration('https://www.blueletterbible.org/*');
    await expectNoRegistration('file:///*.pdf');
    const offUrl = 'https://www.blueletterbible.org/__conditional_lifecycle_master_off__/';
    const page = await context.newPage();
    await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200, contentType: 'text/html',
      body: '<!doctype html><html><head><title>Master OFF</title></head><body>John 3:16</body></html>'
    }));
    await page.goto(offUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(offUrl), { timeout: 5000 }).toBeNull();
    const multiVersePage = await context.newPage();
    await multiVersePage.route('https://www.blueletterbible.org/tools/MultiVerse.cfm**', route => route.fulfill({
      status: 200, contentType: 'text/html',
      body: '<!doctype html><html><head><title>MultiVerse Tool View default</title></head><body><button id="formatButton" class="byVerseResults" onclick="window.__blbFormatToggleCount = (window.__blbFormatToggleCount || 0) + 1; this.className = \'multiVerseResults\';">Tool View</button></body></html>'
    }));
    await multiVersePage.goto('https://www.blueletterbible.org/tools/MultiVerse.cfm?blbSuiteLifecycleMasterOff=1', { waitUntil: 'load' });
    await expect.poll(() => multiVersePage.locator('#formatButton').getAttribute('class'), { timeout: 10000 }).toContain('multiVerseResults');
    await expect.poll(() => multiVersePage.locator('html').getAttribute('data-blb-suite-default-tool-view-applied'), { timeout: 5000 }).toBe('1');
    expect(await multiVersePage.evaluate(() => window.__blbFormatToggleCount)).toBe(1);

    const sensitiveMultiVerseUrl = 'https://www.blueletterbible.org/tools/MultiVerse.cfm?topic=tax';
    await multiVersePage.goto(sensitiveMultiVerseUrl, { waitUntil: 'load' });
    await expect.poll(() => multiVersePage.locator('html').getAttribute('data-blb-suite-default-tool-view-applied'), { timeout: 5000 }).toBeNull();
    await expect(multiVersePage.locator('#formatButton')).toHaveAttribute('class', 'byVerseResults');

    const ordinaryMultiVerseUrl = 'https://www.blueletterbible.org/tools/MultiVerse.cfm?topic=syntax';
    await multiVersePage.goto(ordinaryMultiVerseUrl, { waitUntil: 'load' });
    await expect.poll(() => multiVersePage.locator('html').getAttribute('data-blb-suite-default-tool-view-applied'), { timeout: 5000 }).toBe('1');
    await expect(multiVersePage.locator('#formatButton')).toHaveAttribute('class', 'multiVerseResults');

    finish('passive MultiVerse manifest entry applied only on ordinary queries, not sensitive tax queries');
    finish('master OFF removed BLB and local-PDF registrations and suppressed new-page bundles');

    // Exercise the real production current-tab activation path on the tab
    // that was already open while master was OFF.
    await worker.evaluate(() => chrome.storage.local.set({
      masterEnabled: true, pageSelectionButtonSites: {}, doubleClickBlbSites: {}
    }));
    await expect.poll(() => readMarker(offUrl), { timeout: 20000 }).toMatchObject({ fileExecuted: true, bundleEvaluationCount: 1 });
    const blbRegistration = await expectRegistration('https://www.blueletterbible.org/*');
    expect(blbRegistration.js).toEqual(productionFiles);
    expect(blbRegistration.runAt).toBe('document_start');
    expect(blbRegistration.persistAcrossSessions).toBe(true);
    const localOnRegistration = await expectRegistration('file:///*.pdf');
    expect(localOnRegistration.persistAcrossSessions).toBe(true);
    finish('master OFF-to-ON activated existing BLB tabs and registered the 22-file bundle persistently');

    const onUrl = 'https://www.blueletterbible.org/__conditional_lifecycle_master_on__/';
    await page.unroute('https://www.blueletterbible.org/**');
    await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200, contentType: 'text/html',
      body: '<!doctype html><html><head><script>window.__bundlePresentAtFirstInlineScript = document.documentElement.getAttribute("data-blb-dynamic-bundle-at-document-start") === "1";</script></head><body>John 3:16</body></html>'
    }));
    await page.goto(onUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(onUrl), { timeout: 10000 }).toMatchObject({ fileExecuted: true, bundleEvaluationCount: 1 });
    expect(await page.evaluate(() => window.__bundlePresentAtFirstInlineScript)).toBe(true);
    finish('BLB navigation received the full bundle before its first inline script');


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
    const localPdfPath = path.join(tempRoot, 'local-master-on.pdf');
    fs.writeFileSync(localPdfPath, pdf);
    const localPdfUrl = pathToFileURL(localPdfPath).href;
    const pdfPage = await context.newPage();
    await pdfPage.goto(localPdfUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(localPdfUrl), { timeout: 15000 }).toMatchObject({ fileExecuted: true, bundleEvaluationCount: 1 });
    finish('local PDF navigation received the full dynamically registered production bundle');

    const localHtmlPath = path.join(tempRoot, 'local-html-must-remain-unsupported.html');
    fs.writeFileSync(localHtmlPath, '<!doctype html><html><body>Local HTML is not a supported content-script target</body></html>');
    const localHtmlUrl = pathToFileURL(localHtmlPath).href;
    const localHtmlPage = await context.newPage();
    await localHtmlPage.goto(localHtmlUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(localHtmlUrl), { timeout: 5000 }).toBeNull();
    await expectNoRegistration('file:///*.html');
    await expectNoRegistration('file:///*.htm');
    finish('local HTML and HTM navigations remained excluded while PDF support stayed active');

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
    await expect.poll(() => readMarker(ordinaryUrl), { timeout: 10000 }).toMatchObject({ fileExecuted: true, bundleEvaluationCount: 1 });
    finish('ordinary-site registration and injection remained operational');

    await worker.evaluate(() => chrome.storage.local.set({ masterEnabled: false }));
    await expectNoRegistration('https://www.blueletterbible.org/*');
    await expectNoRegistration('https://example.com/*');
    await expectNoRegistration('file:///*.pdf');
    await expectNoRegistration('file:///*.html');
    await expectNoRegistration('file:///*.htm');
    const offAgainUrl = 'https://www.blueletterbible.org/__conditional_lifecycle_master_off_again__/';
    await page.goto(offAgainUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => readMarker(offAgainUrl), { timeout: 5000 }).toBeNull();
    finish('master OFF removed BLB/local/ordinary registrations before future navigations');

    await worker.evaluate(() => chrome.storage.local.set({
      masterEnabled: true, pageSelectionButtonSites: {}, doubleClickBlbSites: {}
    }));
    await expectRegistration('https://www.blueletterbible.org/*');
    await expectRegistration('file:///*.pdf');
    await context.close();
    context = null;
    worker = null;
    await launch();
    const restartRegistration = await expectRegistration('https://www.blueletterbible.org/*');
    expect(restartRegistration.js).toEqual(productionFiles);
    const restartLocalRegistration = await expectRegistration('file:///*.pdf');
    expect(restartLocalRegistration.js).toEqual(productionFiles);
    finish('browser restart preserved or recovered persistent BLB and local-PDF registrations');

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

test('extension update and browser startup recover dynamic registrations before tab activation', () => {
  const background = fs.readFileSync(path.resolve(__dirname, '../../extension/background.js'), 'utf8');
  const installedStart = background.indexOf('chrome.runtime.onInstalled.addListener(async details => {');
  const installedEnd = background.indexOf('chrome.storage.onChanged.addListener', installedStart);
  const installedHandler = background.slice(installedStart, installedEnd);
  expect(installedStart).toBeGreaterThanOrEqual(0);
  expect(installedHandler).toContain("if (details.reason === 'update')");
  expect(installedHandler).toContain('reconcileRuntimeContentScriptRegistrations()');
  expect(installedHandler).toContain('injectConfiguredTabsAfterExtensionUpdate()');

  const startupStart = background.indexOf('async function recoverConfiguredTabsOnStartup()');
  const startupEnd = background.indexOf('chrome.runtime.onStartup.addListener', startupStart);
  const startupRecovery = background.slice(startupStart, startupEnd);
  expect(startupStart).toBeGreaterThanOrEqual(0);
  expect(startupRecovery).toContain('await reconcileRuntimeContentScriptRegistrations()');
  expect(startupRecovery).toContain('return injectConfiguredTabsAfterExtensionUpdate()');
});
