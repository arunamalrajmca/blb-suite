'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = relative => fs.readFileSync(path.resolve(__dirname, '..', relative), 'utf8');

test('checkpoint environment fingerprint never invokes network-capable npx', () => {
  const action = read('.github/actions/ci-section-checkpoint/action.yml');
  assert.doesNotMatch(action, /npx playwright --version/);
  assert.match(action, /require\.resolve\('playwright'\)/);
  assert.match(action, /not-installed/);
});

test('focused AST workflow does not duplicate repository-wide analysis', () => {
  const workflow = read('.github/workflows/ast-audit-regressions.yml');
  assert.match(workflow, /scripts\/ast-unified-dynamic-runtime-reachability-audit\.js/);
  assert.match(workflow, /scripts\/ast-unified-dynamic-runtime-reachability-audit\.test\.js/);
  assert.doesNotMatch(workflow, /scripts\/ast-\*-audit/);
  assert.doesNotMatch(workflow, /Run unified dynamic-runtime reachability analysis/);
  assert.match(workflow, /cache: npm/);
  assert.match(workflow, /--prefer-offline --no-audit --no-fund/);
  assert.match(workflow, /cancel-in-progress: true/);
});

test('repository AST runner caches npm and avoids audit-only network work', () => {
  const workflow = read('.github/workflows/browser-tests.yml');
  const start = workflow.indexOf('  repository-ast-audits:');
  const end = workflow.indexOf('\n  regression-package:', start);
  assert.ok(start >= 0 && end > start, 'repository AST job boundaries must exist');
  const astJob = workflow.slice(start, end);
  assert.match(astJob, /cache: npm/);
  assert.match(astJob, /cache-dependency-path: package\.json/);
  assert.match(astJob, /--prefer-offline --no-audit --no-fund/);
  assert.match(astJob, /always_run: 'true'/);
});


test('checkpoint contract validation caches npm and actionlint tool downloads', () => {
  const workflow = read('.github/workflows/ci-checkpoint-contract-validation.yml');
  assert.match(workflow, /cache: npm/);
  assert.match(workflow, /cache-dependency-path: package\.json/);
  assert.match(workflow, /actions\/cache@v5/);
  assert.match(workflow, /actionlint-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-v1\.7\.7/);
  assert.match(workflow, /if \[\[ ! -x .*actionlint/);
  assert.match(workflow, /--prefer-offline --no-audit --no-fund/);
});
