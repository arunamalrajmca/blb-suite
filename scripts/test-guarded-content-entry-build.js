'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {buildGuardedEntryExtension} = require('./build-guarded-content-entry-experiment');

test('builds a disposable unpacked extension wired to the real MV3 background lifecycle', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-guarded-entry-build-'));
  const output = path.join(root, 'unpacked');
  try {
    const result = buildGuardedEntryExtension(output);
    const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
    const worker = fs.readFileSync(path.join(output, 'background.js'), 'utf8');
    const guard = fs.readFileSync(path.join(output, 'guarded-content-entry.js'), 'utf8');
    const collectorSites = fs.readFileSync(path.join(output, 'source-page-collector-sites.js'), 'utf8');

    const content = fs.readFileSync(path.join(output, 'content.js'), 'utf8');
    const popup = fs.readFileSync(path.join(output, 'popup.js'), 'utf8');
    assert.match(content, /data-blb-test-double-click-handler-ready/);
    assert.match(popup, /data-blb-test-popup-toggle-marker-version/);
    assert.match(popup, /data-blb-test-page-button-toggle-complete/);
    assert.match(popup, /data-blb-test-double-click-toggle-complete/);

    assert.equal(manifest.background.service_worker, 'background.js');
    assert.equal(fs.existsSync(path.join(output, 'regex-patterns.js')), true);
    assert.match(collectorSites, /"biblestudytools\.com": \{ id:"biblestudytools", mainWorldClickGuard:true \}/);
    assert.match(collectorSites, /"youversion\.com": \{ id:"youversion", mainWorldClickGuard:true \}/);
    assert.ok(worker.includes("files = ['regex-patterns.js', 'guarded-content-entry.js']"));
    assert.ok(worker.includes("if (Array.isArray(files) && files.includes('content.js'))"));
    assert.ok(worker.includes("startsWith('blb-suite-runtime-')"));
    assert.ok(worker.includes("chrome.scripting.unregisterContentScripts({ids:staleIds})"));
    assert.ok(worker.includes('await reconcileRuntimeContentScriptRegistrations()'));
    assert.ok(worker.includes('guardedEntryOriginalContentScriptFilesForTab = contentScriptFilesForTab'));
    // Persistent registrations use the lightweight guard, but the resolver
    // used by current-tab activation remains untouched so a freshly enabled
    // page receives the feature bundle directly.
    assert.equal(worker.includes('contentScriptFilesForTab = function(tab, data)'), false);
    assert.ok(worker.includes('const files = guardedEntryOriginalContentScriptFilesForTab(liveTab, latestSettings)'));
    assert.ok(worker.includes("const injectionFiles = files.includes('content.js') ? primaryFiles : files"));
    assert.ok(worker.includes("files = ['regex-patterns.js', 'guarded-content-entry.js']"));
    assert.ok(worker.includes("const injectionFiles = files.filter(file => file !== 'regex-patterns.js')"));
    assert.ok(worker.includes("const [policyProbe] = await chrome.scripting.executeScript"));
    assert.ok(worker.includes("const fallbackFiles = policyProbe?.result"));
    assert.ok(worker.includes("if (fallbackFiles.length)"));
    assert.ok(worker.includes("chrome.scripting.executeScript({target, files:[...injectionFiles, 'guarded-entry-isolated-ready.js', 'guarded-entry-timing-reporter.js'], world:'ISOLATED'})"));
    assert.ok(worker.includes('chrome.runtime.onMessage.addListener'));
    assert.ok(worker.includes("files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js', 'guarded-entry-main-ready.js']"));
    const isolatedReadyMarker = fs.readFileSync(path.join(output, 'guarded-entry-isolated-ready.js'), 'utf8');
    const mainReadyMarker = fs.readFileSync(path.join(output, 'guarded-entry-main-ready.js'), 'utf8');
    assert.match(isolatedReadyMarker, /__blbSuiteContentScriptLoadedV2/);
    assert.match(isolatedReadyMarker, /blbGuardedIsolatedReadyMs/);
    assert.match(mainReadyMarker, /__blbSourcePassageClickGuardInstalled/);
    assert.match(mainReadyMarker, /blbGuardedMainReadyMs/);
    assert.ok(worker.includes('preInjectionUrlProbe'));
    assert.ok(worker.includes('latestSettings.masterEnabled === false'));
    assert.ok(worker.includes('const optionalRedirectFiles = injectionFiles.filter(file =>'));
    assert.ok(worker.includes('const primaryFiles = injectionFiles.filter(file => !optionalRedirectFiles.includes(file)'));
    assert.ok(worker.includes('optionalRedirectInjectionError'));
    assert.ok(worker.includes('Forced optional redirect injection failure fixture'));
    assert.ok(worker.includes('documentIds:[sender.documentId]'));
    assert.ok(worker.includes('guardedEntryTestMainWorldFailure'));
    assert.ok(worker.includes('Forced MAIN-world injection failure fixture'));
    assert.ok(worker.includes('mainWorldInjectionError:timing.mainWorldInjectionError || null'));
    assert.ok(worker.includes('isSensitiveSiteUrl(sender.url)'));
    assert.ok(worker.includes('chrome.runtime.onInstalled.addListener'));
    assert.match(guard, /blbSuiteGuardedContentEntryRequestV1/);
    assert.match(guard, /blbGuardedBridgeRoundTripMs/);
    assert.match(guard, /document\.elementFromPoint\(snapshot\.clientX, snapshot\.clientY\)/,
      'the current guard re-resolves a replaced social-comment target before replay');
    assert.doesNotMatch(guard, /if \(!snapshot\.target\?\.isConnected\) continue;/,
      'the current guard must not discard a gesture solely because its original node detached');
    assert.match(worker, /timing\.settingsMs/);
    assert.match(worker, /timing\.eligibilityMs/);
    assert.match(worker, /timing\.isolatedInjectionMs/);
    assert.match(worker, /timing\.mainInjectionMs/);
    const benchmark = fs.readFileSync(path.join(output, 'guarded-entry-benchmark.js'), 'utf8');
    const reporter = fs.readFileSync(path.join(output, 'guarded-entry-timing-reporter.js'), 'utf8');
    assert.equal(fs.existsSync(path.join(output, 'guarded-entry-benchmark.html')), true);
    assert.match(benchmark, /chrome\.tabs\.query/);
    assert.match(benchmark, /chrome\.tabs\.reload/);
    assert.match(benchmark, /blbSuiteGuardedTimingReportV1/);
    assert.match(benchmark, /text\/csv/);
    assert.match(benchmark, /guardToResponseMs/);
    assert.match(benchmark, /isolatedInjectionMs/);
    assert.match(reporter, /blbGuardedMainReadyMs/);
    assert.match(reporter, /blbSuiteGuardedTimingReportV1/);
    assert.match(reporter, /__blbGuardedFileTimingsV1/);
    assert.match(benchmark, /fileTimings/);
    assert.match(fs.readFileSync(path.join(output, 'content.js'), 'utf8'), /__blbGuardedFileTimingStartV1/);
    assert.match(fs.readFileSync(path.join(output, 'kjv-corpus-word-index.js'), 'utf8'), /__blbGuardedFileTimingsV1/);
    assert.equal(result.output, output);
    assert.ok(result.workerBytes > 0);
  } finally {
    fs.rmSync(root, {recursive:true, force:true});
  }
});

test('refuses to write the experiment over the production extension directory', () => {
  assert.throws(() => buildGuardedEntryExtension(path.resolve(__dirname, '../extension')),
    /outside the production extension directory/);
});


test('current-tab guard ablation recreates the pre-fix resolver while preserving the corrected default', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-guarded-entry-current-tab-ablation-'));
  const output = path.join(root, 'legacy-current-tab-guard');
  try {
    buildGuardedEntryExtension(output, {guardCurrentTabActivation:true});
    const worker = fs.readFileSync(path.join(output, 'background.js'), 'utf8');
    const guard = fs.readFileSync(path.join(output, 'guarded-content-entry.js'), 'utf8');
    assert.match(guard, /if \(!snapshot\.target\?\.isConnected\) continue;/,
      'historical ablation must retain the old detached-target discard behavior');
    assert.match(worker, /contentScriptFilesForTab = function\(tab, data\)/);
    assert.match(worker, /return \['regex-patterns\.js', 'guarded-content-entry\.js'\]/);
    assert.match(worker,
      /if \(!files\.length \|\| !isHttpPageUrl\(tab\?\.url\) \|\|\s*normalizeSiteHostname\(hostnameFromTabUrl\(tab\.url\)\) === BLB_HOSTNAME\) return files;/,
      'historical resolver preserves non-HTTP and BLB exclusions');
    const registrationStart = worker.indexOf('async function registerRuntimeContentScriptForPattern');
    assert.ok(registrationStart >= 0, 'historical runtime registration function exists');
    assert.ok(worker.slice(registrationStart, registrationStart + 500)
      .includes("files = ['regex-patterns.js', 'guarded-content-entry.js'];"),
      'historical registration wrapper replaces all runtime registrations unconditionally');
    assert.doesNotMatch(worker, /if \(Array\.isArray\(files\) && files\.includes\('content\.js'\)\)/,
      'historical registration wrapper replaced every runtime registration unconditionally');
    assert.ok(worker.includes("files = ['regex-patterns.js', 'guarded-content-entry.js'];"));
    assert.ok(worker.includes('guardedEntryOriginalContentScriptFilesForTab(liveTab, latestSettings)'),
      'the bridge must retain the original full feature resolver');
  } finally {
    fs.rmSync(root, {recursive:true, force:true});
  }
});

test('MAIN-world policy ablation restores a coherent legacy file order and guard', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-guarded-entry-main-world-ablation-'));
  const output = path.join(root, 'unpacked');
  try {
    buildGuardedEntryExtension(output, {revertMainWorldPolicyBundle:true});
    const background = fs.readFileSync(path.join(output, 'background.js'), 'utf8');
    const redirect = fs.readFileSync(path.join(output, 'redirect-christianity-main-world.js'), 'utf8');
    assert.ok(background.includes("const mainWorldFiles = ['redirect-christianity-main-world.js'];"));
    assert.ok(background.includes("files:['redirect-christianity-main-world.js', 'guarded-entry-main-ready.js'],"));
    assert.equal(background.includes('sensitive-site-url-main-world.js'), false);
    assert.equal(redirect.includes('__blbIsSensitiveSiteUrlMainWorldV1'), false);
    assert.equal(fs.existsSync(path.join(output, 'sensitive-site-url-main-world.js')), false);
  } finally {
    fs.rmSync(root, {recursive:true, force:true});
  }
});
