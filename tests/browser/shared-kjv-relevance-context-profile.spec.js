const { test: base, expect } = require('./fixtures');
const { chromium } = require('@playwright/test');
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

      source = "globalThis.__BLB_RELEVANCE_PROFILE__ = {contexts:0, postingDecodeMisses:0, verseTokenizationMisses:0, excludedCorpusComparisons:0};\nglobalThis.__BLB_CRITERIA_ATTRIBUTION__ = {qualificationMs:0, contextBuildMs:0, excludedBuildMs:0, termTimings:[], validationWork:[], inputTermCount:0};\n" + source;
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
        'async function qualifyCriteriaTerms(terms, kjvVerses, wordVerseIndex = null, excludedVerseRefs = [], sharedContext = null, sharedExcludedIds = null) {\n    const indexedContext = sharedContext || createIndexedRelevanceContext(kjvVerses, wordVerseIndex);\n    const excludedIds = sharedExcludedIds || getExcludedVerseIds(kjvVerses, excludedVerseRefs);',
        'async function qualifyCriteriaTerms(terms, kjvVerses, wordVerseIndex = null, excludedVerseRefs = [], sharedContext = null, sharedExcludedIds = null) {\n    const __profile = globalThis.__BLB_CRITERIA_ATTRIBUTION__;\n    const __qualificationStarted = performance.now();\n    if (__profile) __profile.inputTermCount = Array.isArray(terms) ? terms.length : 0;\n    const __contextStarted = performance.now();\n    const indexedContext = sharedContext || createIndexedRelevanceContext(kjvVerses, wordVerseIndex);\n    if (__profile) __profile.contextBuildMs += performance.now() - __contextStarted;\n    const __excludedStarted = performance.now();\n    const excludedIds = sharedExcludedIds || getExcludedVerseIds(kjvVerses, excludedVerseRefs);\n    if (__profile) __profile.excludedBuildMs += performance.now() - __excludedStarted;',
        'qualification phase timing'
      );
      replaceOnce(
        '    const statementWords=words(statement);',
        '    const statementWords=words(statement);\n    const __validationWork = {wordCount:statementWords.length, uniqueWordCount:0, decodedPostingCounts:[], anchorPostingCount:0, anchorOffsetCount:0, inspectedVerseCount:0, verseWordPositionsScanned:0, yieldCount:0, yieldWaitMs:0};',
        'validation work initialization'
      );
      replaceOnce(
        '        const postings = indexedContext.decodeVerseIndexes(word);',
        '        const postings = indexedContext.decodeVerseIndexes(word);\n        __validationWork.decodedPostingCounts.push(postings.length);',
        'decoded posting sizes'
      );
      replaceOnce(
        '      const anchorOffsets = [];\n      for (let i = 0; i < statementWords.length; i++) if (statementWords[i] === anchorWord) anchorOffsets.push(i);',
        '      const anchorOffsets = [];\n      for (let i = 0; i < statementWords.length; i++) if (statementWords[i] === anchorWord) anchorOffsets.push(i);\n      __validationWork.uniqueWordCount = new Set(statementWords).size;\n      __validationWork.anchorPostingCount = anchorPostings.length;\n      __validationWork.anchorOffsetCount = anchorOffsets.length;',
        'anchor posting attribution'
      );
      replaceOnce(
        '        if (!verse || !verseWords.length) continue;\n        // Small candidate sets complete quickly; avoid a timer yield whose background-worker delay can dwarf the scan itself.\n        // Keep periodic yielding for larger posting lists so long validations remain cooperative.\n        if (anchorPostings.length > 512 && ++inspectedVerseCount % 256 === 0) await yieldToBackgroundEvents();',
        '        if (!verse || !verseWords.length) continue;\n        __validationWork.inspectedVerseCount++;\n        // Small candidate sets complete quickly; avoid a timer yield whose background-worker delay can dwarf the scan itself.\n        // Keep periodic yielding for larger posting lists so long validations remain cooperative.\n        if (anchorPostings.length > 512 && ++inspectedVerseCount % 256 === 0) {\n          __validationWork.yieldCount++;\n          const __yieldStarted = performance.now();\n          await yieldToBackgroundEvents();\n          __validationWork.yieldWaitMs += performance.now() - __yieldStarted;\n        }',
        'inspected verse attribution'
      );
      replaceOnce(
        '          for (let verseStart = 0; verseStart < verseWords.length; verseStart++) {\n            if (verseWords[verseStart] !== anchorWord) continue;',
        '          for (let verseStart = 0; verseStart < verseWords.length; verseStart++) {\n            __validationWork.verseWordPositionsScanned++;\n            if (verseWords[verseStart] !== anchorWord) continue;',
        'verse word scan attribution'
      );
      replaceOnce(
        '    const ranked=[...matchesByText.values()].sort((a,b)=>',
        '    if (globalThis.__BLB_CRITERIA_ATTRIBUTION__) globalThis.__BLB_CRITERIA_ATTRIBUTION__.validationWork.push(__validationWork);\n    const ranked=[...matchesByText.values()].sort((a,b)=>',
        'record validation work'
      );
      replaceOnce(
        '      const relevance = await validateKjvRelevance(term, kjvVerses, indexedContext);',
        '      const __termStarted = performance.now();\n      const relevance = await validateKjvRelevance(term, kjvVerses, indexedContext);\n      if (__profile) __profile.termTimings.push({wordCount:words(term).length, elapsedMs:Number((performance.now() - __termStarted).toFixed(3)), matchingVerseCount:relevance?.verses?.length || 0, work:__profile.validationWork?.at(-1) || null});',
        'per-term timing'
      );
      replaceOnce(
        '    return qualified;\n  }\n\n  async function discoverGenericClauseCandidates',
        '    if (__profile) __profile.qualificationMs += performance.now() - __qualificationStarted;\n    return qualified;\n  }\n\n  async function discoverGenericClauseCandidates',
        'qualification total timing'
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
    // Use several exact KJV phrases from distinct passages, plus one
    // deliberately unsearchable term to exercise qualification rejection.
    const terms = [
      'the just shall live by faith',
      'for we walk by faith, not by sight',
      'the word of God is not bound',
      'charity suffereth long',
      'the wording is ordinary prose'
    ];
    // Actual KJV wording from 1 Corinthians 13:4. The generic path must
    // discover and qualify multiple clauses without collapsing into the
    // legacy term-extraction path.
    const residual = 'Charity suffereth long, and is kind; charity envieth not; charity vaunteth not itself, is not puffed up.';
    // Several unrelated MultiVerse exclusions exercise the repeated corpus
    // scan while leaving the selected KJV phrases eligible.
    const excludedRefs = [
      {bookNumber:45, chapter:1, from:17, to:17},
      {bookNumber:43, chapter:3, from:16, to:17},
      {bookNumber:49, chapter:2, from:8, to:9},
      {bookNumber:55, chapter:2, from:15, to:15}
    ];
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


test('attribute cold legacy Criteria qualification across fresh service workers', async ({extensionPath}, testInfo) => {
  test.setTimeout(15 * 60 * 1000);
  const sampleCount = 11;
  const source = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-legacy-criteria-cold-workers-'));
  const samples = [];
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  try {
    for (let sample = 1; sample <= sampleCount; sample++) {
      const context = await chromium.launchPersistentContext(path.join(tempRoot, 'profile-' + sample), {
        channel: 'chromium',
        headless: true,
        args: [
          '--headless=new',
          '--disable-extensions-except=' + extensionPath,
          '--load-extension=' + extensionPath,
          '--no-first-run',
          '--no-default-browser-check'
        ]
      });
      try {
        let [worker] = context.serviceWorkers();
        if (!worker) worker = await context.waitForEvent('serviceworker', {timeout:20000});
        const record = await worker.evaluate(async sourceText => {
          const profile = globalThis.__BLB_CRITERIA_ATTRIBUTION__;
          const corpusState = () => ({
            verseEntriesLoaded:Array.isArray(globalThis.KJV_CORPUS_VERSES),
            wordVerseIndexLoaded:!!globalThis.KJV_CORPUS_WORD_VERSE_INDEX,
            phraseIndexLoaded:typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
          });
          const run = async () => {
            profile.qualificationMs = 0;
            profile.contextBuildMs = 0;
            profile.excludedBuildMs = 0;
            profile.termTimings = [];
            profile.validationWork = [];
            profile.inputTermCount = 0;
            const started = performance.now();
            const classification = await classifySelectionForBlb(sourceText);
            return {
              classificationValid:!!classification?.valid,
              referenceCount:Array.isArray(classification?.refs) ? classification.refs.length : 0,
              qualificationMs:Number(profile.qualificationMs.toFixed(3)),
              contextBuildMs:Number(profile.contextBuildMs.toFixed(3)),
              excludedBuildMs:Number(profile.excludedBuildMs.toFixed(3)),
              inputTermCount:profile.inputTermCount,
              validationCount:profile.termTimings.length,
              termWordCounts:profile.termTimings.map(item => item.wordCount),
              termTimings:profile.termTimings,
              elapsedMs:Number((performance.now() - started).toFixed(3)),
              corpusState:corpusState()
            };
          };
          const before = corpusState();
          const cold = await run();
          const warm = await run();
          return {before, cold, warm};
        }, source);
        expect(record.before.verseEntriesLoaded, 'fresh worker must begin without verse entries').toBe(false);
        expect(record.before.wordVerseIndexLoaded, 'fresh worker must begin without the word-to-verse index').toBe(false);
        expect(record.cold.classificationValid).toBe(true);
        expect(record.cold.referenceCount).toBe(2);
        expect(record.warm.classificationValid).toBe(true);
        expect(record.warm.referenceCount).toBe(2);
        expect(record.cold.corpusState.verseEntriesLoaded).toBe(true);
        expect(record.cold.corpusState.wordVerseIndexLoaded).toBe(true);
        expect(record.cold.corpusState.phraseIndexLoaded).toBe(false);
        samples.push({sample, ...record});
      } finally {
        await context.close();
      }
    }
    const cold = samples.map(item => item.cold);
    const warm = samples.map(item => item.warm);
    const termCount = cold[0].termTimings.length;
    const report = {
      scenario:'11 fresh extension service workers; cold and immediate warm mixed-reference paragraph classification; per-term legacy qualification timings',
      samples,
      summary:{
        sampleCount,
        medianColdQualificationMs:Number(median(cold.map(item => item.qualificationMs)).toFixed(3)),
        medianWarmQualificationMs:Number(median(warm.map(item => item.qualificationMs)).toFixed(3)),
        medianColdElapsedMs:Number(median(cold.map(item => item.elapsedMs)).toFixed(3)),
        medianWarmElapsedMs:Number(median(warm.map(item => item.elapsedMs)).toFixed(3)),
        medianColdInputTermCount:median(cold.map(item => item.inputTermCount)),
        medianColdValidationCount:median(cold.map(item => item.validationCount)),
        medianColdExcludedBuildMs:Number(median(cold.map(item => item.excludedBuildMs)).toFixed(3)),
        medianColdContextBuildMs:Number(median(cold.map(item => item.contextBuildMs)).toFixed(3)),
        medianColdTermTimings:Array.from({length:termCount}, (_, index) => ({
          wordCount:cold[0].termTimings[index]?.wordCount ?? null,
          medianMs:Number(median(cold.map(item => item.termTimings[index]?.elapsedMs ?? 0)).toFixed(3)),
          medianMatchingVerseCount:median(cold.map(item => item.termTimings[index]?.matchingVerseCount ?? 0)),
          medianAnchorPostingCount:median(cold.map(item => item.termTimings[index]?.work?.anchorPostingCount ?? 0)),
          medianInspectedVerseCount:median(cold.map(item => item.termTimings[index]?.work?.inspectedVerseCount ?? 0)),
          medianVerseWordPositionsScanned:median(cold.map(item => item.termTimings[index]?.work?.verseWordPositionsScanned ?? 0)),
          medianDecodedPostingCounts:(cold[0].termTimings[index]?.work?.decodedPostingCounts || []).map((_, postingIndex) =>
            median(cold.map(item => item.termTimings[index]?.work?.decodedPostingCounts?.[postingIndex] ?? 0))
          )
        })),
        stableCandidateInventory:cold.every(item =>
          item.inputTermCount === cold[0].inputTermCount &&
          JSON.stringify(item.termWordCounts) === JSON.stringify(cold[0].termWordCounts)
        ),
        allClassificationsValid:samples.every(item =>
          item.cold.classificationValid && item.cold.referenceCount === 2 &&
          item.warm.classificationValid && item.warm.referenceCount === 2
        )
      }
    };
    expect(report.summary.allClassificationsValid).toBe(true);
    expect(report.summary.stableCandidateInventory).toBe(true);
    expect(report.summary.medianColdValidationCount).toBeGreaterThan(0);
    const output = JSON.stringify(report, null, 2);
    const outputPath = path.resolve(process.cwd(), 'test-results/legacy-criteria-qualification-cold-workers.json');
    fs.mkdirSync(path.dirname(outputPath), {recursive:true});
    fs.writeFileSync(outputPath, output);
    await testInfo.attach('legacy-criteria-qualification-cold-workers.json', {
      body:Buffer.from(output),
      contentType:'application/json'
    });
    console.log('BLB_LEGACY_CRITERIA_QUALIFICATION_COLD_WORKERS ' + JSON.stringify(report));
  } finally {
    fs.rmSync(tempRoot, {recursive:true, force:true});
  }
});

test('attribute real legacy Criteria qualification workload from mixed-reference selection', async ({extensionWorker}, testInfo) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const profile = globalThis.__BLB_CRITERIA_ATTRIBUTION__;
    const source = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
    const samples = [];
    for (let sample = 0; sample < 11; sample++) {
      profile.qualificationMs = 0;
      profile.contextBuildMs = 0;
      profile.excludedBuildMs = 0;
      profile.termTimings = [];
      profile.validationWork = [];
      profile.inputTermCount = 0;
      const started = performance.now();
      const classification = await classifySelectionForBlb(source);
      samples.push({
        sample:sample + 1,
        classificationValid:!!classification?.valid,
        referenceCount:Array.isArray(classification?.refs) ? classification.refs.length : 0,
        qualificationMs:Number(profile.qualificationMs.toFixed(3)),
        contextBuildMs:Number(profile.contextBuildMs.toFixed(3)),
        excludedBuildMs:Number(profile.excludedBuildMs.toFixed(3)),
        inputTermCount:profile.inputTermCount,
        validationCount:profile.termTimings.length,
        termWordCounts:profile.termTimings.map(item => item.wordCount),
        termTimings:profile.termTimings,
        elapsedMs:Number((performance.now() - started).toFixed(3))
      });
    }
    const median = values => {
      const sorted = [...values].sort((a,b)=>a-b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    return {
      scenario:'11 repeated real classifySelectionForBlb calls for the same mixed-reference selection in one loaded service worker',
      samples,
      summary:{
        medianQualificationMs:Number(median(samples.map(item=>item.qualificationMs)).toFixed(3)),
        medianInputTermCount:median(samples.map(item=>item.inputTermCount)),
        medianValidationCount:median(samples.map(item=>item.validationCount)),
        medianContextBuildMs:Number(median(samples.map(item=>item.contextBuildMs)).toFixed(3)),
        medianExcludedBuildMs:Number(median(samples.map(item=>item.excludedBuildMs)).toFixed(3)),
        stableCandidateInventory:samples.every(item=>item.inputTermCount===samples[0].inputTermCount && JSON.stringify(item.termWordCounts)===JSON.stringify(samples[0].termWordCounts)),
        allClassificationsValid:samples.every(item=>item.classificationValid && item.referenceCount===2)
      }
    };
  });
  expect(result.summary.allClassificationsValid).toBe(true);
  expect(result.summary.stableCandidateInventory).toBe(true);
  expect(result.samples).toHaveLength(11);
  const report = JSON.stringify(result, null, 2);
  const profilePath = path.resolve(process.cwd(), 'test-results/legacy-criteria-qualification-attribution.json');
  fs.mkdirSync(path.dirname(profilePath), {recursive:true});
  fs.writeFileSync(profilePath, report);
  await testInfo.attach('legacy-criteria-qualification-attribution.json', {
    body:Buffer.from(report),
    contentType:'application/json'
  });
  console.log('BLB_LEGACY_CRITERIA_QUALIFICATION_ATTRIBUTION ' + JSON.stringify(result));
});


test('profile one-pass MultiVerse exclusion construction against the current per-reference corpus scan', async ({extensionWorker}, testInfo) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const corpus = KJV_CORPUS_VERSES;
    const index = self.KJV_CORPUS_WORD_VERSE_INDEX;
    const discovery = globalThis.BLBGenericClauseDiscovery;
    const refs = [
      {bookNumber:45, chapter:1, from:17, to:17},
      {bookNumber:43, chapter:3, from:16, to:17},
      {bookNumber:49, chapter:2, from:8, to:9},
      {bookNumber:55, chapter:2, from:15, to:15},
      {bookNumber:43, chapter:3, from:16, to:17},
      {bookNumber:45, chapter:8, from:1, to:39},
      {bookNumber:1, chapter:1}
    ];
    const normalizeRef = ref => {
      const book = Number(ref?.bookNumber);
      const chapter = Number(ref?.chapter);
      const from = ref?.from == null ? 1 : Number(ref.from);
      const to = ref?.to == null ? (ref?.from == null ? Number.MAX_SAFE_INTEGER : from) : Number(ref.to);
      if (!Number.isInteger(book) || !Number.isInteger(chapter) ||
          !Number.isInteger(from) || !(Number.isInteger(to) || to === Number.MAX_SAFE_INTEGER)) return null;
      return {book, chapter, from, to};
    };
    const buildCurrent = () => {
      const ids = new Set();
      let comparisons = 0;
      for (const ref of refs) {
        const normalized = normalizeRef(ref);
        if (!normalized) continue;
        for (const verse of corpus) {
          comparisons++;
          if (Number(verse?.[0]) === normalized.book && Number(verse?.[1]) === normalized.chapter &&
              Number(verse?.[2]) >= normalized.from && Number(verse?.[2]) <= normalized.to) {
            ids.add(String(verse[0])+':'+String(verse[1])+':'+String(verse[2]));
          }
        }
      }
      return {ids, comparisons};
    };
    const buildOnePass = () => {
      const ids = new Set();
      const rangesByChapter = new Map();
      let rangeComparisons = 0;
      for (const ref of refs) {
        const normalized = normalizeRef(ref);
        if (!normalized) continue;
        const key = normalized.book + ':' + normalized.chapter;
        let ranges = rangesByChapter.get(key);
        if (!ranges) { ranges = []; rangesByChapter.set(key, ranges); }
        ranges.push([normalized.from, normalized.to]);
      }
      let corpusEntriesVisited = 0;
      for (const verse of corpus) {
        corpusEntriesVisited++;
        const key = Number(verse?.[0]) + ':' + Number(verse?.[1]);
        const ranges = rangesByChapter.get(key);
        if (!ranges) continue;
        const verseNumber = Number(verse?.[2]);
        for (const [from, to] of ranges) {
          rangeComparisons++;
          if (verseNumber >= from && verseNumber <= to) {
            ids.add(String(verse[0])+':'+String(verse[1])+':'+String(verse[2]));
            break;
          }
        }
      }
      return {ids, comparisons:corpusEntriesVisited + rangeComparisons, corpusEntriesVisited, rangeComparisons};
    };
    const buildOnePassNumeric = () => {
      const ids = new Set();
      const rangesByChapter = new Map();
      let rangeComparisons = 0;
      for (const ref of refs) {
        const normalized = normalizeRef(ref);
        if (!normalized) continue;
        const key = normalized.book * 1000 + normalized.chapter;
        let ranges = rangesByChapter.get(key);
        if (!ranges) { ranges = []; rangesByChapter.set(key, ranges); }
        ranges.push([normalized.from, normalized.to]);
      }
      let corpusEntriesVisited = 0;
      for (const verse of corpus) {
        corpusEntriesVisited++;
        const ranges = rangesByChapter.get(verse[0] * 1000 + verse[1]);
        if (!ranges) continue;
        const verseNumber = verse[2];
        for (const [from, to] of ranges) {
          rangeComparisons++;
          if (verseNumber >= from && verseNumber <= to) {
            ids.add(String(verse[0])+':'+String(verse[1])+':'+String(verse[2]));
            break;
          }
        }
      }
      return {ids, comparisons:corpusEntriesVisited + rangeComparisons, corpusEntriesVisited, rangeComparisons};
    };
    const baselineSamples = [];
    const onePassSamples = [];
    const numericSamples = [];
    for (let sample = 0; sample < 21; sample++) {
      const variants = sample % 3 === 0
        ? [['baseline', buildCurrent, baselineSamples], ['onePass', buildOnePass, onePassSamples], ['numeric', buildOnePassNumeric, numericSamples]]
        : sample % 3 === 1
          ? [['onePass', buildOnePass, onePassSamples], ['numeric', buildOnePassNumeric, numericSamples], ['baseline', buildCurrent, baselineSamples]]
          : [['numeric', buildOnePassNumeric, numericSamples], ['baseline', buildCurrent, baselineSamples], ['onePass', buildOnePass, onePassSamples]];
      for (const [, build, samples] of variants) {
        const start = performance.now();
        const built = build();
        samples.push({...built, elapsedMs:performance.now()-start});
      }
    }
    const baselineIds = buildCurrent().ids;
    const onePassResult = buildOnePass();
    const numericResult = buildOnePassNumeric();
    const sameSet = baselineIds.size === onePassResult.ids.size &&
      [...baselineIds].every(id => onePassResult.ids.has(id));
    const sameNumericSet = baselineIds.size === numericResult.ids.size &&
      [...baselineIds].every(id => numericResult.ids.has(id));
    const median = values => {
      const sortedValues = [...values].sort((a,b)=>a-b);
      return sortedValues[Math.floor(sortedValues.length/2)];
    };
    const terms = ['the free gift', 'the word of God'];
    const residual = 'Charity suffereth long, and is kind; charity envieth not; charity vaunteth not itself, is not puffed up.';
    const context = discovery.__createIndexedRelevanceContext(corpus, index);
    const baselineLegacy = await discovery.qualifyCriteriaTerms(terms, corpus, index, refs, context, baselineIds);
    const onePassLegacy = await discovery.qualifyCriteriaTerms(terms, corpus, index, refs, context, onePassResult.ids);
    const baselineGeneric = await discovery.discoverGenericClauseCandidates(residual, corpus, index, refs, context, baselineIds);
    const onePassGeneric = await discovery.discoverGenericClauseCandidates(residual, corpus, index, refs, context, onePassResult.ids);
    return {
      sameExcludedVerseSet:sameSet,
      excludedVerseCount:baselineIds.size,
      validReferenceCount:refs.length,
      corpusVerseCount:corpus.length,
      baseline:{
        medianMs:Number(median(baselineSamples.map(item=>item.elapsedMs)).toFixed(3)),
        medianFullCorpusComparisons:median(baselineSamples.map(item=>item.comparisons))
      },
      onePass:{
        medianMs:Number(median(onePassSamples.map(item=>item.elapsedMs)).toFixed(3)),
        medianTotalComparisons:median(onePassSamples.map(item=>item.comparisons)),
        medianCorpusEntriesVisited:median(onePassSamples.map(item=>item.corpusEntriesVisited)),
        medianRangeComparisons:median(onePassSamples.map(item=>item.rangeComparisons))
      },
      numericOnePass:{
        medianMs:Number(median(numericSamples.map(item=>item.elapsedMs)).toFixed(3)),
        medianTotalComparisons:median(numericSamples.map(item=>item.comparisons)),
        medianCorpusEntriesVisited:median(numericSamples.map(item=>item.corpusEntriesVisited)),
        medianRangeComparisons:median(numericSamples.map(item=>item.rangeComparisons))
      },
      sameNumericExcludedVerseSet:sameNumericSet,
      legacyOutputEquivalent:JSON.stringify(baselineLegacy) === JSON.stringify(onePassLegacy),
      genericOutputEquivalent:JSON.stringify(baselineGeneric) === JSON.stringify(onePassGeneric),
      legacyQualifiedCount:baselineLegacy.length,
      genericCandidateCount:baselineGeneric.candidates.length
    };
  });
  expect(result.sameExcludedVerseSet).toBe(true);
  expect(result.sameNumericExcludedVerseSet).toBe(true);
  expect(result.onePass.medianTotalComparisons).toBeLessThan(result.baseline.medianFullCorpusComparisons);
  expect(result.legacyOutputEquivalent).toBe(true);
  expect(result.genericOutputEquivalent).toBe(true);
  const report = JSON.stringify(result, null, 2);
  const profilePath = path.resolve(process.cwd(), 'test-results/multiverse-exclusion-index-profile.json');
  fs.mkdirSync(path.dirname(profilePath), {recursive:true});
  fs.writeFileSync(profilePath, report);
  // The focused workflow already uploads this attribution report; include the
  // exclusion profile there as well so the measured timings remain available.
  const attributionPath = path.resolve(process.cwd(), 'test-results/legacy-criteria-qualification-attribution.json');
  if (fs.existsSync(attributionPath)) {
    const attribution = JSON.parse(fs.readFileSync(attributionPath, 'utf8'));
    attribution.multiverseExclusionProfile = result;
    fs.writeFileSync(attributionPath, JSON.stringify(attribution, null, 2));
  }
  await testInfo.attach('multiverse-exclusion-index-profile.json', {
    body:Buffer.from(report),
    contentType:'application/json'
  });
  console.log('BLB_MULTIVERSE_EXCLUSION_INDEX_PROFILE ' + JSON.stringify(result));
});
