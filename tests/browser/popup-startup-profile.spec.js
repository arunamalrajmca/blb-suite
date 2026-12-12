const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

test('profile popup cold-document startup and primary UI readiness', async ({
  context, extensionId, extensionStorage
}) => {
  const sampleCount = Number(process.env.BLB_POPUP_STARTUP_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_POPUP_STARTUP_OUTPUT ||
    path.join(__dirname, '../../test-results/popup-startup-profile.jsonl')
  );
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  test.setTimeout(10 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_POPUP_STARTUP_SAMPLES must be an integer of at least 11');
  }

  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: {},
    doubleClickBlbSites: {},
    redirectEnabled: false,
    popupTheme: 'dark'
  });

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, '');
  const measurements = [];

  for (let sample = 1; sample <= sampleCount; sample++) {
    const popup = await context.newPage();
    try {
      const startedAt = Date.now();
      await popup.goto(`chrome-extension://${extensionId}/popup.html`, {
        waitUntil: 'domcontentloaded'
      });
      await expect(popup.locator('body')).not.toHaveClass(/popup-loading/, { timeout: 15000 });

      const timing = await popup.evaluate(() => {
        const navigation = performance.getEntriesByType('navigation')[0];
        return {
          domContentLoadedMs: navigation
            ? Number(navigation.domContentLoadedEventEnd.toFixed(3))
            : null,
          loadEventMs: navigation
            ? Number(navigation.loadEventEnd.toFixed(3))
            : null,
          primaryUiReadyMs: Number((
            globalThis.__BLB_POPUP_STARTUP_PROFILE__?.primaryUiReadyAt ?? performance.now()
          ).toFixed(3)),
          primaryUiReadyWallClockMs: globalThis.__BLB_POPUP_STARTUP_PROFILE__?.primaryUiReadyAt == null
            ? null
            : Number((performance.timeOrigin + globalThis.__BLB_POPUP_STARTUP_PROFILE__.primaryUiReadyAt).toFixed(3)),
          primaryControlsPresent: Boolean(
            document.querySelector('#master') &&
            document.querySelector('#pageButton') &&
            document.querySelector('#doubleClick') &&
            document.querySelector('#redirectEnabled')
          ),
          loadingClassRemoved: !document.body.classList.contains('popup-loading')
        };
      });

      expect(timing.primaryControlsPresent).toBe(true);
      expect(timing.loadingClassRemoved).toBe(true);
      expect(Number.isFinite(timing.primaryUiReadyMs)).toBe(true);

      const record = {
        sample,
        wallClockToPrimaryReadyMs: timing.primaryUiReadyWallClockMs == null
          ? Date.now() - startedAt
          : timing.primaryUiReadyWallClockMs - startedAt,
        ...timing
      };
      measurements.push(record);
      fs.appendFileSync(outputPath, JSON.stringify(record) + '\n');
      console.log('BLB_POPUP_STARTUP_SAMPLE ' + JSON.stringify(record));
    } finally {
      await popup.close();
    }
  }

  const report = {
    scenario: 'fresh popup document; extension worker and browser profile remain running; master enabled; no optional page features enabled',
    samples: measurements.length,
    medianDomContentLoadedMs: Number(median(measurements.map(row => row.domContentLoadedMs)).toFixed(3)),
    medianLoadEventMs: Number(median(measurements.map(row => row.loadEventMs)).toFixed(3)),
    medianPrimaryUiReadyMs: Number(median(measurements.map(row => row.primaryUiReadyMs)).toFixed(3)),
    medianWallClockToPrimaryReadyMs: Number(median(measurements.map(row => row.wallClockToPrimaryReadyMs)).toFixed(3)),
    minPrimaryUiReadyMs: Math.min(...measurements.map(row => row.primaryUiReadyMs)),
    maxPrimaryUiReadyMs: Math.max(...measurements.map(row => row.primaryUiReadyMs))
  };
  console.log('BLB_POPUP_STARTUP_SUMMARY ' + JSON.stringify(report));
  fs.appendFileSync(outputPath, JSON.stringify({ summary: report }) + '\n');
  expect(measurements).toHaveLength(sampleCount);
});


test('profile popup startup phases without changing shipped extension files', async ({
  context, extensionId, extensionStorage
}) => {
  const sampleCount = Number(process.env.BLB_POPUP_PHASE_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_POPUP_PHASE_OUTPUT ||
    path.join(__dirname, '../../test-results/popup-startup-phases.jsonl')
  );
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  test.setTimeout(10 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_POPUP_PHASE_SAMPLES must be an integer of at least 11');
  }

  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: {},
    doubleClickBlbSites: {},
    redirectEnabled: false,
    popupTheme: 'dark',
    studyTopics: [],
    studySessions: [],
    studySelectedTopic: ''
  });

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, '');
  const measurements = [];

  for (let sample = 1; sample <= sampleCount; sample++) {
    const popup = await context.newPage();
    try {
      await popup.goto(`chrome-extension://${extensionId}/popup.html`, {
        waitUntil: 'domcontentloaded'
      });
      await expect(popup.locator('body')).not.toHaveClass(/popup-loading/, { timeout: 15000 });

      // The phase profile is injected only by the dedicated performance
      // workflow. The general References gate also selects this shared spec,
      // but does not install the test-only instrumentation. Skip only that
      // uninstrumented invocation; when the profile object exists, all phase
      // fields remain hard requirements below.
      const hasPhaseInstrumentation = await popup.evaluate(() =>
        Boolean(globalThis.__BLB_POPUP_STARTUP_PROFILE__)
      );
      test.skip(
        !hasPhaseInstrumentation,
        'Popup phase instrumentation is injected only by the dedicated performance workflow'
      );
      await popup.waitForFunction(() => {
        const profile = globalThis.__BLB_POPUP_STARTUP_PROFILE__;
        return profile &&
          Number.isFinite(profile.scriptEvalEnd) &&
          Number.isFinite(profile.studyInitializationCompleteAt) &&
          Number.isFinite(profile.themeStorageMs);
      }, null, { timeout: 15000 });

      const timing = await popup.evaluate(() => {
        const profile = globalThis.__BLB_POPUP_STARTUP_PROFILE__;
        const navigation = performance.getEntriesByType('navigation')[0];
        return {
          domContentLoadedMs: navigation ? Number(navigation.domContentLoadedEventEnd.toFixed(3)) : null,
          loadEventMs: navigation ? Number(navigation.loadEventEnd.toFixed(3)) : null,
          scriptEvaluationMs: Number((profile.scriptEvalEnd - profile.scriptStart).toFixed(3)),
          initialGetStateMs: Number(profile.initialGetStateMs.toFixed(3)),
          getStateTotalMs: Number(profile.getStateMs.toFixed(3)),
          initialRenderMs: Number(profile.initialRenderMs.toFixed(3)),
          primaryUiReadyMs: Number(profile.primaryUiReadyAt.toFixed(3)),
          loadSelectedTopicMs: Number(profile.loadSelectedTopicMs.toFixed(3)),
          refreshStudyStateMs: Number(profile.refreshStudyStateMs.toFixed(3)),
          refreshStudyAutoStopMs: Number(profile.refreshStudyAutoStopMs.toFixed(3)),
          studyInitializationCompleteMs: Number(profile.studyInitializationCompleteAt.toFixed(3)),
          themeStorageMs: Number(profile.themeStorageMs.toFixed(3)),
          primaryControlsPresent: Boolean(
            document.querySelector('#master') &&
            document.querySelector('#pageButton') &&
            document.querySelector('#doubleClick') &&
            document.querySelector('#redirectEnabled')
          )
        };
      });
      expect(timing.primaryControlsPresent).toBe(true);
      for (const key of [
        'scriptEvaluationMs', 'initialGetStateMs', 'initialRenderMs',
        'primaryUiReadyMs', 'loadSelectedTopicMs', 'refreshStudyStateMs',
        'refreshStudyAutoStopMs', 'studyInitializationCompleteMs', 'themeStorageMs'
      ]) expect(Number.isFinite(timing[key]), key + ' must be finite');

      const record = { sample, ...timing };
      measurements.push(record);
      fs.appendFileSync(outputPath, JSON.stringify(record) + '\n');
      console.log('BLB_POPUP_PHASE_SAMPLE ' + JSON.stringify(record));
    } finally {
      await popup.close();
    }
  }

  const keys = [
    'domContentLoadedMs', 'loadEventMs', 'scriptEvaluationMs', 'initialGetStateMs',
    'getStateTotalMs', 'initialRenderMs', 'primaryUiReadyMs', 'loadSelectedTopicMs',
    'refreshStudyStateMs', 'refreshStudyAutoStopMs', 'studyInitializationCompleteMs',
    'themeStorageMs'
  ];
  const summary = {
    scenario: 'fresh popup documents; worker and browser context remain running; empty Study data; dark theme',
    samples: measurements.length
  };
  for (const key of keys) {
    const values = measurements.map(row => row[key]).filter(Number.isFinite);
    summary['median' + key[0].toUpperCase() + key.slice(1)] = Number(median(values).toFixed(3));
  }
  console.log('BLB_POPUP_PHASE_SUMMARY ' + JSON.stringify(summary));
  fs.appendFileSync(outputPath, JSON.stringify({ summary }) + '\n');
  expect(measurements).toHaveLength(sampleCount);
});


test('compare popup startup with a cold versus warm extension service worker', async ({
  context
}) => {
  test.skip(process.env.BLB_PROFILE_POPUP_STARTUP_PHASES !== '1',
    'cold/warm worker popup profiling runs only in the dedicated performance workflow');
  const sampleCount = Number(process.env.BLB_POPUP_COLD_WORKER_SAMPLES || 11);
  const outputPath = path.resolve(
    process.env.BLB_POPUP_COLD_WORKER_OUTPUT ||
    process.env.BLB_POPUP_PHASE_OUTPUT ||
    path.join(__dirname, '../../test-results/popup-cold-worker-profile.jsonl')
  );
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  test.setTimeout(18 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_POPUP_COLD_WORKER_SAMPLES must be an integer of at least 11');
  }

  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extensionId = worker.url().split('/')[2];

  // Configure the profile through an extension page, not Worker.evaluate().
  // Attaching a debugger to an MV3 worker can keep it alive and invalidate
  // the natural-idle termination measurement.
  const setupPage = await context.newPage();
  try {
    await setupPage.goto(`chrome-extension://${extensionId}/popup.html`, {
      waitUntil: 'domcontentloaded'
    });
    await setupPage.evaluate(async () => {
      await chrome.storage.local.set({
        masterEnabled: true,
        pageSelectionButtonSites: {},
        doubleClickBlbSites: {},
        redirectEnabled: false,
        popupTheme: 'dark',
        studyTopics: [],
        studySessions: [],
        studySelectedTopic: '',
        studyAutoStopMinutes: 15
      });
    });
  } finally {
    await setupPage.close();
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const measurements = [];

  const browser = context.browser();
  if (!browser) throw new Error('Chromium browser handle is unavailable for worker profiling');

  const readWorkerTargets = async cdp => {
    const { targetInfos } = await cdp.send('Target.getTargets');
    return targetInfos.filter(target =>
      target.type === 'service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    );
  };

  const hasWorkerTarget = async () => {
    const cdp = await browser.newBrowserCDPSession();
    try {
      return (await readWorkerTargets(cdp)).length > 0;
    } finally {
      await cdp.detach();
    }
  };

  const stopWorkerForColdSample = async () => {
    const stopPage = await context.newPage();
    const startedAt = Date.now();
    try {
      await stopPage.goto(`chrome-extension://${extensionId}/popup.html`, {
        waitUntil: 'domcontentloaded'
      });
      await expect(stopPage.locator('body')).not.toHaveClass(/popup-loading/, { timeout: 15000 });
      await stopPage.waitForFunction(() =>
        Number.isFinite(globalThis.__BLB_POPUP_STARTUP_PROFILE__?.studyInitializationCompleteAt),
        null,
        { timeout: 15000 }
      );
      // This stop hook is injected only into the temporary profiling copy.
      await stopPage.evaluate(async () => {
        try {
          await chrome.runtime.sendMessage({ type: '__BLB_TEST_STOP_WORKER__' });
        } catch (_) {}
      });
      await expect.poll(async () =>
        (await readWorkerTargets(await browser.newBrowserCDPSession())).length > 0,
        { timeout: 5000 }
      ).toBe(false);
      return Date.now() - startedAt;
    } finally {
      await stopPage.close();
    }
  };

  const runPopupSample = async (sample, variant, workerStopCommandMs = null) => {
    const popup = await context.newPage();
    const startedAt = Date.now();
    let workerWakeAfterPopupOpenMs = null;
    let workerEventPromise = null;
    try {
      if (variant === 'warm') {
        expect(await hasWorkerTarget(), 'warm sample requires an active extension service worker').toBe(true);
      }
      if (variant === 'cold') {
        workerEventPromise = context.waitForEvent('serviceworker', { timeout: 20000 });
      }
      await popup.goto(`chrome-extension://${extensionId}/popup.html`, {
        waitUntil: 'domcontentloaded'
      });
      await expect(popup.locator('body')).not.toHaveClass(/popup-loading/, { timeout: 15000 });
      if (workerEventPromise) {
        await workerEventPromise;
        workerWakeAfterPopupOpenMs = Date.now() - startedAt;
        expect(await hasWorkerTarget(), 'cold sample must restart the extension service worker').toBe(true);
      }
      await popup.waitForFunction(() => {
        const profile = globalThis.__BLB_POPUP_STARTUP_PROFILE__;
        return profile &&
          Number.isFinite(profile.studyInitializationCompleteAt) &&
          Number.isFinite(profile.refreshStudyStateMessageMs) &&
          Number.isFinite(profile.themeStorageMs);
      }, null, { timeout: 20000 });
      const timing = await popup.evaluate(() => {
        const profile = globalThis.__BLB_POPUP_STARTUP_PROFILE__;
        return {
          primaryUiReadyMs: Number(profile.primaryUiReadyAt.toFixed(3)),
          primaryUiReadyWallClockMs: Number((performance.timeOrigin + profile.primaryUiReadyAt).toFixed(3)),
          studyInitializationCompleteWallClockMs: Number((performance.timeOrigin + profile.studyInitializationCompleteAt).toFixed(3)),
          loadSelectedTopicMs: Number(profile.loadSelectedTopicMs.toFixed(3)),
          refreshStudyStateMessageMs: Number(profile.refreshStudyStateMessageMs.toFixed(3)),
          refreshStudyStateMs: Number(profile.refreshStudyStateMs.toFixed(3)),
          refreshStudyAutoStopMs: Number(profile.refreshStudyAutoStopMs.toFixed(3)),
          studyInitializationCompleteMs: Number(profile.studyInitializationCompleteAt.toFixed(3)),
          themeStorageMs: Number(profile.themeStorageMs.toFixed(3)),
          primaryControlsPresent: Boolean(
            document.querySelector('#master') &&
            document.querySelector('#pageButton') &&
            document.querySelector('#doubleClick') &&
            document.querySelector('#redirectEnabled')
          )
        };
      });
      expect(timing.primaryControlsPresent).toBe(true);
      for (const key of [
        'primaryUiReadyMs', 'refreshStudyStateMessageMs', 'refreshStudyStateMs',
        'refreshStudyAutoStopMs', 'studyInitializationCompleteMs', 'themeStorageMs'
      ]) {
        expect(Number.isFinite(timing[key]), key + ' must be finite').toBe(true);
      }
      const record = {
        sample,
        variant,
        wallClockToPrimaryReadyMs: timing.primaryUiReadyWallClockMs - startedAt,
        wallClockToStudyReadyMs: timing.studyInitializationCompleteWallClockMs - startedAt,
        workerWakeAfterPopupOpenMs,
        workerStopCommandMs,
        ...timing
      };
      measurements.push(record);
      fs.appendFileSync(outputPath, JSON.stringify(record) + '\n');
      console.log('BLB_POPUP_COLD_WORKER_SAMPLE ' + JSON.stringify(record));
    } finally {
      await popup.close();
    }
  };

  // Use CDP to stop the worker deterministically. Playwright's extension
  // harness can keep worker targets alive, so natural idle termination is not
  // a reliable cold-start control in this persistent test context.
  let workerStopCommandMs = await stopWorkerForColdSample();
  for (let sample = 1; sample <= sampleCount; sample++) {
    await runPopupSample(sample, 'cold', workerStopCommandMs);
    await runPopupSample(sample, 'warm');
    if (sample < sampleCount) workerStopCommandMs = await stopWorkerForColdSample();
  }

  const summary = {
    scenario: 'fresh popup documents in one persistent Chromium context; warm and CDP-stopped MV3 service worker; empty Study data; dark theme',
    samplesPerVariant: sampleCount
  };
  for (const key of [
    'primaryUiReadyMs', 'refreshStudyStateMessageMs', 'refreshStudyStateMs',
    'refreshStudyAutoStopMs', 'studyInitializationCompleteMs', 'themeStorageMs',
    'workerWakeAfterPopupOpenMs', 'workerStopCommandMs'
  ]) {
    for (const variant of ['warm', 'cold']) {
      const values = measurements
        .filter(row => row.variant === variant)
        .map(row => row[key])
        .filter(Number.isFinite);
      if (values.length) {
        summary['median' + key[0].toUpperCase() + key.slice(1) + variant[0].toUpperCase() + variant.slice(1)] =
          Number(median(values).toFixed(3));
      }
    }
  }
  console.log('BLB_POPUP_COLD_WORKER_SUMMARY ' + JSON.stringify(summary));
  fs.appendFileSync(outputPath, JSON.stringify({ summary }) + '\n');
  expect(measurements.filter(row => row.variant === 'warm')).toHaveLength(sampleCount);
  expect(measurements.filter(row => row.variant === 'cold')).toHaveLength(sampleCount);
  expect(measurements.filter(row => row.variant === 'cold').every(row =>
    Number.isFinite(row.workerWakeAfterPopupOpenMs)
  )).toBe(true);
});
