const { test, expect } = require('./fixtures');
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('profile background startup listener registrations and synchronous initializers', async () => {
  test.skip(process.env.BLB_PROFILE_BACKGROUND_STARTUP_INITIALIZERS !== '1',
    'background startup initializer profiling runs only in its dedicated workflow');
  test.setTimeout(20 * 60 * 1000);

  const sampleCount = Number(process.env.BLB_BACKGROUND_STARTUP_INITIALIZER_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_BACKGROUND_STARTUP_INITIALIZER_OUTPUT ||
    path.join(__dirname, '../../test-results/background-startup-initializers.jsonl')
  );
  const sourceExtensionPath = path.resolve(
    process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension')
  );
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_BACKGROUND_STARTUP_INITIALIZER_SAMPLES must be an integer of at least 11');
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-background-startup-initializers-'));
  const extensionDir = path.join(tempRoot, 'instrumented-extension');
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  try {
    fs.cpSync(sourceExtensionPath, extensionDir, { recursive: true });
    const backgroundPath = path.join(extensionDir, 'background.js');
    let source = fs.readFileSync(backgroundPath, 'utf8');
    const importLoop = /for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/;
    const importMatch = source.match(importLoop);
    if (!importMatch) throw new Error('Unable to locate background startup import loop');

    source = 'globalThis.__BLB_STARTUP_INITIALIZERS_STARTED_AT__ = performance.now();\n' + source;
    const helpers = String.raw