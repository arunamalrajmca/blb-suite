'use strict';

const {test, expect} = require('./fixtures');
const {chromium} = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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
    permissions:['scripting','tabs'],
    host_permissions:['https://example.com/*'],
    action:{default_popup:'popup.html'}
  }));
  fs.writeFileSync(path.join(extensionPath, 'popup.html'), '<!doctype html><html><body>native persistence fixture</body></html>');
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
  let extensionPage;
  try {
    context = await launch();
    const browser = context.browser();
    const cdp = await browser.newBrowserCDPSession();
    const {id:extensionId} = await cdp.send('Extensions.loadUnpacked', {path:extensionPath});
    await cdp.detach();

    extensionPage = await context.newPage();
    await extensionPage.goto('chrome-extension://' + extensionId + '/popup.html');
    await extensionPage.evaluate(async ({registrationId, scriptFile}) => {
      await chrome.scripting.registerContentScripts([{
        id:registrationId,
        matches:['https://example.com/*'],
        js:[scriptFile],
        runAt:'document_start',
        persistAcrossSessions:true,
        world:'ISOLATED'
      }]);
    }, {registrationId, scriptFile});
    const beforeRestart = await extensionPage.evaluate(id =>
      chrome.scripting.getRegisteredContentScripts({ids:[id]}), registrationId);
    expect(beforeRestart).toHaveLength(1);
    expect(beforeRestart[0].js).toEqual([scriptFile]);

    // Close the persistent context completely, then reopen the same profile.
    // The second launch is a new Chromium process, not a worker-only restart.
    await context.close();
    context = null;
    extensionPage = null;

    context = await launch();
    extensionPage = await context.newPage();
    await extensionPage.goto('chrome-extension://' + extensionId + '/popup.html');
    const afterRestart = await extensionPage.evaluate(id =>
      chrome.scripting.getRegisteredContentScripts({ids:[id]}), registrationId);
    expect(afterRestart, 'persisted registrations after full browser restart').toHaveLength(1);
    expect(afterRestart[0].js).toEqual([scriptFile]);
    expect(afterRestart[0].matches).toEqual(['https://example.com/*']);
    expect(afterRestart[0].runAt).toBe('document_start');

    const sitePage = await context.newPage();
    await sitePage.route('https://example.com/**', route => route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html><body>browser restart fixture</body></html>'
    }));
    await sitePage.goto('https://example.com/native-browser-restart', {waitUntil:'domcontentloaded'});
    const marker = await extensionPage.evaluate(async () => {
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
    if (extensionPage) {
      await extensionPage.evaluate(id => chrome.scripting.unregisterContentScripts({ids:[id]}), registrationId).catch(() => {});
    }
    if (context) await context.close().catch(() => {});
    fs.rmSync(tempRoot, {recursive:true, force:true});
  }
});
