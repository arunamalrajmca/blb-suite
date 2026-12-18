const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const sampleCount = Number(process.env.BLB_BLB_MANIFEST_PROFILE_SAMPLES || 31);
const outputPath = path.resolve(
  process.env.BLB_BLB_MANIFEST_PROFILE_OUTPUT ||
  path.join(__dirname, '../../test-results/blb-manifest-content-profile.jsonl')
);

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

test('profile statically matched BLB content bundle with master switch ON and OFF', async ({
  context, extensionStorage, extensionWorker, extensionId
}) => {
  test.setTimeout(10 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_BLB_MANIFEST_PROFILE_SAMPLES must be an integer of at least 11');
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, '');

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
  const cdp = await context.newCDPSession(page);
  const measurements = [];
  const scenarios = [
    { name: 'master OFF', masterEnabled: false },
    { name: 'master ON', masterEnabled: true }
  ];

  try {
    await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>BLB manifest content profile</title></head><body><main><h1>John 3:16</h1><p>For God so loved the world.</p><a href="/kjv/jhn/3/16/">John 3:16</a></main></body></html>'
    }));

    await extensionStorage.set({
      masterEnabled: true,
      redirectEnabled: false,
      pageSelectionButtonSites: {},
      doubleClickBlbSites: {}
    });
    await page.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', { waitUntil: 'domcontentloaded' });
    await cdp.send('Profiler.enable');
    await cdp.send('HeapProfiler.enable');

    for (let sample = 1; sample <= sampleCount; sample++) {
      const offset = (sample - 1) % scenarios.length;
      const ordered = [...scenarios.slice(offset), ...scenarios.slice(0, offset)];
      for (const scenario of ordered) {
        await extensionStorage.set({
          masterEnabled: scenario.masterEnabled,
          redirectEnabled: false,
          pageSelectionButtonSites: {},
          doubleClickBlbSites: {}
        });

        await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
        await cdp.send('Profiler.start');
        const startedAt = Date.now();
        await page.reload({ waitUntil: 'domcontentloaded' });
        // Keep the measured window equivalent for both master states. Readiness
        // probes and assertions run only after the CPU profile has stopped.
        await page.waitForTimeout(250);
        const stopped = await cdp.send('Profiler.stop');
        const elapsedMs = Date.now() - startedAt;

        const readState = async () => {
          const tabs = await extensionWorker.evaluate(() => chrome.tabs.query({}));
          const tab = tabs.find(item => item.url === page.url() || item.pendingUrl === page.url());
          if (!Number.isInteger(tab?.id)) return null;
          const [result] = await extensionWorker.evaluate(async tabId => chrome.scripting.executeScript({
            target: { tabId },
            world: 'ISOLATED',
            func: () => ({
              contentFileExecuted: window.__blbSuiteContentScriptFileExecutedV3 === true,
              contentLoaded: window.__blbSuiteContentScriptLoadedV2 === true,
              pageSelectionModule: typeof globalThis.BLBPageSelectionButtonModule?.initialize === 'function',
              sourceCollectorModule: typeof globalThis.BLBSourcePageCollectorModule?.initialize === 'function',
              verseNavigationModule: typeof globalThis.BLBVerseLinkNavigationModule?.initialize === 'function'
            })
          }), tab.id);
          return result?.result || null;
        };

        const state = await readState();
        expect(state, 'manifest content script should load on BLB for ' + scenario.name).toMatchObject({
          contentFileExecuted: true,
          contentLoaded: true,
          pageSelectionModule: true,
          sourceCollectorModule: true,
          verseNavigationModule: true
        });
        expect(pageErrors, 'page errors during ' + scenario.name).toEqual([]);

        const nodes = new Map(stopped.profile.nodes.map(node => [node.id, node]));
        let extensionSampleCount = 0;
        let sampledExtensionCpuUs = 0;
        const sampledCpuByFile = new Map();
        for (let index = 0; index < (stopped.profile.samples || []).length; index++) {
          const node = nodes.get(stopped.profile.samples[index]);
          const url = node?.callFrame?.url || '';
          if (!url.startsWith('chrome-extension://' + extensionId + '/')) continue;
          extensionSampleCount++;
          const microseconds = Number((stopped.profile.timeDeltas || [])[index] || 0);
          sampledExtensionCpuUs += microseconds;
          const file = url.slice(('chrome-extension://' + extensionId + '/').length).split(/[?#]/)[0];
          sampledCpuByFile.set(file, (sampledCpuByFile.get(file) || 0) + microseconds);
        }

        await cdp.send('HeapProfiler.collectGarbage');
        const heap = await cdp.send('Runtime.getHeapUsage');
        const record = {
          sample,
          scenario: scenario.name,
          masterEnabled: scenario.masterEnabled,
          elapsedMs,
          extensionSampleCount,
          sampledExtensionCpuMs: Number((sampledExtensionCpuUs / 1000).toFixed(3)),
          rendererUsedHeapMiB: Number((heap.usedSize / 1048576).toFixed(3)),
          rendererTotalHeapMiB: Number((heap.totalSize / 1048576).toFixed(3)),
          loadedMarkers: state,
          sampledCpuByFile: [...sampledCpuByFile.entries()]
            .map(([file, microseconds]) => ({ file, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
            .sort((a, b) => b.sampledCpuMs - a.sampledCpuMs)
        };
        measurements.push(record);
        fs.appendFileSync(outputPath, JSON.stringify(record) + '\n');
        console.log('BLB_MANIFEST_CONTENT_PROFILE_SAMPLE ' + JSON.stringify(record));
      }
    }
  } finally {
    await cdp.detach().catch(() => {});
    await page.close().catch(() => {});
  }

  const summaries = {};
  for (const scenario of scenarios) {
    const records = measurements.filter(item => item.scenario === scenario.name);
    expect(records.length, 'sample count for ' + scenario.name).toBe(sampleCount);
    const sampledActivations = records.filter(item => item.extensionSampleCount > 0).length;
    expect(sampledActivations, 'extension CPU samples for ' + scenario.name)
      .toBeGreaterThanOrEqual(Math.ceil(sampleCount * 0.9));
    summaries[scenario.name] = {
      samples: records.length,
      sampledActivations,
      medianElapsedMs: Number(median(records.map(item => item.elapsedMs)).toFixed(1)),
      medianSampledExtensionCpuMs: Number(median(records.map(item => item.sampledExtensionCpuMs)).toFixed(3)),
      medianRendererUsedHeapMiB: Number(median(records.map(item => item.rendererUsedHeapMiB)).toFixed(3)),
      medianRendererTotalHeapMiB: Number(median(records.map(item => item.rendererTotalHeapMiB)).toFixed(3))
    };
  }

  const off = summaries['master OFF'];
  const on = summaries['master ON'];
  const report = {
    scenario: 'static manifest content-script activation on BLB with global master switch OFF versus ON',
    origin: 'https://www.blueletterbible.org/kjv/jhn/3/16/',
    order: '31 paired repetitions; master OFF and ON order alternates each repetition.',
    manifestContentScriptFiles: [
      'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
      'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
      'webster-collector.js', 'source-page-collector.js', 'source-bible-redirect.js',
      'multiverse-copy.js', 'study-reference-capture.js', 'criteria-search-navigation.js',
      'blb-auto-hyperlinker.js', 'blb-passive-new-tab-targets.js', 'blb-draggable-button.js',
      'blb-parse-popup.js', 'blb-verse-link-navigation.js', 'blb-page-selection-button.js',
      'multiverse-handoff.js', 'multiverse-tool-view.js', 'content.js'
    ],
    summaries,
    masterOnMinusOffMedianDelta: {
      sampledExtensionCpuMs: Number((on.medianSampledExtensionCpuMs - off.medianSampledExtensionCpuMs).toFixed(3)),
      rendererUsedHeapMiB: Number((on.medianRendererUsedHeapMiB - off.medianRendererUsedHeapMiB).toFixed(3)),
      elapsedMs: Number((on.medianElapsedMs - off.medianElapsedMs).toFixed(1))
    },
    caveats: [
      'Both states load the same 22-file static manifest bundle; this measures current production behavior, not a guarded candidate.',
      'V8 CPU samples are statistical estimates from a fixed 250 ms post-navigation window.',
      'Renderer heap includes page and isolated-world overhead; it is not extension-object-only memory.',
      'The synthetic BLB-origin fixture avoids network variability but does not measure a full live BLB page.',
      'The master OFF state may still execute top-level script code and module setup; the profile quantifies renderer work but does not prove which work is functionally unnecessary.'
    ]
  };
  fs.appendFileSync(outputPath, JSON.stringify({ summary: report }) + '\n');
  console.log('BLB_MANIFEST_CONTENT_PROFILE_SUMMARY ' + JSON.stringify(report));
});
