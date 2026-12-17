const { test, expect } = require('./fixtures');

test('double-click reference remains actionable during guarded activation', async ({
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
    body:'<!doctype html><html><head><title>Early interaction race</title></head><body><p id="early-ref">John 3:16</p></body></html>'
  }));
  await page.goto('https://example.com/early-interaction-race', {waitUntil:'domcontentloaded'});

  // Baseline is ready when its full bundle marker appears. Guarded entry is
  // deliberately observed before its delayed background activation completes.
  await expect.poll(() => page.evaluate(() => (
    window.__blbSuiteContentScriptLoadedV2 === true ||
    window.__blbSuiteGuardedEntryRequestedV1 === true
  ))).toBe(true);

  const startedAt = Date.now();
  await page.locator('#early-ref').dblclick();

  // Assert the user-visible result, not merely a script-loaded marker.
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({url:'https://www.blueletterbible.org/kjv/jhn/3/16/*'});
    return tabs.length > 0;
  }), {timeout:1200, intervals:[25,50,100]}).toBe(true);

  console.log('BLB_EARLY_INTERACTION_SUCCESS ' + JSON.stringify({
    activationDelayMs,
    actionElapsedMs:Date.now()-startedAt,
    destination:'https://www.blueletterbible.org/kjv/jhn/3/16/'
  }));
});
