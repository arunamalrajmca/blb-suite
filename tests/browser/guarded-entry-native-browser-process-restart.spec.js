'use strict';

const {test, expect} = require('./fixtures');
const {chromium} = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('persistent dynamic registration survives a full Chromium process restart', async ({extensionPath}) => {
  const profilePath = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-guarded-browser-restart-'));
  const suffix = Date.now().toString(36);
  // Avoid the disposable worker's test-only onInstalled cleanup prefix, which
  // intentionally unregisters blb-suite-runtime-* IDs during extension setup.
  const registrationId = 'blb-suite-full-restart-' + suffix;
  const markerFile = 'guarded-entry-full-restart-' + suffix + '.js';
  fs.writeFileSync(path.join(extensionPath, markerFile),
    'globalThis.__blbFullBrowserRestartMarker = "persisted-registration-ran";');

  const launch = () => chromium.launchPersistentContext(profilePath, {
    channel:'chromium',
    headless:true,
    args:[
      '--headless=new',
      '--disable-extensions-except=' + extensionPath,
      '--load-extension=' + extensionPath,
      '--no-first-run',
      '--no-default-browser-check'
    ]
  });

  let context;
  try {
    // First Chromium process: register a real persistent MV3 content script.
    context = await launch();
    await expect.poll(() => context.serviceWorkers().length, {timeout:20000}).toBeGreaterThan(0);
    let worker = context.serviceWorkers().find(item =>
      item.url().startsWith('chrome-extension://')
    );
    expect(worker).toBeTruthy();
    const extensionId = new URL(worker.url()).host;

    await worker.evaluate(async ({registrationId, markerFile}) => {
      await chrome.scripting.unregisterContentScripts({ids:[registrationId]}).catch(() => {});
      await chrome.scripting.registerContentScripts([{
        id:registrationId,
        matches:['https://example.com/*'],
        js:[markerFile],
        runAt:'document_start',
        persistAcrossSessions:true,
        world:'ISOLATED'
      }]);
      const registrations = await chrome.scripting.getRegisteredContentScripts({ids:[registrationId]});
      if (registrations.length !== 1 || registrations[0].js[0] !== markerFile) {
        throw new Error('Persistent registration was not created as expected');
      }
    }, {registrationId, markerFile});

    // Closing the persistent context shuts down the first Chromium process.
    await context.close();
    context = null;

    // Second Chromium process reuses the same profile and extension directory.
    context = await launch();
    await expect.poll(() => context.serviceWorkers().some(item =>
      item.url() === 'chrome-extension://' + extensionId + '/background.js'
    ), {timeout:20000}).toBe(true);
    worker = context.serviceWorkers().find(item =>
      item.url() === 'chrome-extension://' + extensionId + '/background.js'
    );
    expect(worker).toBeTruthy();

    // Chromium may finish restoring persistent registrations after the
    // extension worker becomes observable. Wait for the API state, not just
    // the worker process, before asserting persistence.
    await expect.poll(async () => worker.evaluate(async registrationId => {
      const registrations = await chrome.scripting.getRegisteredContentScripts({ids:[registrationId]});
      return registrations.length;
    }, registrationId), {timeout:20000}).toBe(1);
    const persisted = await worker.evaluate(async registrationId => {
      return chrome.scripting.getRegisteredContentScripts({ids:[registrationId]});
    }, registrationId);
    expect(persisted[0].js).toEqual([markerFile]);

    const page = await context.newPage();
    await page.route('https://example.com/**', route => route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html><head><title>Persistent registration restart</title></head><body>ok</body></html>'
    }));
    await page.goto('https://example.com/full-browser-process-restart', {waitUntil:'domcontentloaded'});
    const tabs = await worker.evaluate(async () => chrome.tabs.query({
      url:'https://example.com/full-browser-process-restart'
    }));
    expect(tabs).toHaveLength(1);
    const [execution] = await worker.evaluate(async tabId => chrome.scripting.executeScript({
      target:{tabId},
      world:'ISOLATED',
      func:() => globalThis.__blbFullBrowserRestartMarker || null
    }), tabs[0].id);
    expect(execution.result).toBe('persisted-registration-ran');
    await page.close();
  } finally {
    if (context) {
      const worker = context.serviceWorkers().find(item => item.url().startsWith('chrome-extension://'));
      if (worker) {
        await worker.evaluate(async registrationId => {
          await chrome.scripting.unregisterContentScripts({ids:[registrationId]}).catch(() => {});
        }, registrationId).catch(() => {});
      }
      await context.close().catch(() => {});
    }
    fs.rmSync(profilePath, {recursive:true, force:true});
  }
});
