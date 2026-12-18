const { test, expect } = require('./fixtures');

// Use enough fresh navigations to compare medians and tail latency with less run-to-run noise.
const SAMPLE_COUNT = 20;
const isBaselineBuild = /baseline-unpacked-build[\\/]*$/.test(
  String(process.env.BLB_EXTENSION_PATH || '')
);

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)].toFixed(3));
}

test('measures navigation-to-first-working Double-click action over fresh documents', async ({
  page, extensionStorage, extensionWorker
}) => {
  test.setTimeout(180000);
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: { 'example.com': true },
    guardedEntryTestDelayMs: 0,
    guardedEntryTestFeatureReadyDelayMs: 0
  });

  const expectedScript = isBaselineBuild ? 'content.js' : 'guarded-content-entry.js';
  await expect.poll(() => extensionWorker.evaluate(async expected => {
    const registrations = await chrome.scripting.getRegisteredContentScripts();
    return registrations.some(registration =>
      (registration.matches || []).some(match => String(match).includes('example.com')) &&
      (registration.js || []).includes(expected)
    );
  }, expectedScript), { timeout: 15000, intervals: [50, 100, 200] }).toBe(true);

  await page.route('https://example.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>First action benchmark</title></head><body><article><p>Chapter reference: John 3.</p><p><span id="first-action-ref">verse</span> 16.</p></article></body></html>'
  }));

  const samples = [];
  for (let sample = 1; sample <= SAMPLE_COUNT; sample++) {
    await extensionWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({});
      const stale = tabs.filter(tab => {
        try {
          const url = new URL(String(tab.pendingUrl || tab.url || ''));
          return url.hostname === 'www.blueletterbible.org' &&
            url.pathname.startsWith('/kjv/jhn/3/16');
        } catch (_) { return false; }
      }).map(tab => tab.id).filter(id => id != null);
      if (stale.length) await chrome.tabs.remove(stale);
    });

    const path = '/first-action-benchmark-' + sample;
    await page.goto('https://example.com' + path, { waitUntil: 'domcontentloaded' });
    const navigationStart = await page.evaluate(() => performance.timeOrigin);
    let elapsedMs = null;
    let failure = null;
    try {
      // Dispatch the first real user-equivalent gesture immediately after
      // DOMContentLoaded; do not wait for the feature-ready marker.
      await page.locator('#first-action-ref').dblclick();
      await expect.poll(() => extensionWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        return tabs.some(tab => {
          try {
            const url = new URL(String(tab.pendingUrl || tab.url || ''));
            return url.hostname === 'www.blueletterbible.org' &&
              url.pathname.startsWith('/kjv/jhn/3/16');
          } catch (_) { return false; }
        });
      }), { timeout: 10000, intervals: [25, 50, 100, 200] }).toBe(true);
      elapsedMs = Number((await page.evaluate(() => performance.now())).toFixed(3));
    } catch (error) {
      failure = String(error?.message || error).split('\n')[0];
    }
    samples.push({ sample, navigationPath: path, navigationStart, navigationToFirstWorkingActionMs: elapsedMs, failure });
  }

  const successful = samples.map(row => row.navigationToFirstWorkingActionMs).filter(Number.isFinite);
  const report = {
    benchmark: 'navigation-to-first-working-double-click-action',
    build: isBaselineBuild ? 'legacy-baseline' : 'guarded-entry',
    sampleCount: SAMPLE_COUNT,
    successfulSamples: successful.length,
    failedSamples: SAMPLE_COUNT - successful.length,
    medianMs: percentile(successful, 0.5),
    p95Ms: percentile(successful, 0.95),
    samples
  };
  console.log('BLB_FIRST_ACTION_BENCHMARK ' + JSON.stringify(report));
  expect(successful.length, 'Every fresh-navigation first action must open John 3:16').toBe(SAMPLE_COUNT);
});


test('measures navigation-to-first-working MAIN-world Bible-link action over fresh documents', async ({
  page, extensionStorage, extensionWorker
}) => {
  test.setTimeout(180000);
  await extensionStorage.set({
    masterEnabled: true,
    redirectEnabled: true,
    guardedEntryTestDelayMs: 0,
    guardedEntryTestFeatureReadyDelayMs: 0
  });

  await page.route('https://www.christianity.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>MAIN-world first action benchmark</title></head><body><article><p>Read this passage:</p><a id="first-main-action-ref" href="https://www.christianity.com/bible/esv/john/3-16?ref=benchmark">John 3:16</a></article></body></html>'
  }));

  // Establish the supported collector host on an already-open tab, exactly as
  // enabling a site feature does. The persistent registration is then tested
  // on subsequent fresh documents rather than assumed to exist globally.
  await page.goto('https://www.christianity.com/first-action-benchmark-warmup', { waitUntil: 'domcontentloaded' });
  const warmupTabId = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id ?? null;
  });
  expect(warmupTabId).not.toBeNull();
  const activated = await extensionWorker.evaluate(async tabId => {
    if (typeof ensureContentScriptInTabWithRetry !== 'function') return false;
    return await ensureContentScriptInTabWithRetry(tabId);
  }, warmupTabId);
  expect(activated, 'Christianity.com should register its isolated and MAIN-world feature scripts').toBe(true);

  await expect.poll(() => extensionWorker.evaluate(async () => {
    const registrations = await chrome.scripting.getRegisteredContentScripts();
    return registrations.some(registration =>
      registration.world === 'MAIN' &&
      (registration.matches || []).some(match => String(match).includes('christianity.com')) &&
      (registration.js || []).includes('redirect-christianity-main-world.js')
    );
  }), { timeout: 15000, intervals: [50, 100, 200] }).toBe(true);

  const samples = [];
  for (let sample = 1; sample <= SAMPLE_COUNT; sample++) {
    await extensionWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({});
      const stale = tabs.filter(tab => {
        try {
          const url = new URL(String(tab.pendingUrl || tab.url || ''));
          return url.hostname === 'www.blueletterbible.org' &&
            url.pathname.startsWith('/kjv/jhn/3/16');
        } catch (_) { return false; }
      }).map(tab => tab.id).filter(id => id != null);
      if (stale.length) await chrome.tabs.remove(stale);
    });

    const path = '/first-main-action-benchmark-' + sample + '.html';
    await page.goto('https://www.christianity.com' + path, { waitUntil: 'domcontentloaded' });
    const navigationStart = await page.evaluate(() => performance.timeOrigin);
    let elapsedMs = null;
    let failure = null;
    try {
      // This exercises the actual registered MAIN-world click guard and its
      // isolated-world/background handoff, not a manually injected test script.
      await page.locator('#first-main-action-ref').click();
      await expect.poll(() => extensionWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        return tabs.some(tab => {
          try {
            const url = new URL(String(tab.pendingUrl || tab.url || ''));
            return url.hostname === 'www.blueletterbible.org' &&
              url.pathname.startsWith('/kjv/jhn/3/16');
          } catch (_) { return false; }
        });
      }), { timeout: 10000, intervals: [25, 50, 100, 200] }).toBe(true);
      elapsedMs = Number((await page.evaluate(() => performance.now())).toFixed(3));
    } catch (error) {
      failure = String(error?.message || error).split('\n')[0];
    }
    samples.push({ sample, navigationPath: path, navigationStart, navigationToFirstWorkingActionMs: elapsedMs, failure });
  }

  const successful = samples.map(row => row.navigationToFirstWorkingActionMs).filter(Number.isFinite);
  const report = {
    benchmark: 'navigation-to-first-working-main-world-bible-link-action',
    build: isBaselineBuild ? 'legacy-baseline' : 'guarded-entry',
    sampleCount: SAMPLE_COUNT,
    successfulSamples: successful.length,
    failedSamples: SAMPLE_COUNT - successful.length,
    medianMs: percentile(successful, 0.5),
    p95Ms: percentile(successful, 0.95),
    samples
  };
  console.log('BLB_MAIN_WORLD_FIRST_ACTION_BENCHMARK ' + JSON.stringify(report));
  expect(successful.length, 'Every fresh Christianity.com navigation must open John 3:16 on BLB').toBe(SAMPLE_COUNT);
});
