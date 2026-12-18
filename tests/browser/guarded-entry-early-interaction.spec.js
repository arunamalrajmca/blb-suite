const { test, expect } = require('./fixtures');

test.afterEach(async ({ extensionStorage }) => {
  await extensionStorage.set({
    guardedEntryTestDelayMs:0,
    guardedEntryTestPreInjectionDelayMs:0,
    guardedEntryTestPreInjectionDelayStartedAt:0,
    guardedEntryTestPreInjectionDelayCompletedAt:0
  });
});

async function waitForGuardRegistration(extensionWorker, host='example.com') {
  await expect.poll(async () => extensionWorker.evaluate(async ({host}) => {
    const scripts = await chrome.scripting.getRegisteredContentScripts();
    return scripts.some(script =>
      (script.matches || []).some(match => String(match).includes(host)) &&
      (script.js || []).includes('guarded-content-entry.js')
    );
  }, {host}), {timeout:10000, intervals:[50,100,200]}).toBe(true);
}

test('does not inject the feature bundle when an SPA enters a sensitive route during bridge delay', async ({
  page, extensionStorage, extensionWorker
}) => {
  const isLegacyBaseline = /baseline-unpacked-build[\\/]*$/.test(
    String(process.env.BLB_EXTENSION_PATH || '')
  );
  test.skip(isLegacyBaseline, 'The SPA bridge race exists only in the guarded entry path.');
  test.setTimeout(30000);
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{'example.com':true},
    guardedEntryTestDelayMs:1500
  });
  await waitForGuardRegistration(extensionWorker);
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>SPA URL eligibility race</title></head><body><p id="safe">John 3:16</p></body></html>'
  }));
  await page.goto('https://example.com/safe-source', {waitUntil:'domcontentloaded'});
  const readGuardState = () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) return null;
    const [probe] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      world:'ISOLATED',
      func:() => ({
        guardRequested:globalThis.__blbSuiteGuardedEntryRequestedV1 === true,
        featureLoaded:globalThis.__blbSuiteContentScriptLoadedV2 === true,
        responseReason:document.documentElement?.dataset?.blbGuardedEntryResponseReason || ''
      })
    });
    return probe?.result || null;
  });
  await expect.poll(async () => (await readGuardState())?.guardRequested, {
    timeout:8000, intervals:[25,50,100]
  }).toBe(true);
  await page.evaluate(() => history.pushState({}, '', '/medical-record'));
  await expect.poll(async () => (await readGuardState())?.responseReason, {
    timeout:10000, intervals:[50,100,200]
  }).toBe('sensitive-document');
  const state = await readGuardState();
  expect(state.featureLoaded).toBe(false);
  expect(new URL(page.url()).pathname).toBe('/medical-record');
});

test('final URL probe rejects a sensitive SPA route entered after eligibility checks', async ({
  page, extensionStorage, extensionWorker
}) => {
  const isLegacyBaseline = /baseline-unpacked-build[\\/]*$/.test(
    String(process.env.BLB_EXTENSION_PATH || '')
  );
  test.skip(isLegacyBaseline, 'The final guarded-entry URL probe exists only in the guarded build.');
  test.setTimeout(30000);
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{'example.com':true},
    guardedEntryTestDelayMs:0,
    guardedEntryTestPreInjectionDelayMs:1500,
    guardedEntryTestPreInjectionDelayStartedAt:0,
    guardedEntryTestPreInjectionDelayCompletedAt:0
  });
  await waitForGuardRegistration(extensionWorker);
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Final URL probe race</title></head><body><p>John 3:16</p></body></html>'
  }));
  await page.goto('https://example.com/final-url-probe', {waitUntil:'domcontentloaded'});
  const readGuardState = () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) return null;
    const [probe] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      world:'ISOLATED',
      func:() => ({
        guardRequested:globalThis.__blbSuiteGuardedEntryRequestedV1 === true,
        featureLoaded:globalThis.__blbSuiteContentScriptLoadedV2 === true,
        responseReason:document.documentElement?.dataset?.blbGuardedEntryResponseReason || ''
      })
    });
    return probe?.result || null;
  });
  const readPreInjectionDelayStartedAt = () => extensionWorker.evaluate(async () => {
    const stored = await chrome.storage.local.get('guardedEntryTestPreInjectionDelayStartedAt');
    return Number(stored.guardedEntryTestPreInjectionDelayStartedAt || 0);
  });
  const readPreInjectionDelayCompletedAt = () => extensionWorker.evaluate(async () => {
    const stored = await chrome.storage.local.get('guardedEntryTestPreInjectionDelayCompletedAt');
    return Number(stored.guardedEntryTestPreInjectionDelayCompletedAt || 0);
  });
  await expect.poll(async () => (await readGuardState())?.guardRequested, {
    timeout:8000, intervals:[25,50,100]
  }).toBe(true);
  await expect.poll(readPreInjectionDelayStartedAt, {
    timeout:8000, intervals:[25,50,100]
  }).toBeGreaterThan(0);
  await page.evaluate(() => history.pushState({}, '', '/medical-record'));
  await expect.poll(readPreInjectionDelayCompletedAt, {
    timeout:8000, intervals:[25,50,100]
  }).toBeGreaterThan(0);
  await expect.poll(async () => (await readGuardState())?.responseReason, {
    timeout:8000, intervals:[25,50,100]
  }).toBe('sensitive-document-or-navigation');
  const state = await readGuardState();
  expect(state.featureLoaded).toBe(false);
  expect(new URL(page.url()).pathname).toBe('/medical-record');
});

test('does not inject features when the master toggle turns OFF during bridge delay', async ({
  page, extensionStorage, extensionWorker
}) => {
  const isLegacyBaseline = /baseline-unpacked-build[\\/]*$/.test(
    String(process.env.BLB_EXTENSION_PATH || '')
  );
  test.skip(isLegacyBaseline, 'The guarded bridge settings race does not exist on the legacy baseline.');
  test.setTimeout(30000);
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{'example.com':true},
    guardedEntryTestDelayMs:6000
  });
  await waitForGuardRegistration(extensionWorker);
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Toggle eligibility race</title></head><body><p>John 3:16</p></body></html>'
  }));
  await page.goto('https://example.com/toggle-race', {waitUntil:'domcontentloaded'});
  const readState = () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) return null;
    const [probe] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      world:'ISOLATED',
      func:() => ({
        requested:globalThis.__blbSuiteGuardedEntryRequestedV1 === true,
        featureLoaded:globalThis.__blbSuiteContentScriptLoadedV2 === true,
        reason:document.documentElement?.dataset?.blbGuardedEntryResponseReason || ''
      })
    });
    return probe?.result || null;
  });
  await expect.poll(async () => (await readState())?.requested, {
    timeout:8000, intervals:[25,50,100]
  }).toBe(true);
  await extensionStorage.set({masterEnabled:false});
  await expect.poll(async () => (await readState())?.reason, {
    timeout:10000, intervals:[50,100,200]
  }).toBe('not-eligible');
  expect((await readState()).featureLoaded).toBe(false);
});

test('replayed double-click uses its captured selection if a live social-comment node mutates', async ({
  page, extensionStorage, extensionWorker
}) => {
  const isLegacyBaseline = /baseline-unpacked-build[\\/]*$/.test(
    String(process.env.BLB_EXTENSION_PATH || '')
  );
  test.skip(isLegacyBaseline, 'Captured selection replay is specific to the guarded entry path.');
  test.setTimeout(30000);
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{'example.com':true},
    guardedEntryTestDelayMs:1800
  });
  await waitForGuardRegistration(extensionWorker);
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Selection snapshot replay</title></head><body><article class="article-content"><p>Chapter reference: John 3. <span id="early-ref">verse</span> 16.</p></article></body></html>'
  }));
  await page.goto('https://example.com/selection-snapshot-replay', {waitUntil:'domcontentloaded'});
  const readIsolatedState = () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) return null;
    const [probe] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      world:'ISOLATED',
      func:() => ({
        requested:window.__blbSuiteGuardedEntryRequestedV1 === true,
        contentLoaded:window.__blbSuiteContentScriptLoadedV2 === true,
        handlerReady:typeof window.__blbSuiteDoubleClickBoundV2 === 'function',
        sensitive:typeof globalThis.BLBShared?.isSensitiveSiteUrl === 'function'
          ? globalThis.BLBShared.isSensitiveSiteUrl(location.href)
          : null,
        selectionSnapshot:document.documentElement?.dataset?.blbGuardedSelectionSnapshot || '',
        selectionContextSnapshot:document.documentElement?.dataset?.blbGuardedSelectionContextSnapshot || ''
      })
    });
    const storedSettings = await chrome.storage.local.get([
      'masterEnabled','pageSelectionButtonSites','doubleClickBlbSites'
    ]);
    return {...(probe?.result || {}),storedSettings,tabUrl:tab.url};
  });
  await expect.poll(async () => (await readIsolatedState())?.requested, {
    timeout:8000, intervals:[25,50,100]
  }).toBe(true);
  await page.evaluate(() => {
    window.__selectionAtPhysicalGesture = '';
    window.__commentMutatedInPlace = false;
    document.addEventListener('dblclick', event => {
      const target = event.target?.closest?.('#early-ref');
      if (!target) return;
      window.__selectionAtPhysicalGesture = window.getSelection()?.toString() || '';
      setTimeout(() => {
        target.textContent = 'likes';
        window.getSelection()?.removeAllRanges();
        window.__commentMutatedInPlace = target.isConnected && target.textContent === 'likes';
      }, 100);
    }, true);
  });
  await page.locator('#early-ref').dblclick();
  await expect.poll(() => page.evaluate(() => window.__commentMutatedInPlace), {
    timeout:2000, intervals:[20,50,100]
  }).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__selectionAtPhysicalGesture), {
    timeout:1000, intervals:[20,50,100]
  }).toBe('verse');
  await expect.poll(async () => (await readIsolatedState())?.selectionSnapshot, {
    timeout:2000, intervals:[20,50,100]
  }).toBe('verse');
  await expect.poll(async () => (await readIsolatedState())?.selectionContextSnapshot, {
    timeout:2000, intervals:[20,50,100]
  }).toBe('Chapter reference: John 3. verse 16.');
  const passageIsOpen = () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs.some(tab => {
      try {
        const url = new URL(String(tab.url || tab.pendingUrl || ''));
        return url.hostname === 'www.blueletterbible.org' &&
          url.pathname.startsWith('/kjv/jhn/3/16');
      } catch (_) { return false; }
    });
  });
  let lastReplayState = null;
  try {
    await expect.poll(async () => {
      lastReplayState = await readIsolatedState();
      return lastReplayState;
    }, {timeout:8000, intervals:[50,100,200]}).toMatchObject({
      contentLoaded:true,handlerReady:true,sensitive:false
    });
  } catch (error) {
    throw new Error(`Double-click handler did not become ready: ${JSON.stringify(lastReplayState)}; ${error.message}`);
  }
  await expect.poll(passageIsOpen, {timeout:8000, intervals:[25,50,100]}).toBe(true);
});

test('double-click reference during guarded activation is compared with baseline', async ({
  page, extensionStorage, extensionWorker
}) => {
  const featureReadyDelayMs = 1800;
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{'example.com':true},
    guardedEntryTestDelayMs:0,
    guardedEntryTestFeatureReadyDelayMs:featureReadyDelayMs
  });

  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Early interaction race</title></head><body><article class="article-content"><p>Chapter reference: John 3.</p><p><span id="early-ref">verse</span> 16.</p></article></body></html>'
  }));
  await page.goto('https://example.com/early-interaction-race', {waitUntil:'domcontentloaded'});
  const navigationStartEpochMs = await page.evaluate(() => performance.timeOrigin);

  // Content scripts and the lightweight guard run in Chromium's ISOLATED
  // world. Read their markers there; page.evaluate() sees the page's MAIN
  // world and cannot observe isolated-world globals.
  const readIsolatedState = () => extensionWorker.evaluate(async () => {
    // Chrome Stable's CDP-loaded extension can leave its wake-up popup target
    // as the active tab in the worker's current window. Locate the actual test
    // document by URL instead of assuming tabs.query(active,currentWindow)
    // refers to the Playwright page under test.
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(candidate => {
      const url = String(candidate.url || candidate.pendingUrl || '');
      return url.startsWith('https://example.com/early-interaction-race');
    });
    if (!tab?.id) return null;
    const [injected] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      world:'ISOLATED',
      func:() => ({
        baselineReady:window.__blbSuiteContentScriptLoadedV2 === true,
        doubleClickHandlerReady:typeof window.__blbSuiteDoubleClickBoundV2 === 'function',
        guardedRequest:window.__blbSuiteGuardedEntryRequestedV1 === true
      })
    });
    return injected?.result || null;
  });

  await expect.poll(async () => {
    const state = await readIsolatedState();
    return Boolean(state && (state.baselineReady || state.guardedRequest));
  }, {timeout:10000, intervals:[25,50,100]}).toBe(true);

  const stateBeforeClick = await readIsolatedState();
  const guardedBuild = stateBeforeClick.guardedRequest;
  expect(stateBeforeClick.baselineReady || guardedBuild).toBe(true);
  if (!guardedBuild) {
    await expect.poll(async () => (await readIsolatedState())?.doubleClickHandlerReady, {
      timeout:10000, intervals:[25,50,100]
    }).toBe(true);
  }

  const startedAt = Date.now();
  const navigationToGestureMs = Number((startedAt - navigationStartEpochMs).toFixed(3));
  // Simulate a social-feed comment component replacing its text node after
  // the physical gesture but before a delayed guarded replay can run.
  await page.evaluate(() => {
    window.__blbEarlyInteractionTargetReplaced = false;
    document.addEventListener('dblclick', event => {
      const target = event.target?.closest?.('#early-ref') || event.target;
      if (!(target instanceof Element)) return;
      const replacement = target.cloneNode(true);
      globalThis.setTimeout(() => {
        if (target.isConnected) target.replaceWith(replacement);
        window.__blbEarlyInteractionTargetReplaced = !target.isConnected;
      }, 100);
    }, true);
  });
  await page.locator('#early-ref').dblclick();
  await expect.poll(() => page.evaluate(() =>
    window.__blbEarlyInteractionTargetReplaced === true
  ), {timeout:2000, intervals:[20,50,100]}).toBe(true);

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
    console.log('BLB_FRESH_TOGGLE_EARLY_INTERACTION_BASELINE_SUCCESS ' + JSON.stringify({
      activationDelayMs:0,
      navigationToGestureMs,
      actionElapsedMs:Date.now()-startedAt,
      navigationToDestinationMs:Number((Date.now()-navigationStartEpochMs).toFixed(3)),
      destination:'/kjv/jhn/3/16/'
    }));
    return;
  }

  // Confirm the physical click happened after content.js evaluated but while
  // its asynchronous initializer was still holding back the real handler.
  // This reproduces the narrower executeScript-vs-feature-readiness race.
  expect((await readIsolatedState())?.doubleClickHandlerReady).toBe(false);
  await expect.poll(passageIsOpen, {timeout:1200, intervals:[25,50,100]}).toBe(false);

  // The delayed feature bundle must receive the original physical gesture
  // after activation and open the same passage as the baseline.
  await expect.poll(async () => (await readIsolatedState())?.doubleClickHandlerReady, {
    timeout:6000, intervals:[50,100,200]
  }).toBe(true);
  await expect.poll(passageIsOpen, {timeout:5000, intervals:[25,50,100]}).toBe(true);

  console.log('BLB_FRESH_TOGGLE_EARLY_INTERACTION_GUARDED_REPLAY_SUCCESS ' + JSON.stringify({
    featureReadyDelayMs,
    navigationToGestureMs,
    actionElapsedMs:Date.now()-startedAt,
    navigationToDestinationMs:Number((Date.now()-navigationStartEpochMs).toFixed(3)),
    featureBundleReadyAfterClick:true,
    passageOpened:true,
    conclusion:'The guarded build replayed the captured physical gesture after feature activation.'
  }));
});


test('first double-click is replayed when MAIN-world collector injection fails after isolated activation', async ({
  page, extensionStorage, extensionWorker
}) => {
  const isLegacyBaseline = /baseline-unpacked-build[\\/]*$/.test(
    String(process.env.BLB_EXTENSION_PATH || '')
  );
  test.skip(isLegacyBaseline, 'This forced MAIN-world failure fixture requires the guarded test bridge.');
  test.setTimeout(45000);
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{'example.com':true},
    guardedEntryTestDelayMs:0,
    guardedEntryTestFeatureReadyDelayMs:1800,
    guardedEntryTestMainWorldFailure:true
  });

  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Partial guarded activation</title></head><body><article class="article-content"><p>Chapter reference: John 3.</p><p><span id="early-ref">verse</span> 16.</p></article></body></html>'
  }));
  await page.goto('https://example.com/main-world-injection-failure', {waitUntil:'domcontentloaded'});

  const readIsolatedState = () => extensionWorker.evaluate(async () => {
    // Chrome Stable may leave the extension wake-up popup active. Resolve the
    // exact test document rather than assuming the active tab is the page.
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(candidate => {
      const url = String(candidate.url || candidate.pendingUrl || '');
      return url.startsWith('https://example.com/main-world-injection-failure');
    });
    if (!tab?.id) return null;
    const [injected] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      world:'ISOLATED',
      func:() => ({
        doubleClickHandlerReady:typeof window.__blbSuiteDoubleClickBoundV2 === 'function',
        guardedRequest:window.__blbSuiteGuardedEntryRequestedV1 === true
      })
    });
    return injected?.result || null;
  });

  await expect.poll(async () => (await readIsolatedState())?.guardedRequest, {
    timeout:10000, intervals:[25,50,100]
  }).toBe(true);
  expect((await readIsolatedState())?.doubleClickHandlerReady).toBe(false);

  await page.locator('#early-ref').dblclick();
  await expect.poll(() => page.locator('html').getAttribute(
    'data-blb-guarded-main-world-injection-error'
  ), {timeout:5000, intervals:[25,50,100]}).toContain('Forced MAIN-world injection failure fixture');

  await expect.poll(async () => (await readIsolatedState())?.doubleClickHandlerReady, {
    timeout:10000, intervals:[25,50,100]
  }).toBe(true);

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
  await expect.poll(passageIsOpen, {timeout:10000, intervals:[25,50,100]}).toBe(true);
  console.log('BLB_PARTIAL_ACTIVATION_REPLAY_PASS ' + JSON.stringify({
    mainWorldInjectionFailed:true,
    isolatedHandlerReady:true,
    originalGestureReplayed:true,
    destination:'/kjv/jhn/3/16/'
  }));
});
