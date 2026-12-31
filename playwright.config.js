const { defineConfig } = require('@playwright/test');
const path = require('path');

module.exports = defineConfig({
  testDir: './tests/browser',
  timeout: 60000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  workers: 1,
  // Always finish the selected test inventory so every failure is visible
  // in one run and the checkpoint runner can prioritize failures next time.
  maxFailures: 0,
  retries: 0,
  reporter: [['./tests/browser/progress-reporter.js'], ['html', { outputFolder: 'playwright-report', open: 'never' }], ['json', { outputFile: 'test-results/results.json' }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure'
  },
  projects: [
    {
      name: 'extension-chromium',
      use: {
        browserName: 'chromium',
        channel: 'chromium'
      }
    }
  ],
  metadata: {
    extensionPath: path.resolve(__dirname, 'extension')
  }
});
