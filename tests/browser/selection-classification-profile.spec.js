const { test, expect } = require('./fixtures');
const fs = require('node:fs');

const PROFILE_SELECTION =
  'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';

test('profiles cold and warm paragraph classification subphases', async ({ extensionWorker }) => {
  test.setTimeout(90000);
  const profile = await extensionWorker.evaluate(async selectionText => {
    const targetNames = [
      'ensureKjvVerseEntriesLoaded',
      'ensureKjvWordVerseIndexLoaded',
      'ensureKjvVerseCorpusLoaded',
      'ensureKjvPhraseIndexLoaded',
      'fetchPackagedGzipJson',
      'extractBibleRefsFromSelectedTextUncached',
      'findKjvVerseRangeForSelection',
      'getKjvVerseTextForSelectionRef',
      'removeKjvVerseTextFromSelection',
      'removeQuotedTextFromSelection',
      'extractKjvPassageSearchQuery',
      'getKjvResidualPhraseIndex',
      'residualPhraseDefinitelyAbsent',
      'isGeneratedKjvPhraseCandidate',
      'isKjvScannerCandidate',
      'findExactKjvPhraseInLoadedCorpus',
      'longestCommonKjvPassage',
      'normalizeKjvPassageWords'
    ];

    const originals = new Map();
    let metrics = {};
    const resetMetrics = () => {
      metrics = Object.fromEntries(targetNames.map(name => [name, {
        calls: 0,
        totalMs: 0,
        maxMs: 0,
        byAsset: {}
      }]));
    };
    const record = (name, started, args) => {
      const item = metrics[name];
      if (!item) return;
      const elapsed = performance.now() - started;
      item.calls++;
      item.totalMs += elapsed;
      item.maxMs = Math.max(item.maxMs, elapsed);
      if (name === 'fetchPackagedGzipJson') {
        const asset = String(args?.[0] || 'unknown');
        const current = item.byAsset[asset] || {calls: 0, totalMs: 0, maxMs: 0};
        current.calls++;
        current.totalMs += elapsed;
        current.maxMs = Math.max(current.maxMs, elapsed);
        item.byAsset[asset] = current;
      }
    };

    for (const name of targetNames) {
      const original = globalThis[name];
      if (typeof original !== 'function') continue;
      originals.set(name, original);
      globalThis[name] = function (...args) {
        const started = performance.now();
        let result;
        try {
          result = original.apply(this, args);
        } catch (error) {
          record(name, started, args);
          throw error;
        }
        if (result && typeof result.then === 'function') {
          return result.finally(() => record(name, started, args));
        }
        record(name, started, args);
        return result;
      };
    }

    const snapshotCorpusState = () => ({
      verseEntriesLoaded: Array.isArray(globalThis.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!globalThis.KJV_CORPUS_WORD_VERSE_INDEX,
      phraseIndexLoaded: !!globalThis.KJV_CORPUS_PHRASE_INDEX
    });
    const runOnce = async () => {
      resetMetrics();
      const started = performance.now();
      const result = await classifySelectionForBlb(selectionText);
      return {
        durationMs: Number((performance.now() - started).toFixed(3)),
        result: {
          valid: !!result?.valid,
          type: String(result?.type || ''),
          referenceCount: Array.isArray(result?.refs) ? result.refs.length : 0,
          hasKjvPassageQuery: !!result?.kjvPassageQuery
        },
        metrics: JSON.parse(JSON.stringify(metrics)),
        corpusState: snapshotCorpusState()
      };
    };

    const before = snapshotCorpusState();
    try {
      const cold = await runOnce();
      const warm = await runOnce();
      return {selectionText, before, cold, warm, wrappedFunctions: [...originals.keys()]};
    } finally {
      for (const [name, original] of originals) globalThis[name] = original;
    }
  }, PROFILE_SELECTION);

  console.log('BLB_SELECTION_CLASSIFICATION_PROFILE ' + JSON.stringify(profile));
  expect(profile.cold.result.valid).toBe(true);
  expect(profile.cold.result.referenceCount).toBe(2);
  expect(profile.cold.corpusState.verseEntriesLoaded).toBe(true);
  expect(profile.cold.corpusState.wordVerseIndexLoaded).toBe(true);
  expect(profile.cold.corpusState.phraseIndexLoaded).toBe(true);
  expect(profile.warm.result.valid).toBe(true);

  const outputPath = process.env.BLB_CLASSIFICATION_PROFILE_OUTPUT;
  if (outputPath) {
    fs.writeFileSync(outputPath, JSON.stringify(profile, null, 2) + '\n');
  }
});
