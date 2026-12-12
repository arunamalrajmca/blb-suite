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
            throw new Error('Unable to instrument popup startup phase: ' + label);
          }
          popup = popup.replace(before, after);
        };
        popup = "globalThis.__BLB_POPUP_STARTUP_PROFILE__ = { scriptStart: performance.now() };\n" + popup;
        replaceOnce('async function getState() {',
          "async function getState() {\n  const __blbGetStateStartedAt = performance.now();", 'getState start');
        replaceOnce('  return {\n    master: data.masterEnabled !== false,',
          "  globalThis.__BLB_POPUP_STARTUP_PROFILE__.getStateMs = performance.now() - __blbGetStateStartedAt;\n  return {\n    master: data.masterEnabled !== false,", 'getState end');
        replaceOnce('    const initialState = await getState();',
          "      const __blbInitialStateStartedAt = performance.now();\n      const initialState = await getState();\n      globalThis.__BLB_POPUP_STARTUP_PROFILE__.initialGetStateMs = performance.now() - __blbInitialStateStartedAt;", 'initial getState');
        replaceOnce('    if (initialSettingsGeneration === popupSettingsRefreshGeneration) render(initialState);',
          "    if (initialSettingsGeneration === popupSettingsRefreshGeneration) {\n      const __blbRenderStartedAt = performance.now();\n      render(initialState);\n      globalThis.__BLB_POPUP_STARTUP_PROFILE__.initialRenderMs = performance.now() - __blbRenderStartedAt;\n    }", 'initial render');
        replaceOnce("    document.body.classList.remove('popup-loading');",
          "    document.body.classList.remove('popup-loading');\n    globalThis.__BLB_POPUP_STARTUP_PROFILE__.primaryUiReadyAt = performance.now();", 'primary UI ready');
        replaceOnce('  await loadSelectedTopic();\n  await refreshStudyState();\n  await refreshStudyAutoStop();',
          "  let __blbStudyPhaseStartedAt = performance.now();\n  await loadSelectedTopic();\n  globalThis.__BLB_POPUP_STARTUP_PROFILE__.loadSelectedTopicMs = performance.now() - __blbStudyPhaseStartedAt;\n  __blbStudyPhaseStartedAt = performance.now();\n  globalThis.__BLB_POPUP_STARTUP_PROFILE__.startupRefreshPending = true;\n  await refreshStudyState();\n  globalThis.__BLB_POPUP_STARTUP_PROFILE__.refreshStudyStateMs = performance.now() - __blbStudyPhaseStartedAt;\n  __blbStudyPhaseStartedAt = performance.now();\n  await refreshStudyAutoStop();\n  globalThis.__BLB_POPUP_STARTUP_PROFILE__.refreshStudyAutoStopMs = performance.now() - __blbStudyPhaseStartedAt;\n  globalThis.__BLB_POPUP_STARTUP_PROFILE__.studyInitializationCompleteAt = performance.now();", 'study initialization');
        replaceOnce("  const response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyUiState'});",
          "  const __blbStudyStateMessageStartedAt = performance.now();\n  const response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyUiState'});\n  globalThis.__BLB_POPUP_STARTUP_PROFILE__.refreshStudyStateMessageMs = performance.now() - __blbStudyStateMessageStartedAt;\n  __blbPopupRefreshProfile.messageMs = performance.now() - __blbStudyStateMessageStartedAt;", 'Study state message round trip');
        replaceOnce('async function refreshStudyState() {\n  const serial = ++studyRefreshSerial;',
          "async function refreshStudyState() {\n  const serial = ++studyRefreshSerial;\n  const __blbPopupStartupProfile = globalThis.__BLB_POPUP_STARTUP_PROFILE__;\n  const __blbPopupRefreshProfile = { serial, startedAt: performance.now(), startup: Boolean(__blbPopupStartupProfile.startupRefreshPending) };\n  if (__blbPopupRefreshProfile.startup) {\n    __blbPopupStartupProfile.startupRefreshPending = false;\n    __blbPopupStartupProfile.startupRefreshStateSerial = serial;\n  }\n  (__blbPopupStartupProfile.refreshStudyStatePhases ||= []).push(__blbPopupRefreshProfile);",
          'popup Study refresh profile start');
        replaceOnce("  if (serial !== studyRefreshSerial) return;\n  const selectedData = await chrome.storage.local.get({[SELECTED_TOPIC_STORAGE_KEY]: ''});",
          "  if (serial !== studyRefreshSerial) { __blbPopupRefreshProfile.staleAfterMessage = true; return; }\n  const __blbSelectedTopicReadStartedAt = performance.now();\n  const selectedData = await chrome.storage.local.get({[SELECTED_TOPIC_STORAGE_KEY]: ''});\n  __blbPopupRefreshProfile.selectedTopicStorageMs = performance.now() - __blbSelectedTopicReadStartedAt;",
          'selected-topic storage read');
        replaceOnce("  if (serial !== studyRefreshSerial) return;\n  if (!response?.ok) return;\n  studyState = response;\n  const globallySelectedTopic = titleCase(selectedData[SELECTED_TOPIC_STORAGE_KEY] || '');",
          "  if (serial !== studyRefreshSerial) { __blbPopupRefreshProfile.staleAfterSelectedTopicRead = true; return; }\n  if (!response?.ok) { __blbPopupRefreshProfile.responseOk = false; return; }\n  const __blbStateAssignmentStartedAt = performance.now();\n  studyState = response;\n  __blbPopupRefreshProfile.stateAssignmentMs = performance.now() - __blbStateAssignmentStartedAt;\n  const __blbTopicInputStartedAt = performance.now();\n  const globallySelectedTopic = titleCase(selectedData[SELECTED_TOPIC_STORAGE_KEY] || '');",
          'Study state assignment and topic reconciliation start');
        replaceOnce("  // Recording state and selected-topic state are independent. Never clear a\n  // user's selection merely because recording ended in another popup/tab.\n  populateTopics();",
          "  __blbPopupRefreshProfile.topicInputReconciliationMs = performance.now() - __blbTopicInputStartedAt;\n  // Recording state and selected-topic state are independent. Never clear a\n  // user's selection merely because recording ended in another popup/tab.\n  const __blbPopulateTopicsStartedAt = performance.now();\n  populateTopics();\n  __blbPopupRefreshProfile.populateTopicsMs = performance.now() - __blbPopulateTopicsStartedAt;",
          'topic list population');
        replaceOnce("  // Never auto-select a topic from the stored recording/current-topic state.\n  // Topic selection must always come from an explicit user action.\n  updateStudyButtons();\n}",
          "  // Never auto-select a topic from the stored recording/current-topic state.\n  // Topic selection must always come from an explicit user action.\n  const __blbUpdateStudyButtonsStartedAt = performance.now();\n  updateStudyButtons();\n  __blbPopupRefreshProfile.updateStudyButtonsMs = performance.now() - __blbUpdateStudyButtonsStartedAt;\n  __blbPopupRefreshProfile.totalMs = performance.now() - __blbPopupRefreshProfile.startedAt;\n}",
          'Study button updates');
        replaceOnce("  chrome.storage.local.get({popupTheme: 'dark'}).then(({popupTheme}) => {",
          "  const __blbThemeReadStartedAt = performance.now();\n  chrome.storage.local.get({popupTheme: 'dark'}).then(({popupTheme}) => {\n    globalThis.__BLB_POPUP_STARTUP_PROFILE__.themeStorageMs = performance.now() - __blbThemeReadStartedAt;", 'theme storage read');
        replaceOnce("  }).catch(() => {\n    if (themeInteractionGeneration === initialThemeGeneration) applyTheme('dark');\n  });",
          "  }).catch(() => {\n    if (themeInteractionGeneration === initialThemeGeneration) applyTheme('dark');\n    globalThis.__BLB_POPUP_STARTUP_PROFILE__.themeStorageMs = performance.now() - __blbThemeReadStartedAt;\n    globalThis.__BLB_POPUP_STARTUP_PROFILE__.themePreferenceAppliedAt = performance.now();\n  });", 'theme storage fallback');
        popup += "\nglobalThis.__BLB_POPUP_STARTUP_PROFILE__.scriptEvalEnd = performance.now();\n";
        fs.writeFileSync(popupPath, popup);

        // Instrument Study-state work only in the temporary Playwright extension.
        // This separates storage loading from per-topic aggregation without
        // adding timing code or retained state to the shipped extension.
        const backgroundPath = path.join(extensionPath, 'background.js');
        let background = fs.readFileSync(backgroundPath, 'utf8');
        const replaceBackgroundOnce = (before, after, label) => {
          if (background.split(before).length !== 2) {
            throw new Error('Unable to instrument Study-state phase: ' + label);
          }
          background = background.replace(before, after);
        };
        replaceBackgroundOnce(
          `async function getStudyUiState() {
  const data = await getStudySessions();`,
          `async function getStudyUiState() {
  const __blbStudyUiStartedAt = performance.now();
  const __blbStudyUiProfile = {};
  const __blbStudyStorageStartedAt = performance.now();
  const data = await getStudySessions();
  __blbStudyUiProfile.storageLoadMs = performance.now() - __blbStudyStorageStartedAt;
  __blbStudyUiProfile.sessionCount = data.sessions.length;
  __blbStudyUiProfile.savedTopicCount = data.savedTopics.length;`,
          'Study state and storage load'
        );
        replaceBackgroundOnce(
          "  const pauseData = await chrome.storage.local.get({studyPausedTopic:'', studyPauseReason:''});",
          `  __blbStudyUiProfile.aggregationMs = performance.now() - __blbStudyStorageStartedAt - __blbStudyUiProfile.storageLoadMs;
  const __blbStudyPauseReadStartedAt = performance.now();
  const pauseData = await chrome.storage.local.get({studyPausedTopic:'', studyPauseReason:''});
  __blbStudyUiProfile.pauseStorageReadMs = performance.now() - __blbStudyPauseReadStartedAt;
  __blbStudyUiProfile.totalMs = performance.now() - __blbStudyUiStartedAt;
  __blbStudyUiProfile.topicCount = topics.length;
  globalThis.__BLB_STUDY_UI_PROFILE__ = __blbStudyUiProfile;`,
          'Study aggregation and pause-state read'
        );
        fs.writeFileSync(backgroundPath, background);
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
  test.setTimeout(6 * 60 * 1000);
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

  const runSample = async (sample, scenario) => {
    await extensionWorker.evaluate(async dataset => {
      await chrome.storage.local.set(dataset);
    }, datasets[scenario]);
    const popup = await context.newPage();
    const startedAt = Date.now();
    try {
      await popup.goto(extensionUrl, { waitUntil:'domcontentloaded' });
      await expect(popup.locator('body')).not.toHaveClass(/popup-loading/, { timeout:15000 });
      await popup.waitForFunction(() => {
        const profile = globalThis.__BLB_POPUP_STARTUP_PROFILE__;
        return profile &&
          Number.isFinite(profile.studyInitializationCompleteAt) &&
          Number.isFinite(profile.refreshStudyStateMessageMs) &&
          Number.isFinite(profile.themeStorageMs) &&
          Number.isFinite(profile.startupRefreshStateSerial) &&
          Array.isArray(profile.refreshStudyStatePhases) &&
          profile.refreshStudyStatePhases.some(row =>
            row.serial === profile.startupRefreshStateSerial &&
            ['messageMs', 'selectedTopicStorageMs', 'stateAssignmentMs',
              'topicInputReconciliationMs', 'populateTopicsMs',
              'updateStudyButtonsMs', 'totalMs'].every(key => Number.isFinite(row[key]))
          );
      }, null, { timeout:20000 });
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
          refreshStudyStatePhases: profile.refreshStudyStatePhases.find(row =>
            row.serial === profile.startupRefreshStateSerial &&
            ['messageMs', 'selectedTopicStorageMs', 'stateAssignmentMs',
              'topicInputReconciliationMs', 'populateTopicsMs',
              'updateStudyButtonsMs', 'totalMs'].every(key => Number.isFinite(row[key]))
          ),
          primaryControlsPresent: Boolean(
            document.querySelector('#master') &&
            document.querySelector('#pageButton') &&
            document.querySelector('#doubleClick') &&
            document.querySelector('#redirectEnabled')
          )
        };
      });
      expect(timing.primaryControlsPresent).toBe(true);
      expect(timing.refreshStudyStatePhases.startup).toBe(true);
      expect(Math.abs(
        timing.refreshStudyStatePhases.totalMs - timing.refreshStudyStateMs
      )).toBeLessThan(5);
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
          ['storageLoadMs', 'aggregationMs', 'pauseStorageReadMs', 'totalMs']
            .every(key => Number.isFinite(state[key]))
        );
        if (complete) backgroundStudyState = state;
        return complete;
      }).toBe(true);
      for (const key of ['storageLoadMs', 'aggregationMs', 'pauseStorageReadMs', 'totalMs']) {
        expect(Number.isFinite(backgroundStudyState[key]), 'background Study ' + key).toBe(true);
      }
      const record = {
        sample,
        scenario,
        backgroundStudyState,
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
    await runSample(sample, 'empty');
    await runSample(sample, 'populated');
  }

  const summary = {
    scenario: 'fresh popup documents with a warm service worker; compare empty Study storage with 20 topics, 100 sessions, 500 references, 500 Strong entries, 500 search terms, and 300 notes',
    samplesPerScenario: sampleCount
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
  for (const key of ['storageLoadMs', 'aggregationMs', 'pauseStorageReadMs', 'totalMs']) {
    for (const scenario of ['empty', 'populated']) {
      const values = measurements
        .filter(row => row.scenario === scenario)
        .map(row => row.backgroundStudyState?.[key])
        .filter(Number.isFinite);
      summary[`medianBackground${key[0].toUpperCase()}${key.slice(1)}${scenario[0].toUpperCase()}${scenario.slice(1)}`] =
        Number(median(values).toFixed(3));
    }
  }

  for (const key of [
    'messageMs', 'selectedTopicStorageMs', 'stateAssignmentMs',
    'topicInputReconciliationMs', 'populateTopicsMs',
    'updateStudyButtonsMs', 'totalMs'
  ]) {
    for (const scenario of ['empty', 'populated']) {
      const values = measurements
        .filter(row => row.scenario === scenario)
        .map(row => row.refreshStudyStatePhases?.[key])
        .filter(Number.isFinite);
      summary[`medianPopupRefresh${key[0].toUpperCase()}${key.slice(1)}${scenario[0].toUpperCase()}${scenario.slice(1)}`] =
        Number(median(values).toFixed(3));
    }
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
      '| Phase | Empty median | Populated median |',
      '|---|---:|---:|',
      ...phaseKeys.map(key => {
        const cap = key[0].toUpperCase() + key.slice(1);
        return '| ' + key + ' | ' + summary['medianPopupRefresh' + cap + 'Empty'] +
          ' ms | ' + summary['medianPopupRefresh' + cap + 'Populated'] + ' ms |';
      }),
      '',
      'Samples per scenario: ' + summary.samplesPerScenario,
      '',
      'Populated dataset: 20 topics, 100 sessions, 500 references, 500 Strong entries, 500 search terms, and 300 notes.'
    ];
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  }
  console.log('BLB_POPUP_STUDY_DATA_SUMMARY ' + JSON.stringify(summary));
  fs.appendFileSync(outputPath, JSON.stringify({ summary }) + '\n');
  expect(measurements.filter(row => row.scenario === 'empty')).toHaveLength(sampleCount);
  expect(measurements.filter(row => row.scenario === 'populated')).toHaveLength(sampleCount);
});
