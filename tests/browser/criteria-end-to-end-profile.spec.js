const {test, expect} = require('./fixtures');
const {chromium} = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('profile cold and warm end-to-end Criteria classification in fresh service workers', async ({extensionPath}, testInfo) => {
  test.setTimeout(20 * 60 * 1000);
  const sampleCount = 11;
  const scenarios = [
    {
      id:'mixed-reference-residual',
      source:'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.',
      expectedReferenceCount:2,
      expectedQuery:'"the free gift" OR "through christ"'
    },
    {
      id:'single-reference-residual',
      source:'The article cites John 3:16. The just shall live by faith.',
      expectedReferenceCount:1,
      expectedQuery:'"the just shall live by faith" OR "live by faith"'
    }
  ];
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-criteria-e2e-profile-'));
  const results = [];
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  try {
    for (const scenario of scenarios) {
      const samples = [];
      for (let sample = 1; sample <= sampleCount; sample++) {
        const context = await chromium.launchPersistentContext(
          path.join(tempRoot, scenario.id + '-' + sample),
          {
            channel:'chromium',
            headless:true,
            args:[
              '--headless=new',
              '--disable-extensions-except=' + extensionPath,
              '--load-extension=' + extensionPath,
              '--no-first-run',
              '--no-default-browser-check'
            ]
          }
        );
        try {
          let [worker] = context.serviceWorkers();
          if (!worker) worker = await context.waitForEvent('serviceworker', {timeout:20000});
          const record = await worker.evaluate(async sourceText => {
            const corpusState = () => ({
              verseEntriesLoaded:Array.isArray(globalThis.KJV_CORPUS_VERSES),
              wordVerseIndexLoaded:!!globalThis.KJV_CORPUS_WORD_VERSE_INDEX,
              phraseIndexLoaded:typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
            });
            const before = corpusState();
            const discovery = globalThis.BLBGenericClauseDiscovery;
            const phaseTimings = [];
            const wrapPhase = (method, phase, summarize) => {
              const original = discovery?.[method];
              if (typeof original !== 'function') throw new Error('Missing Criteria profile phase: ' + method);
              discovery[method] = async (...args) => {
                const startedAt = performance.now();
                let result;
                try {
                  result = await original.apply(discovery, args);
                  return result;
                } finally {
                  phaseTimings.push({
                    phase,
                    elapsedMs:Number((performance.now() - startedAt).toFixed(3)),
                    ...summarize(result)
                  });
                }
              };
            };
            wrapPhase('qualifyCriteriaTerms', 'legacy-criteria-qualification', result => ({
              qualifiedTermCount:Array.isArray(result) ? result.length : 0
            }));
            wrapPhase('discoverGenericClauseCandidates', 'generic-clause-discovery', result => ({
              candidateCount:Array.isArray(result?.candidates) ? result.candidates.length : 0,
              multiVerseClauseCount:Number(result?.diagnostics?.multiVerseClauseCount || 0)
            }));
            const run = async () => {
              phaseTimings.length = 0;
              const startedAt = performance.now();
              const classification = await classifySelectionForBlb(sourceText);
              return {
                elapsedMs:Number((performance.now() - startedAt).toFixed(3)),
                phaseTimings:[...phaseTimings],
                summary:{
                  valid:!!classification?.valid,
                  type:String(classification?.type || ''),
                  referenceCount:Array.isArray(classification?.refs) ? classification.refs.length : 0,
                  refs:(Array.isArray(classification?.refs) ? classification.refs : []).map(ref => ({
                    book:String(ref.book || ''),
                    chapter:Number(ref.chapter || 0),
                    from:Number(ref.from || 0),
                    to:Number(ref.to || 0)
                  })),
                  remainingText:String(classification?.remainingText || ''),
                  kjvPassageQuery:String(classification?.kjvPassageQuery || '')
                }
              };
            };
            const cold = await run();
            const warm = await run();
            return {before, cold, warm, after:corpusState()};
          }, scenario.source);
          expect(record.before.verseEntriesLoaded, scenario.id + ' must start with a cold verse corpus').toBe(false);
          expect(record.before.wordVerseIndexLoaded, scenario.id + ' must start with a cold word index').toBe(false);
          expect(record.cold.summary.valid, scenario.id + ' cold classification must be valid').toBe(true);
          expect(record.warm.summary.valid, scenario.id + ' warm classification must be valid').toBe(true);
          expect(record.cold.summary.referenceCount, scenario.id + ' reference count').toBe(scenario.expectedReferenceCount);
          expect(record.warm.summary.referenceCount, scenario.id + ' warm reference count').toBe(scenario.expectedReferenceCount);
          expect(record.cold.summary.kjvPassageQuery, scenario.id + ' exact Criteria query').toBe(scenario.expectedQuery);
          expect(record.warm.summary.kjvPassageQuery, scenario.id + ' warm exact Criteria query').toBe(scenario.expectedQuery);
          expect(record.cold.summary).toEqual(record.warm.summary);
          expect(record.after.verseEntriesLoaded).toBe(true);
          expect(record.after.wordVerseIndexLoaded).toBe(true);
          samples.push({sample, ...record});
        } finally {
          await context.close();
        }
      }
      const cold = samples.map(item => item.cold);
      const warm = samples.map(item => item.warm);
      const referenceSummary = cold[0].summary;
      expect(cold.every(item => JSON.stringify(item.summary) === JSON.stringify(referenceSummary))).toBe(true);
      results.push({
        id:scenario.id,
        source:scenario.source,
        expectedReferenceCount:scenario.expectedReferenceCount,
        samples,
        summary:{
          sampleCount,
          medianColdClassificationMs:Number(median(cold.map(item => item.elapsedMs)).toFixed(3)),
          medianWarmClassificationMs:Number(median(warm.map(item => item.elapsedMs)).toFixed(3)),
          coldElapsedMs:cold.map(item => item.elapsedMs),
          warmElapsedMs:warm.map(item => item.elapsedMs),
          medianColdPhaseMs:Object.fromEntries([...new Set(cold.flatMap(item => item.phaseTimings.map(row => row.phase)))].map(phase => [
            phase,
            Number(median(cold.flatMap(item => item.phaseTimings.filter(row => row.phase === phase).map(row => row.elapsedMs))).toFixed(3))
          ])),
          medianWarmPhaseMs:Object.fromEntries([...new Set(warm.flatMap(item => item.phaseTimings.map(row => row.phase)))].map(phase => [
            phase,
            Number(median(warm.flatMap(item => item.phaseTimings.filter(row => row.phase === phase).map(row => row.elapsedMs))).toFixed(3))
          ])),
          stableClassificationAcrossFreshWorkers:true,
          allColdAndWarmClassificationsValid:samples.every(item =>
            item.cold.summary.valid && item.warm.summary.valid &&
            item.cold.summary.referenceCount === scenario.expectedReferenceCount &&
            item.warm.summary.referenceCount === scenario.expectedReferenceCount
          )
        }
      });
    }

    const report = {
      scenario:'End-to-end classifySelectionForBlb timing in fresh extension service workers; each worker performs one cold and one immediate warm classification.',
      browser:'Chromium headless extension service worker',
      samplesPerScenario:sampleCount,
      results
    };
    expect(results.every(item => item.summary.allColdAndWarmClassificationsValid)).toBe(true);
    expect(results.every(item => item.summary.stableClassificationAcrossFreshWorkers)).toBe(true);
    const output = JSON.stringify(report, null, 2);
    const outputPath = path.resolve(process.cwd(), 'test-results/criteria-end-to-end-profile.json');
    fs.mkdirSync(path.dirname(outputPath), {recursive:true});
    fs.writeFileSync(outputPath, output);
    await testInfo.attach('criteria-end-to-end-profile.json', {
      body:Buffer.from(output),
      contentType:'application/json'
    });
    console.log('BLB_CRITERIA_END_TO_END_PROFILE ' + JSON.stringify(report));
    if (process.env.GITHUB_STEP_SUMMARY) {
      const fence = String.fromCharCode(96).repeat(3);
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        '\n## Criteria end-to-end profile\n\n' + fence + 'json\n' + output + '\n' + fence + '\n');
    }
  } finally {
    fs.rmSync(tempRoot, {recursive:true, force:true});
  }
});
