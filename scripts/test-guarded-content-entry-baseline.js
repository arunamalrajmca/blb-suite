'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {buildBaselineExtension} = require('./build-guarded-content-entry-baseline');

test('builds an instrumented legacy baseline without guarded-entry activation', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-guarded-baseline-'));
  const output = path.join(root, 'baseline');
  try {
    buildBaselineExtension(output);
    const worker = fs.readFileSync(path.join(output, 'background.js'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
    const content = fs.readFileSync(path.join(output, 'content.js'), 'utf8');
    const popup = fs.readFileSync(path.join(output, 'popup.js'), 'utf8');
    assert.match(content, /data-blb-test-double-click-handler-ready/);
    assert.match(popup, /data-blb-test-popup-toggle-marker-version/);
    assert.match(popup, /data-blb-test-page-button-toggle-complete/);
    assert.match(popup, /data-blb-test-double-click-toggle-complete/);
    assert.match(worker, /__blbGuardedEntryTrace/);
    assert.match(worker, /open-destination-enter/);
    assert.match(worker, /guardedEntryTabManagerTrace/);
    assert.equal(manifest.manifest_version, 3);
    assert.ok(worker.includes('baselineOriginalContentScriptFilesForTab'));
    assert.ok(worker.includes("return [...files, 'guarded-entry-isolated-ready.js', 'guarded-entry-timing-reporter.js']"));
    assert.ok(worker.includes("const mainWorldFiles = ['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js', 'guarded-entry-main-ready.js']"));
    assert.ok(worker.includes("files:['sensitive-site-url-main-world.js', 'redirect-christianity-main-world.js', 'guarded-entry-main-ready.js']"));
    assert.equal(worker.includes('blbSuiteGuardedContentEntryRequestV1'), false);
    for (const file of ['sensitive-site-url-main-world.js','guarded-entry-isolated-ready.js','guarded-entry-main-ready.js','guarded-entry-timing-reporter.js','guarded-entry-benchmark.html','guarded-entry-benchmark.js']) {
      assert.equal(fs.existsSync(path.join(output, file)), true, file + ' should exist');
    }
  } finally {
    fs.rmSync(root, {recursive:true, force:true});
  }
});

test('refuses to write the baseline over production extension files', () => {
  assert.throws(() => buildBaselineExtension(path.resolve(__dirname, '../extension')), /outside the production extension directory/);
});
