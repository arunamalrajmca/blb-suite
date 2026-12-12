const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const sampleCount = Number(process.env.BLB_CONTENT_BUNDLE_PATH_SAMPLES || 31);
const outputPath = path.resolve(
  process.env.BLB_CONTENT_BUNDLE_PATH_OUTPUT ||
  path.join(__dirname, '../../test-results/content-script-bundle-path-profile.jsonl')
);

const scenarios = [
  {
    name: 'no content scripts',
    settings: { pageSelectionButtonSites: {}, doubleClickBlbSites: {}, redirectEnabled: false },
    expectedFiles: [],
    expectedMarkers: { content: false, scriptTagger: false, bibleRef: false, pageSelectionModule: false, selectionCoreDependencies: false }
  },
  {
    name: 'redirect-only bundle',
    settings: { pageSelectionButtonSites: {}, doubleClickBlbSites: {}, redirectEnabled: true },
    expectedFiles: ['redirect-scripttagger.js', 'redirect-bibleref-ranges.js'],
    expectedMarkers: { content: false, scriptTagger: true, bibleRef: true, pageSelectionModule: false, selectionCoreDependencies: false }
  },
  {
    name: 'full feature bundle — Show on BLB page button',
    settings: { pageSelectionButtonSites: { 'example.com': true }, doubleClickBlbSites: {}, redirectEnabled: false },
    expectedFiles: [
      'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
      'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
      'webster-collector.js', 'source-page-collector.js', 'source-bible-redirect.js',
      'multiverse-copy.js', 'study-reference-capture.js', 'criteria-search-navigation.js',
      'blb-auto-hyperlinker.js', 'blb-passive-new-tab-targets.js', 'blb-draggable-button.js',
      'blb-parse-popup.js', 'blb-verse-link-navigation.js', 'blb-page-selection-button.js',
      'multiverse-handoff.js', 'multiverse-tool-view.js', 'content.js'
    ],
    expectedMarkers: { content: true, scriptTagger: false, bibleRef: false, pageSelectionModule: true, selectionCoreDependencies: true }
  },
  {
    name: 'reduced Show on BLB selection-core bundle — test-only',
    settings: { pageSelectionButtonSites: { 'example.com': true }, doubleClickBlbSites: {}, redirectEnabled: false },
    registrationOverride: true,
    expectedFiles: [
      'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
      'reference-core.js', 'kings-bible-collector.js', 'source-bible-redirect.js',
      'blb-draggable-button.js', 'blb-page-selection-button.js', 'content.js'
    ],
    expectedMarkers: { content: true, scriptTagger: false, bibleRef: false, pageSelectionModule: true, selectionCoreDependencies: true }
  }
];

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

test('profile feature-specific content-script activation paths and retained renderer heap', async ({
  context, extensionStorage, extensionWorker, extensionId
}) => {
  test.setTimeout(20 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_CONTENT_BUNDLE_PATH_SAMPLES must be an integer of at least 11');
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, '');
  const measurements = [];

  // Keep one same-origin tab alive while changing settings. This lets the
  // production redirect-enable path register scripts for an already-open tab,
  // and lets each opt-out finish unregistering before the next document reload.
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: {},
    doubleClickBlbSites: {},
    redirectEnabled: false
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
  const cdp = await context.newCDPSession(page);
  try {
    await page.route('https://example.com/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>Content bundle path profile</title></head><body><main>John 3:16 Bundle path fixture</main></body></html>'
    }));
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await cdp.send('Profiler.enable');
    await cdp.send('HeapProfiler.enable');

    for (let sample = 1; sample <= sampleCount; sample++) {
      // Rotate the first scenario to reduce systematic warm-up and ordering bias.
      const offset = (sample - 1) % scenarios.length;
      const orderedScenarios = [...scenarios.slice(offset), ...scenarios.slice(0, offset)];
      for (const scenario of orderedScenarios) {
        // A test-only candidate registration must not leak into the next path.
        await extensionWorker.evaluate(async () => {
          const registrations = await chrome.scripting.getRegisteredContentScripts();
          const ids = registrations
            .filter(item => item.id === 'blb-feature-profile-selection-core')
            .map(item => item.id);
          if (ids.length) await chrome.scripting.unregisterContentScripts({ ids });
        });
        await extensionStorage.set({
          masterEnabled: true,
          ...scenario.settings
        });

        const registeredFiles = [...scenario.expectedFiles];
        const expectedFiles = [...registeredFiles].sort();
        // Verify the registration transition while the existing tab is still
        // open; only then reload to measure the new document's actual activation.
        if (scenario.registrationOverride) {
          // The reduced set is deliberately registered only by this test. The
          // production selector remains unchanged and is first verified to
          // request the full bundle for the same enabled preference.
          const productionFiles = [...scenarios.find(item => item.name === 'full feature bundle — Show on BLB page button').expectedFiles].sort();
          await expect.poll(async () => extensionWorker.evaluate(async () => {
            const registrations = await chrome.scripting.getRegisteredContentScripts();
            return registrations
              .filter(item => (item.matches || []).includes('https://example.com/*'))
              .flatMap(item => item.js || [])
              .sort();
          }), { timeout: 15000, message: 'production full bundle should register before test override' })
            .toEqual(productionFiles);
          await extensionWorker.evaluate(async files => {
            const registrations = await chrome.scripting.getRegisteredContentScripts();
            const ids = registrations
              .filter(item => (item.matches || []).includes('https://example.com/*'))
              .map(item => item.id);
            if (ids.length) await chrome.scripting.unregisterContentScripts({ ids });
            await chrome.scripting.registerContentScripts([{
              id: 'blb-feature-profile-selection-core',
              matches: ['https://example.com/*'],
              js: files,
              runAt: 'document_start',
              persistAcrossSessions: false
            }]);
          }, registeredFiles);
        }

        await expect.poll(async () => extensionWorker.evaluate(async () => {
          const registrations = await chrome.scripting.getRegisteredContentScripts();
          return registrations
            .filter(item => (item.matches || []).includes('https://example.com/*'))
            .flatMap(item => item.js || [])
            .sort();
        }), { timeout: 15000, message: 'registered scripts should match ' + scenario.name })
          .toEqual(expectedFiles);

        await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
        await cdp.send('Profiler.start');
        const startedAt = Date.now();
        await page.reload({ waitUntil: 'domcontentloaded' });

        // Keep the measured CPU window free of the extension-injected readiness
        // probe. Navigation and a fixed post-navigation interval are measured;
        // marker verification runs only after the CPU profile has stopped.
        await page.waitForTimeout(250);
        const stopped = await cdp.send('Profiler.stop');
        const elapsedMs = Date.now() - startedAt;
        const readMarkers = () => extensionWorker.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ url: 'https://example.com/' });
          if (!Number.isInteger(tab?.id)) return null;
          const [result] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'ISOLATED',
            func: () => ({
              content: window.__blbSuiteContentScriptLoadedV2 === true,
              scriptTagger: globalThis.__blbSuiteScriptTaggerRedirectLoaded === true,
              bibleRef: globalThis.__blbSuiteBibleRefRangeRedirectLoaded === true,
              pageSelectionModule: typeof globalThis.BLBPageSelectionButtonModule?.initialize === 'function',
              selectionCoreDependencies: typeof globalThis.BLBSourceBibleRedirectModule?.initialize === 'function' &&
                typeof globalThis.BLBKingsBibleCollector?.initialize === 'function'
            })
          });
          return result?.result || null;
        });
        await expect.poll(readMarkers, { timeout: 15000, message: 'isolated-world scripts should activate for ' + scenario.name })
          .toEqual(scenario.expectedMarkers);
        if (scenario.expectedMarkers.pageSelectionModule) {
          await page.locator('main').evaluate(element => {
            const textNode = element.firstChild;
            const text = textNode?.textContent || '';
            const start = text.indexOf('John 3:16');
            if (!textNode || start < 0) throw new Error('selection fixture text is missing');
            const range = document.createRange();
            range.setStart(textNode, start);
            range.setEnd(textNode, start + 'John 3:16'.length);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
          });
          await expect(page.locator('#blb-suite-page-selection-button'), scenario.name + '; page errors: ' + pageErrors.join(' | '))
            .toBeVisible({ timeout: 5000 });
        }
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
          elapsedMs,
          extensionSampleCount,
          sampledExtensionCpuMs: Number((sampledExtensionCpuUs / 1000).toFixed(3)),
          rendererUsedHeapMiB: Number((heap.usedSize / 1048576).toFixed(3)),
          rendererTotalHeapMiB: Number((heap.totalSize / 1048576).toFixed(3)),
          registeredScriptFiles: expectedFiles,
          sampledCpuByFile: [...sampledCpuByFile.entries()]
            .map(([file, microseconds]) => ({ file, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
            .sort((a, b) => b.sampledCpuMs - a.sampledCpuMs)
        };
        measurements.push(record);
        fs.appendFileSync(outputPath, JSON.stringify(record) + '\n');
        console.log('BLB_CONTENT_BUNDLE_PATH_SAMPLE ' + JSON.stringify(record));
      }
    }
  } finally {
    await cdp.detach().catch(() => {});
    await page.close();
  }

  const summaries = {};
  for (const scenario of scenarios) {
    const records = measurements.filter(item => item.scenario === scenario.name);
    expect(records.length).toBe(sampleCount);
    const sampledActivations = records.filter(item => item.extensionSampleCount > 0).length;
    // The no-script baseline must remain empty. The redirect handlers are very
    // small, so their sampled CPU coverage is reported rather than hard-gated.
    if (scenario.name === 'no content scripts') {
      expect(sampledActivations).toBe(0);
    }
    if (scenario.name === 'full feature bundle — Show on BLB page button') {
      expect(sampledActivations).toBeGreaterThanOrEqual(Math.ceil(sampleCount * 0.9));
    }
    summaries[scenario.name] = {
      samples: records.length,
      sampledActivations,
      medianElapsedMs: Number(median(records.map(item => item.elapsedMs)).toFixed(1)),
      medianSampledExtensionCpuMs: Number(median(records.map(item => item.sampledExtensionCpuMs)).toFixed(3)),
      medianRendererUsedHeapMiB: Number(median(records.map(item => item.rendererUsedHeapMiB)).toFixed(3)),
      medianRendererTotalHeapMiB: Number(median(records.map(item => item.rendererTotalHeapMiB)).toFixed(3)),
      registeredScriptFiles: scenario.expectedFiles
    };
  }

  const report = {
    scenario: 'same-origin content-script activation comparison, including a test-only reduced selection-core registration',
    origin: 'https://example.com/',
    order: '31 repetitions per scenario; scenario order rotates each repetition. The reduced selection-core bundle is registered only by this test after confirming production still requests the full bundle.',
    caveats: [
      'V8 CPU samples are approximate; the readiness probe runs after profiling stops and is excluded.',
      'The redirect-only scripts are very short; their sample coverage is reported but not used as a pass/fail threshold.',
      'Renderer heap is process/document-level and includes browser/isolated-world overhead; it is not a per-extension-object heap measurement.',
      'The profile reloads one same-origin tab after each settings/registration transition to avoid stale registration races.',
      'The reduced selection-core list is a test-only candidate, not a production registration path. It is accepted only when required isolated-world dependencies load and the Show on BLB button responds to a real selected Bible reference.'
    ],
    summaries
  };
  fs.appendFileSync(outputPath, JSON.stringify({ summary: report }) + '\n');
  console.log('BLB_CONTENT_BUNDLE_PATH_SUMMARY ' + JSON.stringify(report));
});
