const { test: base, expect } = require('./fixtures');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const test = base.extend({
  extensionPath: [async ({}, use) => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-shared-kjv-context-'));
    const extensionPath = path.join(tempRoot, 'extension');
    try {
      fs.cpSync(path.resolve(__dirname, '../../extension'), extensionPath, {recursive:true});
      const modulePath = path.join(extensionPath, 'generic-clause-discovery.js');
      let source = fs.readFileSync(modulePath, 'utf8');
      const replaceOnce = (before, after, label) => {
        if (source.split(before).length !== 2) {
          throw new Error('Unable to instrument generic KJV relevance phase: ' + label);
        }
        source = source.replace(before, after);
      };

      source = "globalThis.__BLB_RELEVANCE_PROFILE__ = {contexts:0, postingDecodeMisses:0, verseTokenizationMisses:0, excludedCorpusComparisons:0};\n" + source;
      replaceOnce(
        'function createIndexedRelevanceContext(kjvVerses, wordVerseIndex) {',
        'function createIndexedRelevanceContext(kjvVerses, wordVerseIndex, sharedCaches = null) {\n    if (globalThis.__BLB_RELEVANCE_PROFILE__) globalThis.__BLB_RELEVANCE_PROFILE__.contexts++;',
        'indexed context factory'
      );
      replaceOnce('    const decodedWordVerseCache = new Map();\n    const verseWordsCache = new Map();',
        '    const decodedWordVerseCache = sharedCaches?.decodedWordVerseCache || new Map();\n    const verseWordsCache = sharedCaches?.verseWordsCache || new Map();',
        'shared cache injection');
      replaceOnce(
        '      if (decodedWordVerseCache.has(key)) return decodedWordVerseCache.get(key);\n      const encoded = wordVerseIndex[key];',
        '      if (decodedWordVerseCache.has(key)) return decodedWordVerseCache.get(key);\n      if (globalThis.__BLB_RELEVANCE_PROFILE__) globalThis.__BLB_RELEVANCE_PROFILE__.postingDecodeMisses++;\n      const encoded = wordVerseIndex[key];',
        'posting decode counter'
      );
      replaceOnce(
        '      if (verseWordsCache.has(verseIndex)) return verseWordsCache.get(verseIndex);\n      const entry = kjvVerses[verseIndex];',
        '      if (verseWordsCache.has(verseIndex)) return verseWordsCache.get(verseIndex);\n      if (globalThis.__BLB_RELEVANCE_PROFILE__) globalThis.__BLB_RELEVANCE_PROFILE__.verseTokenizationMisses++;\n      const entry = kjvVerses[verseIndex];',
        'verse tokenization counter'
      );
      replaceOnce(
        '      for (const verse of kjvVerses) {\n        if (Number(verse?.[0]) === book',
        '      for (const verse of kjvVerses) {\n        if (globalThis.__BLB_RELEVANCE_PROFILE__) globalThis.__BLB_RELEVANCE_PROFILE__.excludedCorpusComparisons++;\n        if (Number(verse?.[0]) === book',
        'excluded corpus scan counter'
      );
      replaceOnce(
        'async function qualifyCriteriaTerms(terms, kjvVerses, wordVerseIndex = null, excludedVerseRefs = []) {\n    const indexedContext = createIndexedRelevanceContext(kjvVerses, wordVerseIndex);\n    const excludedIds = getExcludedVerseIds(kjvVerses, excludedVerseRefs);',
        'async function qualifyCriteriaTerms(terms, kjvVerses, wordVerseIndex = null, excludedVerseRefs = [], sharedContext = null, sharedExcludedIds = null) {\n    const indexedContext = sharedContext || createIndexedRelevanceContext(kjvVerses, wordVerseIndex);\n    const excludedIds = sharedExcludedIds || getExcludedVerseIds(kjvVerses, excludedVerseRefs);',
        'legacy optional shared context'
      );
      replaceOnce(
        'async function discoverGenericClauseCandidates(residualText, kjvVerses, wordVerseIndex = null, excludedVerseRefs = []) {',
        'async function discoverGenericClauseCandidates(residualText, kjvVerses, wordVerseIndex = null, excludedVerseRefs = [], sharedContext = null, sharedExcludedIds = null) {',
        'generic optional shared context signature'
      );
      replaceOnce(
        '    const indexedContext = createIndexedRelevanceContext(kjvVerses, wordVerseIndex);\n    const excludedVerseIds = getExcludedVerseIds(kjvVerses, excludedVerseRefs);',
        '    const indexedContext = sharedContext || createIndexedRelevanceContext(kjvVerses, wordVerseIndex);\n    const excludedVerseIds = sharedExcludedIds || getExcludedVerseIds(kjvVerses, excludedVerseRefs);',
        'generic optional shared context'
      );
      replaceOnce(
        '  root.BLBGenericClauseDiscovery = {discoverGenericClauseCandidates, qualifyCriteriaTerms};',
        '  root.BLBGenericClauseDiscovery = {discoverGenericClauseCandidates, qualifyCriteriaTerms, __createIndexedRelevanceContext:createIndexedRelevanceContext, __getExcludedVerseIds:getExcludedVerseIds};',
        'test-only diagnostics exports'
      );
      fs.writeFileSync(modulePath, source);
      await use(extensionPath);
    } finally {
      fs.rmSync(tempRoot, {recursive:true, force:true});
    }
  }, {scope:'worker'}]
});

test('shared KJV relevance context preserves exact Criteria results while avoiding duplicate work', async ({extensionWorker}, testInfo) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    const discovery = globalThis.BLBGenericClauseDiscovery;
    const corpus = KJV_CORPUS_VERSES;
    const index = self.KJV_CORPUS_WORD_VERSE_INDEX;
    const terms = ['the just shall live by faith'];
    const residual = 'The just shall live by faith.';
    const excludedRefs = [{bookNumber:43, chapter:3, from:16, to:16}];
    const profile = globalThis.__BLB_RELEVANCE_PROFILE__;
    const resetProfile = () => {
      profile.contexts = 0;
      profile.postingDecodeMisses = 0;
      profile.verseTokenizationMisses = 0;
      profile.excludedCorpusComparisons = 0;
    };
    const run = async sharedMode => {
      resetProfile();
      const startedAt = performance.now();
      const sharedContext = sharedMode ? discovery.__createIndexedRelevanceContext(corpus, index) : null;
      const sharedExcludedIds = sharedMode ? discovery.__getExcludedVerseIds(corpus, excludedRefs) : null;
      const legacy = await discovery.qualifyCriteriaTerms(
        terms, corpus, index, excludedRefs, sharedContext, sharedExcludedIds
      );
      const generic = await discovery.discoverGenericClauseCandidates(
        residual, corpus, index, excludedRefs, sharedContext, sharedExcludedIds
      );
      return {
        output:{legacy, generic},
        elapsedMs:performance.now() - startedAt,
        counts:{...profile}
      };
    };
    const baselineSamples = [];
    const sharedSamples = [];
    for (let sample = 0; sample < 21; sample++) {
      if (sample % 2 === 0) {
        baselineSamples.push(await run(false));
        sharedSamples.push(await run(true));
      } else {
        sharedSamples.push(await run(true));
        baselineSamples.push(await run(false));
      }
    }
    const median = values => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    const baselineOutput = baselineSamples[0].output;
    const equivalent = baselineSamples.every(sample => JSON.stringify(sample.output) === JSON.stringify(baselineOutput))
      && sharedSamples.every(sample => JSON.stringify(sample.output) === JSON.stringify(baselineOutput));
    const summarize = samples => ({
      medianMs:median(samples.map(sample => sample.elapsedMs)),
      samplesMs:samples.map(sample => Number(sample.elapsedMs.toFixed(3))),
      counts:samples[0].counts,
      countsStable:samples.every(sample => JSON.stringify(sample.counts) === JSON.stringify(samples[0].counts))
    });
    return {
      equivalent,
      iterations:baselineSamples.length,
      baseline:summarize(baselineSamples),
      shared:summarize(sharedSamples),
      legacyQualifiedCount:baselineOutput.legacy.length,
      genericCandidateCount:baselineOutput.generic.candidates.length,
      matchingVerseCounts:{
        legacy:baselineOutput.legacy.map(item => item.matchingVerses.length),
        generic:baselineOutput.generic.candidates.map(item => item.matchingVerses.length)
      }
    };
  });

  expect(result.equivalent).toBe(true);
  expect(result.iterations).toBe(21);
  expect(result.baseline.counts.contexts).toBe(2);
  expect(result.shared.counts.contexts).toBe(1);
  expect(result.shared.counts.excludedCorpusComparisons).toBeLessThan(result.baseline.counts.excludedCorpusComparisons);
  expect(result.shared.counts.postingDecodeMisses).toBeLessThanOrEqual(result.baseline.counts.postingDecodeMisses);
  expect(result.shared.counts.verseTokenizationMisses).toBeLessThanOrEqual(result.baseline.counts.verseTokenizationMisses);
  expect(result.baseline.countsStable).toBe(true);
  expect(result.shared.countsStable).toBe(true);
  expect(result.legacyQualifiedCount).toBeGreaterThan(0);
  expect(result.genericCandidateCount).toBeGreaterThan(0);

  const report = JSON.stringify(result, null, 2);
  const profilePath = path.resolve(process.cwd(), 'test-results/shared-kjv-relevance-profile.json');
  fs.mkdirSync(path.dirname(profilePath), {recursive:true});
  fs.writeFileSync(profilePath, report);
  await testInfo.attach('shared-kjv-relevance-profile.json', {
    body:Buffer.from(report),
    contentType:'application/json'
  });
  if (process.env.GITHUB_STEP_SUMMARY) {
    const fence = String.fromCharCode(96).repeat(3);
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      '\n## Shared KJV relevance context profile\n\n' + fence + 'json\n' + report + '\n' + fence + '\n');
  }
  console.log('BLB_SHARED_KJV_RELEVANCE_PROFILE ' + JSON.stringify(result));
});
