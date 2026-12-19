const { test, expect, chromium } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('node:child_process');

test('conditional registration feasibility: BLB document_start and local-file match patterns', async () => {
  test.setTimeout(60000);
  const sourceExtensionPath = path.resolve(__dirname, '../../extension');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-conditional-registration-'));
  const extensionPath = path.join(tempRoot, 'extension');
  const profilePath = path.join(tempRoot, 'profile');
  const probeFile = 'conditional-registration-probe.js';
  const blbProbeId = 'blb-feasibility-document-start-probe';
  const localProbeId = 'blb-feasibility-local-file-probe';
  const total = 4;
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
    manifest.content_scripts = [];
    manifest.host_permissions = [...new Set([
      ...(manifest.host_permissions || []),
      'https://www.blueletterbible.org/*'
    ])];
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(path.join(extensionPath, probeFile),
      "globalThis.__blbConditionalRegistrationProbe = (globalThis.__blbConditionalRegistrationProbe || 0) + 1;\n");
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
      body: '<!doctype html><html><head><title>BLB registration feasibility</title></head><body><main>John 3:16</main></body></html>'
    }));
    await page.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', { waitUntil: 'domcontentloaded' });

    const readProbe = () => worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: 'https://www.blueletterbible.org/kjv/jhn/3/16/' });
      if (!Number.isInteger(tab?.id)) return null;
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'ISOLATED',
        func: () => globalThis.__blbConditionalRegistrationProbe || 0
      });
      return result?.result ?? null;
    });
    await expect.poll(readProbe).toBe(1);
    finish('BLB dynamic script executed in isolated world');

    await worker.evaluate(async id => {
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    }, blbProbeId);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect.poll(readProbe).toBe(0);
    finish('BLB unregistration prevented injection on next navigation');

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
    expect(localRegistration).toEqual({
      matches: ['file:///*.pdf', 'file:///*.html', 'file:///*.htm'].sort(),
      js: [probeFile],
      runAt: 'document_start'
    });
    expect([...localRegistration.matches].sort()).toEqual([
      'file:///*.pdf', 'file:///*.html', 'file:///*.htm'
    ].sort());
    finish('local-file match patterns accepted by Chromium API');
  } finally {
    if (worker) {
      await worker.evaluate(async ids => {
        const registrations = await chrome.scripting.getRegisteredContentScripts();
        const present = registrations.filter(item => ids.includes(item.id)).map(item => item.id);
        if (present.length) await chrome.scripting.unregisterContentScripts({ ids: present });
      }, [blbProbeId, localProbeId]).catch(() => {});
    }
    if (context) await context.close().catch(() => {});
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
