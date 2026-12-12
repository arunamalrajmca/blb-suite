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
    const importLoop = /for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/;
    const importMatch = source.match(importLoop);
    if (!importMatch) throw new Error('Unable to locate background startup import loop');

    source = "self.addEventListener('error', event => { globalThis.__BLB_STARTUP_SCRIPT_ERROR__ = {message:String(event.message || ''), filename:String(event.filename || ''), line:event.lineno || 0}; });\n" + 'globalThis.__BLB_STARTUP_INITIALIZERS_STARTED_AT__ = performance.now();\n' + source;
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
      "  __BLB_STARTUP_LISTENER_TIMINGS.push({event:label.replace(/\\?$/, ''), durationMs:performance.now() - startedAt});",
      '}'
    ].join('\n');
    source = source.replace(importLoop, importMatch[0] +
      '\nglobalThis.__BLB_STARTUP_IMPORTS_FINISHED_AT__ = performance.now();\n' + helpers);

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

    const normalizationCall = 'BLBStudySessionNormalization.createStudySessionNormalizationHelpers({ canonicalStoredRef })';
    if (!source.includes(normalizationCall)) throw new Error('Study normalization initializer was not found');
    source = source.replace(normalizationCall,
      "__BLB_PROFILE_TIME_STARTUP_CALL('study-session-normalization-helpers', () => " + normalizationCall + ')');

    for (const name of [
      'recoverPendingSiteFeatureTogglesAfterWorkerStart',
      'schedulePendingSiteFeatureToggleCleanup',
      'installWebSelectionContextMenu',
      'installPdfSelectionContextMenu',
      'scheduleStudyAutoStopAlarmRefresh'
    ]) {
      const call = name + '()';
      const index = source.lastIndexOf(call);
      if (index < 0) throw new Error('Unable to locate startup call: ' + call);
      const wrapped = "__BLB_PROFILE_TIME_STARTUP_CALL(" + JSON.stringify(name) + ", () => " + call + ')';
      source = source.slice(0, index) + wrapped + source.slice(index + call.length);
    }

    source += [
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
          const median = values => {
            const sorted = [...values].sort((a, b) => a - b);
            return sorted[Math.floor(sorted.length / 2)];
          };
          if (typeof buildBookAliases !== 'function' || typeof buildExtraBookAliasIndex !== 'function' ||
              !Array.isArray(BOOKS) || BOOKS.length !== 66) {
            throw new Error('Book-alias profiling prerequisites are unavailable');
          }
          const aliasBooks = BOOKS.map(book => ({
            bookNumber: book.bookNumber, urlKey: book.urlKey, name: book.name
          }));
          const baselineTimings = [];
          const indexedTimings = [];
          let expectedAliases = null;
          let baselineAliasCount = 0;
          let indexedAliasCount = 0;
          const measureBaseline = () => {
            const started = performance.now();
            const aliases = aliasBooks.map(book => buildBookAliases(book));
            return {durationMs: performance.now() - started, aliases};
          };
          const measureIndexed = () => {
            const started = performance.now();
            const aliasesByTarget = buildExtraBookAliasIndex();
            const aliases = aliasBooks.map(book => buildBookAliases(book, aliasesByTarget));
            return {durationMs: performance.now() - started, aliases};
          };
          for (let round = 0; round < 9; round++) {
            const runBaseline = () => {
              const measured = measureBaseline();
              if (expectedAliases === null) expectedAliases = measured.aliases;
              else if (JSON.stringify(measured.aliases) !== JSON.stringify(expectedAliases)) {
                throw new Error('Baseline book-alias output changed between repetitions');
              }
              baselineAliasCount = measured.aliases.reduce((sum, aliases) => sum + aliases.length, 0);
              baselineTimings.push(measured.durationMs);
            };
            const runIndexed = () => {
              const measured = measureIndexed();
              if (JSON.stringify(measured.aliases) !== JSON.stringify(expectedAliases)) {
                throw new Error('Indexed book-alias output differs from baseline');
              }
              indexedAliasCount = measured.aliases.reduce((sum, aliases) => sum + aliases.length, 0);
              indexedTimings.push(measured.durationMs);
            };
            if ((round + repetitionNumber) % 2 === 0) {
              runBaseline(); runIndexed();
            } else {
              runIndexed(); runBaseline();
            }
          }
          const bookAliasProfile = {
            books: aliasBooks.length,
            aliases: baselineAliasCount,
            repetitionsPerStrategy: baselineTimings.length,
            baselineMedianMs: median(baselineTimings),
            indexedMedianMs: median(indexedTimings),
            medianDeltaMs: median(indexedTimings) - median(baselineTimings),
            indexedImprovedRounds: indexedTimings.filter((value, index) => value < baselineTimings[index]).length,
            outputEquivalent: baselineAliasCount === indexedAliasCount
          };
          return {
            repetition: repetitionNumber,
            importsMs: importsFinishedAt - startedAt,
            postImportTopLevelMs: scriptFinishedAt - importsFinishedAt,
            totalTopLevelMs: scriptFinishedAt - startedAt,
            initializerTimings: globalThis.__BLB_STARTUP_INITIALIZER_SNAPSHOT__,
            listenerTimings: globalThis.__BLB_STARTUP_LISTENER_SNAPSHOT__,
            bookAliasProfile,
            requiredFunctionsAvailable:
              typeof classifySelectionForBlb === 'function' &&
              typeof resolveBibleReference === 'function' &&
              Array.isArray(BOOKS),
            vocabularyDeferred: !(KJV_CORPUS_WORD_INDEX instanceof Set)
          };
        }, repetition);

        expect(sample.missingMarkers).not.toBe(true);
        expect(sample.requiredFunctionsAvailable).toBe(true);
        expect(sample.vocabularyDeferred).toBe(true);
        expect(sample.listenerTimings.length).toBeGreaterThanOrEqual(15);
        expect(sample.initializerTimings.length).toBeGreaterThanOrEqual(5);
        expect(sample.bookAliasProfile.books).toBe(66);
        expect(sample.bookAliasProfile.outputEquivalent).toBe(true);
        expect(sample.bookAliasProfile.repetitionsPerStrategy).toBe(9);
        expect(Number.isFinite(sample.bookAliasProfile.baselineMedianMs)).toBe(true);
        expect(Number.isFinite(sample.bookAliasProfile.indexedMedianMs)).toBe(true);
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
    const listenerNames = [...new Set(samples.flatMap(sample => sample.listenerTimings.map(item => item.event)))];
    const report = {
      samples: samples.length,
      medianImportsMs: median(samples.map(sample => sample.importsMs)),
      medianPostImportTopLevelMs: median(samples.map(sample => sample.postImportTopLevelMs)),
      medianTotalTopLevelMs: median(samples.map(sample => sample.totalTopLevelMs)),
      bookAliasProfile: {
        books: 66,
        aliases: samples[0].bookAliasProfile.aliases,
        repetitionsPerFreshWorker: 9,
        baselineMedianMs: median(samples.map(sample => sample.bookAliasProfile.baselineMedianMs)),
        indexedMedianMs: median(samples.map(sample => sample.bookAliasProfile.indexedMedianMs)),
        medianDeltaMs: median(samples.map(sample => sample.bookAliasProfile.medianDeltaMs)),
        indexedImprovedWorkers: samples.filter(sample =>
          sample.bookAliasProfile.indexedMedianMs < sample.bookAliasProfile.baselineMedianMs).length,
        outputsEquivalent: samples.every(sample => sample.bookAliasProfile.outputEquivalent)
      },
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
