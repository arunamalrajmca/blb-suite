'use strict';

const {test, expect} = require('./fixtures');
const {chromium} = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('persistent content-script registration survives a full Chromium process restart', async ({extensionPath}) => {
  const profilePath = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-native-browser-restart-'));
  const scriptFile = 'guarded-entry-browser-restart-' + Date.now().toString(36) + '.js';
  const scriptPath = path.join(extensionPath, scriptFile);
  const registrationId = 'blb-native-browser-restart-' + Date.now().toString(36);
  fs.writeFileSync(scriptPath, 'globalThis.__blbNativeBrowserRestartRan = true;');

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
    context = await launch();
    let worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const extensionId = new URL(worker.url()).host;
    await worker.evaluate(async ({registrationId, scriptFile}) => {
      await chrome.scripting.registerContentScripts([{
        id:registrationId,
        matches:['https://example.com/*'],
        js:[scriptFile],
        runAt:'document_start',
        persistAcrossSessions:true,
        world:'ISOLATED'
      }]);
    }, {registrationId, scriptFile});
    const beforeRestart = await worker.evaluate(id =>
      chrome.scripting.getRegisteredContentScripts({ids:[id]}), registrationId);
    expect(beforeRestart).toHaveLength(1);
    expect(beforeRestart[0].js).toEqual([scriptFile]);

    // Closing the persistent context terminates the Chromium browser process.
    // Reopening the same user-data directory is a real browser-process restart,
    // not merely a service-worker termination inside one browser process.
    await context.close();
    context = null;

    context = await launch();
    worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    expect(new URL(worker.url()).host).toBe(extensionId);
    const afterRestart = await worker.evaluate(id =>
      chrome.scripting.getRegisteredContentScripts({ids:[id]}), registrationId);
    expect(afterRestart).toHaveLength(1);
    expect(afterRestart[0].js).toEqual([scriptFile]);
    expect(afterRestart[0].matches).toEqual(['https://example.com/*']);
    expect(afterRestart[0].runAt).toBe('document_start');

    const page = await context.newPage();
    await page.route('https://example.com/**', route => route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html><body>browser restart fixture</body></html>'
    }));
    await page.goto('https://example.com/native-browser-restart', {waitUntil:'domcontentloaded'});
    const marker = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({url:'https://example.com/native-browser-restart'});
      const [result] = await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'ISOLATED',
        func:() => globalThis.__blbNativeBrowserRestartRan === true
      });
      return result?.result === true;
    });
    expect(marker).toBe(true);
  } finally {
    if (context) {
      const worker = context.serviceWorkers()[0];
      if (worker) {
        await worker.evaluate(id => chrome.scripting.unregisterContentScripts({ids:[id]}),
          registrationId).catch(() => {});
      }
      await context.close().catch(() => {});
    }
    fs.rmSync(profilePath, {recursive:true, force:true});
    fs.rmSync(scriptPath, {force:true});
  }
});
