const {test, expect} = require('./fixtures');
const {chromium} = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SELECTION_TEXT = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
const EXPECTED_QUERY = '"the free gift" OR "through christ"';
const CPU_RATES = [1, 4, 8];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
}

async function setWorkerCpuThrottling(browser, worker, rate) {
  const root = await browser.newBrowserCDPSession();
  let sessionId;
  let nextMessageId = 0;
  const pending = new Map();

  const onMessage = event => {
    if (!sessionId || event.sessionId !== sessionId) return;
    let message;
    try { message = JSON.parse(event.message); }
    catch { return; }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message || 'CDP worker command failed'));
    else request.resolve(message.result || {});
  };

  try {
    await root.send('Target.setDiscoverTargets', {discover:true});
    const {targetInfos} = await root.send('Target.getTargets');
    const target = targetInfos.find(item =>
      item.type === 'service_worker' &&
      item.url === worker.url()
    );
    if (!target) throw new Error('Could not find the extension service-worker CDP target: ' + worker.url());

    ({sessionId} = await root.send('Target.attachToTarget', {
      targetId:target.targetId,
      flatten:false
    }));
    root.on('Target.receivedMessageFromTarget', onMessage);

    const sendToWorker = async (method, params = {}) => {
      const id = ++nextMessageId;
      const response = new Promise((resolve, reject) => pending.set(id, {resolve, reject}));
      await root.send('Target.sendMessageToTarget', {
        sessionId,
        message:JSON.stringify({id, method, params})
      });
      return response;
    };

    await sendToWorker('Emulation.setCPUThrottlingRate', {rate});
    return {
      async close() {
        root.off('Target.receivedMessageFromTarget', onMessage);
        try { await root.send('Target.detachFromTarget', {sessionId}); } catch {}
        await root.detach();
      }
    };
  } catch (error) {
    root.off('Target.receivedMessageFromTarget', onMessage);
    try { if (sessionId) await root.send('Target.detachFromTarget', {sessionId}); } catch {}
    await root.detach();
    throw new Error('Unable to apply ' + rate + '× CPU throttling to the extension worker: ' + error.message);
  }
}

test('profiles first and repeated KJV paragraph lookup under CPU throttling', async ({extensionPath}, testInfo) => {
  const sampleCount = Math.max(5, Number(process.env.BLB_CPU_THROTTLED_KJV_SAMPLES) || 15);
  test.setTimeout(25 * 60 * 1000);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-cpu-throttled-kjv-'));
  const results = [];

  try {
    for (const rate of CPU_RATES) {
      const samples = [];
      for (let sample = 1; sample <= sampleCount; sample++) {
        const context = await chromium.launchPersistentContext(
          path.join(tempRoot, 'rate-' + rate + '-sample-' + sample),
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
        let throttle;
        try {
          let [worker] = context.serviceWorkers();
          if (!worker) worker = await context.waitForEvent('serviceworker', {timeout:20000});
          throttle = await setWorkerCpuThrottling(context.browser(), worker, rate);

          const record = await worker.evaluate(async ({source, expectedQuery}) => {
            const corpusState = () => ({
              verseEntriesLoaded:Array.isArray(globalThis.KJV_CORPUS_VERSES),
              wordVerseIndexLoaded:!!globalThis.KJV_CORPUS_WORD_VERSE_INDEX,
              phraseIndexLoaded:typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
            });
            const discovery = globalThis.BLBGenericClauseDiscovery;
            const phaseTimings = [];
            const wrapPhase = (method, phase, summarize) => {
              const original = discovery?.[method];
              if (typeof original !== 'function') return;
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
            const originalQualification = discovery?.qualifyCriteriaTerms;
            const originalDiscovery = discovery?.discoverGenericClauseCandidates;
            wrapPhase('qualifyCriteriaTerms', 'legacy-criteria-qualification', result => ({
              qualifiedTermCount:Array.isArray(result) ? result.length : 0
            }));
            wrapPhase('discoverGenericClauseCandidates', 'generic-clause-discovery', result => ({
              candidateCount:Array.isArray(result?.candidates) ? result.candidates.length : 0,
              multiVerseClauseCount:Number(result?.diagnostics?.multiVerseClauseCount || 0)
            }));

            const before = corpusState();
            const run = async () => {
              phaseTimings.length = 0;
              const startedAt = performance.now();
              const classification = await classifySelectionForBlb(source);
              return {
                elapsedMs:Number((performance.now() - startedAt).toFixed(3)),
                phaseTimings:[...phaseTimings],
                summary:{
                  valid:!!classification?.valid,
                  type:String(classification?.type || ''),
                  referenceCount:Array.isArray(classification?.refs) ? classification.refs.length : 0,
                  kjvPassageQuery:String(classification?.kjvPassageQuery || '')
                }
              };
            };

            try {
              const first = await run();
              const repeated = await run();
              return {
                before,
                first,
                repeated,
                after:corpusState(),
                originalDiscoveryMethodsPresent:typeof originalQualification === 'function' && typeof originalDiscovery === 'function'
              };
            } finally {
              if (typeof originalQualification === 'function') discovery.qualifyCriteriaTerms = originalQualification;
              if (typeof originalDiscovery === 'function') discovery.discoverGenericClauseCandidates = originalDiscovery;
            }
          }, {source:SELECTION_TEXT, expectedQuery:EXPECTED_QUERY});

          expect(record.before.verseEntriesLoaded, 'each sample must start with a cold verse corpus').toBe(false);
          expect(record.before.wordVerseIndexLoaded, 'each sample must start with a cold word index').toBe(false);
          expect(record.first.summary.valid).toBe(true);
          expect(record.repeated.summary.valid).toBe(true);
          expect(record.first.summary.referenceCount).toBe(2);
          expect(record.repeated.summary.referenceCount).toBe(2);
          expect(record.first.summary.kjvPassageQuery).toBe(EXPECTED_QUERY);
          expect(record.repeated.summary.kjvPassageQuery).toBe(EXPECTED_QUERY);
          expect(record.first.summary).toEqual(record.repeated.summary);
          expect(record.after.verseEntriesLoaded).toBe(true);
          expect(record.after.wordVerseIndexLoaded).toBe(true);
          expect(record.originalDiscoveryMethodsPresent).toBe(true);
          samples.push({sample, ...record});
        } finally {
          if (throttle) await throttle.close();
          await context.close();
        }
      }

      const firstTimes = samples.map(item => item.first.elapsedMs);
      const repeatedTimes = samples.map(item => item.repeated.elapsedMs);
      const referenceSummary = samples[0].first.summary;
      expect(samples.every(item => JSON.stringify(item.first.summary) === JSON.stringify(referenceSummary))).toBe(true);
      results.push({
        cpuThrottlingRate:rate,
        sampleCount,
        samples,
        summary:{
          medianFirstLookupMs:Number(median(firstTimes).toFixed(3)),
          p90FirstLookupMs:Number(percentile(firstTimes, 0.90).toFixed(3)),
          medianRepeatedLookupMs:Number(median(repeatedTimes).toFixed(3)),
          p90RepeatedLookupMs:Number(percentile(repeatedTimes, 0.90).toFixed(3)),
          medianFirstToRepeatedRatio:Number((median(firstTimes) / Math.max(0.001, median(repeatedTimes))).toFixed(2)),
          firstLookupMs:firstTimes,
          repeatedLookupMs:repeatedTimes,
          resultStableAcrossFreshWorkers:true,
          everySampleStartedWithColdKjvAssets:true
        }
      });
    }

    const report = {
      scenario:'First and immediate repeated classifySelectionForBlb paragraph lookup in a fresh extension service worker, with worker-target CPU throttling applied before lookup.',
      browser:'Chromium headless extension service worker',
      selectionText:SELECTION_TEXT,
      expectedCriteriaQuery:EXPECTED_QUERY,
      cpuThrottlingRates:CPU_RATES,
      samplesPerRate:sampleCount,
      interpretation:'CPU throttling emulates relative CPU slowdown in Chromium. It does not reproduce a particular older device, its memory pressure, storage, thermal behavior, or CPU architecture.',
      results
    };
    expect(results).toHaveLength(CPU_RATES.length);
    expect(results.every(item => item.summary.resultStableAcrossFreshWorkers && item.summary.everySampleStartedWithColdKjvAssets)).toBe(true);

    const output = JSON.stringify(report, null, 2);
    const outputPath = process.env.BLB_CPU_THROTTLED_KJV_OUTPUT || path.resolve(process.cwd(), 'test-results/cpu-throttled-kjv-paragraph-lookup.json');
    fs.mkdirSync(path.dirname(outputPath), {recursive:true});
    fs.writeFileSync(outputPath, output + '\n');
    await testInfo.attach('cpu-throttled-kjv-paragraph-lookup.json', {
      body:Buffer.from(output),
      contentType:'application/json'
    });
    console.log('BLB_CPU_THROTTLED_KJV_LOOKUP_PROFILE ' + JSON.stringify(report));
    if (process.env.GITHUB_STEP_SUMMARY) {
      const fence = String.fromCharCode(96).repeat(3);
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        '\n## CPU-throttled KJV paragraph lookup profile\n\n' + fence + 'json\n' + output + '\n' + fence + '\n');
    }
  } finally {
    fs.rmSync(tempRoot, {recursive:true, force:true});
  }
});
