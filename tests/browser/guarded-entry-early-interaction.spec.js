const { test, expect } = require('./fixtures');

test('double-click reference during guarded activation is compared with baseline', async ({
  page, extensionStorage, extensionWorker
}) => {
  const activationDelayMs = 3000;
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{'example.com':true},
    guardedEntryTestDelayMs:activationDelayMs
  });

  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Early interaction race</title></head><body><article class="article-content"><p>Chapter reference: John 3.</p><p><span id="early-ref">verse</span> 16.</p></article></body></html>'
  }));
  await page.goto('https://example.com/early-interaction-race', {waitUntil:'domcontentloaded'});

  // Content scripts and the lightweight guard run in Chromium's ISOLATED
  // world. Read their markers there; page.evaluate() sees the page's MAIN
  // world and cannot observe isolated-world globals.
  const readIsolatedState = () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
    if (!tab?.id) return null;
    const [injected] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      world:'ISOLATED',
      func:() => ({
        baselineReady:window.__blbSuiteContentScriptLoadedV2 === true,
        guardedRequest:window.__blbSuiteGuardedEntryRequestedV1 === true
      })
    });
    return injected?.result || null;
  });

  await expect.poll(readIsolatedState, {timeout:10000, intervals:[25,50,100]})
    .toMatchObject({baselineReady:true});
  const stateBeforeClick = await readIsolatedState();
  const isGuarded = !stateBeforeClick.baselineReady && stateBeforeClick.guardedRequest;
  // Baseline and guarded variants have different markers; determine the
  // variant from the extension's own isolated-world state.
  const guardedBuild = stateBeforeClick.guardedRequest;
  expect(stateBeforeClick.baselineReady || guardedBuild).toBe(true);

  const startedAt = Date.now();
  await page.locator('#early-ref').dblclick();

  const passageIsOpen = async () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs.some(tab => {
      try {
        const url = new URL(String(tab.url || tab.pendingUrl || ''));
        return url.hostname === 'www.blueletterbible.org' &&
          url.pathname.startsWith('/kjv/jhn/3/16');
      } catch (_) { return false; }
    });
  });

  if (!guardedBuild) {
    await expect.poll(passageIsOpen, {timeout:5000, intervals:[25,50,100]}).toBe(true);
    console.log('BLB_EARLY_INTERACTION_BASELINE_SUCCESS ' + JSON.stringify({
      activationDelayMs:0,
      actionElapsedMs:Date.now()-startedAt,
      destination:'/kjv/jhn/3/16/'
    }));
    return;
  }

  // Confirm the click happened while the test-only delay was still holding
  // back feature injection; this avoids mistaking a broken delay for a pass.
  expect((await readIsolatedState())?.baselineReady).toBe(false);
  await expect.poll(passageIsOpen, {timeout:1200, intervals:[25,50,100]}).toBe(false);

  // The bundle should become ready after the deliberate delay, but the missed
  // physical gesture must not be replayed or silently converted into success.
  await expect.poll(async () => (await readIsolatedState())?.baselineReady, {
    timeout:6000, intervals:[50,100,200]
  }).toBe(true);
  expect(await passageIsOpen()).toBe(false);

  console.log('BLB_EARLY_INTERACTION_GAP_CONFIRMED ' + JSON.stringify({
    activationDelayMs,
    actionElapsedMs:Date.now()-startedAt,
    featureBundleReadyAfterClick:true,
    passageOpened:false,
    conclusion:'The guarded build missed an interaction made before asynchronous feature activation.'
  }));
});
