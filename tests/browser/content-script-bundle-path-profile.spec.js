const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const sampleCount = Number(process.env.BLB_CONTENT_BUNDLE_PATH_SAMPLES || 31);
const manifestSampleCount = Number(process.env.BLB_BLB_MANIFEST_PROFILE_SAMPLES || 31);
const outputPath = path.resolve(
  process.env.BLB_CONTENT_BUNDLE_PATH_OUTPUT ||
  path.join(__dirname, '../../test-results/content-script-bundle-path-profile.jsonl')
);
const sourceCollectorSampleCount = Number(process.env.BLB_SOURCE_COLLECTOR_BUNDLE_SAMPLES || 31);
const sourceCollectorOutputPath = path.resolve(
  process.env.BLB_SOURCE_COLLECTOR_BUNDLE_OUTPUT ||
  path.join(__dirname, '../../test-results/source-page-collector-bundle-profile.jsonl')
);
const websterCollectorSampleCount = Number(process.env.BLB_WEBSTER_COLLECTOR_BUNDLE_SAMPLES || 31);
const websterCollectorOutputPath = path.resolve(
  process.env.BLB_WEBSTER_COLLECTOR_BUNDLE_OUTPUT ||
  path.join(__dirname, '../../test-results/webster-collector-bundle-profile.jsonl')
);
const kingsBibleCollectorSampleCount = Number(process.env.BLB_KINGS_BIBLE_COLLECTOR_BUNDLE_SAMPLES || 31);
const kingsBibleCollectorOutputPath = path.resolve(
  process.env.BLB_KINGS_BIBLE_COLLECTOR_BUNDLE_OUTPUT ||
  path.join(__dirname, '../../test-results/kings-bible-collector-bundle-profile.jsonl')
);
const dailyVersesCollectorSampleCount = Number(process.env.BLB_DAILYVERSES_COLLECTOR_BUNDLE_SAMPLES || 31);
const dailyVersesCollectorOutputPath = path.resolve(
  process.env.BLB_DAILYVERSES_COLLECTOR_BUNDLE_OUTPUT ||
  path.join(__dirname, '../../test-results/dailyverses-collector-bundle-profile.jsonl')
);
const kingsBibleConcordanceSampleCount = Number(process.env.BLB_KINGS_BIBLE_CONCORDANCE_BUNDLE_SAMPLES || 31);
const kingsBibleConcordanceOutputPath = path.resolve(
  process.env.BLB_KINGS_BIBLE_CONCORDANCE_BUNDLE_OUTPUT ||
  path.join(__dirname, '../../test-results/kings-bible-concordance-bundle-profile.jsonl')
);

const specialSourceCollectorSampleCount = Number(process.env.BLB_SPECIAL_SOURCE_COLLECTOR_BUNDLE_SAMPLES || 31);
const specialSourceCollectorOutputPath = path.resolve(
  process.env.BLB_SPECIAL_SOURCE_COLLECTOR_BUNDLE_OUTPUT ||
  path.join(__dirname, '../../test-results/special-source-collector-bundle-profile.jsonl')
);
const studyCaptureProfileSampleCount = Number(process.env.BLB_STUDY_CAPTURE_PROFILE_SAMPLES || 31);
const studyCaptureProfileOutputPath = path.resolve(
  process.env.BLB_STUDY_CAPTURE_PROFILE_OUTPUT ||
  path.join(__dirname, '../../test-results/study-capture-active-idle-profile.jsonl')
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


test('profile full versus reduced source-page collector activation and behavior', async ({
  context, extensionStorage, extensionWorker, extensionId
}) => {
  test.setTimeout(20 * 60 * 1000);
  if (!Number.isInteger(sourceCollectorSampleCount) || sourceCollectorSampleCount < 11) {
    throw new Error('BLB_SOURCE_COLLECTOR_BUNDLE_SAMPLES must be an integer of at least 11');
  }

  const pattern = 'https://www.gotquestions.org/*';
  const fullFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'webster-collector.js', 'source-page-collector.js', 'source-bible-redirect.js',
    'multiverse-copy.js', 'study-reference-capture.js', 'criteria-search-navigation.js',
    'blb-auto-hyperlinker.js', 'blb-passive-new-tab-targets.js', 'blb-draggable-button.js',
    'blb-parse-popup.js', 'blb-verse-link-navigation.js', 'blb-page-selection-button.js',
    'multiverse-handoff.js', 'multiverse-tool-view.js', 'content.js',
    'redirect-scripttagger.js', 'redirect-bibleref-ranges.js'
  ];
  const reducedFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'source-page-collector.js', 'source-bible-redirect.js', 'blb-draggable-button.js',
    'blb-page-selection-button.js', 'content.js'
  ];
  const variants = [
    { name: 'production source-page collector bundle', files: fullFiles },
    { name: 'reduced source-page collector core — test-only', files: reducedFiles }
  ];
  fs.mkdirSync(path.dirname(sourceCollectorOutputPath), { recursive: true });
  fs.writeFileSync(sourceCollectorOutputPath, '');
  const measurements = [];

  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'gotquestions.org': true },
    doubleClickBlbSites: {},
    redirectEnabled: false,
    __blbTestSourceCollectorRefs: []
  });
  await extensionWorker.evaluate(() => {
    if (!globalThis.__blbSourceCollectorCapture) {
      globalThis.__blbSourceCollectorCapture = message => {
        if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
          void chrome.storage.local.set({ __blbTestSourceCollectorRefs: message.refs || [] });
        }
      };
      chrome.runtime.onMessage.addListener(globalThis.__blbSourceCollectorCapture);
    }
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
  const cdp = await context.newCDPSession(page);
  const extensionRegistrationId = await extensionWorker.evaluate(value => runtimeContentScriptIdForPattern(value), pattern);
  try {
    await context.route('https://www.gotquestions.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>Got Questions bundle profile</title></head><body><main><h1>Fixture article</h1><a href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a><a href="https://www.blueletterbible.org/kjv/jhn/3/16/">Duplicate John 3:16</a><a href="#" data-bible-ref-link="Romans_8:1|KJV">8:1</a><a href="https://www.blueletterbible.org/search/search.cfm?Criteria=grace">Search grace</a></main></body></html>'
    }));
    await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>BLB fixture</title></head><body>BLB fixture</body></html>'
    }));
    await page.goto('https://www.gotquestions.org/fixture-article.html', { waitUntil: 'domcontentloaded' });
    await expect.poll(async () => extensionWorker.evaluate(async id => {
      const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      return registration?.js || [];
    }, extensionRegistrationId), { timeout: 20000, message: 'production source-page collector bundle should register' })
      .toEqual(fullFiles);

    await cdp.send('Profiler.enable');
    await cdp.send('HeapProfiler.enable');

    for (let sample = 1; sample <= sourceCollectorSampleCount; sample++) {
      const orderedVariants = sample % 2 === 1 ? variants : [...variants].reverse();
      for (const variant of orderedVariants) {
        // Update only the isolated-world registration. GotQuestions' independent
        // MAIN-world click guard remains identical in both comparison variants.
        await extensionWorker.evaluate(async ({ id, files }) => {
          await chrome.scripting.updateContentScripts([{
            id,
            js: files,
            runAt: 'document_start'
          }]);
        }, { id: extensionRegistrationId, files: variant.files });
        await expect.poll(async () => extensionWorker.evaluate(async id => {
          const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
          return registration?.js || [];
        }, extensionRegistrationId), { timeout: 15000, message: 'registered source-page scripts should match ' + variant.name })
          .toEqual(variant.files);

        await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
        await cdp.send('Profiler.start');
        const startedAt = Date.now();
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(250);
        const stopped = await cdp.send('Profiler.stop');
        const elapsedMs = Date.now() - startedAt;

        const readMarkers = () => extensionWorker.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ url: 'https://www.gotquestions.org/fixture-article.html' });
          if (!Number.isInteger(tab?.id)) return null;
          const [result] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'ISOLATED',
            func: () => ({
              content: window.__blbSuiteContentScriptLoadedV2 === true,
              collectorModule: typeof globalThis.BLBSourcePageCollectorModule?.initialize === 'function',
              collectorRegistry: globalThis.BLBSourcePageCollectorSites?.['gotquestions.org']?.id === 'gotquestions',
              sourceBibleRedirect: typeof globalThis.BLBSourceBibleRedirectModule?.initialize === 'function',
              kingsBibleCollector: typeof globalThis.BLBKingsBibleCollector?.initialize === 'function',
              pageSelectionModule: typeof globalThis.BLBPageSelectionButtonModule?.initialize === 'function'
            })
          });
          return result?.result || null;
        });
        await expect.poll(readMarkers, { timeout: 15000, message: 'source-page collector dependencies should activate for ' + variant.name })
          .toEqual({
            content: true,
            collectorModule: true,
            collectorRegistry: true,
            sourceBibleRedirect: true,
            kingsBibleCollector: true,
            pageSelectionModule: true
          });

        const button = page.locator('#blb-suite-gotquestions-multiverse');
        await expect(button, variant.name + '; page errors: ' + pageErrors.join(' | '))
          .toHaveText('Open Bible References in BLB', { timeout: 10000 });
        await extensionStorage.set({ __blbTestSourceCollectorRefs: [] });
        await button.click();
        await expect.poll(async () => extensionWorker.evaluate(async () => {
          const saved = await chrome.storage.local.get({ __blbTestSourceCollectorRefs: [] });
          return saved.__blbTestSourceCollectorRefs.length;
        }), { timeout: 10000, message: 'source-page collector should capture the same Bible references' })
          .toBe(2);
        const refs = await extensionWorker.evaluate(async () => {
          const saved = await chrome.storage.local.get({ __blbTestSourceCollectorRefs: [] });
          return saved.__blbTestSourceCollectorRefs.map(ref => ({
            book: ref.book,
            chapter: ref.chapter,
            from: ref.from,
            url: ref.url
          }));
        });
        expect(refs).toEqual([
          { book: 'john', chapter: 3, from: 16, url: 'https://www.blueletterbible.org/kjv/jhn/3/16/' },
          { book: 'romans', chapter: 8, from: 1, url: 'https://www.blueletterbible.org/kjv/rom/8/1/' }
        ]);
        // The production message handler may open a BLB tab. Close auxiliary
        // pages after the capture so repeated samples do not accumulate tabs.
        await page.waitForTimeout(100);
        for (const extraPage of context.pages()) {
          if (extraPage !== page) await extraPage.close().catch(() => {});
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
          scenario: variant.name,
          elapsedMs,
          extensionSampleCount,
          sampledExtensionCpuMs: Number((sampledExtensionCpuUs / 1000).toFixed(3)),
          rendererUsedHeapMiB: Number((heap.usedSize / 1048576).toFixed(3)),
          rendererTotalHeapMiB: Number((heap.totalSize / 1048576).toFixed(3)),
          registeredScriptFiles: variant.files,
          sampledCpuByFile: [...sampledCpuByFile.entries()]
            .map(([file, microseconds]) => ({ file, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
            .sort((a, b) => b.sampledCpuMs - a.sampledCpuMs)
        };
        measurements.push(record);
        fs.appendFileSync(sourceCollectorOutputPath, JSON.stringify(record) + '\n');
        console.log('BLB_SOURCE_COLLECTOR_BUNDLE_PATH_SAMPLE ' + JSON.stringify(record));
      }
    }
  } finally {
    await cdp.detach().catch(() => {});
    await page.close();
  }

  const summaries = {};
  for (const variant of variants) {
    const records = measurements.filter(item => item.scenario === variant.name);
    expect(records.length).toBe(sourceCollectorSampleCount);
    const sampledActivations = records.filter(item => item.extensionSampleCount > 0).length;
    expect(sampledActivations).toBeGreaterThanOrEqual(Math.ceil(sourceCollectorSampleCount * 0.9));
    summaries[variant.name] = {
      samples: records.length,
      sampledActivations,
      medianElapsedMs: Number(median(records.map(item => item.elapsedMs)).toFixed(1)),
      medianSampledExtensionCpuMs: Number(median(records.map(item => item.sampledExtensionCpuMs)).toFixed(3)),
      medianRendererUsedHeapMiB: Number(median(records.map(item => item.rendererUsedHeapMiB)).toFixed(3)),
      medianRendererTotalHeapMiB: Number(median(records.map(item => item.rendererTotalHeapMiB)).toFixed(3)),
      registeredScriptFiles: variant.files
    };
  }
  const report = {
    scenario: 'same-origin GotQuestions source-page collector activation comparison',
    origin: 'https://www.gotquestions.org/fixture-article.html',
    order: '31 paired repetitions; full and reduced variants alternate first each repetition. The independent MAIN-world click guard is unchanged.',
    caveats: [
      'V8 CPU samples are approximate; readiness and behavior probes run after profiling stops and are excluded.',
      'Renderer heap is process/document-level and includes page and isolated-world overhead; it is not extension-object-only memory.',
      'The reduced candidate is test-only and qualifies the GotQuestions source-page collector path only.',
      'The test updates the isolated-world registration for this profile; production registration and the separate MAIN-world guard are not changed.'
    ],
    summaries
  };
  fs.appendFileSync(sourceCollectorOutputPath, JSON.stringify({ summary: report }) + '\n');
  console.log('BLB_SOURCE_COLLECTOR_BUNDLE_PATH_SUMMARY ' + JSON.stringify(report));
});


test('profile full versus reduced Webster collector activation and behavior', async ({
  context, extensionStorage, extensionWorker, extensionId
}) => {
  test.setTimeout(20 * 60 * 1000);
  if (!Number.isInteger(websterCollectorSampleCount) || websterCollectorSampleCount < 11) {
    throw new Error('BLB_WEBSTER_COLLECTOR_BUNDLE_SAMPLES must be an integer of at least 11');
  }

  const pattern = 'https://webstersdictionary1828.com/*';
  const fullFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'webster-collector.js', 'source-page-collector.js', 'source-bible-redirect.js',
    'multiverse-copy.js', 'study-reference-capture.js', 'criteria-search-navigation.js',
    'blb-auto-hyperlinker.js', 'blb-passive-new-tab-targets.js', 'blb-draggable-button.js',
    'blb-parse-popup.js', 'blb-verse-link-navigation.js', 'blb-page-selection-button.js',
    'multiverse-handoff.js', 'multiverse-tool-view.js', 'content.js',
    'redirect-scripttagger.js', 'redirect-bibleref-ranges.js'
  ];
  const reducedFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'webster-collector.js', 'source-bible-redirect.js', 'blb-draggable-button.js',
    'blb-page-selection-button.js', 'content.js'
  ];
  const variants = [
    { name: 'production Webster collector bundle', files: fullFiles },
    { name: 'reduced Webster collector core — test-only', files: reducedFiles }
  ];
  fs.mkdirSync(path.dirname(websterCollectorOutputPath), { recursive: true });
  fs.writeFileSync(websterCollectorOutputPath, '');
  const measurements = [];

  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'webstersdictionary1828.com': true },
    doubleClickBlbSites: {},
    redirectEnabled: false,
    __blbTestWebsterCollectorRefs: []
  });
  await extensionWorker.evaluate(() => {
    if (!globalThis.__blbWebsterCollectorCapture) {
      globalThis.__blbWebsterCollectorCapture = message => {
        if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
          void chrome.storage.local.set({ __blbTestWebsterCollectorRefs: message.refs || [] });
        }
      };
      chrome.runtime.onMessage.addListener(globalThis.__blbWebsterCollectorCapture);
    }
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
  const cdp = await context.newCDPSession(page);
  const extensionRegistrationId = await extensionWorker.evaluate(value => runtimeContentScriptIdForPattern(value), pattern);
  try {
    await context.route('https://webstersdictionary1828.com/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>Webster bundle profile</title></head><body><main><h1>Faith</h1><a class="bible">John 3:16</a><a class="bible">John 3:16</a><a class="bible">Romans 8:1</a></main></body></html>'
    }));
    await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>BLB fixture</title></head><body>BLB fixture</body></html>'
    }));
    await page.goto('https://webstersdictionary1828.com/dictionary/faith', { waitUntil: 'domcontentloaded' });
    await expect.poll(async () => extensionWorker.evaluate(async id => {
      const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      return registration?.js || [];
    }, extensionRegistrationId), { timeout: 20000, message: 'production Webster collector bundle should register' })
      .toEqual(fullFiles);

    await cdp.send('Profiler.enable');
    await cdp.send('HeapProfiler.enable');

    for (let sample = 1; sample <= websterCollectorSampleCount; sample++) {
      const orderedVariants = sample % 2 === 1 ? variants : [...variants].reverse();
      for (const variant of orderedVariants) {
        await extensionWorker.evaluate(async ({ id, files }) => {
          await chrome.scripting.updateContentScripts([{
            id,
            js: files,
            runAt: 'document_start'
          }]);
        }, { id: extensionRegistrationId, files: variant.files });
        await expect.poll(async () => extensionWorker.evaluate(async id => {
          const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
          return registration?.js || [];
        }, extensionRegistrationId), { timeout: 15000, message: 'registered Webster scripts should match ' + variant.name })
          .toEqual(variant.files);

        await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
        await cdp.send('Profiler.start');
        const startedAt = Date.now();
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(250);
        const stopped = await cdp.send('Profiler.stop');
        const elapsedMs = Date.now() - startedAt;

        const readMarkers = () => extensionWorker.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ url: 'https://webstersdictionary1828.com/dictionary/faith' });
          if (!Number.isInteger(tab?.id)) return null;
          const [result] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'ISOLATED',
            func: () => ({
              content: window.__blbSuiteContentScriptLoadedV2 === true,
              websterModule: typeof globalThis.BLBWebsterCollectorModule?.initialize === 'function',
              websterRegistry: globalThis.BLBSourcePageCollectorSites?.['webstersdictionary1828.com']?.collectorModule === 'webster',
              sourceBibleRedirect: typeof globalThis.BLBSourceBibleRedirectModule?.initialize === 'function',
              kingsBibleCollector: typeof globalThis.BLBKingsBibleCollector?.initialize === 'function',
              pageSelectionModule: typeof globalThis.BLBPageSelectionButtonModule?.initialize === 'function'
            })
          });
          return result?.result || null;
        });
        await expect.poll(readMarkers, { timeout: 15000, message: 'Webster collector dependencies should activate for ' + variant.name })
          .toEqual({
            content: true,
            websterModule: true,
            websterRegistry: true,
            sourceBibleRedirect: true,
            kingsBibleCollector: true,
            pageSelectionModule: true
          });

        const button = page.locator('#blb-suite-webster-multiverse');
        await expect(button, variant.name + '; page errors: ' + pageErrors.join(' | '))
          .toHaveText('Open Bible References in BLB', { timeout: 10000 });
        await extensionStorage.set({ __blbTestWebsterCollectorRefs: [] });
        await button.click();
        await expect.poll(async () => extensionWorker.evaluate(async () => {
          const saved = await chrome.storage.local.get({ __blbTestWebsterCollectorRefs: [] });
          return saved.__blbTestWebsterCollectorRefs.length;
        }), { timeout: 10000, message: 'Webster collector should capture the same Bible references' })
          .toBe(2);
        const refs = await extensionWorker.evaluate(async () => {
          const saved = await chrome.storage.local.get({ __blbTestWebsterCollectorRefs: [] });
          return saved.__blbTestWebsterCollectorRefs.map(ref => ({
            book: String(ref.book || '').toLowerCase(),
            chapter: ref.chapter,
            from: ref.from,
            url: ref.url
          }));
        });
        expect(refs).toEqual([
          { book: 'john', chapter: 3, from: 16, url: 'https://www.blueletterbible.org/kjv/jhn/3/16/' },
          { book: 'romans', chapter: 8, from: 1, url: 'https://www.blueletterbible.org/kjv/rom/8/1/' }
        ]);
        await expect(page.locator('#blb-suite-webster-status'))
          .toContainText('Opening 2 Bible references in BLB MultiVerse');
        await page.waitForTimeout(100);
        for (const extraPage of context.pages()) {
          if (extraPage !== page) await extraPage.close().catch(() => {});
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
          scenario: variant.name,
          elapsedMs,
          extensionSampleCount,
          sampledExtensionCpuMs: Number((sampledExtensionCpuUs / 1000).toFixed(3)),
          rendererUsedHeapMiB: Number((heap.usedSize / 1048576).toFixed(3)),
          rendererTotalHeapMiB: Number((heap.totalSize / 1048576).toFixed(3)),
          registeredScriptFiles: variant.files,
          sampledCpuByFile: [...sampledCpuByFile.entries()]
            .map(([file, microseconds]) => ({ file, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
            .sort((a, b) => b.sampledCpuMs - a.sampledCpuMs)
        };
        measurements.push(record);
        fs.appendFileSync(websterCollectorOutputPath, JSON.stringify(record) + '\n');
        console.log('BLB_WEBSTER_COLLECTOR_BUNDLE_PATH_SAMPLE ' + JSON.stringify(record));
      }
    }
  } finally {
    await cdp.detach().catch(() => {});
    await page.close();
  }

  const summaries = {};
  for (const variant of variants) {
    const records = measurements.filter(item => item.scenario === variant.name);
    expect(records.length).toBe(websterCollectorSampleCount);
    const sampledActivations = records.filter(item => item.extensionSampleCount > 0).length;
    expect(sampledActivations).toBeGreaterThanOrEqual(Math.ceil(websterCollectorSampleCount * 0.9));
    summaries[variant.name] = {
      samples: records.length,
      sampledActivations,
      medianElapsedMs: Number(median(records.map(item => item.elapsedMs)).toFixed(1)),
      medianSampledExtensionCpuMs: Number(median(records.map(item => item.sampledExtensionCpuMs)).toFixed(3)),
      medianRendererUsedHeapMiB: Number(median(records.map(item => item.rendererUsedHeapMiB)).toFixed(3)),
      medianRendererTotalHeapMiB: Number(median(records.map(item => item.rendererTotalHeapMiB)).toFixed(3)),
      registeredScriptFiles: variant.files
    };
  }
  const report = {
    scenario: 'same-origin Webster 1828 collector activation comparison',
    origin: 'https://webstersdictionary1828.com/dictionary/faith',
    order: '31 paired repetitions; full and reduced variants alternate first each repetition.',
    caveats: [
      'V8 CPU samples are approximate; readiness and behavior probes run after profiling stops and are excluded.',
      'Renderer heap is process/document-level and includes page and isolated-world overhead; it is not extension-object-only memory.',
      'The reduced candidate is test-only and qualifies the Webster 1828 dictionary collector path only.',
      'The test updates only the isolated-world registration; production registration is unchanged.'
    ],
    summaries
  };
  fs.appendFileSync(websterCollectorOutputPath, JSON.stringify({ summary: report }) + '\n');
  console.log('BLB_WEBSTER_COLLECTOR_BUNDLE_PATH_SUMMARY ' + JSON.stringify(report));
});


test('profile full versus reduced Kings Bible collector activation and behavior', async ({
  context, extensionStorage, extensionWorker, extensionId
}) => {
  test.setTimeout(20 * 60 * 1000);
  if (!Number.isInteger(kingsBibleCollectorSampleCount) || kingsBibleCollectorSampleCount < 11) {
    throw new Error('BLB_KINGS_BIBLE_COLLECTOR_BUNDLE_SAMPLES must be an integer of at least 11');
  }

  const pattern = 'https://thekingsbible.com/*';
  const fullFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'webster-collector.js', 'source-page-collector.js', 'source-bible-redirect.js',
    'multiverse-copy.js', 'study-reference-capture.js', 'criteria-search-navigation.js',
    'blb-auto-hyperlinker.js', 'blb-passive-new-tab-targets.js', 'blb-draggable-button.js',
    'blb-parse-popup.js', 'blb-verse-link-navigation.js', 'blb-page-selection-button.js',
    'multiverse-handoff.js', 'multiverse-tool-view.js', 'content.js',
    'redirect-scripttagger.js', 'redirect-bibleref-ranges.js'
  ];
  const reducedFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'source-bible-redirect.js', 'blb-draggable-button.js',
    'blb-page-selection-button.js', 'content.js'
  ];
  const variants = [
    { name: 'production Kings Bible collector bundle', files: fullFiles },
    { name: 'reduced Kings Bible collector core — test-only', files: reducedFiles }
  ];
  fs.mkdirSync(path.dirname(kingsBibleCollectorOutputPath), { recursive: true });
  fs.writeFileSync(kingsBibleCollectorOutputPath, '');
  const measurements = [];

  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'thekingsbible.com': true },
    doubleClickBlbSites: {},
    redirectEnabled: false,
    __blbTestKingsBibleRefs: []
  });
  await extensionWorker.evaluate(() => {
    if (!globalThis.__blbKingsBibleCollectorCapture) {
      globalThis.__blbKingsBibleCollectorCapture = message => {
        if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
          void chrome.storage.local.set({ __blbTestKingsBibleRefs: message.refs || [] });
        }
      };
      chrome.runtime.onMessage.addListener(globalThis.__blbKingsBibleCollectorCapture);
    }
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
  const cdp = await context.newCDPSession(page);
  const extensionRegistrationId = await extensionWorker.evaluate(value => runtimeContentScriptIdForPattern(value), pattern);
  try {
    await context.route('https://thekingsbible.com/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>Kings Bible bundle profile</title></head><body><main><h1>Faith</h1><a class="bible">Genesis 1:1</a><a class="bible">Genesis 1:1</a><a class="bible">Exodus 2:3</a></main></body></html>'
    }));
    await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>BLB fixture</title></head><body>BLB fixture</body></html>'
    }));
    await page.goto('https://thekingsbible.com/Dictionary/faith', { waitUntil: 'domcontentloaded' });
    await expect.poll(async () => extensionWorker.evaluate(async id => {
      const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      return registration?.js || [];
    }, extensionRegistrationId), { timeout: 20000, message: 'production Kings Bible collector bundle should register' })
      .toEqual(fullFiles);

    await cdp.send('Profiler.enable');
    await cdp.send('HeapProfiler.enable');

    for (let sample = 1; sample <= kingsBibleCollectorSampleCount; sample++) {
      const orderedVariants = sample % 2 === 1 ? variants : [...variants].reverse();
      for (const variant of orderedVariants) {
        await extensionWorker.evaluate(async ({ id, files }) => {
          await chrome.scripting.updateContentScripts([{
            id,
            js: files,
            runAt: 'document_start'
          }]);
        }, { id: extensionRegistrationId, files: variant.files });
        await expect.poll(async () => extensionWorker.evaluate(async id => {
          const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
          return registration?.js || [];
        }, extensionRegistrationId), { timeout: 15000, message: 'registered Kings Bible scripts should match ' + variant.name })
          .toEqual(variant.files);

        await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
        await cdp.send('Profiler.start');
        const startedAt = Date.now();
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(250);
        const stopped = await cdp.send('Profiler.stop');
        const elapsedMs = Date.now() - startedAt;

        const readMarkers = () => extensionWorker.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ url: 'https://thekingsbible.com/Dictionary/faith' });
          if (!Number.isInteger(tab?.id)) return null;
          const [result] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'ISOLATED',
            func: () => ({
              content: window.__blbSuiteContentScriptLoadedV2 === true,
              kingsBibleModule: typeof globalThis.BLBKingsBibleCollector?.initialize === 'function',
              kingsBibleRegistry: globalThis.BLBSourcePageCollectorSites?.['thekingsbible.com']?.collectorModule === 'kings-bible',
              sourceBibleRedirect: typeof globalThis.BLBSourceBibleRedirectModule?.initialize === 'function',
              pageSelectionModule: typeof globalThis.BLBPageSelectionButtonModule?.initialize === 'function'
            })
          });
          return result?.result || null;
        });
        await expect.poll(readMarkers, { timeout: 15000, message: 'Kings Bible collector dependencies should activate for ' + variant.name })
          .toEqual({
            content: true,
            kingsBibleModule: true,
            kingsBibleRegistry: true,
            sourceBibleRedirect: true,
            pageSelectionModule: true
          });

        const button = page.locator('#blb-suite-kingsbible-multiverse');
        await expect(button, variant.name + '; page errors: ' + pageErrors.join(' | '))
          .toHaveText('Open Bible References in BLB', { timeout: 10000 });
        await extensionStorage.set({ __blbTestKingsBibleRefs: [] });
        await button.click();
        await expect.poll(async () => extensionWorker.evaluate(async () => {
          const saved = await chrome.storage.local.get({ __blbTestKingsBibleRefs: [] });
          return saved.__blbTestKingsBibleRefs.length;
        }), { timeout: 10000, message: 'Kings Bible collector should capture the same Bible references' })
          .toBe(2);
        const refs = await extensionWorker.evaluate(async () => {
          const saved = await chrome.storage.local.get({ __blbTestKingsBibleRefs: [] });
          return saved.__blbTestKingsBibleRefs.map(ref => ({
            book: String(ref.book || '').toLowerCase(),
            chapter: ref.chapter,
            from: ref.from,
            url: ref.url
          }));
        });
        expect(refs).toEqual([
          { book: 'genesis', chapter: 1, from: 1, url: 'https://www.blueletterbible.org/kjv/gen/1/1/' },
          { book: 'exodus', chapter: 2, from: 3, url: 'https://www.blueletterbible.org/kjv/exo/2/3/' }
        ]);
        await expect(page.locator('#blb-suite-kingsbible-status'))
          .toContainText('Opening 2 Bible references in BLB MultiVerse');
        await page.waitForTimeout(100);
        for (const extraPage of context.pages()) {
          if (extraPage !== page) await extraPage.close().catch(() => {});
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
          scenario: variant.name,
          elapsedMs,
          extensionSampleCount,
          sampledExtensionCpuMs: Number((sampledExtensionCpuUs / 1000).toFixed(3)),
          rendererUsedHeapMiB: Number((heap.usedSize / 1048576).toFixed(3)),
          rendererTotalHeapMiB: Number((heap.totalSize / 1048576).toFixed(3)),
          registeredScriptFiles: variant.files,
          sampledCpuByFile: [...sampledCpuByFile.entries()]
            .map(([file, microseconds]) => ({ file, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
            .sort((a, b) => b.sampledCpuMs - a.sampledCpuMs)
        };
        measurements.push(record);
        fs.appendFileSync(kingsBibleCollectorOutputPath, JSON.stringify(record) + '\n');
        console.log('BLB_KINGS_BIBLE_COLLECTOR_BUNDLE_PATH_SAMPLE ' + JSON.stringify(record));
      }
    }
  } finally {
    await cdp.detach().catch(() => {});
    await page.close();
  }

  const summaries = {};
  for (const variant of variants) {
    const records = measurements.filter(item => item.scenario === variant.name);
    expect(records.length).toBe(kingsBibleCollectorSampleCount);
    const sampledActivations = records.filter(item => item.extensionSampleCount > 0).length;
    expect(sampledActivations).toBeGreaterThanOrEqual(Math.ceil(kingsBibleCollectorSampleCount * 0.9));
    summaries[variant.name] = {
      samples: records.length,
      sampledActivations,
      medianElapsedMs: Number(median(records.map(item => item.elapsedMs)).toFixed(1)),
      medianSampledExtensionCpuMs: Number(median(records.map(item => item.sampledExtensionCpuMs)).toFixed(3)),
      medianRendererUsedHeapMiB: Number(median(records.map(item => item.rendererUsedHeapMiB)).toFixed(3)),
      medianRendererTotalHeapMiB: Number(median(records.map(item => item.rendererTotalHeapMiB)).toFixed(3)),
      registeredScriptFiles: variant.files
    };
  }
  const report = {
    scenario: 'same-origin The Kings Bible dictionary collector activation comparison',
    origin: 'https://thekingsbible.com/Dictionary/faith',
    order: '31 paired repetitions; full and reduced variants alternate first each repetition.',
    caveats: [
      'V8 CPU samples are approximate; readiness and behavior probes run after profiling stops and are excluded.',
      'Renderer heap is process/document-level and includes page and isolated-world overhead; it is not extension-object-only memory.',
      'The reduced candidate is test-only and qualifies the dictionary collector path only; Concordance pagination is not qualified here.',
      'The test updates only the isolated-world registration; production registration is unchanged.'
    ],
    summaries
  };
  fs.appendFileSync(kingsBibleCollectorOutputPath, JSON.stringify({ summary: report }) + '\n');
  console.log('BLB_KINGS_BIBLE_COLLECTOR_BUNDLE_PATH_SUMMARY ' + JSON.stringify(report));
});



test('profile full versus reduced Kings Bible Concordance pagination activation and behavior', async ({
  context, extensionStorage, extensionWorker, extensionId
}) => {
  test.setTimeout(20 * 60 * 1000);
  if (!Number.isInteger(kingsBibleConcordanceSampleCount) || kingsBibleConcordanceSampleCount < 11) {
    throw new Error('BLB_KINGS_BIBLE_CONCORDANCE_BUNDLE_SAMPLES must be an integer of at least 11');
  }

  const pattern = 'https://thekingsbible.com/*';
  const fullFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'webster-collector.js', 'source-page-collector.js', 'source-bible-redirect.js',
    'multiverse-copy.js', 'study-reference-capture.js', 'criteria-search-navigation.js',
    'blb-auto-hyperlinker.js', 'blb-passive-new-tab-targets.js', 'blb-draggable-button.js',
    'blb-parse-popup.js', 'blb-verse-link-navigation.js', 'blb-page-selection-button.js',
    'multiverse-handoff.js', 'multiverse-tool-view.js', 'content.js',
    'redirect-scripttagger.js', 'redirect-bibleref-ranges.js'
  ];
  const reducedFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'source-bible-redirect.js', 'blb-draggable-button.js',
    'blb-page-selection-button.js', 'content.js'
  ];
  const variants = [
    { name: 'production Kings Bible Concordance bundle', files: fullFiles },
    { name: 'reduced Kings Bible Concordance core — test-only', files: reducedFiles }
  ];
  fs.mkdirSync(path.dirname(kingsBibleConcordanceOutputPath), { recursive: true });
  fs.writeFileSync(kingsBibleConcordanceOutputPath, '');
  const measurements = [];

  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'thekingsbible.com': true },
    doubleClickBlbSites: {},
    redirectEnabled: false,
    __blbTestKingsBibleConcordanceRefs: []
  });
  await extensionWorker.evaluate(() => {
    if (!globalThis.__blbKingsBibleConcordanceCollectorCapture) {
      globalThis.__blbKingsBibleConcordanceCollectorCapture = message => {
        if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
          void chrome.storage.local.set({ __blbTestKingsBibleConcordanceRefs: message.refs || [] });
        }
      };
      chrome.runtime.onMessage.addListener(globalThis.__blbKingsBibleConcordanceCollectorCapture);
    }
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
  const cdp = await context.newCDPSession(page);
  const extensionRegistrationId = await extensionWorker.evaluate(value => runtimeContentScriptIdForPattern(value), pattern);
  try {
    await context.route('https://thekingsbible.com/Concordance/live/**', route => {
      const pageNumber = Number(new URL(route.request().url()).pathname.split('/').pop());
      if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 3) {
        return route.fulfill({ status: 404, contentType: 'text/plain', body: 'No further fixture page' });
      }
      const entries = {
        1: [
          '<a class="concordanceitem" href="/Bible/1/1?verse=1">Gen 1:1</a>',
          '<a class="concordanceitem" href="/Bible/2/2?verse=3">Ex 2:3</a>'
        ],
        2: [
          '<a class="concordanceitem" href="/Bible/2/2?verse=3">Ex 2:3</a>',
          '<a class="concordanceitem" href="/Bible/41/11?verse=24">Mark 11:24</a>'
        ],
        3: [
          '<a class="concordanceitem" href="/Bible/43/3?verse=16">John 3:16</a>'
        ]
      };
      const links = [1, 2, 3].map(number =>
        '<a href="/Concordance/live/' + number + '">' + number + '</a>'
      ).join(' ');
      return route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><head><title>Kings Bible Concordance pagination profile</title></head><body><main><h1>Concordance: live</h1><div id="ConcordanceTable">' +
          entries[pageNumber].join('') +
          '</div><nav><a href="/Concordance/live/' + Math.max(1, pageNumber - 1) + '">Previous</a>' +
          links +
          '<a href="/Concordance/live/' + Math.min(3, pageNumber + 1) + '">Next</a></nav></main></body></html>'
      });
    });
    await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>BLB fixture</title></head><body>BLB fixture</body></html>'
    }));
    await page.goto('https://thekingsbible.com/Concordance/live/1', { waitUntil: 'domcontentloaded' });
    await expect.poll(async () => extensionWorker.evaluate(async id => {
      const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      return registration?.js || [];
    }, extensionRegistrationId), { timeout: 20000, message: 'production Kings Bible Concordance bundle should register' })
      .toEqual(fullFiles);

    await cdp.send('Profiler.enable');
    await cdp.send('HeapProfiler.enable');

    for (let sample = 1; sample <= kingsBibleConcordanceSampleCount; sample++) {
      const orderedVariants = sample % 2 === 1 ? variants : [...variants].reverse();
      for (const variant of orderedVariants) {
        await extensionWorker.evaluate(async ({ id, files }) => {
          await chrome.scripting.updateContentScripts([{
            id,
            js: files,
            runAt: 'document_start'
          }]);
        }, { id: extensionRegistrationId, files: variant.files });
        await expect.poll(async () => extensionWorker.evaluate(async id => {
          const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
          return registration?.js || [];
        }, extensionRegistrationId), { timeout: 15000, message: 'registered Concordance scripts should match ' + variant.name })
          .toEqual(variant.files);

        await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
        await cdp.send('Profiler.start');
        const startedAt = Date.now();
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(250);
        const stopped = await cdp.send('Profiler.stop');
        const elapsedMs = Date.now() - startedAt;

        const readMarkers = () => extensionWorker.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ url: 'https://thekingsbible.com/Concordance/live/1' });
          if (!Number.isInteger(tab?.id)) return null;
          const [result] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'ISOLATED',
            func: () => ({
              content: window.__blbSuiteContentScriptLoadedV2 === true,
              kingsBibleModule: typeof globalThis.BLBKingsBibleCollector?.initialize === 'function',
              kingsBibleRegistry: globalThis.BLBSourcePageCollectorSites?.['thekingsbible.com']?.collectorModule === 'kings-bible',
              sourceBibleRedirect: typeof globalThis.BLBSourceBibleRedirectModule?.initialize === 'function',
              pageSelectionModule: typeof globalThis.BLBPageSelectionButtonModule?.initialize === 'function'
            })
          });
          return result?.result || null;
        });
        await expect.poll(readMarkers, { timeout: 15000, message: 'Concordance collector dependencies should activate for ' + variant.name })
          .toEqual({
            content: true,
            kingsBibleModule: true,
            kingsBibleRegistry: true,
            sourceBibleRedirect: true,
            pageSelectionModule: true
          });

        const button = page.locator('#blb-suite-kingsbible-multiverse');
        await expect(button, variant.name + '; page errors: ' + pageErrors.join(' | '))
          .toHaveText('Open Bible References in BLB', { timeout: 10000 });
        await extensionStorage.set({ __blbTestKingsBibleConcordanceRefs: [] });
        await button.click();
        await expect.poll(async () => extensionWorker.evaluate(async () => {
          const saved = await chrome.storage.local.get({ __blbTestKingsBibleConcordanceRefs: [] });
          return saved.__blbTestKingsBibleConcordanceRefs.length;
        }), { timeout: 15000, message: 'Concordance collector should gather references from all three pages' })
          .toBe(4);
        const refs = await extensionWorker.evaluate(async () => {
          const saved = await chrome.storage.local.get({ __blbTestKingsBibleConcordanceRefs: [] });
          return saved.__blbTestKingsBibleConcordanceRefs.map(ref => ({
            book: String(ref.book || '').toLowerCase(),
            chapter: ref.chapter,
            from: ref.from,
            url: ref.url
          }));
        });
        expect(refs).toEqual([
          { book: 'genesis', chapter: 1, from: 1, url: 'https://www.blueletterbible.org/kjv/gen/1/1/' },
          { book: 'exodus', chapter: 2, from: 3, url: 'https://www.blueletterbible.org/kjv/exo/2/3/' },
          { book: 'mark', chapter: 11, from: 24, url: 'https://www.blueletterbible.org/kjv/mar/11/24/' },
          { book: 'john', chapter: 3, from: 16, url: 'https://www.blueletterbible.org/kjv/jhn/3/16/' }
        ]);
        await expect(page.locator('#blb-suite-kingsbible-status'))
          .toContainText('Opening 4 Bible references in BLB MultiVerse');
        await page.waitForTimeout(100);
        for (const extraPage of context.pages()) {
          if (extraPage !== page) await extraPage.close().catch(() => {});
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
          scenario: variant.name,
          elapsedMs,
          extensionSampleCount,
          sampledExtensionCpuMs: Number((sampledExtensionCpuUs / 1000).toFixed(3)),
          rendererUsedHeapMiB: Number((heap.usedSize / 1048576).toFixed(3)),
          rendererTotalHeapMiB: Number((heap.totalSize / 1048576).toFixed(3)),
          registeredScriptFiles: variant.files,
          sampledCpuByFile: [...sampledCpuByFile.entries()]
            .map(([file, microseconds]) => ({ file, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
            .sort((a, b) => b.sampledCpuMs - a.sampledCpuMs)
        };
        measurements.push(record);
        fs.appendFileSync(kingsBibleConcordanceOutputPath, JSON.stringify(record) + '\n');
        console.log('BLB_KINGS_BIBLE_CONCORDANCE_BUNDLE_PATH_SAMPLE ' + JSON.stringify(record));
      }
    }
  } finally {
    await cdp.detach().catch(() => {});
    await page.close();
  }

  const summaries = {};
  for (const variant of variants) {
    const records = measurements.filter(item => item.scenario === variant.name);
    expect(records.length).toBe(kingsBibleConcordanceSampleCount);
    const sampledActivations = records.filter(item => item.extensionSampleCount > 0).length;
    expect(sampledActivations).toBeGreaterThanOrEqual(Math.ceil(kingsBibleConcordanceSampleCount * 0.9));
    summaries[variant.name] = {
      samples: records.length,
      sampledActivations,
      medianElapsedMs: Number(median(records.map(item => item.elapsedMs)).toFixed(1)),
      medianSampledExtensionCpuMs: Number(median(records.map(item => item.sampledExtensionCpuMs)).toFixed(3)),
      medianRendererUsedHeapMiB: Number(median(records.map(item => item.rendererUsedHeapMiB)).toFixed(3)),
      medianRendererTotalHeapMiB: Number(median(records.map(item => item.rendererTotalHeapMiB)).toFixed(3)),
      registeredScriptFiles: variant.files
    };
  }
  const report = {
    scenario: 'same-origin The Kings Bible Concordance multi-page collector activation comparison',
    origin: 'https://thekingsbible.com/Concordance/live/1',
    order: '31 paired repetitions; full and reduced variants alternate first each repetition.',
    caveats: [
      'V8 CPU samples are approximate; readiness and behavior probes run after profiling stops and are excluded.',
      'Renderer heap is process/document-level and includes page and isolated-world overhead; it is not extension-object-only memory.',
      'The reduced candidate is test-only and qualifies the Concordance pagination path only.',
      'The test updates only the isolated-world registration; production registration is unchanged.'
    ],
    summaries
  };
  fs.appendFileSync(kingsBibleConcordanceOutputPath, JSON.stringify({ summary: report }) + '\n');
  console.log('BLB_KINGS_BIBLE_CONCORDANCE_BUNDLE_PATH_SUMMARY ' + JSON.stringify(report));
});


test('profile full versus reduced DailyVerses collector activation and behavior', async ({
  context, extensionStorage, extensionWorker, extensionId
}) => {
  test.setTimeout(20 * 60 * 1000);
  if (!Number.isInteger(dailyVersesCollectorSampleCount) || dailyVersesCollectorSampleCount < 11) {
    throw new Error('BLB_DAILYVERSES_COLLECTOR_BUNDLE_SAMPLES must be an integer of at least 11');
  }

  const pattern = 'https://www.dailyverses.net/*';
  const fullFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'webster-collector.js', 'source-page-collector.js', 'source-bible-redirect.js',
    'multiverse-copy.js', 'study-reference-capture.js', 'criteria-search-navigation.js',
    'blb-auto-hyperlinker.js', 'blb-passive-new-tab-targets.js', 'blb-draggable-button.js',
    'blb-parse-popup.js', 'blb-verse-link-navigation.js', 'blb-page-selection-button.js',
    'multiverse-handoff.js', 'multiverse-tool-view.js', 'content.js',
    'redirect-scripttagger.js', 'redirect-bibleref-ranges.js'
  ];
  const reducedFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'source-page-collector.js', 'source-bible-redirect.js', 'blb-draggable-button.js',
    'blb-page-selection-button.js', 'content.js'
  ];
  const variants = [
    { name: 'production DailyVerses collector bundle', files: fullFiles },
    { name: 'reduced DailyVerses collector core — test-only', files: reducedFiles }
  ];
  fs.mkdirSync(path.dirname(dailyVersesCollectorOutputPath), { recursive: true });
  fs.writeFileSync(dailyVersesCollectorOutputPath, '');
  const measurements = [];

  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'dailyverses.net': true },
    doubleClickBlbSites: {},
    redirectEnabled: false,
    __blbTestDailyVersesRefs: []
  });
  await extensionWorker.evaluate(() => {
    if (!globalThis.__blbDailyVersesCollectorCapture) {
      globalThis.__blbDailyVersesCollectorCapture = message => {
        if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
          void chrome.storage.local.set({ __blbTestDailyVersesRefs: message.refs || [] });
        }
      };
      chrome.runtime.onMessage.addListener(globalThis.__blbDailyVersesCollectorCapture);
    }
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
  const cdp = await context.newCDPSession(page);
  const extensionRegistrationId = await extensionWorker.evaluate(value => runtimeContentScriptIdForPattern(value), pattern);
  try {
    await context.route('https://www.dailyverses.net/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>DailyVerses bundle profile</title></head><body><main><h1>Bible Verses about Faith</h1><p>Therefore I tell you, whatever you ask for in prayer...</p><a href="/mark/11/24">Mark 11:24</a><a href="/ephesians/3/16-17">Ephesians 3:16-17</a><a href="/hebrews/11/6">Hebrews 11:6</a><a href="/topics/hope">hope</a></main></body></html>'
    }));
    await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>BLB fixture</title></head><body>BLB fixture</body></html>'
    }));
    await page.goto('https://www.dailyverses.net/faith', { waitUntil: 'domcontentloaded' });
    await expect.poll(async () => extensionWorker.evaluate(async id => {
      const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
      return registration?.js || [];
    }, extensionRegistrationId), { timeout: 20000, message: 'production DailyVerses collector bundle should register' })
      .toEqual(fullFiles);

    await cdp.send('Profiler.enable');
    await cdp.send('HeapProfiler.enable');

    for (let sample = 1; sample <= dailyVersesCollectorSampleCount; sample++) {
      const orderedVariants = sample % 2 === 1 ? variants : [...variants].reverse();
      for (const variant of orderedVariants) {
        await extensionWorker.evaluate(async ({ id, files }) => {
          await chrome.scripting.updateContentScripts([{
            id,
            js: files,
            runAt: 'document_start'
          }]);
        }, { id: extensionRegistrationId, files: variant.files });
        await expect.poll(async () => extensionWorker.evaluate(async id => {
          const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
          return registration?.js || [];
        }, extensionRegistrationId), { timeout: 15000, message: 'registered DailyVerses scripts should match ' + variant.name })
          .toEqual(variant.files);

        await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
        await cdp.send('Profiler.start');
        const startedAt = Date.now();
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(250);
        const stopped = await cdp.send('Profiler.stop');
        const elapsedMs = Date.now() - startedAt;

        const readMarkers = () => extensionWorker.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ url: 'https://www.dailyverses.net/faith' });
          if (!Number.isInteger(tab?.id)) return null;
          const [result] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'ISOLATED',
            func: () => ({
              content: window.__blbSuiteContentScriptLoadedV2 === true,
              sourceCollectorModule: typeof globalThis.BLBSourcePageCollectorModule?.initialize === 'function',
              sourceCollectorRegistry: globalThis.BLBSourcePageCollectorSites?.['dailyverses.net']?.id === 'dailyverses',
              sourceBibleRedirect: typeof globalThis.BLBSourceBibleRedirectModule?.initialize === 'function',
              kingsBibleCollector: typeof globalThis.BLBKingsBibleCollector?.initialize === 'function',
              pageSelectionModule: typeof globalThis.BLBPageSelectionButtonModule?.initialize === 'function'
            })
          });
          return result?.result || null;
        });
        await expect.poll(readMarkers, { timeout: 15000, message: 'DailyVerses collector dependencies should activate for ' + variant.name })
          .toEqual({
            content: true,
            sourceCollectorModule: true,
            sourceCollectorRegistry: true,
            sourceBibleRedirect: true,
            kingsBibleCollector: true,
            pageSelectionModule: true
          });

        const button = page.locator('#blb-suite-dailyverses-multiverse');
        await expect(button, variant.name + '; page errors: ' + pageErrors.join(' | '))
          .toHaveText('Open Bible References in BLB', { timeout: 10000 });
        await extensionStorage.set({ __blbTestDailyVersesRefs: [] });
        await button.click();
        await expect.poll(async () => extensionWorker.evaluate(async () => {
          const saved = await chrome.storage.local.get({ __blbTestDailyVersesRefs: [] });
          return saved.__blbTestDailyVersesRefs.length;
        }), { timeout: 10000, message: 'DailyVerses collector should capture the same Bible references' })
          .toBe(3);
        const refs = await extensionWorker.evaluate(async () => {
          const saved = await chrome.storage.local.get({ __blbTestDailyVersesRefs: [] });
          return saved.__blbTestDailyVersesRefs.map(ref => ({
            book: String(ref.book || '').toLowerCase(),
            chapter: ref.chapter,
            from: ref.from,
            to: ref.to,
            url: ref.url
          }));
        });
        expect(refs).toEqual([
          { book: 'mark', chapter: 11, from: 24, to: 24, url: 'https://www.blueletterbible.org/kjv/mar/11/24/' },
          { book: 'ephesians', chapter: 3, from: 16, to: 17, url: 'https://www.blueletterbible.org/kjv/eph/3/16-17/' },
          { book: 'hebrews', chapter: 11, from: 6, to: 6, url: 'https://www.blueletterbible.org/kjv/heb/11/6/' }
        ]);
        await expect(page.locator('#blb-suite-dailyverses-multiverse-status'))
          .toContainText('Opening 3 Bible references in BLB MultiVerse');
        await page.waitForTimeout(100);
        for (const extraPage of context.pages()) {
          if (extraPage !== page) await extraPage.close().catch(() => {});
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
          scenario: variant.name,
          elapsedMs,
          extensionSampleCount,
          sampledExtensionCpuMs: Number((sampledExtensionCpuUs / 1000).toFixed(3)),
          rendererUsedHeapMiB: Number((heap.usedSize / 1048576).toFixed(3)),
          rendererTotalHeapMiB: Number((heap.totalSize / 1048576).toFixed(3)),
          registeredScriptFiles: variant.files,
          sampledCpuByFile: [...sampledCpuByFile.entries()]
            .map(([file, microseconds]) => ({ file, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
            .sort((a, b) => b.sampledCpuMs - a.sampledCpuMs)
        };
        measurements.push(record);
        fs.appendFileSync(dailyVersesCollectorOutputPath, JSON.stringify(record) + '\n');
        console.log('BLB_DAILYVERSES_COLLECTOR_BUNDLE_PATH_SAMPLE ' + JSON.stringify(record));
      }
    }
  } finally {
    await cdp.detach().catch(() => {});
    await page.close();
  }

  const summaries = {};
  for (const variant of variants) {
    const records = measurements.filter(item => item.scenario === variant.name);
    expect(records.length).toBe(dailyVersesCollectorSampleCount);
    const sampledActivations = records.filter(item => item.extensionSampleCount > 0).length;
    expect(sampledActivations).toBeGreaterThanOrEqual(Math.ceil(dailyVersesCollectorSampleCount * 0.9));
    summaries[variant.name] = {
      samples: records.length,
      sampledActivations,
      medianElapsedMs: Number(median(records.map(item => item.elapsedMs)).toFixed(1)),
      medianSampledExtensionCpuMs: Number(median(records.map(item => item.sampledExtensionCpuMs)).toFixed(3)),
      medianRendererUsedHeapMiB: Number(median(records.map(item => item.rendererUsedHeapMiB)).toFixed(3)),
      medianRendererTotalHeapMiB: Number(median(records.map(item => item.rendererTotalHeapMiB)).toFixed(3)),
      registeredScriptFiles: variant.files
    };
  }
  const report = {
    scenario: 'same-origin DailyVerses source-page collector activation comparison',
    origin: 'https://www.dailyverses.net/faith',
    order: '31 paired repetitions; full and reduced variants alternate first each repetition.',
    caveats: [
      'V8 CPU samples are approximate; readiness and behavior probes run after profiling stops and are excluded.',
      'Renderer heap is process/document-level and includes page and isolated-world overhead; it is not extension-object-only memory.',
      'The reduced candidate is test-only and qualifies the DailyVerses source-page collector path only.',
      'The test updates only the isolated-world registration; production registration is unchanged.'
    ],
    summaries
  };
  fs.appendFileSync(dailyVersesCollectorOutputPath, JSON.stringify({ summary: report }) + '\n');
  console.log('BLB_DAILYVERSES_COLLECTOR_BUNDLE_PATH_SUMMARY ' + JSON.stringify(report));
});


test('profile full versus reduced specialized source-page parser activation and behavior', async ({
  context, extensionStorage, extensionWorker, extensionId
}) => {
  test.setTimeout(20 * 60 * 1000);
  if (!Number.isInteger(specialSourceCollectorSampleCount) || specialSourceCollectorSampleCount < 11) {
    throw new Error('BLB_SPECIAL_SOURCE_COLLECTOR_BUNDLE_SAMPLES must be an integer of at least 11');
  }

  const fullFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'webster-collector.js', 'source-page-collector.js', 'source-bible-redirect.js',
    'multiverse-copy.js', 'study-reference-capture.js', 'criteria-search-navigation.js',
    'blb-auto-hyperlinker.js', 'blb-passive-new-tab-targets.js', 'blb-draggable-button.js',
    'blb-parse-popup.js', 'blb-verse-link-navigation.js', 'blb-page-selection-button.js',
    'multiverse-handoff.js', 'multiverse-tool-view.js', 'content.js',
    'redirect-scripttagger.js', 'redirect-bibleref-ranges.js'
  ];
  const reducedFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'source-page-collector.js', 'source-bible-redirect.js', 'blb-draggable-button.js',
    'blb-page-selection-button.js', 'content.js'
  ];
  const variants = [
    { name: 'production specialized source-page collector bundle', files: fullFiles },
    { name: 'reduced specialized source-page collector core — test-only', files: reducedFiles }
  ];
  const hostFixtures = [
    {
      key: 'enduringword',
      registryKey: 'enduringword.com',
      siteId: 'enduringword',
      pattern: 'https://www.enduringword.com/*',
      route: 'https://www.enduringword.com/**',
      url: 'https://www.enduringword.com/bible-commentary/psalm-23',
      mainWorldClickGuard: true,
      html: '<!doctype html><html><body><aside class="ew-xref">' +
        '<div class="ew-xref-sec"><div class="ew-xref-title">Related Commentary</div><div class="ew-xref-chips">' +
        '<a href="/bible-commentary/john-3">John 3</a><a href="/bible-commentary/john-3">Duplicate John 3</a></div></div>' +
        '<div class="ew-xref-sec"><div class="ew-xref-title">Referenced By</div><div class="ew-xref-chips">' +
        '<a href="/bible-commentary/psalm-23">Psalm 23</a></div></div>' +
        '<div class="ew-xref-sec"><div class="ew-xref-title">Other References</div><div class="ew-xref-chips">' +
        '<a href="/bible-commentary/mark-5">Mark 5 must be ignored</a></div></div></aside>' +
        '<a href="/bible-commentary/matthew-5">Body Matthew 5 must be ignored</a></body></html>',
      expected: [
        { book: 'john', chapter: 3, from: 1, to: 1, url: 'https://www.blueletterbible.org/kjv/jhn/3/1/' },
        { book: 'psalms', chapter: 23, from: 1, to: 1, url: 'https://www.blueletterbible.org/kjv/psa/23/1/' }
      ]
    },
    {
      key: 'churchofjesuschrist',
      registryKey: 'churchofjesuschrist.org',
      siteId: 'churchofjesuschrist',
      pattern: 'https://www.churchofjesuschrist.org/*',
      route: 'https://www.churchofjesuschrist.org/**',
      url: 'https://www.churchofjesuschrist.org/study/scriptures/nt/john/3?id=p16-p17',
      mainWorldClickGuard: true,
      html: '<!doctype html><html><body><main>' +
        '<a href="/study/scriptures/nt/john/3?id=p16-p17">John 3:16-17</a>' +
        '<a href="/study/scriptures/nt/john/3?id=p16-p17">Duplicate John 3:16-17</a>' +
        '<a href="/study/scriptures/nt/romans/8?id=p1">Romans 8:1</a>' +
        '</main></body></html>',
      expected: [
        { book: 'john', chapter: 3, from: 16, to: 17, url: 'https://www.blueletterbible.org/kjv/jhn/3/16-17/' },
        { book: 'romans', chapter: 8, from: 1, to: 1, url: 'https://www.blueletterbible.org/kjv/rom/8/1/' }
      ]
    },
    {
      key: 'sarata',
      registryKey: 'sarata.com',
      siteId: 'sarata',
      pattern: 'https://sarata.com/*',
      route: 'https://sarata.com/**',
      url: 'https://sarata.com/bible/chapter/john.3.html#3:16-17',
      mainWorldClickGuard: true,
      html: '<!doctype html><html><body><main>' +
        '<a href="/bible/chapter/john.3.html#3:16-17">John 3:16-17</a>' +
        '<a href="/bible/chapter/john.3.html#3:16-17">Duplicate John 3:16-17</a>' +
        '<a href="/bible/chapter/romans.8.html#8:1">Romans 8:1</a>' +
        '</main></body></html>',
      expected: [
        { book: 'john', chapter: 3, from: 16, to: 17, url: 'https://www.blueletterbible.org/kjv/jhn/3/16-17/' },
        { book: 'romans', chapter: 8, from: 1, to: 1, url: 'https://www.blueletterbible.org/kjv/rom/8/1/' }
      ]
    },
    {
      key: 'mercyhouse',
      registryKey: 'mercyhouseministry.com',
      siteId: 'mercyhouse',
      pattern: 'https://mercyhouseministry.com/*',
      route: 'https://mercyhouseministry.com/**',
      url: 'https://mercyhouseministry.com/bible?b=John&c=3&v=16-17',
      mainWorldClickGuard: true,
      html: '<!doctype html><html><body><main>' +
        '<a href="/bible?b=John&amp;c=3&amp;v=16-17">John 3:16-17</a>' +
        '<a href="/bible?b=John&amp;c=3&amp;v=16-17">Duplicate John 3:16-17</a>' +
        '<a href="/bible?b=Romans&amp;c=8&amp;v=1">Romans 8:1</a>' +
        '</main></body></html>',
      expected: [
        { book: 'john', chapter: 3, from: 16, to: 17, url: 'https://www.blueletterbible.org/kjv/jhn/3/16-17/' },
        { book: 'romans', chapter: 8, from: 1, to: 1, url: 'https://www.blueletterbible.org/kjv/rom/8/1/' }
      ]
    },
    {
      key: 'sagacity',
      registryKey: 'sagacityweb.com',
      siteId: 'sagacity',
      pattern: 'https://sagacityweb.com/*',
      route: 'https://sagacityweb.com/**',
      url: 'https://sagacityweb.com/faith',
      mainWorldClickGuard: true,
      html: '<!doctype html><html><body><main>' +
        '<a href="https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Matthew+12.37">Matthew 12:37</a>' +
        '<a href="https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Matthew+12.37">Duplicate Matthew 12:37</a>' +
        '<a href="https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Romans+8.1"></a>' +
        '</main></body></html>',
      expected: [
        { book: 'matthew', chapter: 12, from: 37, to: 37, url: 'https://www.blueletterbible.org/kjv/mat/12/37/' },
        { book: 'romans', chapter: 8, from: 1, to: 1, url: 'https://www.blueletterbible.org/kjv/rom/8/1/' }
      ]
    }
  ];

  const variantsHostSettings = Object.fromEntries(hostFixtures.map(host => [host.registryKey, true]));
  fs.mkdirSync(path.dirname(specialSourceCollectorOutputPath), { recursive: true });
  fs.writeFileSync(specialSourceCollectorOutputPath, '');
  const measurements = [];
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: variantsHostSettings,
    doubleClickBlbSites: {},
    redirectEnabled: false,
    __blbTestSpecialSourceCollectorRefs: []
  });
  await extensionWorker.evaluate(() => {
    if (!globalThis.__blbSpecialSourceCollectorCapture) {
      globalThis.__blbSpecialSourceCollectorCapture = message => {
        if (message?.type === 'blbSuiteOpenWebsterMultiVerse') {
          void chrome.storage.local.set({ __blbTestSpecialSourceCollectorRefs: message.refs || [] });
        }
      };
      chrome.runtime.onMessage.addListener(globalThis.__blbSpecialSourceCollectorCapture);
    }
  });

  const hostStates = [];
  try {
    for (const host of hostFixtures) {
      await context.route(host.route, route => route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: host.html
      }));
    }
    await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>BLB fixture</title></head><body>BLB fixture</body></html>'
    }));

    for (const host of hostFixtures) {
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
      await page.goto(host.url, { waitUntil: 'domcontentloaded' });
      const registrationId = await extensionWorker.evaluate(pattern => runtimeContentScriptIdForPattern(pattern), host.pattern);
      await expect.poll(async () => extensionWorker.evaluate(async id => {
        const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
        return registration?.js || [];
      }, registrationId), { timeout: 20000, message: 'production source-page bundle should register for ' + host.key })
        .toEqual(fullFiles);

      await expect.poll(async () => extensionWorker.evaluate(async id => {
        const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id + '-main-world'] });
        return Boolean(registration);
      }, registrationId), { timeout: 20000, message: 'MAIN-world click guard state for ' + host.key })
        .toBe(host.mainWorldClickGuard);
      const mainWorldRegistration = await extensionWorker.evaluate(async id => {
        const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id + '-main-world'] });
        return registration ? {
          js: registration.js,
          matches: registration.matches,
          world: registration.world || 'ISOLATED'
        } : null;
      }, registrationId);

      const cdp = await context.newCDPSession(page);
      await cdp.send('Profiler.enable');
      await cdp.send('HeapProfiler.enable');
      hostStates.push({ host, page, pageErrors, cdp, registrationId, mainWorldRegistration });
    }

    for (let sample = 1; sample <= specialSourceCollectorSampleCount; sample++) {
      const orderedVariants = sample % 2 === 1 ? variants : [...variants].reverse();
      const hostOffset = (sample - 1) % hostStates.length;
      const orderedHosts = [...hostStates.slice(hostOffset), ...hostStates.slice(0, hostOffset)];
      for (const variant of orderedVariants) {
        for (const state of orderedHosts) {
          const { host, page, pageErrors, cdp, registrationId, mainWorldRegistration } = state;
          await extensionWorker.evaluate(async ({ id, files }) => {
            await chrome.scripting.updateContentScripts([{
              id,
              js: files,
              runAt: 'document_start'
            }]);
          }, { id: registrationId, files: variant.files });
          await expect.poll(async () => extensionWorker.evaluate(async id => {
            const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
            return registration?.js || [];
          }, registrationId), { timeout: 15000, message: 'registered scripts should match ' + variant.name + ' for ' + host.key })
            .toEqual(variant.files);

          const mainWorldAfterUpdate = await extensionWorker.evaluate(async id => {
            const [registration] = await chrome.scripting.getRegisteredContentScripts({ ids: [id + '-main-world'] });
            return registration ? {
              js: registration.js,
              matches: registration.matches,
              world: registration.world || 'ISOLATED'
            } : null;
          }, registrationId);
          expect(mainWorldAfterUpdate, 'MAIN-world registration must remain unchanged for ' + host.key)
            .toEqual(mainWorldRegistration);

          await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
          await cdp.send('Profiler.start');
          const startedAt = Date.now();
          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(250);
          const stopped = await cdp.send('Profiler.stop');
          const elapsedMs = Date.now() - startedAt;

          const readMarkers = () => extensionWorker.evaluate(async ({ pattern, url, registryKey, siteId }) => {
            const tabs = await chrome.tabs.query({ url: pattern });
            const tab = tabs.find(item => item.url === url) || tabs[0];
            if (!Number.isInteger(tab?.id)) return null;
            const [result] = await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              world: 'ISOLATED',
              func: (key, id) => ({
                content: window.__blbSuiteContentScriptLoadedV2 === true,
                collectorModule: typeof globalThis.BLBSourcePageCollectorModule?.initialize === 'function',
                collectorRegistry: globalThis.BLBSourcePageCollectorSites?.[key]?.id === id,
                sourceBibleRedirect: typeof globalThis.BLBSourceBibleRedirectModule?.initialize === 'function',
                kingsBibleCollector: typeof globalThis.BLBKingsBibleCollector?.initialize === 'function',
                pageSelectionModule: typeof globalThis.BLBPageSelectionButtonModule?.initialize === 'function'
              }),
              args: [registryKey, siteId]
            });
            return result?.result || null;
          }, { pattern: host.pattern, url: host.url, registryKey: host.registryKey, siteId: host.siteId });
          await expect.poll(readMarkers, { timeout: 15000, message: 'specialized source-page dependencies should activate for ' + host.key })
            .toEqual({
              content: true,
              collectorModule: true,
              collectorRegistry: true,
              sourceBibleRedirect: true,
              kingsBibleCollector: true,
              pageSelectionModule: true
            });

          const buttonId = 'blb-suite-' + host.siteId + '-multiverse';
          const button = page.locator('#' + buttonId);
          await expect(button, host.key + '; page errors: ' + pageErrors.join(' | '))
            .toHaveText('Open Bible References in BLB', { timeout: 10000 });
          await extensionStorage.set({ __blbTestSpecialSourceCollectorRefs: [] });
          await button.click();
          await expect.poll(async () => extensionWorker.evaluate(async () => {
            const saved = await chrome.storage.local.get({ __blbTestSpecialSourceCollectorRefs: [] });
            return saved.__blbTestSpecialSourceCollectorRefs.length;
          }), { timeout: 15000, message: host.key + ' should collect and deduplicate its two structured references' })
            .toBe(2);

          const refs = await extensionWorker.evaluate(async () => {
            const saved = await chrome.storage.local.get({ __blbTestSpecialSourceCollectorRefs: [] });
            return saved.__blbTestSpecialSourceCollectorRefs.map(ref => ({
              book: String(ref.book || '').toLowerCase(),
              chapter: ref.chapter,
              from: ref.from,
              to: ref.to,
              url: ref.url
            }));
          });
          expect(refs, host.key + ' structured reference collection')
            .toEqual(host.expected);
          await expect(page.locator('#blb-suite-' + host.siteId + '-multiverse-status'))
            .toContainText('Opening 2 Bible references in BLB MultiVerse');
          await page.waitForTimeout(100);

          for (const extraPage of context.pages()) {
            if (!hostStates.some(item => item.page === extraPage)) {
              await extraPage.close().catch(() => {});
            }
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
            host: host.key,
            scenario: variant.name,
            elapsedMs,
            extensionSampleCount,
            sampledExtensionCpuMs: Number((sampledExtensionCpuUs / 1000).toFixed(3)),
            rendererUsedHeapMiB: Number((heap.usedSize / 1048576).toFixed(3)),
            rendererTotalHeapMiB: Number((heap.totalSize / 1048576).toFixed(3)),
            registeredScriptFiles: variant.files,
            mainWorldClickGuardUnchanged: mainWorldRegistration !== null,
            sampledCpuByFile: [...sampledCpuByFile.entries()]
              .map(([file, microseconds]) => ({ file, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
              .sort((a, b) => b.sampledCpuMs - a.sampledCpuMs)
          };
          measurements.push(record);
          fs.appendFileSync(specialSourceCollectorOutputPath, JSON.stringify(record) + '\n');
          console.log('BLB_SPECIAL_SOURCE_COLLECTOR_BUNDLE_PATH_SAMPLE ' + JSON.stringify(record));
        }
      }
    }
  } finally {
    for (const state of hostStates) {
      await state.cdp.detach().catch(() => {});
      await state.page.close().catch(() => {});
    }
  }

  const summaries = {};
  for (const host of hostFixtures) {
    const hostSummary = {};
    for (const variant of variants) {
      const records = measurements.filter(item => item.host === host.key && item.scenario === variant.name);
      expect(records.length, host.key + ' sample count for ' + variant.name)
        .toBe(specialSourceCollectorSampleCount);
      const sampledActivations = records.filter(item => item.extensionSampleCount > 0).length;
      expect(sampledActivations, host.key + ' sampled CPU coverage for ' + variant.name)
        .toBeGreaterThanOrEqual(Math.ceil(specialSourceCollectorSampleCount * 0.9));
      hostSummary[variant.name] = {
        samples: records.length,
        sampledActivations,
        medianElapsedMs: Number(median(records.map(item => item.elapsedMs)).toFixed(1)),
        medianSampledExtensionCpuMs: Number(median(records.map(item => item.sampledExtensionCpuMs)).toFixed(3)),
        medianRendererUsedHeapMiB: Number(median(records.map(item => item.rendererUsedHeapMiB)).toFixed(3)),
        medianRendererTotalHeapMiB: Number(median(records.map(item => item.rendererTotalHeapMiB)).toFixed(3)),
        registeredScriptFiles: variant.files
      };
    }
    summaries[host.key] = hostSummary;
  }
  const report = {
    scenario: 'same-origin specialized source-page parser activation comparison',
    order: '31 paired repetitions per host; full and reduced variants alternate first, and host order rotates each sample.',
    hosts: hostFixtures.map(host => ({
      host: host.registryKey,
      siteId: host.siteId,
      mainWorldClickGuard: host.mainWorldClickGuard
    })),
    caveats: [
      'V8 CPU samples are approximate; readiness and behavior probes run after profiling stops and are excluded.',
      'Renderer heap is process/document-level and includes page and isolated-world overhead; it is not extension-object-only memory.',
      'The reduced candidate is test-only and qualifies only the listed source-page parser branches.',
      'Only the isolated-world registration is changed; any separate MAIN-world click guard is verified unchanged.'
    ],
    summaries
  };
  fs.appendFileSync(specialSourceCollectorOutputPath, JSON.stringify({ summary: report }) + '\n');
  console.log('BLB_SPECIAL_SOURCE_COLLECTOR_BUNDLE_PATH_SUMMARY ' + JSON.stringify(report));
});


test('profile statically matched BLB content bundle with master switch ON and OFF', async ({
  context, extensionStorage, extensionWorker, extensionId
}) => {
  test.setTimeout(10 * 60 * 1000);
  if (!Number.isInteger(manifestSampleCount) || manifestSampleCount < 11) {
    throw new Error('BLB_BLB_MANIFEST_PROFILE_SAMPLES must be an integer of at least 11');
  }

  // The existing feature-bundle test created this shared artifact; append the BLB manifest measurements.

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

    for (let sample = 1; sample <= manifestSampleCount; sample++) {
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
        console.log('BLB_MANIFEST_CONTENT_PROFILE_PROGRESS ' + JSON.stringify({ completed: (sample - 1) * scenarios.length + ordered.indexOf(scenario) + 1, total: manifestSampleCount * scenarios.length, remaining: manifestSampleCount * scenarios.length - ((sample - 1) * scenarios.length + ordered.indexOf(scenario) + 1), pair: sample, pairsTotal: manifestSampleCount, scenario: scenario.name }));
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
    expect(records.length, 'sample count for ' + scenario.name).toBe(manifestSampleCount);
    const sampledActivations = records.filter(item => item.extensionSampleCount > 0).length;
    expect(sampledActivations, 'extension CPU samples for ' + scenario.name)
      .toBeGreaterThanOrEqual(Math.ceil(manifestSampleCount * 0.9));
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

test('profile BLB Study capture active versus inactive page-load behavior', async ({
  context, extensionStorage, extensionWorker, extensionId
}) => {
  test.setTimeout(20 * 60 * 1000);
  if (!Number.isInteger(studyCaptureProfileSampleCount) || studyCaptureProfileSampleCount < 11) {
    throw new Error('BLB_STUDY_CAPTURE_PROFILE_SAMPLES must be an integer of at least 11');
  }

  const fullFiles = [
    'regex-patterns.js', 'kjv-corpus-word-index.js', 'books.js', 'book-aliases.js',
    'reference-core.js', 'source-page-collector-sites.js', 'kings-bible-collector.js',
    'webster-collector.js', 'source-page-collector.js', 'source-bible-redirect.js',
    'multiverse-copy.js', 'study-reference-capture.js', 'criteria-search-navigation.js',
    'blb-auto-hyperlinker.js', 'blb-passive-new-tab-targets.js', 'blb-draggable-button.js',
    'blb-parse-popup.js', 'blb-verse-link-navigation.js', 'blb-page-selection-button.js',
    'multiverse-handoff.js', 'multiverse-tool-view.js', 'content.js'
  ];
  const bibleUrl = 'https://www.blueletterbible.org/kjv/jhn/3/16/';
  const searchUrl = 'https://www.blueletterbible.org/search/search.cfm?Criteria=John+3%3A16';
  const strongUrl = 'https://www.blueletterbible.org/lexicon/g26/';
  const multiVerseBootstrapUrl = 'https://www.blueletterbible.org/search/preSearch.cfm?Criteria=Jesus&blbSuiteMultiVerse=1';
  const variants = [
    { name: 'active Study topic', title: 'Study Profile', active: true },
    { name: 'inactive Uncategorized topic', title: 'Uncategorized', active: false }
  ];

  fs.mkdirSync(path.dirname(studyCaptureProfileOutputPath), { recursive: true });
  fs.writeFileSync(studyCaptureProfileOutputPath, '');
  const measurements = [];
  const sessionId = 'study-capture-profile-session';
  const makeSession = title => ({
    id: sessionId,
    title,
    date: '2026-12-13',
    dateLabel: '13 December 2026',
    refs: [],
    strongs: [],
    searchTerms: [],
    notes: []
  });
  const setSessionState = async title => {
    await extensionStorage.set({
      masterEnabled: true,
      redirectEnabled: false,
      pageSelectionButtonSites: {},
      doubleClickBlbSites: {},
      studySessions: [makeSession(title)],
      currentStudySessionId: sessionId,
      studyLastActivityAt: 0,
      studyAutoStopMinutes: 0
    });
  };
  const readStudySnapshot = () => extensionWorker.evaluate(async () => {
    const saved = await chrome.storage.local.get({
      studySessions: [],
      currentStudySessionId: null
    });
    const current = saved.studySessions.find(session => session.id === saved.currentStudySessionId);
    return current ? {
      title: current.title,
      refs: current.refs || [],
      strongs: current.strongs || [],
      searchTerms: current.searchTerms || []
    } : null;
  });
  const readMarkers = () => extensionWorker.evaluate(async pattern => {
    const tabs = await chrome.tabs.query({ url: pattern });
    const tab = tabs[0];
    if (!Number.isInteger(tab?.id)) return null;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => ({
        content: window.__blbSuiteContentScriptLoadedV2 === true,
        studyModule: typeof globalThis.BLBStudyReferenceCaptureModule?.initialize === 'function',
        studyCleanup: typeof globalThis.__blbStudyReferenceCaptureCleanup === 'function'
      })
    });
    return result?.result || null;
  }, 'https://www.blueletterbible.org/*');

  await extensionStorage.clear();
  await setSessionState('Uncategorized');
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>BLB Study capture fixture</title></head><body><main>Study capture fixture</main></body></html>'
  }));

  const manifestScripts = await extensionWorker.evaluate(() => {
    const manifest = chrome.runtime.getManifest();
    const entry = (manifest.content_scripts || []).find(script =>
      (script.matches || []).includes('https://www.blueletterbible.org/*')
    );
    return entry ? { matches: entry.matches, js: entry.js } : null;
  });
  expect(manifestScripts, 'BLB pages should use the manifest content-script registration').not.toBeNull();
  expect(manifestScripts.js).toEqual(fullFiles);
  expect(manifestScripts.js).toContain('study-reference-capture.js');

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('HeapProfiler.enable');

  try {
    await page.goto(bibleUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(readMarkers, { timeout: 15000, message: 'BLB Study capture module should initialize' })
      .toEqual({ content: true, studyModule: true, studyCleanup: true });
    await page.waitForTimeout(500);
    await expect.poll(async () => {
      const snapshot = await readStudySnapshot();
      return snapshot ? {
        title: snapshot.title,
        refs: snapshot.refs,
        strongs: snapshot.strongs,
        searchTerms: snapshot.searchTerms
      } : null;
    }, { timeout: 10000, message: 'Initial inactive Study topic should remain empty' })
      .toEqual({ title: 'Uncategorized', refs: [], strongs: [], searchTerms: [] });

    for (let sample = 1; sample <= studyCaptureProfileSampleCount; sample++) {
      const orderedVariants = sample % 2 === 1 ? variants : [...variants].reverse();
      for (const variant of orderedVariants) {
        await setSessionState(variant.title);
        await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
        await cdp.send('Profiler.start');
        const startedAt = Date.now();
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(250);

        await expect.poll(readMarkers, { timeout: 10000, message: 'Study capture should remain initialized' })
          .toEqual({ content: true, studyModule: true, studyCleanup: true });
        if (!variant.active) await page.waitForTimeout(250);
        await expect.poll(async () => {
          const snapshot = await readStudySnapshot();
          return snapshot ? {
            title: snapshot.title,
            refs: snapshot.refs.map(ref => ({
              book: String(ref.book || '').toLowerCase(),
              chapter: ref.chapter,
              from: ref.from,
              to: ref.to,
              version: ref.version
            })),
            strongs: snapshot.strongs,
            searchTerms: snapshot.searchTerms
          } : null;
        }, { timeout: 10000, message: 'Study session state should reflect ' + variant.name })
          .toEqual({
            title: variant.title,
            refs: variant.active ? [{ book: 'john', chapter: 3, from: 16, to: 16, version: 'kjv' }] : [],
            strongs: [],
            searchTerms: []
          });

        const stopped = await cdp.send('Profiler.stop');
        const elapsedMs = Date.now() - startedAt;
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
          scenario: variant.name,
          active: variant.active,
          elapsedMs,
          extensionSampleCount,
          sampledExtensionCpuMs: Number((sampledExtensionCpuUs / 1000).toFixed(3)),
          rendererUsedHeapMiB: Number((heap.usedSize / 1048576).toFixed(3)),
          rendererTotalHeapMiB: Number((heap.totalSize / 1048576).toFixed(3)),
          registeredScriptFiles: manifestScripts.js,
          pageErrorCount: pageErrors.length,
          sampledCpuByFile: [...sampledCpuByFile.entries()]
            .map(([file, microseconds]) => ({ file, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
            .sort((a, b) => b.sampledCpuMs - a.sampledCpuMs)
        };
        measurements.push(record);
        fs.appendFileSync(studyCaptureProfileOutputPath, JSON.stringify(record) + '\n');
        console.log('BLB_STUDY_CAPTURE_ACTIVE_IDLE_SAMPLE ' + JSON.stringify(record));
      }
    }

    await setSessionState('Study Profile');
    await page.goto(bibleUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(async () => {
      const current = await readStudySnapshot();
      return current ? current.refs.map(ref => ({
        book: String(ref.book || '').toLowerCase(),
        chapter: ref.chapter,
        from: ref.from,
        to: ref.to,
        version: ref.version
      })) : null;
    }, { timeout: 10000, message: 'Bible verse should be captured into the active Study topic' })
      .toEqual([{ book: 'john', chapter: 3, from: 16, to: 16, version: 'kjv' }]);
    let snapshot = await readStudySnapshot();

    await page.goto(searchUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(async () => (await readStudySnapshot())?.searchTerms || [], { timeout: 10000 })
      .toEqual(['John 3:16']);

    await page.goto(strongUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(async () => (await readStudySnapshot())?.strongs || [], { timeout: 10000 })
      .toEqual(['G26']);

    await page.goto(multiVerseBootstrapUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(readMarkers, { timeout: 10000 }).toEqual({ content: true, studyModule: true, studyCleanup: true });
    await page.waitForTimeout(500);
    snapshot = await readStudySnapshot();
    expect(snapshot.searchTerms).toEqual(['John 3:16']);
    expect(snapshot.refs).toHaveLength(1);
    expect(snapshot.strongs).toEqual(['G26']);

    await setSessionState('Uncategorized');
    await page.goto(bibleUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(readMarkers, { timeout: 10000 }).toEqual({ content: true, studyModule: true, studyCleanup: true });
    await page.waitForTimeout(500);
    snapshot = await readStudySnapshot();
    expect(snapshot).toMatchObject({
      title: 'Uncategorized',
      refs: [],
      strongs: [],
      searchTerms: []
    });
  } finally {
    await cdp.detach().catch(() => {});
    await page.close().catch(() => {});
  }

  const summaries = {};
  for (const variant of variants) {
    const records = measurements.filter(item => item.scenario === variant.name);
    expect(records.length, 'sample count for ' + variant.name).toBe(studyCaptureProfileSampleCount);
    const sampledActivations = records.filter(item => item.extensionSampleCount > 0).length;
    expect(sampledActivations, 'sampled CPU coverage for ' + variant.name)
      .toBeGreaterThanOrEqual(Math.ceil(studyCaptureProfileSampleCount * 0.9));
    summaries[variant.name] = {
      samples: records.length,
      sampledActivations,
      medianElapsedMs: Number(median(records.map(item => item.elapsedMs)).toFixed(1)),
      medianSampledExtensionCpuMs: Number(median(records.map(item => item.sampledExtensionCpuMs)).toFixed(3)),
      medianRendererUsedHeapMiB: Number(median(records.map(item => item.rendererUsedHeapMiB)).toFixed(3)),
      medianRendererTotalHeapMiB: Number(median(records.map(item => item.rendererTotalHeapMiB)).toFixed(3)),
      registeredScriptFiles: fullFiles.length
    };
  }
  const active = summaries['active Study topic'];
  const inactive = summaries['inactive Uncategorized topic'];
  const report = {
    scenario: 'same-origin BLB Study capture active versus inactive comparison',
    order: '31 paired repetitions; active and inactive states alternate first.',
    manifestContentScriptFiles: fullFiles,
    behaviorChecks: [
      'Active Study topic captures John 3:16 from a KJV verse page.',
      'Active Study topic captures the John 3:16 search term.',
      'Active Study topic captures Strong G26.',
      'MultiVerse bootstrap search terms are not captured.',
      'Uncategorized/inactive Study state captures no references, search terms, or Strong entries.'
    ],
    caveats: [
      'Both variants use the same production 22-file manifest content-script bundle; only Study topic state differs.',
      'V8 CPU samples measure renderer-side extension content-script work, not background service-worker CPU.',
      'Renderer heap includes page and isolated-world overhead; it is not extension-object-only memory.'
    ],
    summaries,
    activeMinusInactiveMedianDelta: {
      sampledExtensionCpuMs: Number((active.medianSampledExtensionCpuMs - inactive.medianSampledExtensionCpuMs).toFixed(3)),
      rendererUsedHeapMiB: Number((active.medianRendererUsedHeapMiB - inactive.medianRendererUsedHeapMiB).toFixed(3)),
      elapsedMs: Number((active.medianElapsedMs - inactive.medianElapsedMs).toFixed(1))
    }
  };
  fs.appendFileSync(studyCaptureProfileOutputPath, JSON.stringify({ summary: report }) + '\n');
  console.log('BLB_STUDY_CAPTURE_ACTIVE_IDLE_SUMMARY ' + JSON.stringify(report));
});




