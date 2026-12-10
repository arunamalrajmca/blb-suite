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
  }

  const files = [...cpuByFile.entries()]
    .map(([file, microseconds]) => ({ file, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
    .sort((left, right) => right.sampledCpuMs - left.sampledCpuMs || left.file.localeCompare(right.file));
  const functions = [...cpuByFunction.entries()]
    .map(([functionName, microseconds]) => ({ function: functionName, sampledCpuMs: Number((microseconds / 1000).toFixed(3)) }))
    .sort((left, right) => right.sampledCpuMs - left.sampledCpuMs || left.function.localeCompare(right.function));

  return {
    sampledExtensionCpuMs: Number(files.reduce((sum, item) => sum + item.sampledCpuMs, 0).toFixed(3)),
    extensionSampleCount,
    files,
    functions
  };
}

test('profile ordinary-site content-script startup CPU by extension file', async ({
  context, extensionStorage, extensionId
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

      // Content scripts execute in an isolated world, so their window markers
      // are not visible to page.evaluate(). The shared DOM button is the
      // observable readiness signal for this enabled feature.
      await expect(page.locator('#blb-suite-page-selection-button')).toBeAttached({ timeout: 15000 });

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
        functions: profile.functions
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
  for (const measurement of measurements) {
    for (const file of measurement.files) {
      aggregateByFile.set(file.file, (aggregateByFile.get(file.file) || 0) + file.sampledCpuMs);
    }
    for (const fn of measurement.functions) {
      aggregateByFunction.set(fn.function, (aggregateByFunction.get(fn.function) || 0) + fn.sampledCpuMs);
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
    aggregateSampledCpuByFunction: [...aggregateByFunction.entries()]
      .map(([fn, sampledCpuMs]) => ({ function: fn, sampledCpuMs: Number(sampledCpuMs.toFixed(3)) }))
      .sort((left, right) => right.sampledCpuMs - left.sampledCpuMs || left.function.localeCompare(right.function))
      .slice(0, 25)
  };
  console.log('BLB_CONTENT_STARTUP_CPU_SUMMARY ' + JSON.stringify(report));
});


// Keep this focused benchmark in the startup-performance workflow so the
// runtime change is measured alongside the matched 11-activation CPU profile.
test('measure precompiled sensitive URL keyword matching against legacy regex construction', async ({ extensionWorker }) => {
  const hasPrecompiledCatalog = await extensionWorker.evaluate(() =>
    Array.isArray(BLBShared.sensitiveSiteUrlKeywordPatterns)
  );
  // The matched-profile workflow runs this same spec against the unchanged
  // PR-base extension first. Run this candidate-only microbenchmark there.
  test.skip(!hasPrecompiledCatalog, 'Precompiled URL keyword catalog is not present in the PR-base extension.');
  const result = await extensionWorker.evaluate(() => {
    const keywords = BLBShared.sensitiveSiteUrlKeywords;
    const patterns = BLBShared.sensitiveSiteUrlKeywordPatterns;
    const parts = [
      'example.com',
      '/account/payments/details',
      '/records/medical-record',
      '/online/banking/transfer',
      '/profile/preferences',
      'flow=insurance-claim',
      'search=personal-data',
      '/articles/gardening'
    ];
    const legacyMatch = part => keywords.some(keyword => {
      const keywordPattern = keyword.replace(/-/g, '[- ]');
      return new RegExp('(?:^|[^a-z0-9])' + keywordPattern + '(?:$|[^a-z0-9])', 'i').test(part);
    });
    const precompiledMatch = part => patterns.some(pattern => pattern.test(part));
    const legacyUrlMatch = value => {
      const raw = String(value || '').trim();
      if (/^(?:chrome|brave):\\/\\//i.test(raw)) return true;
      try {
        const url = new URL(raw);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return BLBShared.isSensitiveSiteHostname(raw);
        const searchableParts = [url.hostname, url.pathname, ...Array.from(url.searchParams.values())];
        return searchableParts.some(part => {
          const normalized = String(part || '').toLowerCase().replace(/%[0-9a-f]{2}/gi, ' ');
          return legacyMatch(normalized);
        }) || BLBShared.isSensitiveSiteHostname(url.hostname);
      } catch (_) {
        return BLBShared.isSensitiveSiteHostname(raw);
      }
    };
    const classifierCases = [];
    for (const keyword of keywords) {
      classifierCases.push('https://example.com/path/' + keyword + '/details');
      classifierCases.push('https://example.com/path/' + keyword.toUpperCase() + '/details');
      if (keyword.includes('-')) classifierCases.push('https://example.com/path/' + keyword.replace(/-/g, '%20') + '/details');
      classifierCases.push('https://example.com/path/x' + keyword.replace(/-/g, '') + 'x/details');
    }
    const classifierMismatches = classifierCases.filter(url =>
      BLBShared.isSensitiveSiteUrl(url) !== legacyUrlMatch(url)
    );
    const run = matcher => {
      let matches = 0;
      for (let iteration = 0; iteration < 400; iteration++) {
        for (const part of parts) if (matcher(part)) matches++;
      }
      return matches;
    };
    const samples = [];
    for (let sample = 0; sample < 7; sample++) {
      // Warm both paths and alternate order to reduce systematic ordering bias.
      run(legacyMatch);
      run(precompiledMatch);
      const first = sample % 2 === 0 ? legacyMatch : precompiledMatch;
      const second = sample % 2 === 0 ? precompiledMatch : legacyMatch;
      const firstStart = performance.now();
      const firstMatches = run(first);
      const firstMs = performance.now() - firstStart;
      const secondStart = performance.now();
      const secondMatches = run(second);
      const secondMs = performance.now() - secondStart;
      samples.push({
        legacyMs: sample % 2 === 0 ? firstMs : secondMs,
        precompiledMs: sample % 2 === 0 ? secondMs : firstMs,
        legacyMatches: sample % 2 === 0 ? firstMatches : secondMatches,
        precompiledMatches: sample % 2 === 0 ? secondMatches : firstMatches
      });
    }
    const median = values => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    return {
      samples,
      classifierCaseCount: classifierCases.length,
      classifierMismatches,
      medianLegacyMs: Number(median(samples.map(sample => sample.legacyMs)).toFixed(3)),
      medianPrecompiledMs: Number(median(samples.map(sample => sample.precompiledMs)).toFixed(3)),
      medianChangePercent: Number(((median(samples.map(sample => sample.precompiledMs)) /
        median(samples.map(sample => sample.legacyMs)) - 1) * 100).toFixed(1)),
      equivalentResults: samples.every(sample => sample.legacyMatches === sample.precompiledMatches)
    };
  });
  console.log('BLB_SENSITIVE_URL_REGEX_BENCHMARK ' + JSON.stringify(result));
  expect(result.equivalentResults).toBe(true);
  expect(result.classifierCaseCount).toBeGreaterThan(0);
  expect(result.classifierMismatches).toEqual([]);
});
