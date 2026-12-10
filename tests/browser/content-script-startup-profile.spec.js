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
  const functions = [...cpuByFunction.entries()]
    .map(([functionName, microseconds]) => ({ function: functionName, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
    .sort((left, right) => right.sampledCpuMs - left.sampledCpuMs || left.function.localeCompare(right.function));

  return {
    sampledExtensionCpuMs: Number(files.reduce((sum, item) => sum + item.sampledCpuMs, 0).toFixed(3)),
    extensionSampleCount,
    files,
    functions,
    lines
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
        lines: profile.lines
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
    aggregateSampledCpuByFunction: [...aggregateByFunction.entries()]
      .map(([fn, sampledCpuMs]) => ({ function: fn, sampledCpuMs: Number(sampledCpuMs.toFixed(3)) }))
      .sort((left, right) => right.sampledCpuMs - left.sampledCpuMs || left.function.localeCompare(right.function))
      .slice(0, 25)
  };
  console.log('BLB_CONTENT_STARTUP_CPU_SUMMARY ' + JSON.stringify(report));
});
