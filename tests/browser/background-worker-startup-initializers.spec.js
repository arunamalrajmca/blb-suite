const { test, expect } = require('./fixtures');
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('profile background startup listener registrations and synchronous initializers', async () => {
  test.skip(process.env.BLB_PROFILE_BACKGROUND_STARTUP_INITIALIZERS !== '1',
    'background startup initializer profiling runs only in its dedicated workflow');
  test.setTimeout(20 * 60 * 1000);

  const sampleCount = Number(process.env.BLB_BACKGROUND_STARTUP_INITIALIZER_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_BACKGROUND_STARTUP_INITIALIZER_OUTPUT ||
    path.join(__dirname, '../../test-results/background-startup-initializers.jsonl')
  );
  const sourceExtensionPath = path.resolve(
    process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension')
  );
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_BACKGROUND_STARTUP_INITIALIZER_SAMPLES must be an integer of at least 11');
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-background-startup-initializers-'));
  const extensionDir = path.join(tempRoot, 'instrumented-extension');
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  try {
    fs.cpSync(sourceExtensionPath, extensionDir, { recursive: true });
    const backgroundPath = path.join(extensionDir, 'background.js');
    let source = fs.readFileSync(backgroundPath, 'utf8');
    const importArrayMatch = source.match(/const BLB_BACKGROUND_STARTUP_IMPORTS\s*=\s*(\[[\s\S]*?\]);/);
    const expectedImportCount = importArrayMatch
      ? [...importArrayMatch[1].matchAll(/[\"']([^\"']+\.js)[\"']/g)].length
      : 0;
    if (!expectedImportCount) throw new Error('Unable to determine the background startup import count');
    const importLoop = /for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/;
    const importMatch = source.match(importLoop);
    if (!importMatch) throw new Error('Unable to locate background startup import loop');

    const profiledImportLoop = importMatch[0].replace(
      '    importScripts(scriptFile);',
      '    const __BLB_IMPORT_STARTED_AT__ = performance.now();\n' +
      '    importScripts(scriptFile);\n' +
      '    __BLB_STARTUP_IMPORT_TIMINGS.push({script:scriptFile, durationMs:performance.now() - __BLB_IMPORT_STARTED_AT__});'
    );
    if (profiledImportLoop === importMatch[0]) {
      throw new Error('Unable to instrument individual background startup imports');
    }

    source = "self.addEventListener('error', event => { globalThis.__BLB_STARTUP_SCRIPT_ERROR__ = {message:String(event.message || ''), filename:String(event.filename || ''), line:event.lineno || 0}; });\n" + 'globalThis.__BLB_STARTUP_INITIALIZERS_STARTED_AT__ = performance.now();\n' + 'const __BLB_STARTUP_IMPORT_TIMINGS = [];\n' + source;
    const helpers = [
      'const __BLB_STARTUP_INITIALIZER_TIMINGS = [];',
      'const __BLB_STARTUP_LISTENER_TIMINGS = [];',
      'function __BLB_PROFILE_TIME_STARTUP_CALL(name, invoke) {',
      '  const startedAt = performance.now();',
      '  const result = invoke();',
      '  __BLB_STARTUP_INITIALIZER_TIMINGS.push({name, durationMs:performance.now() - startedAt});',
      '  return result;',
      '}',
      'function __BLB_PROFILE_ADD_LISTENER(label, event, listener) {',
      "  const optional = label.includes('?.') || label.endsWith('?');",
      "  if (optional && (!event || typeof event.addListener !== 'function')) return;",
      '  const startedAt = performance.now();',
      '  event.addListener(listener);',
      "  __BLB_STARTUP_LISTENER_TIMINGS.push({event:label.replace(/\\\\?$/, ''), durationMs:performance.now() - startedAt});",
      '}'
    ].join('\n');
    source = source.replace(importLoop, profiledImportLoop +
      '\nglobalThis.__BLB_STARTUP_IMPORTS_FINISHED_AT__ = performance.now();\n' +
      'globalThis.__BLB_STARTUP_IMPORT_SNAPSHOT__ = __BLB_STARTUP_IMPORT_TIMINGS.slice();\n' + helpers);

    const listenerPattern = /(chrome(?:\?\.|\.)[A-Za-z_$][\w$]*(?:(?:\?\.|\.)[A-Za-z_$][\w$]*)*\??)\.addListener\s*\(/g;
    let listenerCallCount = 0;
    source = source.replace(listenerPattern, (match, capturedPath) => {
      listenerCallCount++;
      const eventPath = capturedPath.endsWith('?') ? capturedPath.slice(0, -1) : capturedPath;
      return '__BLB_PROFILE_ADD_LISTENER(' + JSON.stringify(capturedPath) + ', ' + eventPath + ', ';
    });
    if (listenerCallCount < 15) {
      throw new Error('Expected at least 15 Chrome event listener registrations, found ' + listenerCallCount);
    }

    const aliasInitialization = 'bookData.forEach(book => { book.aliases = buildBookAliases(book); });';
    if (!source.includes(aliasInitialization)) throw new Error('Book alias initialization statement was not found');
    source = source.replace(aliasInitialization,
      "__BLB_PROFILE_TIME_STARTUP_CALL('book-alias-initialization', () => { " + aliasInitialization + " });");

    const serviceInitializer = source.match(/const studySessionService = (BLBStudySessionServiceModule\.createStudySessionService\(\{[\s\S]*?\n\}\));/);
    if (!serviceInitializer) throw new Error('Study service initializer was not found');
    source = source.replace(serviceInitializer[0],
      "const studySessionService = __BLB_PROFILE_TIME_STARTUP_CALL('study-session-service', () => " +
      serviceInitializer[1] + ');');

    const factoryCalls = [
      ['multiverse-reference-helpers', 'BLBMultiVerseReferenceHelpers.createMultiVerseReferenceHelpers({ canonicalStoredRef, bookData })']
    ];
    for (const [name, call] of factoryCalls) {
      if (!source.includes(call)) throw new Error('Helper factory initializer was not found: ' + name);
      source = source.replace(call,
        '__BLB_PROFILE_TIME_STARTUP_CALL(' + JSON.stringify(name) + ', () => ' + call + ')');
    }

    for (const name of [
      'recoverPendingSiteFeatureTogglesAfterWorkerStart',
      'schedulePendingSiteFeatureToggleCleanup',
      'installWebSelectionContextMenu',
      'installPdfSelectionContextMenu',
      'scheduleStudyAutoStopAlarmEnsure'
    ]) {
      const call = name + '()';
      const index = source.lastIndexOf(call);
      if (index < 0) throw new Error('Unable to locate startup call: ' + call);
      const wrapped = "__BLB_PROFILE_TIME_STARTUP_CALL(" + JSON.stringify(name) + ", () => " + call + ')';
      source = source.slice(0, index) + wrapped + source.slice(index + call.length);
    }

    source += [
      'globalThis.__BLB_STARTUP_IMPORT_SNAPSHOT__ = __BLB_STARTUP_IMPORT_TIMINGS.slice();',
      'globalThis.__BLB_STARTUP_INITIALIZER_SNAPSHOT__ = __BLB_STARTUP_INITIALIZER_TIMINGS.slice();',
      'globalThis.__BLB_STARTUP_LISTENER_SNAPSHOT__ = __BLB_STARTUP_LISTENER_TIMINGS.slice();',
      'globalThis.__BLB_STARTUP_SCRIPT_FINISHED_AT__ = performance.now();',
      ''
    ].join('\n');
    fs.writeFileSync(backgroundPath, source);
    execFileSync(process.execPath, ['--check', backgroundPath], { stdio: 'pipe' });

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, '');
    const samples = [];

    for (let repetition = 1; repetition <= sampleCount; repetition++) {
      const context = await chromium.launchPersistentContext('', {
        channel: 'chromium',
        headless: true,
        args: [
          '--headless=new',
          '--disable-extensions-except=' + extensionDir,
          '--load-extension=' + extensionDir,
          '--no-first-run',
          '--no-default-browser-check'
        ]
      });
      try {
        let [worker] = context.serviceWorkers();
        if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
        const sample = await worker.evaluate(async repetitionNumber => {
          const deadline = performance.now() + 10000;
          while (
            (!Number.isFinite(globalThis.__BLB_STARTUP_SCRIPT_FINISHED_AT__) ||
             !Array.isArray(globalThis.__BLB_STARTUP_IMPORT_SNAPSHOT__) ||
             !Array.isArray(globalThis.__BLB_STARTUP_INITIALIZER_SNAPSHOT__) ||
             !Array.isArray(globalThis.__BLB_STARTUP_LISTENER_SNAPSHOT__)) &&
            performance.now() < deadline
          ) {
            await new Promise(resolve => setTimeout(resolve, 5));
          }
          const startedAt = globalThis.__BLB_STARTUP_INITIALIZERS_STARTED_AT__;
          const importsFinishedAt = globalThis.__BLB_STARTUP_IMPORTS_FINISHED_AT__;
          const scriptFinishedAt = globalThis.__BLB_STARTUP_SCRIPT_FINISHED_AT__;
          if (![startedAt, importsFinishedAt, scriptFinishedAt].every(Number.isFinite)) {
            throw new Error('Background startup initializer timing markers were not initialized');
          }
          return {
            repetition: repetitionNumber,
            importsMs: importsFinishedAt - startedAt,
            postImportTopLevelMs: scriptFinishedAt - importsFinishedAt,
            totalTopLevelMs: scriptFinishedAt - startedAt,
            importTimings: globalThis.__BLB_STARTUP_IMPORT_SNAPSHOT__,
            initializerTimings: globalThis.__BLB_STARTUP_INITIALIZER_SNAPSHOT__,
            listenerTimings: globalThis.__BLB_STARTUP_LISTENER_SNAPSHOT__,
            requiredFunctionsAvailable:
              typeof classifySelectionForBlb === 'function' &&
              typeof resolveBibleReference === 'function' &&
              typeof globalThis.BLBStudySessionServiceModule?.createStudySessionService === 'function' &&
              Array.isArray(BOOKS),
            vocabularyDeferred: !(KJV_CORPUS_WORD_INDEX instanceof Set)
          };
        }, repetition);

        expect(sample.missingMarkers).not.toBe(true);
        expect(sample.requiredFunctionsAvailable).toBe(true);
        expect(sample.vocabularyDeferred).toBe(true);
        expect(sample.listenerTimings.length).toBeGreaterThanOrEqual(15);
        expect(sample.importTimings).toHaveLength(expectedImportCount);
        expect(sample.importTimings.some(item => item.script === 'study-session-normalization.js')).toBe(true);
        expect(sample.importTimings.some(item => item.script === 'study-session-service.js')).toBe(true);
        expect(sample.importTimings.every(item =>
          typeof item.script === 'string' && Number.isFinite(item.durationMs) && item.durationMs >= 0)).toBe(true);
        expect(sample.initializerTimings.length).toBeGreaterThanOrEqual(5);
        for (const name of ['study-session-service', 'multiverse-reference-helpers']) {
          const timings = sample.initializerTimings.filter(item => item.name === name);
          expect(timings).toHaveLength(1);
          expect(Number.isFinite(timings[0].durationMs)).toBe(true);
          expect(timings[0].durationMs).toBeGreaterThanOrEqual(0);
        }
        for (const key of ['importsMs', 'postImportTopLevelMs', 'totalTopLevelMs']) {
          expect(Number.isFinite(sample[key])).toBe(true);
          expect(sample[key]).toBeGreaterThanOrEqual(0);
        }
        samples.push(sample);
        fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
        console.log('BLB_BACKGROUND_STARTUP_INITIALIZER_SAMPLE ' + JSON.stringify(sample));
      } finally {
        await context.close();
      }
    }

    const initializerNames = [...new Set(samples.flatMap(sample => sample.initializerTimings.map(item => item.name)))];
    const importNames = [...new Set(samples.flatMap(sample => sample.importTimings.map(item => item.script)))];
    const listenerNames = [...new Set(samples.flatMap(sample => sample.listenerTimings.map(item => item.event)))];
    const report = {
      samples: samples.length,
      medianImportsMs: median(samples.map(sample => sample.importsMs)),
      importSummaries: importNames.map(script => ({
        script,
        medianMs: median(samples.flatMap(sample =>
          sample.importTimings.filter(item => item.script === script).map(item => item.durationMs)))
      })),
      medianPostImportTopLevelMs: median(samples.map(sample => sample.postImportTopLevelMs)),
      medianTotalTopLevelMs: median(samples.map(sample => sample.totalTopLevelMs)),
      medianMeasuredListenerRegistrationMs: median(samples.map(sample =>
        sample.listenerTimings.reduce((sum, item) => sum + item.durationMs, 0))),
      initializerSummaries: initializerNames.map(name => ({
        name,
        medianMs: median(samples.flatMap(sample =>
          sample.initializerTimings.filter(item => item.name === name).map(item => item.durationMs)))
      })),
      listenerSummaries: listenerNames.map(event => ({
        event,
        medianMs: median(samples.flatMap(sample =>
          sample.listenerTimings.filter(item => item.event === event).map(item => item.durationMs)))
      }))
    };
    console.log('BLB_BACKGROUND_STARTUP_INITIALIZER_SUMMARY ' + JSON.stringify(report));
    expect(samples).toHaveLength(sampleCount);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
