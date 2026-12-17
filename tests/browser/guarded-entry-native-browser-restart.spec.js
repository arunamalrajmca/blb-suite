'use strict';

const {test, expect} = require('./fixtures');
const {chromium} = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function waitForExtensionWorker(context, extensionId) {
  const workerUrl = 'chrome-extension://' + extensionId + '/';
  await expect.poll(
    () => context.serviceWorkers().some(worker => worker.url().startsWith(workerUrl)),
    {timeout:20000, message:'extension service worker should be available for ' + extensionId}
  ).toBe(true);
  return context.serviceWorkers().find(worker => worker.url().startsWith(workerUrl));
}

test('persistent content-script registration survives a full Chromium process restart', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-native-browser-restart-'));
  const profilePath = path.join(tempRoot, 'profile');
  const extensionPath = path.join(tempRoot, 'extension');
  const scriptFile = 'browser-restart-marker.js';
  const scriptPath = path.join(extensionPath, scriptFile);
  const registrationId = 'blb-native-browser-restart';
  fs.mkdirSync(extensionPath, {recursive:true});
  fs.writeFileSync(path.join(extensionPath, 'manifest.json'), JSON.stringify({
    manifest_version:3,
    name:'KJV Scripture Tools native persistence fixture',
    version:'1.0.0',
    permissions:['scripting'],
    host_permissions:['https://example.com/*'],
    background:{service_worker:'background.js'}
  }));
  fs.writeFileSync(path.join(extensionPath, 'background.js'), '// Native persistence fixture worker.\\n');
  fs.writeFileSync(scriptPath, 'globalThis.__blbNativeBrowserRestartRan = true;');

  const launch = () => chromium.launchPersistentContext(profilePath, {
    channel:'chromium',
    ignoreDefaultArgs:['--disable-extensions'],
    headless:false,
    args:[
      '--enable-unsafe-extension-debugging',
      '--no-first-run',
      '--no-default-browser-check'
    ]
  });

  let context;
  try {
    context = await launch();
    const browser = context.browser();
    const cdp = await browser.newBrowserCDPSession();
    const {id:extensionId} = await cdp.send('Extensions.loadUnpacked', {path:extensionPath});
    await cdp.detach();
    let worker = await waitForExtensionWorker(context, extensionId);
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

    // Close the persistent context completely, then reopen the same profile.
    // The second launch is a new Chromium process, not a worker-only restart.
    await context.close();
    context = null;

    context = await launch();
    worker = await waitForExtensionWorker(context, extensionId);
    expect(new URL(worker.url()).host).toBe(extensionId);
    const afterRestart = await worker.evaluate(id =>
      chrome.scripting.getRegisteredContentScripts({ids:[id]}), registrationId);
    expect(afterRestart, 'persisted registrations after full browser restart').toHaveLength(1);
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
        await worker.evaluate(id => chrome.scripting.unregisterContentScripts({ids:[id]}), registrationId).catch(() => {});
      }
      await context.close().catch(() => {});
    }
    fs.rmSync(tempRoot, {recursive:true, force:true});
  }
});
