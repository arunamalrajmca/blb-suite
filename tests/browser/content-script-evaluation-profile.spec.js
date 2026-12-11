const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const sampleCount = Number(process.env.BLB_CONTENT_SCRIPT_EVALUATION_SAMPLES || 31);
const outputPath = path.resolve(
  process.env.BLB_CONTENT_SCRIPT_EVALUATION_OUTPUT ||
  path.join(__dirname, '../../test-results/content-script-evaluation-profile.jsonl')
);
const extensionPath = path.resolve(process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension'));
const manifest = JSON.parse(fs.readFileSync(path.join(extensionPath, 'manifest.json'), 'utf8'));
const expectedScripts = (manifest.content_scripts || []).flatMap(entry => entry.js || []);

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

test('profile per-file synchronous content-script evaluation on an ordinary site', async ({
  context, extensionStorage, extensionWorker
}) => {
  test.setTimeout(10 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_CONTENT_SCRIPT_EVALUATION_SAMPLES must be an integer of at least 11');
  }
  if (!expectedScripts.length) throw new Error('Manifest contains no content scripts');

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
      expect(new Set(files).size, 'Each manifest content script must be measured exactly once').toBe(expectedScripts.length);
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
