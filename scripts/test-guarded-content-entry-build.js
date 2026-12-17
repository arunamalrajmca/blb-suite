'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {buildGuardedEntryExtension} = require('./build-guarded-content-entry-experiment');

test('builds a disposable unpacked extension wired to the real MV3 background lifecycle', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-guarded-entry-build-'));
  const output = path.join(root, 'unpacked');
  try {
    const result = buildGuardedEntryExtension(output);
    const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
    const worker = fs.readFileSync(path.join(output, 'background.js'), 'utf8');
    const guard = fs.readFileSync(path.join(output, 'guarded-content-entry.js'), 'utf8');

    assert.equal(manifest.background.service_worker, 'background.js');
    assert.equal(fs.existsSync(path.join(output, 'regex-patterns.js')), true);
    assert.match(worker, /files = \\['regex-patterns\\.js', 'guarded-content-entry\\.js'\\]/);
    assert.match(worker, /guardedEntryOriginalContentScriptFilesForTab = contentScriptFilesForTab/);
    assert.match(worker, /contentScriptFilesForTab = function\\(tab, data\\)/);
    assert.match(worker, /return \\['regex-patterns\\.js', 'guarded-content-entry\\.js'\\]/);
    assert.match(worker, /const files = guardedEntryOriginalContentScriptFilesForTab\\(tab, settings\\)/);
    assert.match(worker, /chrome\\.runtime\\.onMessage\\.addListener/);
    assert.match(worker, /chrome\\.scripting\\.executeScript\\(\\{target, files, world:'ISOLATED'\\}\\)/);
    assert.match(worker, /documentIds:\\[sender\\.documentId\\]/);
    assert.match(worker, /isSensitiveSiteUrl\\(sender\\.url\\)/);
    assert.match(worker, /chrome\\.runtime\\.onInstalled\\.addListener/);
    assert.match(guard, /blbSuiteGuardedContentEntryRequestV1/);
    assert.equal(result.output, output);
    assert.ok(result.workerBytes > 0);
  } finally {
    fs.rmSync(root, {recursive:true, force:true});
  }
});

test('refuses to write the experiment over the production extension directory', () => {
  assert.throws(() => buildGuardedEntryExtension(path.resolve(__dirname, '../extension')),
    /outside the production extension directory/);
});
