const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

test('guarded dynamic entry runs in Chromium without injecting features on sensitive URLs', async ({
  page, extensionWorker, extensionStorage, extensionPath
}) => {
  // Isolated browser experiment: only the experimental guard is dynamically
  // registered. A test-only worker listener exercises real Chromium messaging
  // and exact document-ID-targeted injection; production files are untouched.
  await extensionStorage.set({ masterEnabled: false });
  const guardSourcePath = path.resolve(__dirname, '../../experiments/guarded-content-entry-prototype/guarded-content-entry.js');
  let guardSource = fs.readFileSync(guardSourcePath, 'utf8');
  const requestMarker = '  globalThis.__blbSuiteGuardedEntryRequestedV1 = true;';
  expect(guardSource.split(requestMarker)).toHaveLength(2);
  guardSource = guardSource.replace(requestMarker,
    '  globalThis.__blbSuiteGuardStartedAtV1 = performance.now();\n' + requestMarker);
  fs.writeFileSync(path.join(extensionPath, 'guarded-content-entry.js'), guardSource);
  fs.writeFileSync(path.join(extensionPath, 'guarded-prototype-feature.js'),
    'globalThis.__blbSuiteGuardedFeatureV1 = { injectedAt: performance.now(), guardStartedAt: globalThis.__blbSuiteGuardStartedAtV1 ?? null };');
  fs.writeFileSync(path.join(extensionPath, 'guarded-prototype-main.js'),
    'window.__blbSuiteGuardedMainWorldV1 = true;');

  await extensionWorker.evaluate(() => {
    globalThis.__blbGuardedPrototypeRequests = 0;
    globalThis.__blbGuardedPrototypeResults = [];
    globalThis.__blbGuardedPrototypeDelayMs = 0;
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message?.type !== 'blbSuiteGuardedContentEntryRequestV1') return false;
      globalThis.__blbGuardedPrototypeRequests++;
      const senderUrl = String(sender?.url || '');
      const documentId = sender?.documentId;
      const tabId = sender?.tab?.id;
      (async () => {
        if (sender?.id !== chrome.runtime.id || sender?.frameId !== 0 ||
            !Number.isInteger(tabId) || !documentId || !senderUrl) {
          return { ok:false, reason:'untrusted-sender' };
        }
        if (!globalThis.BLBShared?.isSensitiveSiteUrl ||
            globalThis.BLBShared.isSensitiveSiteUrl(senderUrl)) {
          return { ok:false, reason:'sensitive-document' };
        }
        if (globalThis.__blbGuardedPrototypeDelayMs) {
          await new Promise(resolve => setTimeout(resolve, globalThis.__blbGuardedPrototypeDelayMs));
        }
        const target = { tabId, documentIds:[documentId] };
        try {
          await chrome.scripting.executeScript({
            target, world:'ISOLATED', files:['guarded-prototype-feature.js']
          });
          await chrome.scripting.executeScript({
            target, world:'MAIN', files:['guarded-prototype-main.js']
          });
          return { ok:true, documentId };
        } catch (error) {
          return { ok:false, reason:'target-document-no-longer-available', error:String(error) };
        }
      })().then(result => {
        globalThis.__blbGuardedPrototypeResults.push(result);
        sendResponse(result);
      }).catch(error => sendResponse({ok:false, reason:String(error)}));
      return true;
    });
  });

  await extensionWorker.evaluate(async () => {
    await chrome.scripting.unregisterContentScripts({ ids:['blb-guarded-entry-browser-experiment'] }).catch(() => {});
    await chrome.scripting.registerContentScripts([{
      id:'blb-guarded-entry-browser-experiment',
      matches:['https://example.com/*'],
      js:['regex-patterns.js', 'guarded-content-entry.js'],
      runAt:'document_start',
      persistAcrossSessions:false
    }]);
  });

  const currentTabId = async () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url:'https://example.com/*' });
    return tabs.find(tab => tab.active)?.id ?? tabs[0]?.id ?? null;
  });
  const readIsolatedState = async () => {
    const tabId = await currentTabId();
    if (tabId == null) return null;
    const [result] = await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
      target:{tabId:id}, world:'ISOLATED',
      func:() => globalThis.__blbSuiteGuardedFeatureV1 || null
    }), tabId);
    return result?.result ?? null;
  };
  const readMainWorldMarker = async () => {
    const tabId = await currentTabId();
    if (tabId == null) return false;
    const [result] = await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
      target:{tabId:id}, world:'MAIN',
      func:() => window.__blbSuiteGuardedMainWorldV1 === true
    }), tabId);
    return result?.result === true;
  };

  try {
    // Eligible page: exercise real Chromium runtime dispatch and both worlds.
    await page.goto('https://example.com/guarded-entry-allowed', { waitUntil:'domcontentloaded' });
    await expect.poll(readIsolatedState, { timeout:10000 }).toMatchObject({
      injectedAt: expect.any(Number),
      guardStartedAt: expect.any(Number)
    });
    const timing = await readIsolatedState();
    expect(timing.injectedAt - timing.guardStartedAt).toBeGreaterThanOrEqual(0);
    expect(timing.injectedAt - timing.guardStartedAt).toBeLessThan(5000);
    expect(await readMainWorldMarker()).toBe(true);
    const allowedRequestCount = await extensionWorker.evaluate(() => globalThis.__blbGuardedPrototypeRequests);
    expect(allowedRequestCount).toBe(1);

    // The real shared URL policy must stop path, query, and fragment cases
    // before a background request is sent.
    for (const suffix of [
      '/guarded-entry/tamil',
      '/guarded-entry?next=tamizh',
      '/guarded-entry#tamil'
    ]) {
      await page.goto('https://example.com' + suffix, { waitUntil:'domcontentloaded' });
      await page.waitForTimeout(100);
      expect(await readIsolatedState(), suffix).toBeNull();
      expect(await readMainWorldMarker(), suffix).toBe(false);
    }
    const sensitiveRequestCount = await extensionWorker.evaluate(() => globalThis.__blbGuardedPrototypeRequests);
    expect(sensitiveRequestCount).toBe(allowedRequestCount);

    // Navigation race: delay the worker, then navigate away. The old document
    // ID must never permit injection into the new sensitive document.
    await extensionWorker.evaluate(() => { globalThis.__blbGuardedPrototypeDelayMs = 1000; });
    await page.goto('https://example.com/guarded-entry-race-source', { waitUntil:'domcontentloaded' });
    await expect.poll(
      () => extensionWorker.evaluate(() => globalThis.__blbGuardedPrototypeRequests),
      { timeout:5000 }
    ).toBe(sensitiveRequestCount + 1);
    await page.goto('https://example.com/guarded-entry/tamil?race=1', { waitUntil:'domcontentloaded' });
    await page.waitForTimeout(1200);
    expect(await readIsolatedState()).toBeNull();
    expect(await readMainWorldMarker()).toBe(false);
    const raceResults = await extensionWorker.evaluate(() => globalThis.__blbGuardedPrototypeResults);
    expect(raceResults.some(result => result.reason === 'target-document-no-longer-available')).toBe(true);
  } finally {
    await extensionWorker.evaluate(async () => {
      await chrome.scripting.unregisterContentScripts({ ids:['blb-guarded-entry-browser-experiment'] }).catch(() => {});
    });
  }
});
