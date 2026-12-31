import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cli = require.resolve('@playwright/test/cli');

export function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function partitionTests(tests, shardCount = 4) {
  if (!Array.isArray(tests) || !tests.length) throw new TypeError('A non-empty browser test inventory is required.');
  if (!Number.isInteger(shardCount) || shardCount < 1 || shardCount > tests.length) {
    throw new RangeError('Shard count must be between one and the test inventory size.');
  }
  const shards = [];
  for (let index = 0; index < shardCount; index++) {
    const start = Math.floor(index * tests.length / shardCount);
    const end = Math.floor((index + 1) * tests.length / shardCount);
    shards.push(tests.slice(start, end));
  }
  return shards;
}

export function createShardManifest({ sourceSha, fingerprint, environmentFingerprint = process.env.BLB_CI_CHECKPOINT_ENVIRONMENT_FINGERPRINT || '0'.repeat(64), tests, shardCount = 4 }) {
  if (!/^[a-f0-9]{40}$/.test(sourceSha || '')) throw new TypeError('A full source commit SHA is required.');
  if (!/^[a-f0-9]{64}$/.test(fingerprint || '')) throw new TypeError('A SHA-256 input fingerprint is required.');
  if (!/^[a-f0-9]{64}$/.test(environmentFingerprint || '')) throw new TypeError('A SHA-256 environment fingerprint is required.');
  if (!Array.isArray(tests) || !tests.length || tests.some(item => typeof item !== 'string' || !item.trim())) {
    throw new TypeError('Browser test inventory must contain non-empty test-list entries.');
  }
  if (new Set(tests).size !== tests.length) throw new Error('Browser test inventory contains duplicate entries.');
  const shards = partitionTests(tests, shardCount);
  return {
    schemaVersion: 4,
    sourceSha,
    fingerprint,
    environmentFingerprint,
    inventoryDigest: digest(tests),
    scheduledTests: tests.length,
    shardCount,
    shards: shards.map((entries, index) => ({
      index: index + 1,
      digest: digest(entries),
      tests: entries,
      passedTests: [],
      skippedTests: [],
      failedTests: [],
      status: 'pending',
      exitCode: null
    }))
  };
}

export function isCompatibleShardManifest(candidate, expected) {
  try {
    const base = createShardManifest(expected);
    const crossCommit = candidate?.sourceSha !== base.sourceSha;
    const changedFiles = expected.changedFiles;
    if (crossCommit && !Array.isArray(changedFiles)) return false;
    if (candidate?.environmentFingerprint !== base.environmentFingerprint) return false;
    if (!crossCommit && candidate?.fingerprint !== base.fingerprint) return false;
    if (crossCommit) {
      const referencedSpecs = new Set(base.shards.flatMap(shard => shard.tests.map(entry =>
        entry.match(/(?:^|›\s*)(tests\/browser\/[^:]+\.spec\.js)(?=:\d+)/)?.[1]
      ).filter(Boolean)));
      if (changedFiles.some(file => !referencedSpecs.has(file))) return false;
    }
    return candidate?.schemaVersion === 4 &&
      candidate.inventoryDigest === base.inventoryDigest &&
      candidate.scheduledTests === base.scheduledTests &&
      candidate.shardCount === base.shardCount &&
      Array.isArray(candidate.shards) &&
      candidate.shards.length === base.shards.length &&
      candidate.shards.every((shard, index) =>
        shard?.index === index + 1 &&
        shard.digest === base.shards[index].digest &&
        Array.isArray(shard.tests) &&
        shard.tests.length === base.shards[index].tests.length &&
        shard.tests.every((entry, testIndex) => entry === base.shards[index].tests[testIndex]) &&
        Array.isArray(shard.passedTests) &&
        new Set(shard.passedTests).size === shard.passedTests.length &&
        shard.passedTests.every(entry => shard.tests.includes(entry)) &&
        Array.isArray(shard.skippedTests) &&
        new Set(shard.skippedTests).size === shard.skippedTests.length &&
        shard.skippedTests.every(entry => shard.tests.includes(entry)) &&
        (shard.failedTests === undefined || (Array.isArray(shard.failedTests) &&
          new Set(shard.failedTests).size === shard.failedTests.length &&
          shard.failedTests.every(entry => shard.tests.includes(entry)))) &&
        !shard.skippedTests.some(entry => shard.passedTests.includes(entry)) &&
        ['pending', 'failed', 'passed'].includes(shard.status) &&
        (shard.status !== 'passed' || (
          shard.exitCode === 0 && shard.reportValid === true &&
          shard.passedTests.length + shard.skippedTests.length === shard.tests.length
        ))
      );
  } catch {
    return false;
  }
}

export function invalidateChangedSpecShards(manifest, changedFiles) {
  const changed = new Set(changedFiles || []);
  for (const shard of manifest.shards) {
    const shardSpecs = new Set(shard.tests.map(entry =>
      entry.match(/(?:^|›\s*)(tests\/browser\/[^:]+\.spec\.js)(?=:\d+)/)?.[1]
    ).filter(Boolean));
    if (Array.from(changed).some(file => shardSpecs.has(file))) {
      shard.status = 'pending';
      shard.passedTests = [];
      shard.skippedTests = [];
      shard.failedTests = [];
      shard.exitCode = null;
      shard.reportValid = false;
      delete shard.error;
    }
  }
  return manifest;
}

function writeManifest(directory, manifest) {
  const target = path.join(directory, 'browser-shards.json');
  const temporary = target + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(manifest, null, 2) + '\n');
  fs.renameSync(temporary, target);
}

function readManifest(directory, expected) {
  const reject = reason => {
    console.log('Browser checkpoint not reused: ' + reason + '.');
    return null;
  };
  let candidate;
  try {
    candidate = JSON.parse(fs.readFileSync(path.join(directory, 'browser-shards.json'), 'utf8'));
  } catch (error) {
    return reject(error.code === 'ENOENT' ? 'manifest missing' : 'manifest JSON invalid');
  }
  let compatibleExpected = expected;
  if (candidate.sourceSha !== expected.sourceSha) {
    const diff = spawnSync('git', ['diff', '--name-only', candidate.sourceSha, expected.sourceSha], {
      cwd: process.cwd(), encoding: 'utf8'
    });
    if (diff.status !== 0) return reject('source history unavailable for cross-commit validation');
    compatibleExpected = {
      ...expected,
      changedFiles: diff.stdout.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
    };
  } else if (candidate.fingerprint !== expected.fingerprint) {
    return reject('committed input fingerprint changed');
  }
  if (candidate.environmentFingerprint !== expected.environmentFingerprint) {
    return reject('runner or toolchain environment fingerprint changed');
  }
  if (candidate.schemaVersion !== 4) return reject('manifest schema is not version 4');
  if (!isCompatibleShardManifest(candidate, compatibleExpected)) {
    return reject('test inventory, shard layout, or changed-file compatibility validation failed');
  }
  const manifest = structuredClone(candidate);
  if (candidate.sourceSha !== expected.sourceSha) {
    invalidateChangedSpecShards(manifest, compatibleExpected.changedFiles);
    manifest.sourceSha = expected.sourceSha;
    manifest.fingerprint = expected.fingerprint;
    writeManifest(directory, manifest);
    console.log('Restored compatible browser shards across commits; only shards containing changed spec files will rerun.');
  } else {
    console.log('Restored compatible browser shard checkpoint for the exact committed inputs and environment.');
  }
  return manifest;
}

export function prioritizePreviouslyFailingTests(entries, logContent) {
  if (!Array.isArray(entries) || !entries.length || typeof logContent !== 'string' || !logContent) return entries;
  const starts = new Map();
  for (const line of logContent.split(/\r?\n/)) {
    const match = line.match(/\[(\d+)\/\d+\]\s+START\s+(.+?)\s+\|/);
    if (match) starts.set(Number(match[1]), match[2]);
  }
  const failedIndexes = new Set();
  for (const line of logContent.split(/\r?\n/)) {
    const match = line.match(/(?:✘|×)\s*\[(\d+)\/\d+\]\s*FAILED/);
    if (match) failedIndexes.add(Number(match[1]));
  }
  const failedEntries = [];
  for (const index of failedIndexes) {
    const display = starts.get(index);
    if (!display) continue;
    const match = display.match(/^[^›]+›\s*([^›]+\.spec\.js)\s*›\s*(.+)$/);
    if (!match) continue;
    const [, specName, title] = match;
    const entry = entries.find(value =>
      value.includes('/' + specName + ':') && value.endsWith('› ' + title)
    );
    if (entry && !failedEntries.includes(entry)) failedEntries.push(entry);
  }
  if (!failedEntries.length) return entries;
  const failed = new Set(failedEntries);
  return [...failedEntries, ...entries.filter(entry => !failed.has(entry))];
}

export function matchBrowserTestRecord(entry, records) {
  const match = String(entry || '').match(/^\[([^\]]+)\]\s*›\s*(.+):(\d+):(\d+)\s*›\s*(.+)$/);
  if (!match || !Array.isArray(records)) return null;
  const [, projectName, file, line, column, title] = match;
  const normalizedFile = file.replace(/\\/g, '/');
  const matches = records.filter(record =>
    typeof record.file === 'string' &&
    record.file.replace(/\\/g, '/').endsWith(normalizedFile) &&
    Number(record.line) === Number(line) &&
    Number(record.column) === Number(column) &&
    (!record.projectName || record.projectName === projectName) &&
    (!record.title || record.title === title)
  );
  return matches.length === 1 ? matches[0] : null;
}

export function isSuccessfulBrowserTestRecord(record) {
  return record?.status === 'passed' &&
    record?.overallStatus === 'expected' &&
    record?.expectedStatus === 'passed';
}

export function isExpectedSkippedBrowserTestRecord(record) {
  return record?.status === 'skipped' &&
    record?.overallStatus === 'skipped' &&
    record?.expectedStatus === 'skipped';
}

function collectTestRecords(report) {
  const found = [];
  function visit(suites) {
    for (const suite of suites || []) {
      for (const spec of suite.specs || []) {
        for (const test of spec.tests || []) {
          const results = test.results || [];
          const last = results.length ? results[results.length - 1] : null;
          found.push({
            status: last?.status || (test.status === 'skipped' ? 'skipped' : null),
            overallStatus: test.status || null,
            expectedStatus: test.expectedStatus || null,
            projectName: test.projectName || null,
            file: spec.file || suite.file || null,
            line: spec.line ?? null,
            column: spec.column ?? null,
            title: spec.title || null
          });
        }
      }
      visit(suite.suites);
    }
  }
  visit(report?.suites);
  return found;
}

async function runShard(entries, index, directory, workers) {
  const shardOriginalFirstEntry = entries[0];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-browser-audit-shard-'));
  const listPath = path.join(temp, 'tests.txt');
  const reportPath = path.join(process.cwd(), 'test-results/results.json');
  fs.rmSync(reportPath, { force: true });
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  const diagnosticsDirectory = process.env.BLB_BROWSER_SHARD_DIAGNOSTICS_DIR || path.join(directory, 'diagnostics');
  fs.mkdirSync(diagnosticsDirectory, { recursive: true });
  const outputDirectory = path.join(diagnosticsDirectory, 'browser-shard-' + String(index).padStart(2, '0') + '-results');
  fs.rmSync(outputDirectory, { recursive: true, force: true });
  const logPath = path.join(diagnosticsDirectory, 'browser-shard-' + String(index).padStart(2, '0') + '.log');
  try {
    const previousLog = fs.readFileSync(logPath, 'utf8');
    entries = prioritizePreviouslyFailingTests(entries, previousLog);
    if (entries.length && entries[0] !== shardOriginalFirstEntry) {
      console.log('Prior failed browser test(s) moved to the front of shard ' + index + ' for immediate retest.');
    }
  } catch {}
  fs.writeFileSync(listPath, entries.join('\n') + '\n');
  const args = [cli, 'test', '--test-list', listPath, '--workers=' + workers, '--max-failures=0', '--output=' + outputDirectory];

  // The configured progress reporter emits START and completion lines for
  // each test. Forward both streams immediately so CI never hides progress
  // while waiting for a complete shard.
  const logFd = fs.openSync(logPath, 'w');
  const child = spawn(process.execPath, args, {
    cwd: process.cwd(),
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', BLB_PERF_AGGREGATE_PROGRESS: '0' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let spawnError = null;
  let timedOut = false;
  const forward = (stream, destination) => {
    stream.on('data', chunk => {
      destination.write(chunk);
      fs.writeSync(logFd, chunk);
    });
  };
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);
  child.on('error', error => { spawnError = error; });

  const timeout = setTimeout(() => {
    timedOut = true;
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 10000).unref();
  }, 25 * 60 * 1000);
  timeout.unref();

  return await new Promise(resolve => {
    child.on('close', code => {
      clearTimeout(timeout);
      fs.closeSync(logFd);
      let validReport = false;
      let passedEntries = [];
      let skippedEntries = [];
      let failedEntries = [];
      try {
        const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        const records = collectTestRecords(report);
        const matchedRecords = entries.map(entry => matchBrowserTestRecord(entry, records));
        validReport = matchedRecords.length === entries.length &&
          matchedRecords.every(Boolean) && new Set(matchedRecords).size === entries.length;
        if (validReport) {
          passedEntries = entries.filter((_entry, recordIndex) =>
            isSuccessfulBrowserTestRecord(matchedRecords[recordIndex])
          );
          skippedEntries = entries.filter((_entry, recordIndex) =>
            isExpectedSkippedBrowserTestRecord(matchedRecords[recordIndex])
          );
          failedEntries = entries.filter((_entry, recordIndex) =>
            !isSuccessfulBrowserTestRecord(matchedRecords[recordIndex]) &&
            !isExpectedSkippedBrowserTestRecord(matchedRecords[recordIndex]) &&
            matchedRecords[recordIndex].status !== null
          );
        }
      } catch {}
      fs.rmSync(temp, { recursive: true, force: true });
      resolve({
        exitCode: Number.isInteger(code) && !timedOut ? code : 1,
        passed: code === 0 && !timedOut && validReport && passedEntries.length + skippedEntries.length === entries.length,
        passedEntries,
        skippedEntries,
        failedEntries,
        error: spawnError ? String(spawnError) : timedOut ? 'Playwright shard exceeded the 25-minute timeout.' : null,
        validReport
      });
    });
  });
}

export async function runCheckpointedBrowserAudit({
  testListPath,
  directory = process.env.BLB_BROWSER_SHARD_CHECKPOINT_DIR || process.env.BLB_CI_CHECKPOINT_DIR,
  sourceSha = process.env.BLB_CI_CHECKPOINT_SOURCE_SHA,
  fingerprint = process.env.BLB_CI_CHECKPOINT_FINGERPRINT,
  environmentFingerprint = process.env.BLB_CI_CHECKPOINT_ENVIRONMENT_FINGERPRINT || '0'.repeat(64),
  shardCount = 8,
  shardIndex = null,
  workers = 4,
  executeShard = runShard
}) {
  if (!directory) throw new Error('BLB_CI_CHECKPOINT_DIR is required.');
  const tests = fs.readFileSync(testListPath, 'utf8').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!tests.length) throw new Error('The filtered browser test list is empty.');
  if (new Set(tests).size !== tests.length) throw new Error('The filtered browser test list contains duplicates.');
  const expected = { sourceSha, fingerprint, environmentFingerprint, tests, shardCount };
  const fresh = createShardManifest(expected);
  fs.mkdirSync(directory, { recursive: true });
  if (shardIndex !== null && (!Number.isInteger(shardIndex) || shardIndex < 1 || shardIndex > shardCount)) {
    throw new RangeError('Shard index must be between one and the configured shard count.');
  }
  const manifest = readManifest(directory, expected) || fresh;
  if (manifest === fresh) writeManifest(directory, manifest);
  let failures = 0;
  const selectedShards = shardIndex === null ? manifest.shards : manifest.shards.filter(shard => shard.index === shardIndex);
  for (const shard of selectedShards) {
    shard.passedTests ||= shard.status === 'passed' ? [...shard.tests] : [];
    shard.skippedTests ||= [];
    shard.failedTests ||= [];
    let remaining = shard.tests.filter(entry =>
      !shard.passedTests.includes(entry) && !shard.skippedTests.includes(entry)
    );
    if (!remaining.length && shard.exitCode === 0 && shard.reportValid === true &&
        shard.passedTests.length + shard.skippedTests.length === shard.tests.length) {
      shard.status = 'passed';
      console.log('Reusing passed browser shard [' + shard.index + '/' + shardCount + '] (' +
        shard.passedTests.length + ' passed, ' + shard.skippedTests.length + ' expected skips).');
      continue;
    }
    if (!remaining.length) {
      shard.passedTests = [];
      shard.skippedTests = [];
      shard.failedTests = [];
      remaining = [...shard.tests];
    }
    const failedSet = new Set(shard.failedTests);
    remaining = [...remaining.filter(entry => failedSet.has(entry)), ...remaining.filter(entry => !failedSet.has(entry))];
    console.log('Running browser shard [' + shard.index + '/' + shardCount + '] (' + remaining.length +
      ' remaining tests; ' + shard.passedTests.length + ' already passed, ' + shard.skippedTests.length + ' expected skips).');
    const result = await executeShard(remaining, shard.index, directory, workers);
    const newlyPassed = result.validReport === true
      ? (result.passedEntries || (result.passed ? remaining : []))
      : [];
    const newlySkipped = result.validReport === true ? (result.skippedEntries || []) : [];
    shard.passedTests = [...new Set([...shard.passedTests, ...newlyPassed])];
    shard.skippedTests = [...new Set([...shard.skippedTests, ...newlySkipped])];
    shard.failedTests = result.validReport === true ? (result.failedEntries || []) : shard.failedTests;
    shard.status = result.passed &&
      shard.passedTests.length + shard.skippedTests.length === shard.tests.length ? 'passed' : 'failed';
    shard.exitCode = result.exitCode;
    shard.error = result.error || null;
    shard.reportValid = result.validReport === true;
    writeManifest(directory, manifest);
    if (shard.status !== 'passed') {
      failures++;
      console.error('Browser shard [' + shard.index + '/' + shardCount + '] failed (exit=' + result.exitCode + ', validReport=' + result.validReport + '; ' + (shard.passedTests.length + shard.skippedTests.length) + '/' + shard.tests.length + ' tests completed).');
    }
  }
  const passed = manifest.shards.filter(shard => shard.status === 'passed' && shard.exitCode === 0 && shard.reportValid === true && shard.passedTests.length + shard.skippedTests.length === shard.tests.length).length;
  if (shardIndex !== null) {
    const selected = selectedShards[0];
    console.log('Browser shard checkpoint: [' + shardIndex + '/' + shardCount + '] ' + selected.status + ' (' + selected.passedTests.length + ' passed, ' + selected.skippedTests.length + ' expected skips, ' + (selected.passedTests.length + selected.skippedTests.length) + '/' + selected.tests.length + ' completed).');
    if (failures || selected.status !== 'passed') throw new Error('Browser shard [' + shardIndex + '/' + shardCount + '] failed; its validated passing tests were checkpointed.');
  } else {
    console.log('Checkpointed browser audit: ' + passed + '/' + shardCount + ' shards passed; ' + tests.length + ' tests scheduled.');
    if (failures || passed !== shardCount) throw new Error('One or more browser audit shards failed; successful shards have been checkpointed.');
  }
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const testListPath = process.argv[2];
    if (!testListPath) throw new Error('Usage: node scripts/run-checkpointed-playwright-audit.mjs <filtered-test-list>');
    const shardIndex = process.argv[3] === undefined ? null : Number(process.argv[3]);
    await runCheckpointedBrowserAudit({ testListPath, shardIndex });
  } catch (error) {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  }
}
