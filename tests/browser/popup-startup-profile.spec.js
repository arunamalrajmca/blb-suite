const { test: base, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const test = base.extend({
  extensionPath: [async ({ extensionPath }, use) => {
    if (process.env.BLB_PROFILE_POPUP_STARTUP_PHASES === '1') {
      const popupPath = path.join(extensionPath, 'popup.js');
      let popup = fs.readFileSync(popupPath, 'utf8');
      const replaceOnce = (before, after, label) => {
        if (popup.split(before).length !== 2) {
          throw new Error('Unable to instrument popup Study refresh phase: ' + label);
        }
        popup = popup.replace(before, after);
      };
      replaceOnce("    await refreshStudyState({\n      includeAutoStopMinutes:true,",
        "    globalThis.__BLB_POPUP_STARTUP_PROFILE__.startupRefreshPending = true;\n    await refreshStudyState({\n      includeAutoStopMinutes:true,", 'startup refresh marker');
      replaceOnce("  globalThis.__BLB_POPUP_STARTUP_PROFILE__.refreshStudyStateMessageMs = performance.now() - __blbStudyStateMessageStartedAt;",
        "  globalThis.__BLB_POPUP_STARTUP_PROFILE__.refreshStudyStateMessageMs = performance.now() - __blbStudyStateMessageStartedAt;\n  __blbPopupRefreshProfile.messageMs = performance.now() - __blbStudyStateMessageStartedAt;", 'message timing');
      replaceOnce("  const serial = ++studyRefreshSerial;\n  let response;",
        "  const serial = ++studyRefreshSerial;\n  const __blbPopupStartupProfile = globalThis.__BLB_POPUP_STARTUP_PROFILE__;\n  const __blbPopupRefreshProfile = { serial, startedAt: performance.now(), startup: Boolean(__blbPopupStartupProfile.startupRefreshPending) };\n  if (__blbPopupRefreshProfile.startup) {\n    __blbPopupStartupProfile.startupRefreshPending = false;\n    __blbPopupStartupProfile.startupRefreshStateSerial = serial;\n  }\n  (__blbPopupStartupProfile.refreshStudyStatePhases ||= []).push(__blbPopupRefreshProfile);\n  let response;", 'profile start');
      replaceOnce("    if (serial !== studyRefreshSerial) return false;\n    // Startup already read this value with the initial popup settings.",
        "    if (serial !== studyRefreshSerial) { __blbPopupRefreshProfile.staleAfterMessage = true; __blbPopupRefreshProfile.completionStatus = 'stale-after-message'; __blbPopupRefreshProfile.totalMs = performance.now() - __blbPopupRefreshProfile.startedAt; return false; }\n    const __blbSelectedTopicReadStartedAt = performance.now();\n    // Startup already read this value with the initial popup settings.", 'stale after message');
      replaceOnce("    if (selectedTopicSnapshot !== null &&\n        selectedTopicGeneration === selectedTopicLoadGeneration) {\n      selectedData = {[SELECTED_TOPIC_STORAGE_KEY]:selectedTopicSnapshot};\n    } else {\n      selectedData = await chrome.storage.local.get({[SELECTED_TOPIC_STORAGE_KEY]: ''});\n    }",
        "    if (selectedTopicSnapshot !== null &&\n        selectedTopicGeneration === selectedTopicLoadGeneration) {\n      selectedData = {[SELECTED_TOPIC_STORAGE_KEY]:selectedTopicSnapshot};\n      __blbPopupRefreshProfile.selectedTopicSnapshotReused = true;\n      __blbPopupRefreshProfile.selectedTopicStorageMs = 0;\n    } else {\n      selectedData = await chrome.storage.local.get({[SELECTED_TOPIC_STORAGE_KEY]: ''});\n      __blbPopupRefreshProfile.selectedTopicStorageMs = performance.now() - __blbSelectedTopicReadStartedAt;\n    }", 'selected-topic snapshot/read');
      replaceOnce("  if (serial !== studyRefreshSerial) return false;\n  if (!response?.ok) return false;\n  studyState = response;\n  if (Number.isFinite(Number(response.autoStopMinutes))) {",
        "  if (serial !== studyRefreshSerial) { __blbPopupRefreshProfile.staleAfterSelectedTopicRead = true; __blbPopupRefreshProfile.completionStatus = 'stale-after-selected-topic-read'; __blbPopupRefreshProfile.totalMs = performance.now() - __blbPopupRefreshProfile.startedAt; return false; }\n  if (!response?.ok) { __blbPopupRefreshProfile.responseOk = false; __blbPopupRefreshProfile.completionStatus = 'response-not-ok'; __blbPopupRefreshProfile.totalMs = performance.now() - __blbPopupRefreshProfile.startedAt; return false; }\n  const __blbStateAssignmentStartedAt = performance.now();\n  studyState = response;\n  __blbPopupRefreshProfile.stateAssignmentMs = performance.now() - __blbStateAssignmentStartedAt;\n  const __blbTopicInputStartedAt = performance.now();\n  if (Number.isFinite(Number(response.autoStopMinutes))) {", 'state assignment');
      replaceOnce("  const globallySelectedTopic = titleCase(selectedData[SELECTED_TOPIC_STORAGE_KEY] || '');",
        "  const globallySelectedTopic = titleCase(selectedData[SELECTED_TOPIC_STORAGE_KEY] || '');", 'topic input reconciliation start');
      replaceOnce("  } else if (!topicInputEdited && !noteInput.value.trim() &&\n      studyState.pausedReason === 'inactivity' && studyState.pausedTopic) {\n    topicInput.value = titleCase(studyState.pausedTopic);\n  }\n  // Recording state and selected-topic state are independent.",
        "  } else if (!topicInputEdited && !noteInput.value.trim() &&\n      studyState.pausedReason === 'inactivity' && studyState.pausedTopic) {\n    topicInput.value = titleCase(studyState.pausedTopic);\n  }\n  __blbPopupRefreshProfile.topicInputReconciliationMs = performance.now() - __blbTopicInputStartedAt;\n  // Recording state and selected-topic state are independent.", 'topic input reconciliation end');
      replaceOnce("  // Recording state and selected-topic state are independent. Never clear a\n  // user's selection merely because recording ended in another popup/tab.\n  populateTopics();",
        "  // Recording state and selected-topic state are independent. Never clear a\n  // user's selection merely because recording ended in another popup/tab.\n  const __blbPopulateTopicsStartedAt = performance.now();\n  populateTopics();\n  __blbPopupRefreshProfile.populateTopicsMs = performance.now() - __blbPopulateTopicsStartedAt;", 'topic population');
      replaceOnce("  updateStudyButtons();\n  return true;\n}",
        "  const __blbUpdateStudyButtonsStartedAt = performance.now();\n  updateStudyButtons();\n  __blbPopupRefreshProfile.updateStudyButtonsMs = performance.now() - __blbUpdateStudyButtonsStartedAt;\n  __blbPopupRefreshProfile.completionStatus = 'completed';\n  __blbPopupRefreshProfile.totalMs = performance.now() - __blbPopupRefreshProfile.startedAt;\n  return true;\n}", 'Study button updates');
      fs.writeFileSync(popupPath, popup);
    }
    await use(extensionPath);
  }, { scope: 'worker' }]
});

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




test('profile popup startup with empty and populated Study history', async ({
  context, extensionId, extensionWorker, extensionStorage
}) => {
  test.skip(process.env.BLB_PROFILE_POPUP_STARTUP_PHASES !== '1',
    'Study data-size profiling runs only in the dedicated performance workflow');
  const sampleCount = Number(process.env.BLB_POPUP_STUDY_DATA_SAMPLES || 11);
  const outputPath = path.resolve(
    process.env.BLB_POPUP_STUDY_DATA_OUTPUT ||
    process.env.BLB_POPUP_PHASE_OUTPUT ||
    path.join(__dirname, '../../test-results/popup-study-data-profile.jsonl')
  );
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  test.setTimeout(10 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_POPUP_STUDY_DATA_SAMPLES must be an integer of at least 11');
  }

  const topics = Array.from({length:20}, (_, index) => `Topic ${String(index + 1).padStart(2, '0')}`);
  const populatedSessions = topics.flatMap((topic, topicIndex) =>
    Array.from({length:5}, (_, sessionIndex) => ({
      id: `study-${topicIndex}-${sessionIndex}`,
      title: topic,
      date: '2026-12-01',
      dateLabel: '12/01/2026',
      refs: Array.from({length:5}, (_, refIndex) => {
        const verse = sessionIndex * 5 + refIndex + 1;
        return {
          book:'Genesis',
          bookNumber:1,
          chapter:1,
          from:verse,
          to:verse,
          text:`Genesis 1:${verse}`,
          version:'kjv'
        };
      }),
      strongs: Array.from({length:5}, (_, index) => `G${100 + sessionIndex * 5 + index}`),
      searchTerms: Array.from({length:5}, (_, index) => `study term ${topicIndex} ${sessionIndex} ${index}`),
      notes: Array.from({length:3}, (_, index) => `Study Note ${topicIndex} ${sessionIndex} ${index}`)
    }))
  );
  const datasets = {
    empty: {
      masterEnabled: true,
      pageSelectionButtonSites: {},
      doubleClickBlbSites: {},
      redirectEnabled: false,
      popupTheme: 'dark',
      studyTopics: [],
      studySessions: [],
      currentStudySessionId: null,
      studySelectedTopic: '',
      studyAutoStopMinutes: 15,
      studyPausedTopic: '',
      studyPauseReason: ''
    },
    populated: {
      masterEnabled: true,
      pageSelectionButtonSites: {},
      doubleClickBlbSites: {},
      redirectEnabled: false,
      popupTheme: 'dark',
      studyTopics: topics,
      studySessions: populatedSessions,
      currentStudySessionId: null,
      studySelectedTopic: topics[0],
      studyAutoStopMinutes: 15,
      studyPausedTopic: '',
      studyPauseReason: ''
    }
  };

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const measurements = [];
  const extensionUrl = `chrome-extension://${extensionId}/popup.html`;

  const runSample = async (sample, scenario, mode) => {
    await extensionWorker.evaluate(async ({dataset, mode}) => {
      globalThis.__BLB_STUDY_PAUSE_PROFILE_MODE__ = mode;
      await chrome.storage.local.set(dataset);
    }, {dataset:datasets[scenario], mode});
    const preflightPage = await context.newPage();
    let preflightNormalization;
    try {
      await preflightPage.goto(extensionUrl, { waitUntil:'domcontentloaded' });
      await expect(preflightPage.locator('body')).not.toHaveClass(/popup-loading/, { timeout:15000 });
      await preflightPage.waitForFunction(() => {
        const profile = globalThis.__BLB_POPUP_STARTUP_PROFILE__;
        if (!profile || !Number.isFinite(profile.studyInitializationCompleteAt) ||
            !Number.isFinite(profile.startupRefreshStateSerial) ||
            !Array.isArray(profile.refreshStudyStatePhases)) return false;
        const serial = profile.startupRefreshStateSerial;
        const startup = profile.refreshStudyStatePhases.find(row => row.serial === serial);
        if (!startup || !Number.isFinite(startup.totalMs)) return false;
        return !String(startup.completionStatus || '').startsWith('stale-') ||
          profile.refreshStudyStatePhases.some(row =>
            row.serial > serial && row.completionStatus === 'completed'
          );
      }, null, { timeout:20000 });
      preflightNormalization = await preflightPage.evaluate(async () => {
        const profile = globalThis.__BLB_POPUP_STARTUP_PROFILE__;
        const serial = profile.startupRefreshStateSerial;
        const startup = profile.refreshStudyStatePhases.find(row => row.serial === serial);
        const followup = profile.refreshStudyStatePhases.find(row =>
          row.serial > serial && row.completionStatus === 'completed'
        ) || null;
        const stored = await chrome.storage.local.get({
          studySessions:[],
          currentStudySessionId:null
        });
        return {
          startupStatus: startup.completionStatus,
          followupCompleted: Boolean(followup),
          refreshCount: profile.refreshStudyStatePhases.length,
          storedSessions: stored.studySessions,
          currentStudySessionId: stored.currentStudySessionId
        };
      });
      preflightNormalization.storageChanged =
        JSON.stringify(preflightNormalization.storedSessions) !==
          JSON.stringify(datasets[scenario].studySessions) ||
        preflightNormalization.currentStudySessionId !== datasets[scenario].currentStudySessionId;
      delete preflightNormalization.storedSessions;
    } finally {
      await preflightPage.close();
    }
    const popup = await context.newPage();
    const startedAt = Date.now();
    try {
      await popup.goto(extensionUrl, { waitUntil:'domcontentloaded' });
      await expect(popup.locator('body')).not.toHaveClass(/popup-loading/, { timeout:15000 });
      await popup.waitForFunction(scenario => {
        const profile = globalThis.__BLB_POPUP_STARTUP_PROFILE__;
        if (!profile ||
            !Number.isFinite(profile.studyInitializationCompleteAt) ||
            !Number.isFinite(profile.refreshStudyStateMessageMs) ||
            !Number.isFinite(profile.themeStorageMs) ||
            !Number.isFinite(profile.startupRefreshStateSerial) ||
            !Array.isArray(profile.refreshStudyStatePhases)) return false;
        const startupSerial = profile.startupRefreshStateSerial;
        const startupReady = profile.refreshStudyStatePhases.some(row =>
          row.serial === startupSerial &&
          Number.isFinite(row.messageMs) && Number.isFinite(row.totalMs)
        );
        return startupReady;
      }, scenario, { timeout:20000 });
      const timing = await popup.evaluate(() => {
        const profile = globalThis.__BLB_POPUP_STARTUP_PROFILE__;
        return {
          primaryUiReadyMs: Number(profile.primaryUiReadyAt.toFixed(3)),
          primaryUiReadyWallClockMs: Number((performance.timeOrigin + profile.primaryUiReadyAt).toFixed(3)),
          studyInitializationCompleteMs: Number(profile.studyInitializationCompleteAt.toFixed(3)),
          studyInitializationCompleteWallClockMs: Number((performance.timeOrigin + profile.studyInitializationCompleteAt).toFixed(3)),
          loadSelectedTopicMs: Number(profile.loadSelectedTopicMs.toFixed(3)),
          refreshStudyStateMessageMs: Number(profile.refreshStudyStateMessageMs.toFixed(3)),
          refreshStudyStateMs: Number(profile.refreshStudyStateMs.toFixed(3)),
          refreshStudyAutoStopMs: Number(profile.refreshStudyAutoStopMs.toFixed(3)),
          themeStorageMs: Number(profile.themeStorageMs.toFixed(3)),
          refreshStudyStatePhases: {
            startup: profile.refreshStudyStatePhases.find(row =>
              row.serial === profile.startupRefreshStateSerial &&
              Number.isFinite(row.messageMs) && Number.isFinite(row.totalMs)
            ),
            followup: profile.refreshStudyStatePhases.find(row =>
              row.serial > profile.startupRefreshStateSerial &&
              row.completionStatus === 'completed'
            ) || null
          },
          primaryControlsPresent: Boolean(
            document.querySelector('#master') &&
            document.querySelector('#pageButton') &&
            document.querySelector('#doubleClick') &&
            document.querySelector('#redirectEnabled')
          )
        };
      });
      expect(timing.primaryControlsPresent).toBe(true);
      expect(timing.refreshStudyStatePhases.startup.startup).toBe(true);
      expect(Math.abs(
        timing.refreshStudyStatePhases.startup.totalMs - timing.refreshStudyStateMs
      )).toBeLessThan(5);
      expect(timing.refreshStudyStatePhases.startup.completionStatus).toBe('completed');
      for (const key of [
        'primaryUiReadyMs', 'studyInitializationCompleteMs',
        'refreshStudyStateMessageMs', 'refreshStudyStateMs',
        'refreshStudyAutoStopMs', 'themeStorageMs'
      ]) {
        expect(Number.isFinite(timing[key]), key + ' must be finite').toBe(true);
      }
      let backgroundStudyState = null;
      await expect.poll(async () => {
        const state = await extensionWorker.evaluate(() =>
          globalThis.__BLB_STUDY_UI_PROFILE__ || null
        );
        const complete = Boolean(
          state &&
          state.sessionCount === datasets[scenario].studySessions.length &&
          state.topicCount === datasets[scenario].studyTopics.length &&
          ['storageLoadMs', 'storageGetMs', 'sanitizeMs', 'aggregationMs', 'pauseStorageReadMs', 'pauseStorageRequestMs', 'totalMs']
            .every(key => Number.isFinite(state[key]))
        );
        if (complete) backgroundStudyState = state;
        return complete && state.pauseProfileMode === mode;
      }).toBe(true);
      for (const key of ['storageLoadMs', 'storageGetMs', 'sanitizeMs', 'aggregationMs', 'pauseStorageReadMs', 'pauseStorageRequestMs', 'totalMs']) {
        expect(Number.isFinite(backgroundStudyState[key]), 'background Study ' + key).toBe(true);
      }
      const record = {
        sample,
        scenario,
        pauseReadMode: mode,
        backgroundStudyState,
        preflightNormalization,
        refreshStudyStatePhases: timing.refreshStudyStatePhases,
        wallClockToPrimaryReadyMs: timing.primaryUiReadyWallClockMs - startedAt,
        wallClockToStudyReadyMs: timing.studyInitializationCompleteWallClockMs - startedAt,
        topicCount: datasets[scenario].studyTopics.length,
        sessionCount: datasets[scenario].studySessions.length,
        referenceCount: datasets[scenario].studySessions.reduce((total, session) => total + session.refs.length, 0),
        ...timing
      };
      measurements.push(record);
      fs.appendFileSync(outputPath, JSON.stringify(record) + '\n');
      console.log('BLB_POPUP_STUDY_DATA_SAMPLE ' + JSON.stringify(record));
    } finally {
      await popup.close();
    }
  };

  for (let sample = 1; sample <= sampleCount; sample++) {
    const scenarios = sample % 2 ? ['empty', 'populated'] : ['populated', 'empty'];
    const modes = sample % 2 ? ['sequential', 'parallel'] : ['parallel', 'sequential'];
    for (const scenario of scenarios) {
      for (const mode of modes) {
        await runSample(sample, scenario, mode);
      }
    }
  }

  const summary = {
    scenario: 'fresh popup documents with a warm service worker; compare empty Study storage with 20 topics, 100 sessions, 500 references, 500 Strong entries, 500 search terms, and 300 notes',
    samplesPerScenario: sampleCount * 2,
    samplesPerModePerScenario: sampleCount,
    pauseReadModes: ['sequential', 'parallel']
  };
  for (const key of [
    'primaryUiReadyMs', 'refreshStudyStateMessageMs', 'refreshStudyStateMs',
    'refreshStudyAutoStopMs', 'studyInitializationCompleteMs', 'themeStorageMs',
    'wallClockToPrimaryReadyMs', 'wallClockToStudyReadyMs'
  ]) {
    for (const scenario of ['empty', 'populated']) {
      const values = measurements
        .filter(row => row.scenario === scenario)
        .map(row => row[key])
        .filter(Number.isFinite);
      summary[`median${key[0].toUpperCase()}${key.slice(1)}${scenario[0].toUpperCase()}${scenario.slice(1)}`] =
        Number(median(values).toFixed(3));
    }
  }
  for (const key of ['storageLoadMs', 'storageGetMs', 'sanitizeMs', 'aggregationMs', 'pauseStorageReadMs', 'pauseStorageRequestMs', 'totalMs']) {
    for (const scenario of ['empty', 'populated']) {
      for (const mode of ['sequential', 'parallel']) {
        const values = measurements
          .filter(row => row.scenario === scenario && row.pauseReadMode === mode)
          .map(row => row.backgroundStudyState?.[key])
          .filter(Number.isFinite);
        summary[`medianBackground${key[0].toUpperCase()}${key.slice(1)}${scenario[0].toUpperCase()}${scenario.slice(1)}${mode[0].toUpperCase()}${mode.slice(1)}`] =
          Number(median(values).toFixed(3));
      }
    }
  }
  for (const scenario of ['empty', 'populated']) {
    for (const mode of ['sequential', 'parallel']) {
      const rows = measurements.filter(row => row.scenario === scenario && row.pauseReadMode === mode);
      for (const [key, value] of [
        ['wallClockToStudyReadyMs', row => row.wallClockToStudyReadyMs],
        ['popupRefreshStartupTotalMs', row => row.refreshStudyStatePhases?.startup?.totalMs]
      ]) {
        const values = rows.map(value).filter(Number.isFinite);
        summary[`median${key[0].toUpperCase()}${key.slice(1)}${scenario[0].toUpperCase()}${scenario.slice(1)}${mode[0].toUpperCase()}${mode.slice(1)}`] =
          values.length ? Number(median(values).toFixed(3)) : null;
      }
    }
  }

  for (const key of [
    'messageMs', 'selectedTopicStorageMs', 'stateAssignmentMs',
    'topicInputReconciliationMs', 'populateTopicsMs',
    'updateStudyButtonsMs', 'totalMs'
  ]) {
    for (const scenario of ['empty', 'populated']) {
      const cap = key[0].toUpperCase() + key.slice(1);
      const scenarioCap = scenario[0].toUpperCase() + scenario.slice(1);
      for (const callType of ['startup', 'followup']) {
        const values = measurements
          .filter(row => row.scenario === scenario && row.pauseReadMode === 'sequential')
          .map(row => row.refreshStudyStatePhases?.[callType]?.[key])
          .filter(Number.isFinite);
        const callCap = callType[0].toUpperCase() + callType.slice(1);
        summary[`medianPopupRefresh${callCap}${cap}${scenarioCap}`] =
          values.length ? Number(median(values).toFixed(3)) : null;
        summary[`popupRefresh${callCap}${cap}Samples${scenarioCap}`] = values.length;
      }
    }
  }

  for (const scenario of ['empty', 'populated']) {
    const scenarioCap = scenario[0].toUpperCase() + scenario.slice(1);
    summary[`preflightStorageChangedSamples${scenarioCap}`] =
      measurements.filter(row => row.scenario === scenario &&
        row.preflightNormalization?.storageChanged).length;
    summary[`preflightRefreshSupersededSamples${scenarioCap}`] =
      measurements.filter(row => row.scenario === scenario &&
        String(row.preflightNormalization?.startupStatus || '').startsWith('stale-')).length;
    summary[`startupRefreshCompletedSamples${scenarioCap}`] =
      measurements.filter(row => row.scenario === scenario &&
        row.refreshStudyStatePhases?.startup?.completionStatus === 'completed').length;
    summary[`startupRefreshStaleSamples${scenarioCap}`] =
      measurements.filter(row => row.scenario === scenario &&
        String(row.refreshStudyStatePhases?.startup?.completionStatus || '').startsWith('stale-')).length;
    summary[`followupRefreshCompletedSamples${scenarioCap}`] =
      measurements.filter(row => row.scenario === scenario &&
        row.refreshStudyStatePhases?.followup?.completionStatus === 'completed').length;
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    const phaseKeys = [
      'messageMs', 'selectedTopicStorageMs', 'stateAssignmentMs',
      'topicInputReconciliationMs', 'populateTopicsMs',
      'updateStudyButtonsMs', 'totalMs'
    ];
    const lines = [
      '## Popup refreshStudyState phase profile',
      '',
      '| Phase | Empty startup | Empty follow-up | Populated startup | Populated follow-up |',
      '|---|---:|---:|---:|---:|',
      ...phaseKeys.map(key => {
        const cap = key[0].toUpperCase() + key.slice(1);
        const values = ['empty', 'populated'].flatMap(scenario => {
          const scenarioCap = scenario[0].toUpperCase() + scenario.slice(1);
          return ['startup', 'followup'].map(callType => {
            const callCap = callType[0].toUpperCase() + callType.slice(1);
            const value = summary['medianPopupRefresh' + callCap + cap + scenarioCap];
            const count = summary['popupRefresh' + callCap + cap + 'Samples' + scenarioCap];
            return (Number.isFinite(value) ? value.toFixed(3) + ' ms' : 'n/a') + ' (n=' + count + ')';
          });
        });
        return '| ' + key + ' | ' + values.join(' | ') + ' |';
      }),
      '',
      'Samples per scenario: ' + summary.samplesPerScenario,
      'Preflight storage changed: empty ' + summary.preflightStorageChangedSamplesEmpty + '/' + summary.samplesPerScenario +
        ', populated ' + summary.preflightStorageChangedSamplesPopulated + '/' + summary.samplesPerScenario + '.',
      'Preflight startup refreshes superseded: empty ' + summary.preflightRefreshSupersededSamplesEmpty +
        ', populated ' + summary.preflightRefreshSupersededSamplesPopulated + '.',
      'Startup refresh status — empty: ' + summary.startupRefreshCompletedSamplesEmpty + ' completed, ' + summary.startupRefreshStaleSamplesEmpty + ' superseded; populated: ' + summary.startupRefreshCompletedSamplesPopulated + ' completed, ' + summary.startupRefreshStaleSamplesPopulated + ' superseded. Populated follow-up refreshes completed: ' + summary.followupRefreshCompletedSamplesPopulated + '/' + summary.samplesPerScenario + '.',
      '',
      '## Study pause-read sequential vs parallel A/B',
      '',
      '| Metric | Empty sequential | Empty parallel | Populated sequential | Populated parallel |',
      '|---|---:|---:|---:|---:|',
      ...[
        ['Background storage load', 'BackgroundStorageLoadMs'],
        ['Pause read request', 'BackgroundPauseStorageRequestMs'],
        ['Background total', 'BackgroundTotalMs'],
        ['Popup refresh total', 'PopupRefreshStartupTotalMs'],
        ['Wall-clock to Study ready', 'WallClockToStudyReadyMs']
      ].map(([label, key]) => {
        const values = ['empty', 'populated'].flatMap(scenario =>
          ['sequential', 'parallel'].map(mode => {
            const capScenario = scenario[0].toUpperCase() + scenario.slice(1);
            const capMode = mode[0].toUpperCase() + mode.slice(1);
            const value = summary['median' + key + capScenario + capMode];
            return Number.isFinite(value) ? value.toFixed(3) + ' ms' : 'n/a';
          })
        );
        return '| ' + label + ' | ' + values.join(' | ') + ' |';
      }),
      '',
      'Samples per scenario: ' + summary.samplesPerScenario + ' (' + summary.samplesPerModePerScenario + ' per mode).',
      '',
      'Populated dataset: 20 topics, 100 sessions, 500 references, 500 Strong entries, 500 search terms, and 300 notes.'
    ];
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  }
  console.log('BLB_POPUP_STUDY_DATA_SUMMARY ' + JSON.stringify(summary));
  fs.appendFileSync(outputPath, JSON.stringify({ summary }) + '\n');
  expect(measurements.filter(row => row.scenario === 'empty')).toHaveLength(sampleCount * 2);
  expect(measurements.filter(row => row.scenario === 'populated')).toHaveLength(sampleCount * 2);
  for (const scenario of ['empty', 'populated']) {
    for (const mode of ['sequential', 'parallel']) {
      expect(measurements.filter(row => row.scenario === scenario && row.pauseReadMode === mode))
        .toHaveLength(sampleCount);
    }
  }
});
