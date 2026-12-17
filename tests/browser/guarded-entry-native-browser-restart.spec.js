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
    permissions:['scripting','storage'],
    host_permissions:['https://example.com/*'],
    background:{service_worker:'background.js'}
  }));
  fs.writeFileSync(path.join(extensionPath, 'background.js'), `
const registrationId = ${JSON.stringify(registrationId)};
const scriptFile = ${JSON.stringify(scriptFile)};
async function inspectRegistration(storageKey) {
  const scripts = await chrome.scripting.getRegisteredContentScripts({ids:[registrationId]});
  await chrome.storage.local.set({[storageKey]:scripts.length});
}
chrome.runtime.onInstalled.addListener(async () => {
  await chrome.scripting.registerContentScripts([{
    id:registrationId,
    matches:['https://example.com/*'],
    js:[scriptFile],
    runAt:'document_start',
    persistAcrossSessions:true,
    world:'MAIN'
  }]);
  await inspectRegistration('registrationCount');
});
chrome.runtime.onStartup.addListener(() => {
  inspectRegistration('restartRegistrationCount').catch(error =>
    console.error('Restart registration inspection failed:', String(error)));
});
`);
  fs.writeFileSync(scriptPath, 'window.__blbNativeBrowserRestartRan = true;');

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
    const cdp = await context.browser().newBrowserCDPSession();
    const {id:extensionId} = await cdp.send('Extensions.loadUnpacked', {path:extensionPath});
    await cdp.detach();
    let worker = await waitForExtensionWorker(context, extensionId);
    await expect.poll(
      () => worker.evaluate(async () => (await chrome.storage.local.get('registrationCount')).registrationCount),
      {timeout:20000, message:'extension should register the persistent script on install'}
    ).toBe(1);

    // Close the persistent context completely, then reopen the same profile.
    // The second launch is a new Chromium process, not a worker-only restart.
    await context.close();
    context = null;

    context = await launch();
    worker = await waitForExtensionWorker(context, extensionId);
    await expect.poll(
      () => worker.evaluate(async () => (await chrome.storage.local.get('restartRegistrationCount')).restartRegistrationCount),
      {timeout:20000, message:'extension startup should observe the persisted registration'}
    ).toBe(1);

    const page = await context.newPage();
    await page.route('https://example.com/**', route => route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html><body>browser restart fixture</body></html>'
    }));
    await page.goto('https://example.com/native-browser-restart', {waitUntil:'domcontentloaded'});
    await expect.poll(
      () => page.evaluate(() => window.__blbNativeBrowserRestartRan === true),
      {timeout:10000, message:'persisted content script should execute after browser restart'}
    ).toBe(true);
  } finally {
    if (context) await context.close().catch(() => {});
    fs.rmSync(tempRoot, {recursive:true, force:true});
  }
});
