const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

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
  const summary = { scenario: 'fresh popup documents; worker and browser context remain running; empty Study data; dark theme', samples: measurements.length };
  for (const key of keys) {
    const values = measurements.map(row => row[key]).filter(Number.isFinite);
    summary['median' + key[0].toUpperCase() + key.slice(1)] = Number(median(values).toFixed(3));
  }
  console.log('BLB_POPUP_PHASE_SUMMARY ' + JSON.stringify(summary));
  fs.appendFileSync(outputPath, JSON.stringify({ summary }) + '\n');
  expect(measurements).toHaveLength(sampleCount);
});
