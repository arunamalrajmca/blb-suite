const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const sampleCount = Number(process.env.BLB_CONTENT_STARTUP_PROFILE_SAMPLES || 11);
const outputPath = path.resolve(
  process.env.BLB_CONTENT_STARTUP_PROFILE_OUTPUT ||
  path.join(__dirname, '../../test-results/content-script-startup-profile.jsonl')
);

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

const CONTENT_JS_PHASES = [
  { name: 'top-level helpers and redirect setup', startLine: 1, endLine: 780 },
  { name: 'reference and contextual resolver definitions', startLine: 781, endLine: 3416 },
  { name: 'double-click resolver and listener setup', startLine: 3417, endLine: 4174 },
  { name: 'page-selection button and settings lifecycle', startLine: 4175, endLine: 4365 }
];

function summarizeProfile(profile, extensionId) {
  const nodes = new Map(profile.nodes.map(node => [node.id, node]));
  const cpuByFile = new Map();
  const cpuByFunction = new Map();
  const sampledTicksByLine = new Map();
  const visitedPositionNodes = new Set();
  let extensionSampleCount = 0;
  const samples = profile.samples || [];
  const deltas = profile.timeDeltas || [];

  for (let index = 0; index < samples.length; index++) {
    const node = nodes.get(samples[index]);
    const frame = node?.callFrame || {};
    const url = frame.url || '';
    if (!url.startsWith('chrome-extension://' + extensionId + '/')) continue;
    extensionSampleCount++;
    const file = url.slice(('chrome-extension://' + extensionId + '/').length).split(/[?#]/)[0];
    const microseconds = Number(deltas[index] || 0);
    cpuByFile.set(file, (cpuByFile.get(file) || 0) + microseconds);
    const functionName = String(frame.functionName || '(anonymous)');
    const line = Number.isInteger(frame.lineNumber) ? frame.lineNumber + 1 : 0;
    const column = Number.isInteger(frame.columnNumber) ? frame.columnNumber + 1 : 0;
    const key = file + ' :: ' + functionName + ' @ ' + line + ':' + column;
    cpuByFunction.set(key, (cpuByFunction.get(key) || 0) + microseconds);
    // V8 positionTicks attribute a function's sampled execution to source lines.
    // They are node-level aggregates, so collect each node only once rather
    // than once for every sample that references it.
    if (!visitedPositionNodes.has(node.id)) {
      visitedPositionNodes.add(node.id);
      for (const position of node.positionTicks || []) {
        const sourceLine = Number(position.line);
        const ticks = Number(position.ticks);
        if (!Number.isInteger(sourceLine) || sourceLine < 1 || !Number.isFinite(ticks) || ticks <= 0) continue;
        const lineKey = file + ':' + sourceLine;
        sampledTicksByLine.set(lineKey, (sampledTicksByLine.get(lineKey) || 0) + ticks);
      }
    }
  }

  const files = [...cpuByFile.entries()]
    .map(([file, microseconds]) => ({ file, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
    .sort((left, right) => right.sampledCpuMs - left.sampledCpuMs || left.file.localeCompare(right.file));
  const lines = [...sampledTicksByLine.entries()]
    .map(([source, sampledTicks]) => ({ source, sampledTicks, approximateSampledCpuMs: Number(sampledTicks.toFixed(3)) }))
    .sort((left, right) => right.sampledTicks - left.sampledTicks || left.source.localeCompare(right.source));
  // Position ticks are V8's approximate source-line attribution. Group only
  // content.js ticks into stable, documented lifecycle phases; this adds no
  // runtime instrumentation and does not alter the extension bundle.
  const contentJsPhaseTicks = new Map(CONTENT_JS_PHASES.map(phase => [phase.name, 0]));
  let contentJsUnclassifiedTicks = 0;
  for (const [source, ticks] of sampledTicksByLine) {
    const separator = source.lastIndexOf(':');
    const file = source.slice(0, separator);
    if (file !== 'content.js') continue;
    const lineNumber = Number(source.slice(separator + 1));
    const phase = CONTENT_JS_PHASES.find(item => lineNumber >= item.startLine && lineNumber <= item.endLine);
    if (phase) contentJsPhaseTicks.set(phase.name, contentJsPhaseTicks.get(phase.name) + ticks);
    else contentJsUnclassifiedTicks += ticks;
  }
  const contentJsPhases = CONTENT_JS_PHASES.map(phase => ({
    phase: phase.name,
    sourceLineRange: [phase.startLine, phase.endLine],
    sampledTicks: contentJsPhaseTicks.get(phase.name),
    approximateSampledCpuMs: Number(contentJsPhaseTicks.get(phase.name).toFixed(3))
  }));
  const functions = [...cpuByFunction.entries()]
    .map(([functionName, microseconds]) => ({ function: functionName, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
    .sort((left, right) => right.sampledCpuMs - left.sampledCpuMs || left.function.localeCompare(right.function));

  return {
    sampledExtensionCpuMs: Number(files.reduce((sum, item) => sum + item.sampledCpuMs, 0).toFixed(3)),
    extensionSampleCount,
    files,
    functions,
    lines,
    contentJsPhases,
    contentJsUnclassifiedTicks
  };
}

test('profile ordinary-site content-script startup CPU after lazy KJV word-index initialization', async ({
  context, extensionStorage, extensionId, extensionWorker
}) => {
  test.setTimeout(10 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_CONTENT_STARTUP_PROFILE_SAMPLES must be an integer of at least 11');
  }

  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {},
    redirectEnabled: false
  });

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, '');

  const measurements = [];
  for (let sample = 1; sample <= sampleCount; sample++) {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    try {
      // Keep the ordinary-site document deterministic while retaining the
      // real example.com origin used by the production registration path.
      await page.route('https://example.com/**', route => route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head><title>BLB startup CPU fixture</title></head><body><main>Startup profile fixture</main></body></html>'
      }));

      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
      await cdp.send('Profiler.start');
      const startedAt = Date.now();
      await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

      // Content scripts execute in an isolated world, so inspect their readiness
      // marker through the extension worker. The optimized path intentionally
      // does not create a hidden floating button until a selection exists.
      const contentScriptReady = () => extensionWorker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({url:'https://example.com/'});
        if (!Number.isInteger(tab?.id)) return false;
        const [injected] = await chrome.scripting.executeScript({
          target:{tabId:tab.id},
          world:'ISOLATED',
          func:() => window.__blbSuiteContentScriptLoadedV2 === true
        });
        return injected?.result === true;
      });
      await expect.poll(contentScriptReady, {timeout:15000}).toBe(true);

      // Include the asynchronous content.js initialization that follows its
      // top-level marker, but avoid measuring an arbitrary long idle period.
      await page.waitForTimeout(250);
      const stopped = await cdp.send('Profiler.stop');
      const profile = summarizeProfile(stopped.profile, extensionId);
      const measurement = {
        sample,
        elapsedMs: Date.now() - startedAt,
        sampledExtensionCpuMs: profile.sampledExtensionCpuMs,
        extensionSampleCount: profile.extensionSampleCount,
        files: profile.files,
        functions: profile.functions,
        lines: profile.lines,
        contentJsPhases: profile.contentJsPhases,
        contentJsUnclassifiedTicks: profile.contentJsUnclassifiedTicks
      };
      measurements.push(measurement);
      fs.appendFileSync(outputPath, JSON.stringify(measurement) + '\n');
      console.log('BLB_CONTENT_STARTUP_CPU ' + JSON.stringify(measurement));
      expect(profile.extensionSampleCount, 'CPU profiler did not capture extension JavaScript').toBeGreaterThan(0);
      expect(profile.functions.length, 'CPU profiler did not capture function-level attribution').toBeGreaterThan(0);
    } finally {
      await cdp.detach().catch(() => {});
      await page.close();
    }
  }

  const totalCpu = measurements.map(item => item.sampledExtensionCpuMs);
  const aggregateByFile = new Map();
  const aggregateByFunction = new Map();
  const aggregateByLine = new Map();
  const aggregateContentJsPhases = new Map(CONTENT_JS_PHASES.map(phase => [phase.name, []]));
  for (const measurement of measurements) {
    for (const file of measurement.files) {
      aggregateByFile.set(file.file, (aggregateByFile.get(file.file) || 0) + file.sampledCpuMs);
    }
    for (const fn of measurement.functions) {
      aggregateByFunction.set(fn.function, (aggregateByFunction.get(fn.function) || 0) + fn.sampledCpuMs);
    }
    for (const line of measurement.lines) {
      aggregateByLine.set(line.source, (aggregateByLine.get(line.source) || 0) + line.sampledTicks);
    }
    for (const phase of measurement.contentJsPhases) {
      aggregateContentJsPhases.get(phase.phase).push(phase.sampledTicks);
    }
  }
  const report = {
    scenario: 'one-feature ordinary-site activation',
    origin: 'https://example.com/',
    feature: 'Show on BLB page-selection button only',
    samples: measurements.length,
    medianSampledExtensionCpuMs: Number(median(totalCpu).toFixed(3)),
    medianElapsedActivationMs: Number(median(measurements.map(item => item.elapsedMs)).toFixed(1)),
    aggregateSampledCpuByFile: [...aggregateByFile.entries()]
      .map(([file, sampledCpuMs]) => ({ file, sampledCpuMs: Number(sampledCpuMs.toFixed(3)) }))
      .sort((left, right) => right.sampledCpuMs - left.sampledCpuMs || left.file.localeCompare(right.file)),
    aggregateSampledTicksBySourceLine: [...aggregateByLine.entries()]
      .map(([source, sampledTicks]) => ({ source, sampledTicks, approximateSampledCpuMs: Number(sampledTicks.toFixed(3)) }))
      .sort((left, right) => right.sampledTicks - left.sampledTicks || left.source.localeCompare(right.source))
      .slice(0, 40),
    medianContentJsPhaseAttribution: CONTENT_JS_PHASES.map(phase => {
      const values = aggregateContentJsPhases.get(phase.name);
      return {
        phase: phase.name,
        sourceLineRange: [phase.startLine, phase.endLine],
        medianSampledTicks: median(values),
        medianApproximateSampledCpuMs: Number(median(values).toFixed(3))
      };
    }),
    aggregateSampledCpuByFunction: [...aggregateByFunction.entries()]
      .map(([fn, sampledCpuMs]) => ({ function: fn, sampledCpuMs: Number(sampledCpuMs.toFixed(3)) }))
      .sort((left, right) => right.sampledCpuMs - left.sampledCpuMs || left.function.localeCompare(right.function))
      .slice(0, 25)
  };
  console.log('BLB_CONTENT_STARTUP_CPU_SUMMARY ' + JSON.stringify(report));
});


test('profile per-file synchronous content-script evaluation on an ordinary site', async ({
  context, extensionStorage, extensionWorker
}) => {
  test.skip(process.env.BLB_PROFILE_CONTENT_SCRIPT_EVALUATION !== '1',
    'per-file evaluation instrumentation is enabled only in its dedicated profiling step');
  const fs = require('node:fs');
  const path = require('node:path');
  const sampleCount = Number(process.env.BLB_CONTENT_SCRIPT_EVALUATION_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_CONTENT_SCRIPT_EVALUATION_OUTPUT ||
    path.join(__dirname, '../../test-results/content-script-evaluation-profile.jsonl')
  );
  const extensionPath = path.resolve(process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension'));
  const backgroundSource = fs.readFileSync(path.join(extensionPath, 'background.js'), 'utf8');
  const bundleStart = backgroundSource.indexOf('const BLB_CONTENT_SCRIPT_FILES = [');
  const bundleEnd = backgroundSource.indexOf('\n];', bundleStart);
  const expectedScripts = bundleStart >= 0 && bundleEnd > bundleStart
    ? [...backgroundSource.slice(bundleStart, bundleEnd).matchAll(/'([^']+\\.js)'/g)].map(match => match[1])
    : [];
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  test.setTimeout(10 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_CONTENT_SCRIPT_EVALUATION_SAMPLES must be an integer of at least 11');
  }
  if (expectedScripts.length !== 22) throw new Error('Production runtime content-script bundle must contain exactly 22 files');

  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {},
    redirectEnabled: false
  });

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, '');
  const measurements = [];

  for (let sample = 1; sample <= sampleCount; sample++) {
    const page = await context.newPage();
    try {
      await page.route('https://example.com/**', route => route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head><title>BLB content-script evaluation profile</title></head><body><main>Evaluation profile fixture</main></body></html>'
      }));
      const startedAt = Date.now();
      await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

      const readTimings = () => extensionWorker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: 'https://example.com/' });
        if (!Number.isInteger(tab?.id)) return null;
        const [result] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'ISOLATED',
          func: () => ({
            ready: window.__blbSuiteContentScriptLoadedV2 === true,
            timings: window.__BLB_SCRIPT_EVAL_TIMINGS__ || null
          })
        });
        return result?.result || null;
      });

      await expect.poll(async () => {
        const result = await readTimings();
        return result?.ready === true && result.timings?.length === expectedScripts.length;
      }, { timeout: 15000 }).toBe(true);

      const result = await readTimings();
      const timings = result.timings;
      const files = timings.map(item => item.file);
      expect(files).toEqual(expectedScripts);
      expect(new Set(files).size, 'Each runtime content script must be measured exactly once').toBe(expectedScripts.length);
      for (const item of timings) {
        expect(Number.isFinite(item.durationMs), item.file + ' evaluation duration must be finite').toBe(true);
        expect(item.durationMs, item.file + ' evaluation duration must be non-negative').toBeGreaterThanOrEqual(0);
      }

      const record = {
        sample,
        navigationElapsedMs: Date.now() - startedAt,
        totalSynchronousEvaluationMs: Number(timings.reduce((sum, item) => sum + item.durationMs, 0).toFixed(3)),
        scripts: timings.map(item => ({ file: item.file, durationMs: Number(item.durationMs.toFixed(3)) }))
      };
      measurements.push(record);
      fs.appendFileSync(outputPath, JSON.stringify(record) + '\n');
      console.log('BLB_CONTENT_SCRIPT_EVALUATION ' + JSON.stringify(record));
    } finally {
      await page.close();
    }
  }

  const perFile = expectedScripts.map(file => {
    const values = measurements.map(record => record.scripts.find(item => item.file === file).durationMs);
    return {
      file,
      medianEvaluationMs: Number(median(values).toFixed(3)),
      aggregateEvaluationMs: Number(values.reduce((sum, value) => sum + value, 0).toFixed(3))
    };
  }).sort((a, b) => b.medianEvaluationMs - a.medianEvaluationMs || a.file.localeCompare(b.file));

  const report = {
    scenario: 'ordinary example.com page; master enabled; Show on BLB enabled; Double-click and redirects disabled',
    samples: measurements.length,
    scriptsPerActivation: expectedScripts.length,
    medianTotalSynchronousEvaluationMs: Number(median(measurements.map(item => item.totalSynchronousEvaluationMs)).toFixed(3)),
    medianNavigationElapsedMs: median(measurements.map(item => item.navigationElapsedMs)),
    perFile
  };
  console.log('BLB_CONTENT_SCRIPT_EVALUATION_SUMMARY ' + JSON.stringify(report));
  expect(measurements).toHaveLength(sampleCount);
  expect(perFile).toHaveLength(expectedScripts.length);
});


test('profile synchronous content module initializers on an ordinary site', async ({
  context, extensionStorage, extensionWorker
}) => {
  test.skip(process.env.BLB_PROFILE_CONTENT_MODULE_INITIALIZERS !== '1',
    'module-initializer instrumentation is enabled only in its dedicated profiling step');
  const fs = require('node:fs');
  const path = require('node:path');
  const sampleCount = Number(process.env.BLB_CONTENT_MODULE_INITIALIZER_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_CONTENT_MODULE_INITIALIZER_OUTPUT ||
    path.join(__dirname, '../../test-results/content-module-initializer-profile.jsonl')
  );
  const expectedModules = [
    'source-bible-redirect',
    'multiverse-copy',
    'auto-hyperlinker',
    'verse-link-navigation',
    'multiverse-tool-view',
    'criteria-search-navigation',
    'passive-new-tab-targets',
    'kings-bible-collector',
    'webster-collector',
    'source-page-collector',
    'multiverse-handoff',
    'study-reference-capture',
    'page-selection-button'
  ];
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  test.setTimeout(10 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_CONTENT_MODULE_INITIALIZER_SAMPLES must be an integer of at least 11');
  }

  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {},
    redirectEnabled: false
  });

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, '');
  const measurements = [];

  for (let sample = 1; sample <= sampleCount; sample++) {
    const page = await context.newPage();
    try {
      await page.route('https://example.com/**', route => route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head><title>BLB module initialization profile</title></head><body><main>Module profile fixture</main></body></html>'
      }));
      const startedAt = Date.now();
      await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

      const readTimings = () => extensionWorker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: 'https://example.com/' });
        if (!Number.isInteger(tab?.id)) return null;
        const [result] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'ISOLATED',
          func: () => ({
            ready: window.__blbSuiteContentScriptLoadedV2 === true,
            timings: window.__BLB_MODULE_INIT_TIMINGS__ || null
          })
        });
        return result?.result || null;
      });

      await expect.poll(async () => {
        const result = await readTimings();
        return result?.ready === true && result.timings?.length === expectedModules.length;
      }, { timeout: 15000 }).toBe(true);

      const result = await readTimings();
      const timings = result.timings;
      expect(timings.map(item => item.module)).toEqual(expectedModules);
      expect(new Set(timings.map(item => item.module)).size,
        'Each content module initializer must be measured exactly once').toBe(expectedModules.length);
      for (const item of timings) {
        expect(Number.isFinite(item.durationMs), item.module + ' duration must be finite').toBe(true);
        expect(item.durationMs, item.module + ' duration must be non-negative').toBeGreaterThanOrEqual(0);
      }

      const record = {
        sample,
        navigationElapsedMs: Date.now() - startedAt,
        totalModuleInitializationMs: Number(timings.reduce((sum, item) => sum + item.durationMs, 0).toFixed(3)),
        modules: timings.map(item => ({ module: item.module, durationMs: Number(item.durationMs.toFixed(3)) }))
      };
      measurements.push(record);
      fs.appendFileSync(outputPath, JSON.stringify(record) + '\n');
      console.log('BLB_CONTENT_MODULE_INITIALIZER ' + JSON.stringify(record));
    } finally {
      await page.close();
    }
  }

  const perModule = expectedModules.map(module => {
    const values = measurements.map(record => record.modules.find(item => item.module === module).durationMs);
    return {
      module,
      medianInitializationMs: Number(median(values).toFixed(3)),
      aggregateInitializationMs: Number(values.reduce((sum, value) => sum + value, 0).toFixed(3))
    };
  }).sort((a, b) => b.medianInitializationMs - a.medianInitializationMs || a.module.localeCompare(b.module));

  const report = {
    scenario: 'ordinary example.com page; master enabled; Show on BLB enabled; Double-click and redirects disabled',
    samples: measurements.length,
    modulesPerActivation: expectedModules.length,
    medianTotalModuleInitializationMs: Number(median(measurements.map(item => item.totalModuleInitializationMs)).toFixed(3)),
    medianNavigationElapsedMs: median(measurements.map(item => item.navigationElapsedMs)),
    perModule
  };
  console.log('BLB_CONTENT_MODULE_INITIALIZER_SUMMARY ' + JSON.stringify(report));
  expect(measurements).toHaveLength(sampleCount);
  expect(perModule).toHaveLength(expectedModules.length);
});
