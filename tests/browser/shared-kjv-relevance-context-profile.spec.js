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

test('shared KJV relevance context preserves exact Criteria results while avoiding duplicate work', async ({extensionWorker}) => {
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

    resetProfile();
    const baselineStartedAt = performance.now();
    const baselineLegacy = await discovery.qualifyCriteriaTerms(terms, corpus, index, excludedRefs);
    const baselineGeneric = await discovery.discoverGenericClauseCandidates(residual, corpus, index, excludedRefs);
    const baselineMs = performance.now() - baselineStartedAt;
    const baseline = {
      legacy:baselineLegacy,
      generic:baselineGeneric
    };
    const baselineCounts = {...profile};

    resetProfile();
    const sharedStartedAt = performance.now();
    const sharedContext = discovery.__createIndexedRelevanceContext(corpus, index);
    const sharedExcludedIds = discovery.__getExcludedVerseIds(corpus, excludedRefs);
    const sharedLegacy = await discovery.qualifyCriteriaTerms(
      terms, corpus, index, excludedRefs, sharedContext, sharedExcludedIds
    );
    const sharedGeneric = await discovery.discoverGenericClauseCandidates(
      residual, corpus, index, excludedRefs, sharedContext, sharedExcludedIds
    );
    const sharedMs = performance.now() - sharedStartedAt;
    const shared = {
      legacy:sharedLegacy,
      generic:sharedGeneric
    };
    const sharedCounts = {...profile};

    return {
      equivalent:JSON.stringify(baseline) === JSON.stringify(shared),
      baselineMs,
      sharedMs,
      baselineCounts,
      sharedCounts,
      legacyQualifiedCount:baselineLegacy.length,
      genericCandidateCount:baselineGeneric.candidates.length,
      matchingVerseCounts:{
        legacy:baselineLegacy.map(item => item.matchingVerses.length),
        generic:baselineGeneric.candidates.map(item => item.matchingVerses.length)
      }
    };
  });

  expect(result.equivalent).toBe(true);
  expect(result.baselineCounts.contexts).toBe(2);
  expect(result.sharedCounts.contexts).toBe(1);
  expect(result.sharedCounts.excludedCorpusComparisons).toBeLessThan(result.baselineCounts.excludedCorpusComparisons);
  expect(result.sharedCounts.postingDecodeMisses).toBeLessThanOrEqual(result.baselineCounts.postingDecodeMisses);
  expect(result.sharedCounts.verseTokenizationMisses).toBeLessThanOrEqual(result.baselineCounts.verseTokenizationMisses);
  expect(result.legacyQualifiedCount).toBeGreaterThan(0);
  expect(result.genericCandidateCount).toBeGreaterThan(0);
  console.log('BLB_SHARED_KJV_RELEVANCE_PROFILE ' + JSON.stringify(result));
});
