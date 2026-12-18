const { test: base, expect, chromium } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('node:child_process');

const profileFixtures = process.env.BLB_PROFILE_BROWSER_FIXTURES === '1';
const headfulExtensionTests = process.env.BLB_HEADFUL_EXTENSION_TESTS === '1';
const browserChannel = process.env.BLB_PLAYWRIGHT_CHANNEL || 'chromium';
function profileFixture(phase, startedAt, details = {}) {
  if (!profileFixtures) return;
  console.log('BLB_FIXTURE_PROFILE ' + JSON.stringify({
    phase,
    durationMs: Number(process.hrtime.bigint() - startedAt) / 1e6,
    ...details
  }));
}

const sourceExtensionPath = process.env.BLB_EXTENSION_PATH
  ? path.resolve(process.env.BLB_EXTENSION_PATH)
  : path.resolve(__dirname, '../../extension');

// Test-only host permissions are added to a worker-scoped copy before Chromium starts.
// Do not depend on the workflow definition to mutate the manifest: pull-request
// runs may execute the base branch's workflow file, which can lag behind this PR.
const testHosts = [
  'https://example.com/*',
  'https://blueletterbible.org/*',
  'https://www.gov.scot/*',
  'https://www.facebook.com/*',
  'https://www.youtube.com/*',
  'https://www.instagram.com/*',
  'https://rediscover.bible/*',
  'https://www.rediscover.bible/*',
  'https://sagacityweb.com/*',
  'https://www.sagacityweb.com/*',
  'https://thetreasuryofscriptureknowledge.com/*',
  'https://www.thetreasuryofscriptureknowledge.com/*',
  'https://www.sermonindex.net/*',
  'https://x.com/*',
  'https://www.gotquestions.org/*',
  'https://www.bibleref.com/*',
  'https://www.biblestudytools.com/*',
  'https://www.youversion.com/*',
  'https://youversion.com/*',
  'https://www.dailyverses.net/*',
  'https://www.bible.com/*',
  'https://www.christianity.com/*',
  'https://christianity.com/*',
  'https://www.crosswalk.com/*',
  'https://www.enduringword.com/*',
  'https://www.churchofjesuschrist.org/*',
  'https://mercyhouseministry.com/*',
  'https://www.openbible.info/*',
  'https://www.crossway.org/*',
  'https://crossway.org/*',
  'https://sarata.com/*',
  'https://gracelifebiblechurch.com/*',
  'https://www.supplyofgrace.com/*',
  'https://supplyofgrace.com/*',
  'https://sermonindex.net/*',
  'https://webstersdictionary1828.com/*',
  'https://www.thekingsbible.com/*',
  'https://thekingsbible.com/*'
];

const test = base.extend({
  extensionPath: [async ({}, use) => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-suite-test-extension-'));
    const extensionPath = path.join(tempRoot, 'extension');
    try {
      const copyStartedAt = process.hrtime.bigint();
      fs.cpSync(sourceExtensionPath, extensionPath, { recursive: true });
      if (process.env.BLB_PROFILE_SENSITIVE_URL_CLASSIFICATION === '1') {
        const patternsPath = path.join(extensionPath, 'regex-patterns.js');
        let patterns = fs.readFileSync(patternsPath, 'utf8');
        const rawInput = "    const raw = String(value || '').trim();";
        const cacheCheck = "    if (raw === lastSensitiveSiteUrlInput) return lastSensitiveSiteUrlResult;";
        const cacheStore = "    lastSensitiveSiteUrlInput = raw;\n    lastSensitiveSiteUrlResult = result;";
        if (!patterns.includes(rawInput) || !patterns.includes(cacheCheck) || !patterns.includes(cacheStore)) {
          throw new Error('Unable to instrument sensitive-site URL classification for profiling');
        }
        patterns = patterns.replace(rawInput,
          "    const __blbProfile = globalThis.__BLB_SENSITIVE_URL_PROFILE__;\n" +
          "    const __blbStartedAt = __blbProfile ? performance.now() : 0;\n" +
          "    if (__blbProfile) __blbProfile.calls++;\n" + rawInput);
        patterns = patterns.replace(cacheCheck,
          "    if (raw === lastSensitiveSiteUrlInput) {\n" +
          "      if (__blbProfile) { __blbProfile.cacheHits++; __blbProfile.elapsedMs += performance.now() - __blbStartedAt; }\n" +
          "      return lastSensitiveSiteUrlResult;\n" +
          "    }\n" +
          "    if (__blbProfile) __blbProfile.cacheMisses++;");
        patterns = patterns.replace(cacheStore,
          "    if (__blbProfile) __blbProfile.elapsedMs += performance.now() - __blbStartedAt;\n" + cacheStore);
        patterns = patterns.replace(
          '/* Shared, named patterns and constants for the BLB Suite extension.',
          "if (typeof window !== 'undefined') globalThis.__BLB_SENSITIVE_URL_PROFILE__ = { calls: 0, cacheHits: 0, cacheMisses: 0, elapsedMs: 0 };\n\n/* Shared, named patterns and constants for the BLB Suite extension."
        );
        fs.writeFileSync(patternsPath, patterns);
      }
      if (process.env.BLB_PROFILE_CONTENT_SCRIPT_EVALUATION === '1') {
        const profileManifestPath = path.join(extensionPath, 'manifest.json');
        const profileManifest = JSON.parse(fs.readFileSync(profileManifestPath, 'utf8'));
        const scripts = (profileManifest.content_scripts || []).flatMap(entry => entry.js || []);
        if (!scripts.length) throw new Error('No manifest content scripts found for evaluation profiling');
        for (const script of scripts) {
          const scriptPath = path.join(extensionPath, script);
          let source = fs.readFileSync(scriptPath, 'utf8');
          const prefix = "\nglobalThis.__BLB_SCRIPT_EVAL_START__ = performance.now();\n";
          const suffix = "\n;(() => {\n" +
            "  const startedAt = globalThis.__BLB_SCRIPT_EVAL_START__;\n" +
            "  const rows = globalThis.__BLB_SCRIPT_EVAL_TIMINGS__ || (globalThis.__BLB_SCRIPT_EVAL_TIMINGS__ = []);\n" +
            "  rows.push({ file: " + JSON.stringify(script) + ", durationMs: performance.now() - startedAt });\n" +
            "  delete globalThis.__BLB_SCRIPT_EVAL_START__;\n" +
            "})();\n";
          source = prefix + source + suffix;
          fs.writeFileSync(scriptPath, source);
        }
      }
      if (process.env.BLB_PROFILE_CONTENT_MODULE_INITIALIZERS === '1') {
        const contentPath = path.join(extensionPath, 'content.js');
        let source = fs.readFileSync(contentPath, 'utf8');
        const marker = "try { window.__blbSuiteContentScriptFileExecutedV3 = true; } catch (_) {}";
        if (!source.includes(marker)) {
          throw new Error('Unable to locate the content-script bootstrap marker for module profiling');
        }
        const instrumentation = `globalThis.__BLB_MODULE_INIT_TIMINGS__ = [];
globalThis.__BLB_PROFILE_MODULE_INIT__ = (name, initializer, config) => {
  if (typeof initializer !== 'function') return undefined;
  const startedAt = performance.now();
  try { return initializer(config); }
  finally {
    globalThis.__BLB_MODULE_INIT_TIMINGS__.push({
      module: name,
      durationMs: performance.now() - startedAt
    });
  }
};
`;
        source = source.replace(marker, instrumentation + marker);
        const callSites = [
          ['const redirectBibleSite = globalThis.BLBSourceBibleRedirectModule.initialize({',
            "const redirectBibleSite = globalThis.__BLB_PROFILE_MODULE_INIT__('source-bible-redirect', globalThis.BLBSourceBibleRedirectModule.initialize.bind(globalThis.BLBSourceBibleRedirectModule), {"],
          ['globalThis.BLBMultiVerseCopyModule?.initialize({',
            "globalThis.__BLB_PROFILE_MODULE_INIT__('multiverse-copy', globalThis.BLBMultiVerseCopyModule?.initialize.bind(globalThis.BLBMultiVerseCopyModule), {"],
          ['globalThis.BLBAutoHyperlinkerModule?.initialize({',
            "globalThis.__BLB_PROFILE_MODULE_INIT__('auto-hyperlinker', globalThis.BLBAutoHyperlinkerModule?.initialize.bind(globalThis.BLBAutoHyperlinkerModule), {"],
          ['blbParsePopupNavigation = globalThis.BLBParsePopupModule?.initialize({',
            "blbParsePopupNavigation = globalThis.__BLB_PROFILE_MODULE_INIT__('parse-popup', globalThis.BLBParsePopupModule?.initialize.bind(globalThis.BLBParsePopupModule), {"],
          ['const blbVerseLinkNavigation = globalThis.BLBVerseLinkNavigationModule?.initialize({',
            "const blbVerseLinkNavigation = globalThis.__BLB_PROFILE_MODULE_INIT__('verse-link-navigation', globalThis.BLBVerseLinkNavigationModule?.initialize.bind(globalThis.BLBVerseLinkNavigationModule), {"],
          ['globalThis.BLBMultiVerseToolViewModule?.initialize({',
            "globalThis.__BLB_PROFILE_MODULE_INIT__('multiverse-tool-view', globalThis.BLBMultiVerseToolViewModule?.initialize.bind(globalThis.BLBMultiVerseToolViewModule), {"],
          ['globalThis.BLBCriteriaSearchNavigationModule?.initialize({',
            "globalThis.__BLB_PROFILE_MODULE_INIT__('criteria-search-navigation', globalThis.BLBCriteriaSearchNavigationModule?.initialize.bind(globalThis.BLBCriteriaSearchNavigationModule), {"],
          ['const blbPassiveNewTabTargets = globalThis.BLBPassiveNewTabTargetsModule?.initialize({',
            "const blbPassiveNewTabTargets = globalThis.__BLB_PROFILE_MODULE_INIT__('passive-new-tab-targets', globalThis.BLBPassiveNewTabTargetsModule?.initialize.bind(globalThis.BLBPassiveNewTabTargetsModule), {"],
          ['globalThis.BLBKingsBibleCollector.initialize({',
            "globalThis.__BLB_PROFILE_MODULE_INIT__('kings-bible-collector', globalThis.BLBKingsBibleCollector.initialize.bind(globalThis.BLBKingsBibleCollector), {"],
          ['globalThis.BLBWebsterCollectorModule?.initialize({',
            "globalThis.__BLB_PROFILE_MODULE_INIT__('webster-collector', globalThis.BLBWebsterCollectorModule?.initialize.bind(globalThis.BLBWebsterCollectorModule), {"],
          ['globalThis.BLBSourcePageCollectorModule?.initialize({',
            "globalThis.__BLB_PROFILE_MODULE_INIT__('source-page-collector', globalThis.BLBSourcePageCollectorModule?.initialize.bind(globalThis.BLBSourcePageCollectorModule), {"],
          ['const blbMultiVerseHandoff = globalThis.BLBMultiVerseHandoffModule?.initialize({',
            "const blbMultiVerseHandoff = globalThis.__BLB_PROFILE_MODULE_INIT__('multiverse-handoff', globalThis.BLBMultiVerseHandoffModule?.initialize.bind(globalThis.BLBMultiVerseHandoffModule), {"],
          ['const blbStudyReferenceCapture = globalThis.BLBStudyReferenceCaptureModule?.initialize({',
            "const blbStudyReferenceCapture = globalThis.__BLB_PROFILE_MODULE_INIT__('study-reference-capture', globalThis.BLBStudyReferenceCaptureModule?.initialize.bind(globalThis.BLBStudyReferenceCaptureModule), {"],
          ['const blbPageSelectionButton = globalThis.BLBPageSelectionButtonModule.initialize({',
            "const blbPageSelectionButton = globalThis.__BLB_PROFILE_MODULE_INIT__('page-selection-button', globalThis.BLBPageSelectionButtonModule.initialize.bind(globalThis.BLBPageSelectionButtonModule), {"]
        ];
        for (const [before, after] of callSites) {
          if (source.split(before).length !== 2) {
            throw new Error('Expected exactly one content module initializer: ' + before);
          }
          source = source.replace(before, after);
        }
        fs.writeFileSync(contentPath, source);
      }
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
          "  let __blbStudyPhaseStartedAt = performance.now();\n  await loadSelectedTopic();\n  globalThis.__BLB_POPUP_STARTUP_PROFILE__.loadSelectedTopicMs = performance.now() - __blbStudyPhaseStartedAt;\n  __blbStudyPhaseStartedAt = performance.now();\n  await refreshStudyState();\n  globalThis.__BLB_POPUP_STARTUP_PROFILE__.refreshStudyStateMs = performance.now() - __blbStudyPhaseStartedAt;\n  __blbStudyPhaseStartedAt = performance.now();\n  await refreshStudyAutoStop();\n  globalThis.__BLB_POPUP_STARTUP_PROFILE__.refreshStudyAutoStopMs = performance.now() - __blbStudyPhaseStartedAt;\n  globalThis.__BLB_POPUP_STARTUP_PROFILE__.studyInitializationCompleteAt = performance.now();", 'study initialization');
        replaceOnce("  const response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyUiState'});",
          "  const __blbStudyStateMessageStartedAt = performance.now();\n  const response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyUiState'});\n  globalThis.__BLB_POPUP_STARTUP_PROFILE__.refreshStudyStateMessageMs = performance.now() - __blbStudyStateMessageStartedAt;", 'Study state message round trip');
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
          `async function getStudySessions() {
  const data = await chrome.storage.local.get({studySessions:[], studyTopics:[], currentStudySessionId:null});
  const cleaned = sanitizeStudySessions(data.studySessions);`,
          `async function getStudySessions() {
  const __blbStudyReadProfile = globalThis.__BLB_STUDY_UI_PROFILE__ || null;
  const __blbStudyStorageGetStartedAt = performance.now();
  const data = await chrome.storage.local.get({studySessions:[], studyTopics:[], currentStudySessionId:null});
  if (__blbStudyReadProfile) __blbStudyReadProfile.storageGetMs = performance.now() - __blbStudyStorageGetStartedAt;
  const __blbStudySanitizeStartedAt = performance.now();
  const cleaned = sanitizeStudySessions(data.studySessions);
  if (__blbStudyReadProfile) __blbStudyReadProfile.sanitizeMs = performance.now() - __blbStudySanitizeStartedAt;`,
          'Study storage retrieval and sanitization'
        );
        replaceBackgroundOnce(
          `async function getStudyUiState() {
  const data = await getStudySessions();`,
          `async function getStudyUiState() {
  const __blbStudyUiStartedAt = performance.now();
  const __blbStudyUiProfile = {};
  globalThis.__BLB_STUDY_UI_PROFILE__ = __blbStudyUiProfile;
  const __blbStudyStorageStartedAt = performance.now();
  const __blbStudyPauseProfileMode = globalThis.__BLB_STUDY_PAUSE_PROFILE_MODE__ || 'sequential';
  const __blbStudyPauseRequestStartedAt = performance.now();
  const __blbStudyPausePromise = __blbStudyPauseProfileMode === 'parallel'
    ? chrome.storage.local.get({studyPausedTopic:'', studyPauseReason:''}).then(value => {
        __blbStudyUiProfile.pauseStorageRequestMs = performance.now() - __blbStudyPauseRequestStartedAt;
        return value;
      })
    : null;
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
  const pauseData = __blbStudyPausePromise
    ? await __blbStudyPausePromise
    : await chrome.storage.local.get({studyPausedTopic:'', studyPauseReason:''});
  __blbStudyUiProfile.pauseStorageReadMs = performance.now() - __blbStudyPauseReadStartedAt;
  if (!__blbStudyPausePromise) {
    __blbStudyUiProfile.pauseStorageRequestMs = __blbStudyUiProfile.pauseStorageReadMs;
  }
  __blbStudyUiProfile.pauseProfileMode = __blbStudyPauseProfileMode;
  __blbStudyUiProfile.totalMs = performance.now() - __blbStudyUiStartedAt;
  __blbStudyUiProfile.topicCount = topics.length;
  globalThis.__BLB_STUDY_UI_PROFILE__ = __blbStudyUiProfile;`,
          'Study aggregation and pause-state read'
        );
        fs.writeFileSync(backgroundPath, background);
      }
      // Generate the compressed search sidecars from the authoritative source
      // datasets before launching the unpacked test extension.
      execFileSync(process.execPath, [
        path.resolve(__dirname, '../../scripts/generate-kjv-gzip-assets.cjs'),
        extensionPath
      ], { stdio: 'pipe' });
      if (profileFixtures) {
        const backgroundPath = path.join(extensionPath, 'background.js');
        let background = fs.readFileSync(backgroundPath, 'utf8');
        const onInstalledStart = 'chrome.runtime.onInstalled.addListener(async details => {';
        const onInstalledEnd = "  installPdfSelectionContextMenu().catch(() => {});\n});";
        if (!background.includes(onInstalledStart) || !background.includes(onInstalledEnd)) {
          throw new Error('Unable to instrument the extension onInstalled handler for profiling');
        }
        const importScriptsMatch = background.match(/^\uFEFF?\s*importScripts\(([^;]+)\);/);
        if (!importScriptsMatch) {
          throw new Error('Unable to locate the extension importScripts bundle for profiling');
        }
        const importScriptNames = [...importScriptsMatch[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
        if (!importScriptNames.length) {
          throw new Error('Unable to parse extension importScripts entries for profiling');
        }
        const individuallyTimedImports = `for (const __blbScript of ${JSON.stringify(importScriptNames)}) {\n  const __blbImportStartedAt = performance.now();\n  importScripts(__blbScript);\n  globalThis.__BLB_PROFILE_STARTUP__.phases.push({ phase: 'service-worker-importScript', script: __blbScript, durationMs: performance.now() - __blbImportStartedAt });\n}`;
        background = background.replace(importScriptsMatch[0], individuallyTimedImports);
        background = `globalThis.__BLB_PROFILE_STARTUP__ = { bootstrapAt: performance.now(), phases: [] };\n` + background;
        background = background.replace(onInstalledStart,
          "chrome.runtime.onInstalled.addListener(async details => {\n  const __blbInstallStartedAt = performance.now();\n  globalThis.__BLB_PROFILE_STARTUP__.installReason = details.reason;\n  globalThis.__BLB_PROFILE_STARTUP__.phases.push({ phase: 'service-worker-bootstrap-to-onInstalled', durationMs: __blbInstallStartedAt - globalThis.__BLB_PROFILE_STARTUP__.bootstrapAt });\n  try {");
        background = background.replace(
          '    const data = await chrome.storage.local.get({redirectEnabled:null, masterEnabled:null});',
          "    const __blbReadStartedAt = performance.now();\n    const data = await chrome.storage.local.get({redirectEnabled:null, masterEnabled:null});\n    globalThis.__BLB_PROFILE_STARTUP__.phases.push({ phase: 'onInstalled-storage-read', durationMs: performance.now() - __blbReadStartedAt });"
        );
        background = background.replace(
          '    if (Object.keys(defaults).length) await chrome.storage.local.set(defaults);',
          "    if (Object.keys(defaults).length) {\n      const __blbWriteStartedAt = performance.now();\n      await chrome.storage.local.set(defaults);\n      globalThis.__BLB_PROFILE_STARTUP__.phases.push({ phase: 'onInstalled-storage-default-write', durationMs: performance.now() - __blbWriteStartedAt, defaultKeys: Object.keys(defaults) });\n    }"
        );
        background = background.replace(onInstalledEnd,
          "  installPdfSelectionContextMenu().catch(() => {});\n  } finally {\n    globalThis.__BLB_PROFILE_STARTUP__.phases.push({ phase: 'onInstalled-handler-total', durationMs: performance.now() - __blbInstallStartedAt });\n  }\n});");
        fs.writeFileSync(backgroundPath, background);
      }
      profileFixture('extension-directory-copy', copyStartedAt);
      const manifestStartedAt = process.hrtime.bigint();
      const manifestPath = path.join(extensionPath, 'manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const optionalTestHostPermissions = process.env.BLB_OPTIONAL_TEST_HOST_PERMISSIONS === '1';
      manifest.host_permissions = [...new Set([
        ...(manifest.host_permissions || []),
        ...(optionalTestHostPermissions ? [] : testHosts)
      ])];
      if (optionalTestHostPermissions) {
        manifest.optional_host_permissions = [...new Set([
          ...(manifest.optional_host_permissions || []),
          ...testHosts
        ])];
      }
      if (optionalTestHostPermissions) {
        // The automated popup page is opened as an extension tab, unlike the
        // browser action popup (which overlays the active website tab). Supply
        // the website tab explicitly to popup state lookup in this disposable
        // fixture only, so the real popup controls execute with the correct
        // origin and request the actual optional host permission.
        const popupPath = path.join(extensionPath, 'popup.js');
        let popup = fs.readFileSync(popupPath, 'utf8');
        const activeTabLookup = '    chrome.tabs.query({active:true, currentWindow:true}),';
        const testAwareLookup = '    (globalThis.__BLB_TEST_ACTIVE_TAB__ ? Promise.resolve([globalThis.__BLB_TEST_ACTIVE_TAB__]) : chrome.tabs.query({active:true, currentWindow:true})),';
        if (popup.split(activeTabLookup).length !== 2) {
          throw new Error('Unable to add fresh-permission test active-tab binding');
        }
        popup = popup.replace(activeTabLookup, testAwareLookup);
        fs.writeFileSync(popupPath, popup);
      }
      // Test hosts receive permissions, not synthetic manifest content-script
      // matches. Production injects these sites through persisted runtime
      // registrations plus current-document recovery; adding every test host
      // to manifest.matches bypasses that entire lifecycle and masks first-load
      // and new-tab activation defects.
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
      profileFixture('manifest-test-host-preparation', manifestStartedAt, { hostCount: testHosts.length });
      await use(extensionPath);
    } finally {
      const cleanupStartedAt = process.hrtime.bigint();
      fs.rmSync(tempRoot, { recursive: true, force: true });
      profileFixture('extension-directory-cleanup', cleanupStartedAt);
    }
  }, { scope: 'worker' }],
  context: async ({ extensionPath }, use) => {
    const launchStartedAt = process.hrtime.bigint();
    console.log('BLB_CHROME_LAUNCH_BEGIN ' + JSON.stringify({ channel: browserChannel, headful: headfulExtensionTests, extensionPath }));
    const context = await chromium.launchPersistentContext('', {
      channel: browserChannel,
      headless: !headfulExtensionTests,
      // Playwright's default Chromium args disable extensions. Remove that
      // switch for branded Chrome before loading the unpacked test extension.
      ignoreDefaultArgs: browserChannel === 'chrome' ? ['--disable-extensions'] : [],
      args: [
        ...(headfulExtensionTests ? [] : ['--headless=new']),
        ...(browserChannel === 'chrome'
          ? ['--enable-unsafe-extension-debugging']
          : [
              `--disable-extensions-except=${extensionPath}`,
              `--load-extension=${extensionPath}`
            ]),
        '--no-first-run',
        '--no-default-browser-check'
      ]
    });
    if (browserChannel === 'chrome') {
      // Branded Chrome 137+ ignores --load-extension. Use the supported
      // Extensions.loadUnpacked CDP command over Playwright's debugging pipe.
      const browser = context.browser();
      if (!browser) throw new Error('Persistent Chrome context did not expose its browser CDP connection');
      const browserCdp = await browser.newBrowserCDPSession();
      try {
        const loaded = await browserCdp.send('Extensions.loadUnpacked', { path: extensionPath });
        console.log('BLB_CHROME_EXTENSION_LOADED ' + JSON.stringify({ id: loaded.id, extensionPath }));
        // CDP registration does not reliably start an MV3 worker in branded
        // Chrome until an extension page is opened. Create that page through
        // the browser target API (rather than page.goto, which Chrome blocks
        // for chrome-extension:// URLs in this automation context).
        const existingWorker = context.serviceWorkers()[0];
        let wakeTargetId = null;
        let worker = existingWorker;
        if (!worker) {
          const workerEvent = context.waitForEvent('serviceworker', { timeout: 20000 });
          const target = await browserCdp.send('Target.createTarget', {
            url: `chrome-extension://${loaded.id}/popup.html`
          });
          wakeTargetId = target.targetId;
          // Target.createTarget opens the extension popup as a background tab.
          // Activate it, then explicitly send a harmless extension message from
          // that page. Merely opening the popup does not guarantee its async
          // initialization has reached a runtime message before Chrome idles it.
          await browserCdp.send('Target.activateTarget', { targetId: wakeTargetId });
          console.log('BLB_CHROME_POPUP_TARGET_ACTIVATED ' + JSON.stringify({ targetId: wakeTargetId }));
          try {
            // The target created through the browser-level CDP session is not
            // guaranteed to appear in Playwright's BrowserContext.pages(). Attach
            // directly to that target using the non-flattened Target protocol.
            const attached = await browserCdp.send('Target.attachToTarget', {
              targetId: wakeTargetId,
              flatten: false
            });
            const sessionId = attached.sessionId;
            let nextCommandId = 1;
            const sendToPopup = async (method, params = {}) => {
              const id = nextCommandId++;
              const response = new Promise((resolve, reject) => {
                const onMessage = event => {
                  if (event.sessionId !== sessionId) return;
                  let payload;
                  try { payload = JSON.parse(event.message); } catch (_) { return; }
                  if (payload.id !== id) return;
                  browserCdp.off('Target.receivedMessageFromTarget', onMessage);
                  if (payload.error) reject(new Error(payload.error.message || method + ' failed'));
                  else resolve(payload.result || {});
                };
                browserCdp.on('Target.receivedMessageFromTarget', onMessage);
              });
              await browserCdp.send('Target.sendMessageToTarget', {
                sessionId,
                message: JSON.stringify({ id, method, params })
              });
              return response;
            };
            try {
              await sendToPopup('Page.enable');
              await sendToPopup('Runtime.enable');
              const loadDeadline = Date.now() + 15000;
              let pageState = null;
              while (!pageState && Date.now() < loadDeadline) {
                try {
                  const probe = await sendToPopup('Runtime.evaluate', {
                    expression: "({readyState:document.readyState,hasRuntime:typeof chrome !== 'undefined' && !!chrome.runtime && typeof chrome.runtime.sendMessage === 'function'})",
                    returnByValue: true
                  });
                  const value = probe.result?.value;
                  if (value?.readyState === 'complete' && value?.hasRuntime) pageState = value;
                  else if (probe.exceptionDetails) {
                    console.log('BLB_CHROME_POPUP_READINESS_EXCEPTION ' + JSON.stringify(probe.exceptionDetails));
                  }
                } catch (error) {
                  if (!/context|execution|cannot find/i.test(String(error))) throw error;
                }
                if (!pageState) await new Promise(resolve => setTimeout(resolve, 100));
              }
              if (!pageState) throw new Error('Chrome popup document/runtime did not become ready before worker wake');
              console.log('BLB_CHROME_POPUP_READY ' + JSON.stringify(pageState));
              const wake = await sendToPopup('Runtime.evaluate', {
                expression: "chrome.runtime.sendMessage({type:'blbSuiteGetStudyAutoStopMinutes'}).then(value => ({ok:true,value}), error => ({ok:false,error:String(error)}))",
                awaitPromise: true,
                returnByValue: true
              });
              console.log('BLB_CHROME_WORKER_WAKE_RESPONSE ' + JSON.stringify(wake));
              if (wake.exceptionDetails || wake.result?.value?.ok !== true) {
                throw new Error('Chrome popup runtime message did not resolve successfully');
              }
            } finally {
              await browserCdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
            }
            worker = await workerEvent;
          } catch (error) {
            const targets = await browserCdp.send('Target.getTargets');
            console.log('BLB_CHROME_TARGET_DIAGNOSTICS ' + JSON.stringify(
              targets.targetInfos.filter(item => item.url.includes(loaded.id))
            ));
            throw error;
          }
        }
        console.log('BLB_CHROME_WORKER_READY ' + JSON.stringify({
          workerUrl: worker.url(),
          serviceWorkers: context.serviceWorkers().map(item => item.url())
        }));
        if (wakeTargetId) {
          await browserCdp.send('Target.closeTarget', { targetId: wakeTargetId }).catch(() => {});
        }
      } finally {
        await browserCdp.detach();
      }
    }
    console.log('BLB_CHROME_LAUNCH_COMPLETE ' + JSON.stringify({ pages: context.pages().map(page => page.url()), serviceWorkers: context.serviceWorkers().map(worker => worker.url()) }));
    profileFixture('persistent-context-launch', launchStartedAt, {
      channel: browserChannel,
      headful: headfulExtensionTests,
      initialServiceWorkers: context.serviceWorkers().map(worker => worker.url())
    });

    // Chrome Stable on CI can launch without exposing the extension worker.
    // Keep diagnostics bounded and independent of privileged chrome:// pages.
    if (browserChannel === 'chrome' && headfulExtensionTests) {
      const browserEvents = [];
      context.on('serviceworker', worker => browserEvents.push({ type: 'serviceworker', url: worker.url() }));
      context.on('page', page => {
        page.on('pageerror', error => browserEvents.push({ type: 'pageerror', message: error.message }));
        page.on('console', message => {
          if (message.type() === 'error') browserEvents.push({ type: 'console-error', message: message.text() });
        });
      });
      await new Promise(resolve => setTimeout(resolve, 5000));
      console.log('BLB_CHROME_EXTENSION_DIAGNOSTICS ' + JSON.stringify({
        browserChannel,
        headfulExtensionTests,
        serviceWorkers: context.serviceWorkers().map(worker => worker.url()),
        pages: context.pages().map(page => page.url()),
        browserEvents
      }) + '\\n');
    }
    await use(context);
    const closeStartedAt = process.hrtime.bigint();
    await context.close();
    profileFixture('persistent-context-close', closeStartedAt);
  },
  extensionId: async ({ context }, use) => {
    const workerStartedAt = process.hrtime.bigint();
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
    profileFixture('service-worker-readiness', workerStartedAt, { fixture: 'extensionId' });
    await use(worker.url().split('/')[2]);
  },
  extensionWorker: async ({ context }, use) => {
    const workerStartedAt = process.hrtime.bigint();
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
    profileFixture('service-worker-readiness', workerStartedAt, { fixture: 'extensionWorker' });
    await use(worker);
  },
  extensionStorage: async ({ extensionWorker }, use) => {
    // Wait for the extension's onInstalled defaults before tests override storage.
    // Otherwise a late default write (masterEnabled: true) can race a test that
    // intentionally sets masterEnabled: false and make the result nondeterministic.
    const storageStartedAt = process.hrtime.bigint();
    const readiness = await extensionWorker.evaluate(async () => {
      const metrics = { attempts: 0, storageReadMs: 0, pollingSleepMs: 0, initialized: false };
      for (let attempt = 0; attempt < 100; attempt++) {
        const readStartedAt = performance.now();
        const { masterEnabled } = await chrome.storage.local.get({ masterEnabled: null });
        metrics.storageReadMs += performance.now() - readStartedAt;
        metrics.attempts++;
        if (masterEnabled !== null) {
          metrics.initialized = true;
          break;
        }
        const sleepStartedAt = performance.now();
        await new Promise(resolve => setTimeout(resolve, 25));
        metrics.pollingSleepMs += performance.now() - sleepStartedAt;
      }
      if (!metrics.initialized) {
        throw new Error('Extension settings were not initialized before browser tests started');
      }
      return { ...metrics, startup: globalThis.__BLB_PROFILE_STARTUP__ || null };
    });
    profileFixture('extension-storage-readiness-polling', storageStartedAt, {
      attempts: readiness.attempts,
      storageReadMs: readiness.storageReadMs,
      pollingSleepMs: readiness.pollingSleepMs
    });
    if (readiness.startup) {
      for (const phase of readiness.startup.phases) {
        profileFixture(phase.phase, storageStartedAt, {
          durationMs: phase.durationMs,
          installReason: readiness.startup.installReason,
          defaultKeys: phase.defaultKeys,
          script: phase.script
        });
      }
    }
    profileFixture('extension-storage-initialization', storageStartedAt, {
      attempts: readiness.attempts,
      storageReadMs: readiness.storageReadMs,
      pollingSleepMs: readiness.pollingSleepMs
    });
    await use({
      set: async (values) => extensionWorker.evaluate(async (data) => {
        await chrome.storage.local.set(data);
      }, values),
      clear: async () => extensionWorker.evaluate(async () => {
        await chrome.storage.local.clear();
      })
    });
  }
});

module.exports = { test, expect };
