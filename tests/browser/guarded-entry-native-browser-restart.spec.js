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
    permissions:['scripting'],
    host_permissions:['https://example.com/*'],
    action:{default_popup:'popup.html'},
    web_accessible_resources:[{resources:['popup.html'],matches:['<all_urls>']}]
  }));
  fs.writeFileSync(path.join(extensionPath, 'popup.html'), '<!doctype html><html><body>native persistence fixture</body></html>');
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
  let cdp;
  try {
    context = await launch();
    cdp = await context.browser().newBrowserCDPSession();
    const {id:extensionId} = await cdp.send('Extensions.loadUnpacked', {path:extensionPath});
    let popup = await context.newPage();
    await popup.goto('chrome-extension://' + extensionId + '/popup.html');
    await popup.evaluate(async ({registrationId, scriptFile}) => {
      await chrome.scripting.registerContentScripts([{
        id:registrationId,
        matches:['https://example.com/*'],
        js:[scriptFile],
        runAt:'document_start',
        persistAcrossSessions:true,
        world:'MAIN'
      }]);
    }, {registrationId, scriptFile});
    const beforeRestart = await popup.evaluate(id =>
      chrome.scripting.getRegisteredContentScripts({ids:[id]}), registrationId);
    expect(beforeRestart).toHaveLength(1);
    expect(beforeRestart[0].js).toEqual([scriptFile]);

    // Close the persistent context completely, then reopen the same profile.
    // The second launch is a new Chromium process, not a worker-only restart.
    await cdp.detach();
    cdp = null;
    await context.close();
    context = null;

    context = await launch();
    cdp = await context.browser().newBrowserCDPSession();
    popup = await context.newPage();
    await popup.goto('chrome-extension://' + extensionId + '/popup.html');
    const afterRestart = await popup.evaluate(id =>
      chrome.scripting.getRegisteredContentScripts({ids:[id]}), registrationId);
    expect(afterRestart, 'persisted registrations after full browser restart').toHaveLength(1);
    expect(afterRestart[0].js).toEqual([scriptFile]);
    expect(afterRestart[0].matches).toEqual(['https://example.com/*']);
    expect(afterRestart[0].runAt).toBe('document_start');
    const afterRestartTab = await context.newPage();
    await afterRestartTab.route('https://example.com/**', route => route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html><body>browser restart fixture</body></html>'
    }));
    await afterRestartTab.goto('https://example.com/native-browser-restart', {waitUntil:'domcontentloaded'});
    await expect.poll(
      () => afterRestartTab.evaluate(() => window.__blbNativeBrowserRestartRan === true),
      {timeout:10000, message:'persisted content script should execute after browser restart'}
    ).toBe(true);
  } finally {
    if (cdp) await cdp.detach().catch(() => {});
    if (context) await context.close().catch(() => {});
    fs.rmSync(tempRoot, {recursive:true, force:true});
  }
});
