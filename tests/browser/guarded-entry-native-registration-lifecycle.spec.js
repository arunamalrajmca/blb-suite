'use strict';

const {test, expect} = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

test('native Chromium registration migration survives extension service-worker restart', async ({
  context, page, extensionWorker, extensionPath
}) => {
  // Exercises real chrome.scripting APIs and terminates only the extension
  // service-worker target through CDP. It does not reload/update the extension,
  // so onInstalled migration cleanup cannot mask persistence behavior.
  const suffix = 'browser-migration-' + Date.now().toString(36);
  const isolatedId = 'blb-suite-runtime-' + suffix;
  const mainId = isolatedId + '-main-world';
  const legacyFile = 'guarded-entry-native-legacy-' + suffix + '.js';
  const guardFile = 'guarded-entry-native-guard-' + suffix + '.js';
  const mainFile = 'guarded-entry-native-main-' + suffix + '.js';
  fs.writeFileSync(path.join(extensionPath, legacyFile),
    'globalThis.__blbNativeLegacyFileRan = true;');
  fs.writeFileSync(path.join(extensionPath, guardFile),
    'globalThis.__blbNativeGuardFileRan = true;');
  fs.writeFileSync(path.join(extensionPath, mainFile),
    'window.__blbNativeMainFileRan = true;');

  let activeWorker = extensionWorker;
  const cdp = await context.newCDPSession(page);
  try {
    await activeWorker.evaluate(async ({isolatedId, mainId, legacyFile, mainFile}) => {
      await chrome.scripting.unregisterContentScripts({ids:[isolatedId, mainId]}).catch(() => {});
      await chrome.scripting.registerContentScripts([
        {
          id:isolatedId,
          matches:['https://example.com/*'],
          js:[legacyFile],
          runAt:'document_start',
          persistAcrossSessions:true,
          world:'ISOLATED'
        },
        {
          id:mainId,
          matches:['https://example.com/*'],
          js:[mainFile],
          runAt:'document_start',
          persistAcrossSessions:true,
          world:'MAIN'
        }
      ]);
    }, {isolatedId, mainId, legacyFile, mainFile});

    const legacyState = await activeWorker.evaluate(async ids =>
      chrome.scripting.getRegisteredContentScripts({ids}), [isolatedId, mainId]);
    expect(legacyState).toHaveLength(2);
    expect(legacyState.find(item => item.id === isolatedId).js).toEqual([legacyFile]);
    expect(legacyState.find(item => item.id === mainId).world).toBe('MAIN');

    // Exercise a real Chromium API failure before the successful migration.
    // A missing extension file must reject the update and leave both legacy
    // registrations intact; MAIN cleanup must not run on this partial failure.
    await expect(activeWorker.evaluate(async isolatedId => {
      await chrome.scripting.updateContentScripts([{
        id:isolatedId,
        js:['guarded-entry-native-missing-' + isolatedId + '.js']
      }]);
    }, isolatedId)).rejects.toThrow();
    const afterRejectedUpdate = await activeWorker.evaluate(async ids =>
      chrome.scripting.getRegisteredContentScripts({ids}), [isolatedId, mainId]);
    expect(afterRejectedUpdate).toHaveLength(2);
    expect(afterRejectedUpdate.find(item => item.id === isolatedId).js).toEqual([legacyFile]);
    expect(afterRejectedUpdate.find(item => item.id === mainId).world).toBe('MAIN');

    // Retry with a valid guard file, then remove MAIN only after verification.
    await activeWorker.evaluate(async ({isolatedId, guardFile}) => {
      await chrome.scripting.updateContentScripts([{id:isolatedId, js:[guardFile]}]);
    }, {isolatedId, guardFile});
    const guardedState = await activeWorker.evaluate(async ids =>
      chrome.scripting.getRegisteredContentScripts({ids}), [isolatedId, mainId]);
    const guardedRegistration = guardedState.find(item => item.id === isolatedId);
    expect(guardedRegistration.js).toEqual([guardFile]);
    expect(guardedRegistration.matches).toEqual(['https://example.com/*']);
    expect(guardedState.some(item => item.id === mainId)).toBe(true);

    await activeWorker.evaluate(async mainId => {
      await chrome.scripting.unregisterContentScripts({ids:[mainId]});
    }, mainId);
    const migratedState = await activeWorker.evaluate(async ids =>
      chrome.scripting.getRegisteredContentScripts({ids}), [isolatedId, mainId]);
    expect(migratedState).toHaveLength(1);
    expect(migratedState[0].js).toEqual([guardFile]);

    // Terminate the actual extension service-worker target without reloading
    // the extension. Chromium should start a new worker when the extension is
    // next addressed; persistent dynamic registrations remain browser-owned.
    const extensionId = new URL(activeWorker.url()).host;
    const {targetInfos} = await cdp.send('Target.getTargets');
    const workerTarget = targetInfos.find(target =>
      target.type === 'service_worker' &&
      target.url.startsWith('chrome-extension://' + extensionId + '/')
    );
    expect(workerTarget).toBeTruthy();
    await cdp.send('Target.closeTarget', {targetId:workerTarget.targetId});
    // Closing a worker does not itself enqueue extension work. Open the
    // extension popup to generate a genuine extension-origin wake event.
    // Poll the context's live worker list: Playwright may not emit a new
    // serviceworker event for a worker target that is restarted this way.
    const wakePage = await context.newPage();
    await wakePage.goto('chrome-extension://' + extensionId + '/popup.html');
    await expect.poll(() => context.serviceWorkers().some(worker =>
      worker.url().startsWith('chrome-extension://' + extensionId + '/')
    ), {timeout:20000}).toBe(true);
    activeWorker = context.serviceWorkers().find(worker =>
      worker.url().startsWith('chrome-extension://' + extensionId + '/')
    );
    expect(activeWorker).toBeTruthy();
    expect(activeWorker.url()).toContain('chrome-extension://' + extensionId + '/');
    await wakePage.close();

    const afterRestart = await activeWorker.evaluate(async ids =>
      chrome.scripting.getRegisteredContentScripts({ids}), [isolatedId, mainId]);
    expect(afterRestart).toHaveLength(1);
    expect(afterRestart[0].js).toEqual([guardFile]);

    await page.route('https://example.com/**', route => route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html><head><title>Native registration fixture</title></head><body>registration test</body></html>'
    }));
    await page.goto('https://example.com/native-registration-after-restart', {waitUntil:'domcontentloaded'});
    const isolatedMarker = await activeWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({url:'https://example.com/native-registration-after-restart'});
      if (!tabs[0]?.id) return false;
      const [result] = await chrome.scripting.executeScript({
        target:{tabId:tabs[0].id},
        world:'ISOLATED',
        func:() => globalThis.__blbNativeGuardFileRan === true
      });
      return result?.result === true;
    });
    expect(isolatedMarker).toBe(true);
    const legacyMarker = await activeWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({url:'https://example.com/native-registration-after-restart'});
      if (!tabs[0]?.id) return false;
      const [result] = await chrome.scripting.executeScript({
        target:{tabId:tabs[0].id},
        world:'ISOLATED',
        func:() => globalThis.__blbNativeLegacyFileRan === true
      });
      return result?.result === true;
    });
    expect(legacyMarker).toBe(false);
    const mainMarker = await page.evaluate(() => window.__blbNativeMainFileRan === true);
    expect(mainMarker).toBe(false);
  } finally {
    await activeWorker.evaluate(async ids => {
      await chrome.scripting.unregisterContentScripts({ids}).catch(() => {});
    }, [isolatedId, mainId]).catch(() => {});
    await cdp.detach().catch(() => {});
  }
});

test('legacy MAIN-world click guard remains idempotent during guarded-entry migration overlap', async ({
  page, extensionWorker
}) => {
  // During migration, the old persistent MAIN registration may still run
  // while the guarded bridge injects the same collector. The production
  // collector's page-world marker must prevent duplicate event listeners
  // regardless of which execution arrives first.
  await page.addInitScript(() => {
    const original = window.addEventListener;
    const counts = {click:0, result:0};
    window.addEventListener = function(type, ...args) {
      if (type === 'click') counts.click += 1;
      if (type === 'blb-suite-source-passage-result') counts.result += 1;
      return original.call(this, type, ...args);
    };
    window.__blbMainWorldListenerInstallCounts = counts;
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>MAIN-world migration overlap</title></head><body><a href="https://example.com/bible/John.3.16">John 3:16</a></body></html>'
  }));
  await page.goto('https://example.com/main-world-migration-overlap', {waitUntil:'domcontentloaded'});
  const [{id:tabId}] = await extensionWorker.evaluate(async () =>
    chrome.tabs.query({active:true,lastFocusedWindow:true})
  );
  expect(Number.isInteger(tabId)).toBe(true);

  await extensionWorker.evaluate(async tabId => {
    // Simulate the old persisted registration and the new guarded bridge
    // both executing the same MAIN-world file on one document.
    await chrome.scripting.executeScript({
      target:{tabId},
      world:'MAIN',
      files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js']
    });
    await chrome.scripting.executeScript({
      target:{tabId},
      world:'MAIN',
      files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js']
    });
  }, tabId);

  const state = await page.evaluate(() => ({
    installed:window.__blbSourcePassageClickGuardInstalled === true,
    counts:window.__blbMainWorldListenerInstallCounts
  }));
  expect(state.installed).toBe(true);
  expect(state.counts).toEqual({click:1, result:1});
});

test('MAIN-world persistent click guard rejects sensitive URLs using the shared URL policy', async ({
  page, extensionWorker
}) => {
  const policyUrls = [
    'https://example.com/bible/John.3.16',
    'https://example.com/medical-records',
    'https://example.com/account?next=payments',
    'https://chase.com/',
    'https://www.hdfcbank.com/netbanking',
    'https://example.com/tamil-study',
    'https://example.com/?q=ordinary+bible+study',
    'chrome://extensions/',
    'chrome://settings/',
    'https://example.com/path?value=medical%20records'
  ];
  const generatedPolicyUrls = await extensionWorker.evaluate(() => [
    ...BLBShared.sensitiveSiteUrlKeywords.map(keyword => 'https://example.com/' + keyword),
    ...BLBShared.sensitiveSiteDomainSuffixes.map(domain => 'https://' + domain + '/')
  ]);
  policyUrls.push(...generatedPolicyUrls);
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>MAIN-world sensitive gate</title></head><body>gate</body></html>'
  }));
  await page.goto('https://example.com/safe-source-page', {waitUntil:'domcontentloaded'});
  const [{id:safeTabId}] = await extensionWorker.evaluate(async () =>
    chrome.tabs.query({active:true,lastFocusedWindow:true})
  );
  await extensionWorker.evaluate(async tabId => {
    await chrome.scripting.executeScript({
      target:{tabId},
      world:'MAIN',
      files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js']
    });
  }, safeTabId);

  const mainWorldResults = await page.evaluate(urls =>
    urls.map(url => window.__blbIsSensitiveSiteUrlMainWorldV1(url)), policyUrls);
  const sharedPolicyResults = await extensionWorker.evaluate(urls =>
    urls.map(url => BLBShared.isSensitiveSiteUrl(url)), policyUrls);
  expect(mainWorldResults).toEqual(sharedPolicyResults);
  expect(mainWorldResults.slice(0,10)).toEqual([false,true,true,true,true,true,false,false,true,true]);

  // A same-origin navigation to a sensitive path must not install the
  // MAIN-world click listeners even though the persistent registration's
  // origin match still fires at document_start.
  await page.goto('https://example.com/medical-records', {waitUntil:'domcontentloaded'});
  const [{id:tabId}] = await extensionWorker.evaluate(async () =>
    chrome.tabs.query({active:true,lastFocusedWindow:true})
  );
  await extensionWorker.evaluate(async tabId => {
    await chrome.scripting.executeScript({
      target:{tabId},
      world:'MAIN',
      files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js']
    });
  }, tabId);
  const sensitivePageState = await page.evaluate(() => ({
    classifierAvailable:typeof window.__blbIsSensitiveSiteUrlMainWorldV1 === 'function',
    classifiedSensitive:window.__blbIsSensitiveSiteUrlMainWorldV1(location.href),
    clickGuardInstalled:window.__blbSourcePassageClickGuardInstalled === true
  }));
  expect(sensitivePageState).toEqual({
    classifierAvailable:true,
    classifiedSensitive:true,
    clickGuardInstalled:false
  });
});

test('legacy MAIN-world registration fails closed until sensitive URL bootstrap is present', async ({
  page, extensionWorker
}) => {
  await page.addInitScript(() => {
    const original = window.addEventListener;
    const counts = {click:0, result:0};
    window.addEventListener = function(type, ...args) {
      if (type === 'click') counts.click += 1;
      if (type === 'blb-suite-source-passage-result') counts.result += 1;
      return original.call(this, type, ...args);
    };
    window.__blbMainWorldListenerInstallCounts = counts;
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Legacy MAIN-world registration</title></head><body>migration</body></html>'
  }));
  await page.goto('https://example.com/ordinary-bible-study', {waitUntil:'domcontentloaded'});
  const [{id:tabId}] = await extensionWorker.evaluate(async () =>
    chrome.tabs.query({active:true,lastFocusedWindow:true})
  );

  // Existing persisted registrations from the previous build reference only
  // redirect-christianity-main-world.js. The new guard must fail closed rather
  // than install listeners when the safety bootstrap is not present.
  await extensionWorker.evaluate(async tabId => {
    await chrome.scripting.executeScript({
      target:{tabId},
      world:'MAIN',
      files:['redirect-christianity-main-world.js']
    });
  }, tabId);
  let state = await page.evaluate(() => ({
    installed:window.__blbSourcePassageClickGuardInstalled === true,
    classifier:typeof window.__blbIsSensitiveSiteUrlMainWorldV1,
    clickListeners:window.__blbMainWorldListenerInstallCounts.click,
    resultListeners:window.__blbMainWorldListenerInstallCounts.result
  }));
  expect(state).toEqual({installed:false,classifier:'undefined',clickListeners:0,resultListeners:0});

  // The new registration order loads the safety bootstrap before the guard.
  await extensionWorker.evaluate(async tabId => {
    await chrome.scripting.executeScript({
      target:{tabId},
      world:'MAIN',
      files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js']
    });
  }, tabId);
  state = await page.evaluate(() => ({
    installed:window.__blbSourcePassageClickGuardInstalled === true,
    classifier:typeof window.__blbIsSensitiveSiteUrlMainWorldV1,
    clickListeners:window.__blbMainWorldListenerInstallCounts.click,
    resultListeners:window.__blbMainWorldListenerInstallCounts.result
  }));
  expect(state).toEqual({installed:true,classifier:'function',clickListeners:1,resultListeners:1});
});


test('production registration reconciliation upgrades a persisted legacy MAIN-world script list', async ({
  page, extensionWorker
}) => {
  const siteUrl = 'https://www.christianity.com/';
  await page.route('https://www.christianity.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Registration migration fixture</title></head><body>migration</body></html>'
  }));
  await page.goto(siteUrl, {waitUntil:'domcontentloaded'});
  let result;
  try {
    result = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
    if (!tab?.id || !BLBSourcePageCollectorSites?.['christianity.com']?.mainWorldClickGuard) {
      throw new Error('Christianity.com MAIN-world collector configuration is unavailable');
    }
    const pattern = originPatternForUrl(tab.url);
    const hostname = new URL(tab.url).hostname.toLowerCase().replace(/^www\\./, '');
    const collectorConfig = BLBSourcePageCollectorSites?.[hostname];
    const id = runtimeContentScriptIdForPattern(pattern);
    const mainId = id + '-main-world';
    await chrome.scripting.unregisterContentScripts({ids:[id, mainId]}).catch(() => {});
    await chrome.scripting.registerContentScripts([{
      id:mainId,
      matches:[pattern],
      js:['redirect-christianity-main-world.js'],
      runAt:'document_start',
      world:'MAIN',
      persistAcrossSessions:true
    }]);
    const before = await chrome.scripting.getRegisteredContentScripts({ids:[mainId]});
    if (before.length !== 1 || before[0].js[0] !== 'redirect-christianity-main-world.js') {
      throw new Error('Failed to seed the legacy MAIN-world registration');
    }
    const updated = await registerRuntimeContentScriptForPattern(
      tab,
      BLB_CONTENT_SCRIPT_FILES,
      async () => true
    );
    const after = await chrome.scripting.getRegisteredContentScripts({ids:[id, mainId]});
    return {
      updated,
      debug:{
        tabUrl:tab.url,
        pattern,
        filesHasContent:BLB_CONTENT_SCRIPT_FILES.includes('content.js'),
        collectorConfig,
        mainId,
        before,
        after
      },
      registrations:after.map(item => ({
        id:item.id,
        js:item.js,
        world:item.world,
        matches:item.matches
      }))
    };
    });
    expect(result.updated).toBe(true);
    const main = result.registrations.find(item => item.id.endsWith('-main-world'));
    expect(main, JSON.stringify(result.debug)).toBeTruthy();
    expect(main.js).toEqual([
      'sensitive-site-url-main-world.js',
      'redirect-christianity-main-world.js'
    ]);
    expect(main.matches).toEqual(['https://www.christianity.com/*']);
  } finally {
    await extensionWorker.evaluate(async () => {
      const pattern = 'https://www.christianity.com/*';
      await unregisterRuntimeContentScriptForPattern(pattern);
    }).catch(() => {});
  }
});
