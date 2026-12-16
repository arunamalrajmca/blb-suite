const { test, expect } = require('./fixtures');
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('compares current and pre-indexed book-alias initialization in fresh workers', async () => {
  test.skip(process.env.BLB_PROFILE_BACKGROUND_BOOK_ALIAS_AB !== '1',
    'book-alias startup A/B profiling runs only in its dedicated performance workflow');
  test.setTimeout(30 * 60 * 1000);

  const sampleCount = Number(process.env.BLB_BACKGROUND_BOOK_ALIAS_AB_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_BACKGROUND_BOOK_ALIAS_AB_OUTPUT ||
    path.join(__dirname, '../../test-results/background-book-alias-startup-ab.jsonl')
  );
  const sourceExtensionPath = path.resolve(
    process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension')
  );
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_BACKGROUND_BOOK_ALIAS_AB_SAMPLES must be an integer of at least 11');
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-background-book-alias-ab-'));
  const variants = {
    baseline: path.join(tempRoot, 'baseline-extension'),
    indexed: path.join(tempRoot, 'indexed-extension')
  };
  const aliasInitialization = 'bookData.forEach(book => { book.aliases = buildBookAliases(book); });';
  const instrument = (source, variant) => {
    if (!source.includes(aliasInitialization)) {
      throw new Error('Book alias initialization statement was not found for ' + variant);
    }
    let replacement;
    if (variant === 'baseline') {
      replacement = [
        'globalThis.__BLB_BOOK_ALIAS_INIT_STARTED_AT__ = performance.now();',
        aliasInitialization,
        'globalThis.__BLB_BOOK_ALIAS_INIT_FINISHED_AT__ = performance.now();'
      ].join('\n');
    } else {
      replacement = [
        'globalThis.__BLB_BOOK_ALIAS_INIT_STARTED_AT__ = performance.now();',
        'const __BLB_STARTUP_BOOK_ALIAS_INDEX__ = buildExtraBookAliasIndex();',
        'bookData.forEach(book => { book.aliases = buildBookAliases(book, __BLB_STARTUP_BOOK_ALIAS_INDEX__); });',
        'globalThis.__BLB_BOOK_ALIAS_INIT_FINISHED_AT__ = performance.now();'
      ].join('\n');
    }
    return 'globalThis.__BLB_BACKGROUND_SCRIPT_STARTED_AT__ = performance.now();\n' +
      source.replace(aliasInitialization, replacement) +
      '\nglobalThis.__BLB_BACKGROUND_SCRIPT_FINISHED_AT__ = performance.now();\n';
  };

  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  let expectedImportCount = 0;

  try {
    for (const variant of ['baseline', 'indexed']) {
      fs.cpSync(sourceExtensionPath, variants[variant], { recursive: true });
      const backgroundPath = path.join(variants[variant], 'background.js');
      const source = fs.readFileSync(backgroundPath, 'utf8');
      const importArrayMatch = source.match(/const BLB_BACKGROUND_STARTUP_IMPORTS\s*=\s*(\[[\s\S]*?\]);/);
      const importCount = importArrayMatch
        ? [...importArrayMatch[1].matchAll(/[\"']([^\"']+\.js)[\"']/g)].length
        : 0;
      if (!importCount || (expectedImportCount && importCount !== expectedImportCount)) {
        throw new Error('Background startup import list is missing or inconsistent between variants');
      }
      expectedImportCount = importCount;
      fs.writeFileSync(backgroundPath, instrument(source, variant));
      execFileSync(process.execPath, ['--check', backgroundPath], { stdio: 'pipe' });
    }

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, '');
    const samples = [];

    const runVariant = async (variant, repetition) => {
      const extensionDir = variants[variant];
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
        const result = await worker.evaluate(async repetitionNumber => {
          const deadline = performance.now() + 10000;
          while (
            (!Number.isFinite(globalThis.__BLB_BOOK_ALIAS_INIT_FINISHED_AT__) ||
             !Number.isFinite(globalThis.__BLB_BACKGROUND_SCRIPT_FINISHED_AT__)) &&
            performance.now() < deadline
          ) {
            await new Promise(resolve => setTimeout(resolve, 5));
          }
          const aliasStarted = globalThis.__BLB_BOOK_ALIAS_INIT_STARTED_AT__;
          const aliasFinished = globalThis.__BLB_BOOK_ALIAS_INIT_FINISHED_AT__;
          const scriptStarted = globalThis.__BLB_BACKGROUND_SCRIPT_STARTED_AT__;
          const scriptFinished = globalThis.__BLB_BACKGROUND_SCRIPT_FINISHED_AT__;
          if (![aliasStarted, aliasFinished, scriptStarted, scriptFinished].every(Number.isFinite)) {
            throw new Error('Fresh-worker book-alias startup timing markers were not initialized');
          }
          if (typeof buildBookAliases !== 'function' ||
              typeof buildExtraBookAliasIndex !== 'function' ||
              !Array.isArray(BOOKS) || BOOKS.length !== 66) {
            throw new Error('Book-alias startup prerequisites are unavailable');
          }
          const aliasSignature = JSON.stringify(BOOKS.map(book => ({
            number: book.bookNumber,
            name: book.name,
            aliases: book.aliases
          })));
          return {
            repetition: repetitionNumber,
            aliasInitializationMs: aliasFinished - aliasStarted,
            startupToScriptEndMs: scriptFinished - scriptStarted,
            bookCount: BOOKS.length,
            aliasCount: BOOKS.reduce((sum, book) => sum + (Array.isArray(book.aliases) ? book.aliases.length : 0), 0),
            aliasSignature,
            importCount: BLB_BACKGROUND_STARTUP_IMPORTS.length,
            requiredFunctionsAvailable: typeof classifySelectionForBlb === 'function' &&
              typeof resolveBibleReference === 'function',
            vocabularyDeferred: !(KJV_CORPUS_WORD_INDEX instanceof Set)
          };
        }, repetition);
        expect(result.bookCount).toBe(66);
        expect(result.importCount).toBe(expectedImportCount);
        expect(result.requiredFunctionsAvailable).toBe(true);
        expect(result.vocabularyDeferred).toBe(true);
        expect(result.aliasCount).toBeGreaterThan(0);
        expect(Number.isFinite(result.aliasInitializationMs)).toBe(true);
        expect(Number.isFinite(result.startupToScriptEndMs)).toBe(true);
        return result;
      } finally {
        await context.close();
      }
    };

    for (let repetition = 1; repetition <= sampleCount; repetition++) {
      const pair = {};
      const order = repetition % 2 === 0 ? ['baseline', 'indexed'] : ['indexed', 'baseline'];
      for (const variant of order) pair[variant] = await runVariant(variant, repetition);
      if (pair.baseline.aliasSignature !== pair.indexed.aliasSignature) {
        throw new Error('Book alias outputs differ between fresh-worker strategies at repetition ' + repetition);
      }
      const sample = {
        repetition,
        bookCount: pair.baseline.bookCount,
        aliasCount: pair.baseline.aliasCount,
        baselineAliasInitializationMs: pair.baseline.aliasInitializationMs,
        indexedAliasInitializationMs: pair.indexed.aliasInitializationMs,
        aliasInitializationDeltaMs: pair.indexed.aliasInitializationMs - pair.baseline.aliasInitializationMs,
        baselineStartupToScriptEndMs: pair.baseline.startupToScriptEndMs,
        indexedStartupToScriptEndMs: pair.indexed.startupToScriptEndMs,
        startupDeltaMs: pair.indexed.startupToScriptEndMs - pair.baseline.startupToScriptEndMs,
        outputsEquivalent: true,
        importCount: pair.baseline.importCount
      };
      samples.push(sample);
      fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
      console.log('BLB_BACKGROUND_BOOK_ALIAS_STARTUP_AB_SAMPLE ' + JSON.stringify(sample));
    }

    const report = {
      samples: samples.length,
      books: 66,
      aliases: samples[0].aliasCount,
      baselineAliasInitializationMedianMs: median(samples.map(row => row.baselineAliasInitializationMs)),
      indexedAliasInitializationMedianMs: median(samples.map(row => row.indexedAliasInitializationMs)),
      pairedAliasInitializationDeltaMedianMs: median(samples.map(row => row.aliasInitializationDeltaMs)),
      aliasInitializationImprovedPairs: samples.filter(row => row.aliasInitializationDeltaMs < 0).length,
      baselineStartupMedianMs: median(samples.map(row => row.baselineStartupToScriptEndMs)),
      indexedStartupMedianMs: median(samples.map(row => row.indexedStartupToScriptEndMs)),
      pairedStartupDeltaMedianMs: median(samples.map(row => row.startupDeltaMs)),
      startupImprovedPairs: samples.filter(row => row.startupDeltaMs < 0).length,
      outputsEquivalent: samples.every(row => row.outputsEquivalent)
    };
    console.log('BLB_BACKGROUND_BOOK_ALIAS_STARTUP_AB_SUMMARY ' + JSON.stringify(report));
    expect(samples).toHaveLength(sampleCount);
    expect(report.outputsEquivalent).toBe(true);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
