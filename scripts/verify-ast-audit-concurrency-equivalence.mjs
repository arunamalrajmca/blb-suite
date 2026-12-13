#!/usr/bin/env node
'use strict';

// Compare the historical one-suite-at-a-time AST audit execution with true
// bounded process-level parallel execution on the same checkout/dependencies.
// Test assertions and complete analysis stdout are compared. A zero
// unreachable-candidate count is never interpreted as proof of completeness.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const root = path.resolve(__dirname, '..');
const workersArg = process.argv.find(x => x.startsWith('--workers='));
const workers = Number(workersArg?.split('=')[1] || 4);
const roundsArg = process.argv.find(x => x.startsWith('--rounds='));
const rounds = Number(roundsArg?.split('=')[1] || 2);
const timeoutArg = process.argv.find(x => x.startsWith('--timeout-ms='));
const timeoutMs = Number(timeoutArg?.split('=')[1] || 600000);
if (!Number.isInteger(workers) || workers < 2) throw new Error('Concurrency validation requires --workers >= 2');
if (!Number.isInteger(rounds) || rounds < 1) throw new Error('Concurrency validation requires --rounds >= 1');
if (!Number.isInteger(timeoutMs) || timeoutMs < 1000) throw new Error('Concurrency validation requires --timeout-ms >= 1000');

const scriptFiles = fs.readdirSync(path.join(root, 'scripts'));
const testNames = new Set(scriptFiles.filter(name => /^ast-.*-audit\.test\.js$/.test(name)));
const auditNames = new Set(scriptFiles.filter(name => /^ast-.*-audit\.js$/.test(name)));
const taskKeys = [...new Set([
  ...[...testNames].map(name => name.replace(/\.test\.js$/, '')),
  ...[...auditNames].map(name => name.replace(/\.js$/, ''))
])].sort();
if (!taskKeys.length) throw new Error('No scripts/ast-*-audit.js or matching test suites discovered');
const tasks = taskKeys.map(key => {
  const testName = testNames.has(key + '.test.js') ? key + '.test.js' : null;
  const auditName = auditNames.has(key + '.js') ? key + '.js' : null;
  return {
    key,
    testName,
    testFile: testName ? path.join(root, 'scripts', testName) : null,
    auditName,
    auditFile: auditName ? path.join(root, 'scripts', auditName) : null
  };
});
let temp;
const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };

function digest(file) {
  return fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'missing';
}
function dependencyVersion(name) {
  let directory = path.dirname(require.resolve(name));
  while (true) {
    const manifest = path.join(directory, 'package.json');
    if (fs.existsSync(manifest)) {
      try {
        const value = JSON.parse(fs.readFileSync(manifest, 'utf8'));
        if (value.name === name) return value.version || 'unknown';
      } catch {}
    }
    const parent = path.dirname(directory);
    if (parent === directory) return 'unresolved';
    directory = parent;
  }
}
const fingerprint = {
  commit: process.env.GITHUB_SHA || 'unknown',
  ref: process.env.GITHUB_REF || '',
  node: process.version,
  nodeVersions: process.versions,
  platform: process.platform,
  arch: process.arch,
  nodeOptions: process.env.NODE_OPTIONS || '',
  timezone: process.env.TZ || '',
  locale: process.env.LANG || '',
  workers,
  rounds,
  timeoutMs,
  acorn: dependencyVersion('acorn'),
  eslintScope: dependencyVersion('eslint-scope'),
  packageLock: digest(path.join(root, 'package-lock.json')),
  packageJson: digest(path.join(root, 'package.json')),
  workflow: digest(path.join(root, '.github', 'workflows', 'manual-full-test-audit.yml')),
  verifier: digest(__filename),
  auditInventory: tasks.map(task => ({
    key: task.key,
    test: task.testName,
    testSha256: task.testFile ? digest(task.testFile) : null,
    analysis: task.auditName,
    analysisSha256: task.auditFile ? digest(task.auditFile) : null
  }))
};
const activeChildren = new Set();
function terminateActiveChildren() {
  for (const child of activeChildren) child.kill('SIGTERM');
  const forceKill = setTimeout(() => {
    for (const child of activeChildren) child.kill('SIGKILL');
  }, 5000);
  forceKill.unref();
}
function run(command, args, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    activeChildren.add(child);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      const forceKill = setTimeout(() => child.kill('SIGKILL'), 5000);
      forceKill.unref();
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timeout); activeChildren.delete(child); reject(error); });
    child.on('close', code => {
      clearTimeout(timeout);
      activeChildren.delete(child);
      const output = stdout + stderr;
      if (timedOut || code !== 0) {
        const log = path.join(temp, label.replace(/[^a-z0-9_-]/gi, '_') + '.failure.log');
        fs.writeFileSync(log, output);
        reject(new Error(label + (timedOut ? ' timed out after ' + timeoutMs + 'ms' : ' failed with exit ' + code) +
          '; log=' + log + '\n' + output.slice(-12000)));
      } else resolve(output);
    });
  });
}
function normalizeTestOutput(output) {
  return output.split(/\r?\n/)
    .filter(line => !/^# (?:duration_ms|tests|suites|pass|fail|cancelled|skipped|todo)\b/.test(line))
    .map(line => line
      .replace(/duration_ms:\s*[0-9.]+/g, 'duration_ms:<timing>')
      .replace(/(\b[A-Za-z0-9_-]*seconds=)[0-9]+(?:\.[0-9]+)?/g, '$1<timing>'))
    .join('\n').trim();
}

// Wall-clock diagnostics are intentionally excluded from semantic equivalence:
// parallel scheduling changes timings and can reorder the "slowest files" list.
// Normalize only scalar fields whose names end in "seconds"; retain their metric
// names and every non-timing value. Findings/counts, uncertainty inventories,
// and graph-edge output remain byte-for-byte compared.
export function normalizeAnalysisOutput(output) {
  const traversalPrefix = 'Runtime-flow AST traversal callsite profile: ';
  const subphasePrefix = 'Runtime-flow AST traversal subphase profile: ';
  return output.split(/\r?\n/)
    .filter(line => !/^Slowest runtime-flow files:\s*/.test(line) &&
      !/^Unified analyzer traversal\/binding profile:\s*/.test(line) &&
      !/^Runtime-flow phase profile:\s*/.test(line))
    .map(line => {
      if (line.startsWith(traversalPrefix)) {
        const profile = JSON.parse(line.slice(traversalPrefix.length))
          .map(item => ({
            ...item,
            durationMs: '<timing>',
            maxDurationMs: '<timing>',
            maxFile: '<file>'
          }))
          .sort((left, right) => String(left.caller || '').localeCompare(String(right.caller || '')));
        return traversalPrefix + JSON.stringify(profile);
      }
      if (line.startsWith(subphasePrefix)) {
        const profile = JSON.parse(line.slice(subphasePrefix.length))
          .map(item => ({
            ...item,
            durationMs: '<timing>',
            maxDurationMs: '<timing>',
            maxFile: '<file>',
            maxLine: '<line>'
          }))
          .sort((left, right) => String(left.operation || '').localeCompare(String(right.operation || '')));
        return subphasePrefix + JSON.stringify(profile);
      }
      return line;
    })
    .map(line => line.replace(/(\b[A-Za-z0-9_-]*seconds=)[0-9]+(?:\.[0-9]+)?/g, '$1<timing>'))
    .join('\n').trim();
}
async function executeTask(task, mode) {
  const testOutput = task.testFile
    ? await run(process.execPath, ['--test', task.testFile], mode + '-' + task.key + '-test')
    : '';
  const auditOutput = task.auditFile
    ? await run(process.execPath, [task.auditFile], mode + '-' + task.key + '-analysis')
    : '';
  return { test: normalizeTestOutput(testOutput), audit: normalizeAnalysisOutput(auditOutput.trim()) };
}
async function serial() {
  const results = new Map();
  // Match the full-audit workflow exactly: each test and its paired analysis
  // run together in sorted order, then any analysis-only scripts run afterward.
  const workflowOrder = [
    ...tasks.filter(task => task.testFile),
    ...tasks.filter(task => !task.testFile)
  ];
  for (const task of workflowOrder) results.set(task.key, await executeTask(task, 'serial'));
  return results;
}
async function parallel(round) {
  const results = new Map();
  let next = 0;
  let failure = null;
  async function worker(workerIndex) {
    while (!failure) {
      const index = next++;
      if (index >= tasks.length) return;
      const task = tasks[index];
      try { results.set(task.key, await executeTask(task, 'parallel-r' + round + '-w' + workerIndex)); }
      catch (error) {
        if (!failure) {
          failure = error;
          terminateActiveChildren();
        }
        return;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(workers, tasks.length) }, (_, i) => worker(i + 1)));
  if (failure) throw failure;
  return results;
}
function describeDifference(expected, actual) {
  if (expected === actual) return null;
  if (expected === undefined || actual === undefined) {
    return { expectedPresent: expected !== undefined, actualPresent: actual !== undefined };
  }
  const expectedLines = expected.split(String.fromCharCode(10));
  const actualLines = actual.split(String.fromCharCode(10));
  const limit = Math.min(expectedLines.length, actualLines.length);
  let firstDifferentLine = 0;
  while (firstDifferentLine < limit && expectedLines[firstDifferentLine] === actualLines[firstDifferentLine]) {
    firstDifferentLine++;
  }
  const start = Math.max(0, firstDifferentLine - 2);
  const endExpected = Math.min(expectedLines.length, firstDifferentLine + 3);
  const endActual = Math.min(actualLines.length, firstDifferentLine + 3);
  return {
    expectedLength: expected.length,
    actualLength: actual.length,
    expectedLineCount: expectedLines.length,
    actualLineCount: actualLines.length,
    firstDifferentLine: firstDifferentLine + 1,
    expectedContext: expectedLines.slice(start, endExpected),
    actualContext: actualLines.slice(start, endActual)
  };
}
function compare(reference, candidate, label) {
  const mismatches = [];
  for (const task of tasks) {
    const a = reference.get(task.key);
    const b = candidate.get(task.key);
    if (!a || !b || a.test !== b.test) {
      mismatches.push({ suite: task.key, area: 'test outcomes',
        difference: describeDifference(a?.test, b?.test) });
    }
    if (!a || !b || a.audit !== b.audit) {
      mismatches.push({ suite: task.key, area: 'analysis output',
        difference: describeDifference(a?.audit, b?.audit) });
    }
  }
  if (mismatches.length) {
    const report = { label, mismatchCount: mismatches.length, mismatches };
    const reportFile = path.join(temp, 'equivalence-mismatch-' + Date.now() + '.json');
    fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n');
    throw new Error(label + ' mismatches; detailed first-difference report=' + reportFile + String.fromCharCode(10) + JSON.stringify(report, null, 2));
  }
}
async function main() {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ast-audit-concurrency-'));
  console.log('AST audit serial/parallel equivalence');
  console.log('Commit: ' + (process.env.GITHUB_SHA || 'local checkout'));
  console.log('Fingerprint: ' + JSON.stringify(fingerprint));
  console.log('Audit units: ' + tasks.length + ' (tests: ' + [...testNames].length + ', analyses: ' + [...auditNames].length +
    '); actual process workers: ' + workers + '; parallel repetitions: ' + rounds + '; per-process timeout: ' + timeoutMs + 'ms');
  console.log('Mode A: serial reference, one test/analysis process at a time.');
  const serialResults = await serial();
  if (serialResults.size !== tasks.length) throw new Error('Serial inventory incomplete: ' + serialResults.size + '/' + tasks.length);
  console.log('Serial reference complete: ' + serialResults.size + '/' + tasks.length + '.');
  for (let round = 1; round <= rounds; round++) {
    console.log('Mode B parallel repetition [' + round + '/' + rounds + '].');
    const result = await parallel(round);
    if (result.size !== tasks.length) throw new Error('Parallel inventory incomplete in round ' + round + ': ' + result.size + '/' + tasks.length);
    compare(serialResults, result, 'Parallel repetition ' + round);
    console.log('Parallel repetition [' + round + '/' + rounds + '] identical: ' + result.size + '/' + tasks.length + ' suites.');
  }
  console.log('PASS: complete AST test outcomes and analysis output matched serial reference in ' + rounds + ' true parallel repetitions.');
  console.log('Scope: this commit, dependency fingerprint, environment, and worker count only; this is not proof of race-freedom for all environments.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch(error => {
    console.error(error.stack || error);
    process.exitCode = 1;
  }).finally(() => {
    process.on('exit', () => fs.rmSync(temp, { recursive: true, force: true }));
  });
}
