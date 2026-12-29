const { test, expect } = require('./fixtures');
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SAMPLE_COUNT = 7;
const TEST_HOSTS = ['https://example.com/*'];

function readProcessTreeMemory(extensionPath, controlProfilePath = '') {
  const procEntries = fs.readdirSync('/proc').filter(entry => /^\d+$/.test(entry));
  const processes = new Map();
  for (const entry of procEntries) {
    const pid = Number(entry);
    try {
      const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
      const closingParen = stat.lastIndexOf(')');
      const fields = stat.slice(closingParen + 2).split(' ');
      const ppid = Number(fields[1]);
      const cmdline = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').replace(/\0/g, ' ');
      processes.set(pid, { pid, ppid, cmdline });
    } catch {}
  }

  const rootMarker = extensionPath
    ? '--load-extension=' + extensionPath
    : '--user-data-dir=' + controlProfilePath;
  const root = [...processes.values()].find(process =>
    process.cmdline.includes(rootMarker) && !process.cmdline.includes('--type=')
  );
  if (!root) throw new Error('Could not identify the Chromium browser process for the measured extension.');

  const descendants = new Set([root.pid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const process of processes.values()) {
      if (!descendants.has(process.pid) && descendants.has(process.ppid)) {
        descendants.add(process.pid);
        changed = true;
      }
    }
  }

  let rssKb = 0;
  let pssKb = 0;
  for (const pid of descendants) {
    try {
      const rollup = fs.readFileSync('/proc/' + pid + '/smaps_rollup', 'utf8');
      rssKb += Number(rollup.match(/^Rss:\s+(\d+)/m)?.[1] || 0);
      pssKb += Number(rollup.match(/^Pss:\s+(\d+)/m)?.[1] || 0);
    } catch {}
  }
  if (!rssKb || !pssKb) throw new Error('Chromium process-tree RSS/PSS could not be read from /proc.');
  return { processCount: descendants.size, rssKb, pssKb };
}

async function readServiceWorkerHeap(context, worker) {
  const browser = context.browser();
  if (!browser?.newBrowserCDPSession) {
    throw new Error('Chromium browser-level CDP sessions are unavailable; cannot measure service-worker heap.');
  }
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { targetInfos } = await cdp.send('Target.getTargets');
    const target = targetInfos.find(info =>
      info.type === 'service_worker' && (info.url === worker.url() || info.url.startsWith(worker.url()))
    );
    if (!target) throw new Error('Could not find the extension service-worker CDP target.');

    const { sessionId } = await cdp.send('Target.attachToTarget', {
      targetId: target.targetId,
      flatten: false
    });
    let messageId = 0;
    const sendToWorker = async method => {
      const id = ++messageId;
      const response = new Promise((resolve, reject) => {
        const listener = event => {
          if (event.sessionId !== sessionId) return;
          let payload;
          try { payload = JSON.parse(event.message); } catch { return; }
          if (payload.id !== id) return;
          cdp.off('Target.receivedMessageFromTarget', listener);
          if (payload.error) reject(new Error(payload.error.message));
          else resolve(payload.result);
        };
        cdp.on('Target.receivedMessageFromTarget', listener);
      });
      await cdp.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({ id, method })
      });
      return response;
    };

    await sendToWorker('HeapProfiler.collectGarbage');
    const heap = await sendToWorker('Runtime.getHeapUsage');
    return {
      usedHeapBytes: heap.usedSize,
      totalHeapBytes: heap.totalSize,
      embedderHeapBytes: heap.embedderHeapUsedSize,
      backingStorageBytes: heap.backingStorageSize
    };
  } finally {
    await cdp.detach();
  }
}

async function measureState(context, worker, extensionPath, stage) {
  const heap = await readServiceWorkerHeap(context, worker);
  const processMemory = readProcessTreeMemory(extensionPath);
  // Report the retained structures that can grow after indexed KJV use.
  // Counts and logical payload sizes explain heap changes; they are not
  // substitutes for the post-GC V8 heap measurement above.
  const cacheState = await worker.evaluate(() => {
    const summarizePostingCache = cache => {
      let postingIndexCount = 0;
      let emptyEntryCount = 0;
      for (const indexes of cache.values()) {
        if (!indexes.length) emptyEntryCount++;
        postingIndexCount += indexes.length;
      }
      return {
        entryCount: cache.size,
        postingIndexCount,
        emptyEntryCount,
        numericPayloadBytesLowerBound: postingIndexCount * 8
      };
    };
    const summarizePhraseCache = cache => {
      let keyCharacters = 0;
      for (const key of cache.keys()) keyCharacters += String(key).length;
      return { entryCount: cache.size, keyCharacters };
    };
    let normalizedRangeWordCount = 0;
    let normalizedRangeTextCharacters = 0;
    for (const entry of kjvRangeVerseEntryCache.values()) {
      normalizedRangeWordCount += entry.words.length;
      normalizedRangeTextCharacters += entry.text.length;
    }
    return {
      decodedWordPostings: summarizePostingCache(kjvResidualWordVerseCache),
      shortPhraseResults: summarizePhraseCache(kjvResidualShortPhraseCache),
      phraseOccurrenceCounts: summarizePhraseCache(kjvResidualPhraseCountCache),
      normalizedRangeVerses: {
        entryCount: kjvRangeVerseEntryCache.size,
        normalizedWordCount: normalizedRangeWordCount,
        textCharacters: normalizedRangeTextCharacters
      }
    };
  });
  return { stage, ...heap, ...processMemory, cacheState };
}

async function readRendererHeap(context, page) {
  // A one-tab context gives this page its own renderer measurement. Runtime
  // heap usage includes the page's isolated extension world as well as the
  // ordinary page world, unlike page.evaluate(performance.memory).
  const cdp = await context.newCDPSession(page);
  try {
    await cdp.send('HeapProfiler.collectGarbage');
    const heap = await cdp.send('Runtime.getHeapUsage');
    return {
      rendererUsedHeapBytes: heap.usedSize,
      rendererTotalHeapBytes: heap.totalSize,
      rendererEmbedderHeapBytes: heap.embedderHeapUsedSize,
      rendererBackingStorageBytes: heap.backingStorageSize
    };
  } finally {
    await cdp.detach();
  }
}

async function measureControlVariant() {
  const profilePath = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-memory-control-'));
  const context = await chromium.launchPersistentContext(profilePath, {
    channel: 'chromium',
    headless: true,
    args: ['--headless=new', '--no-first-run', '--no-default-browser-check']
  });
  try {
    const measurements = [];
    const controlPages = [];
    const readControlState = stage => ({
      stage,
      ...readProcessTreeMemory('', profilePath)
    });
    measurements.push(readControlState('control-startup'));
    for (let tabCount = 1; tabCount <= 10; tabCount++) {
      const page = await context.newPage();
      await page.goto('https://example.com/?blb-memory-control-tab=' + tabCount, { waitUntil: 'domcontentloaded' });
      controlPages.push(page);
      if ([1, 5, 10].includes(tabCount)) {
        const state = readControlState('control-after-' + tabCount + '-tabs');
        if (tabCount === 1) Object.assign(state, await readRendererHeap(context, page));
        measurements.push(state);
      }
    }

    // Keep one persistent anchor tab alive while repeated test tabs close.
    const anchorPage = controlPages.shift();
    await Promise.all(controlPages.map(page => page.close()));
    for (let cycle = 1; cycle <= 5; cycle++) {
      const cyclePages = [];
      for (let tab = 0; tab < 5; tab++) {
        const page = await context.newPage();
        await page.goto('https://example.com/?blb-memory-control-cycle=' + cycle + '-tab=' + tab, { waitUntil: 'domcontentloaded' });
        cyclePages.push(page);
      }
      await Promise.all(cyclePages.map(page => page.close()));
      const remainingExamplePages = context.pages().filter(page => page.url().startsWith('https://example.com/')).length;
      if (remainingExamplePages !== 1) {
        throw new Error('Expected only the persistent control anchor tab after churn cycle ' + cycle + ', found ' + remainingExamplePages);
      }
      await readRendererHeap(context, anchorPage);
      measurements.push(readControlState('control-after-tab-churn-cycle-' + cycle));
    }
    return { variant: 'control', measurements };
  } finally {
    await context.close();
    fs.rmSync(profilePath, { recursive: true, force: true });
  }
}

async function prepareBaselineExtension(sourcePath) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-memory-baseline-'));
  const destination = path.join(root, 'extension');
  fs.cpSync(sourcePath, destination, { recursive: true });
  execFileSync(process.execPath, [
    path.resolve(__dirname, '../../scripts/generate-kjv-gzip-assets.cjs'),
    destination
  ], { stdio: 'pipe' });
  const manifestPath = path.join(destination, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.host_permissions = [...new Set([...(manifest.host_permissions || []), ...TEST_HOSTS])];
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  return { root, extensionPath: destination };
}

async function measureVariant(variant, extensionPath) {
  const context = await chromium.launchPersistentContext('', {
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
    if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
    await worker.evaluate(async () => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const { masterEnabled } = await chrome.storage.local.get({ masterEnabled: null });
        if (masterEnabled !== null) return;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      throw new Error('Extension service-worker initialization did not complete.');
    });

    const measurements = [];
    measurements.push(await measureState(context, worker, extensionPath, 'startup'));
    await worker.evaluate(() => classifySelectionForBlb('God is love'));
    measurements.push(await measureState(context, worker, extensionPath, 'after-whitelist'));

    // Measure the exact multi-word omnibox path before any other indexed
    // lookup can retain the word→verse postings in the service worker.
    const runOmniboxQuery = query => worker.evaluate(async value => {
      const originalUpdate = chrome.tabs.update;
      const originalRecordStudySearchTerm = recordStudySearchTerm;
      chrome.tabs.update = async () => ({});
      recordStudySearchTerm = async () => {};
      try {
        await handleBCommand(value, 'currentTab');
      } finally {
        chrome.tabs.update = originalUpdate;
        recordStudySearchTerm = originalRecordStudySearchTerm;
      }
    }, query);
    await runOmniboxQuery('For God so loved the world');
    measurements.push(await measureState(context, worker, extensionPath, 'after-omnibox-exact-phrase'));
    await runOmniboxQuery('the Lord said');
    measurements.push(await measureState(context, worker, extensionPath, 'after-omnibox-word-fallback'));

    await worker.evaluate(() => classifySelectionForBlb('For God so loved the world'));
    measurements.push(await measureState(context, worker, extensionPath, 'after-indexed-lookup'));

    // This mixed-reference paragraph exercises residual phrase absence checks.
    // Measure after its classification to capture any retained full-corpus
    // phrase sets separately from the reusable corpus and word postings.
    await worker.evaluate(() => classifySelectionForBlb(
      'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.'
    ));
    measurements.push(await measureState(context, worker, extensionPath, 'after-residual-phrase-scan'));

    // Exercise the real per-site content-script registration path rather than
    // adding synthetic manifest matches that would bypass production setup.
    await worker.evaluate(() => chrome.storage.local.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'example.com': true }
    }));
    const contentPages = [];
    for (let tabCount = 1; tabCount <= 10; tabCount++) {
      const page = await context.newPage();
      await page.goto('https://example.com/?blb-memory-tab=' + tabCount, { waitUntil: 'domcontentloaded' });
      const activated = await worker.evaluate(async url => {
        const tabs = await chrome.tabs.query({});
        const tab = tabs.find(candidate => candidate.url === url || candidate.pendingUrl === url);
        if (!Number.isInteger(tab?.id)) return false;
        return ensureContentScriptInTabWithRetry(tab.id, url);
      }, page.url());
      if (!activated) throw new Error('Production content-script activation failed for ' + page.url());
      // Content-script globals live in Chrome's isolated world, so inspect
      // the marker through scripting.executeScript rather than page.evaluate.
      const bundleLoaded = await worker.evaluate(async url => {
        const tabs = await chrome.tabs.query({});
        const tab = tabs.find(candidate => candidate.url === url || candidate.pendingUrl === url);
        if (!Number.isInteger(tab?.id)) return false;
        const [probe] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'ISOLATED',
          func: () => window.__blbSuiteContentScriptFileExecutedV3 === true
        });
        return probe?.result === true;
      }, page.url());
      if (!bundleLoaded) throw new Error('Content-script bundle was not present in the isolated world for ' + page.url());
      contentPages.push(page);
      if ([1, 5, 10].includes(tabCount)) {
        const state = await measureState(
          context,
          worker,
          extensionPath,
          'after-' + tabCount + '-content-tabs'
        );
        if (tabCount === 1) Object.assign(state, await readRendererHeap(context, page));
        measurements.push(state);
      }
    }

    // Close activated documents before repeating five open/close cycles. One
    // persistent anchor tab remains so renderer GC can run after each cycle.
    const anchorPage = contentPages.shift();
    await Promise.all(contentPages.map(page => page.close()));
    await readRendererHeap(context, anchorPage);

    for (let cycle = 1; cycle <= 5; cycle++) {
      const cyclePages = [];
      for (let tab = 0; tab < 5; tab++) {
        const page = await context.newPage();
        await page.goto('https://example.com/?blb-memory-cycle=' + cycle + '-tab=' + tab, { waitUntil: 'domcontentloaded' });
        const activated = await worker.evaluate(async url => {
          const tabs = await chrome.tabs.query({});
          const target = tabs.find(candidate => candidate.url === url || candidate.pendingUrl === url);
          if (!Number.isInteger(target?.id)) return false;
          return ensureContentScriptInTabWithRetry(target.id, url);
        }, page.url());
        if (!activated) throw new Error('Content-script activation failed during tab churn cycle ' + cycle);
        const marker = await worker.evaluate(async url => {
          const tabs = await chrome.tabs.query({});
          const target = tabs.find(candidate => candidate.url === url || candidate.pendingUrl === url);
          if (!Number.isInteger(target?.id)) return false;
          const [probe] = await chrome.scripting.executeScript({
            target: { tabId: target.id },
            world: 'ISOLATED',
            func: () => window.__blbSuiteContentScriptFileExecutedV3 === true
          });
          return probe?.result === true;
        }, page.url());
        if (!marker) throw new Error('Content-script marker missing during tab churn cycle ' + cycle);
        cyclePages.push(page);
      }
      await Promise.all(cyclePages.map(page => page.close()));
      const remainingTabs = await worker.evaluate(async () =>
        (await chrome.tabs.query({ url: 'https://example.com/*' })).length
      );
      if (remainingTabs !== 1) throw new Error('Expected only the persistent anchor tab after churn cycle ' + cycle + ', found ' + remainingTabs);
      await readRendererHeap(context, anchorPage);
      measurements.push(await measureState(
        context,
        worker,
        extensionPath,
        'after-tab-churn-cycle-' + cycle
      ));
    }
    return { variant, measurements };
  } finally {
    await context.close();
  }
}

test.describe('KJV corpus retained-memory A/B benchmark', () => {
  test('measures service-worker heap and Chromium process-tree RSS/PSS before and after lazy corpus use', async ({ extensionPath }) => {
    test.setTimeout(480000);
    const baselineSource = process.env.BLB_MEMORY_BASELINE_PATH;
    const outputPath = process.env.BLB_MEMORY_OUTPUT;
    const baselineSha = process.env.BLB_MEMORY_BASELINE_SHA;
    const candidateSha = process.env.BLB_MEMORY_CANDIDATE_SHA;
    if (!baselineSource || !outputPath || !baselineSha || !candidateSha) {
      test.skip(true, 'Dedicated memory benchmark runs only in the matched-memory workflow job.');
      return;
    }

    const baseline = await prepareBaselineExtension(baselineSource);
    const outputDirectory = path.dirname(outputPath);
    fs.mkdirSync(outputDirectory, { recursive: true });
    fs.writeFileSync(outputPath, '');
    const records = [];
    try {
      for (let repetition = 1; repetition <= SAMPLE_COUNT; repetition++) {
        const order = repetition % 2 === 1
          ? [['baseline', baseline.extensionPath], ['candidate', extensionPath], ['control', '']]
          : [['control', ''], ['candidate', extensionPath], ['baseline', baseline.extensionPath]];
        for (const [variant, pathForVariant] of order) {
          const result = variant === 'control'
            ? await measureControlVariant()
            : await measureVariant(variant, pathForVariant);
          const record = {
            scenario: 'kjv-corpus-retained-memory',
            repetition,
            variant,
            baselineSha,
            candidateSha,
            measurements: result.measurements
          };
          records.push(record);
          fs.appendFileSync(outputPath, JSON.stringify(record) + '\n');
          console.log('BLB_KJV_MEMORY_SAMPLE ' + JSON.stringify(record));
        }
      }
    } finally {
      fs.rmSync(baseline.root, { recursive: true, force: true });
    }

    expect(records).toHaveLength(SAMPLE_COUNT * 3);

    const median = values => {
      const sorted = values.slice().sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2;
    };
    const rendererHeapBytes = Object.fromEntries(['baseline', 'candidate', 'control'].map(variant => {
      const stage = variant === 'control' ? 'control-after-1-tabs' : 'after-1-content-tabs';
      return [variant, records
        .filter(record => record.variant === variant)
        .map(record => record.measurements.find(measurement => measurement.stage === stage)?.rendererUsedHeapBytes)
        .filter(Number.isFinite)];
    }));
    const pairedRendererHeapMiB = Object.fromEntries(['baseline', 'candidate'].map(variant => {
      const differences = records
        .filter(record => record.variant === variant)
        .map(record => {
          const extensionStage = record.measurements.find(measurement => measurement.stage === 'after-1-content-tabs');
          const controlRecord = records.find(candidate =>
            candidate.variant === 'control' && candidate.repetition === record.repetition
          );
          const controlStage = controlRecord?.measurements.find(measurement =>
            measurement.stage === 'control-after-1-tabs'
          );
          return (extensionStage.rendererUsedHeapBytes - controlStage.rendererUsedHeapBytes) / (1024 * 1024);
        });
      return [variant, Number(median(differences).toFixed(3))];
    }));
    console.log('BLB_RENDERER_HEAP_SUMMARY ' + JSON.stringify({
      unit: 'MiB',
      repetitions: SAMPLE_COUNT,
      medianUsedHeapMiB: Object.fromEntries(
        Object.entries(rendererHeapBytes).map(([variant, values]) =>
          [variant, Number((median(values) / (1024 * 1024)).toFixed(3))]
        )
      ),
      pairedExtensionMinusControlMedianMiB: pairedRendererHeapMiB
    }));

    for (const record of records) {
      expect(record.measurements).toHaveLength(record.variant === 'control' ? 9 : 14);
      for (const measurement of record.measurements) {
        if (record.variant !== 'control') {
          expect(measurement.usedHeapBytes).toBeGreaterThan(0);
        }
        expect(measurement.rssKb).toBeGreaterThan(0);
        expect(measurement.pssKb).toBeGreaterThan(0);
        if (measurement.stage === 'after-1-content-tabs' ||
            measurement.stage === 'control-after-1-tabs') {
          expect(measurement.rendererUsedHeapBytes).toBeGreaterThan(0);
          expect(measurement.rendererTotalHeapBytes).toBeGreaterThan(0);
        }
      }
    }
  });
});
