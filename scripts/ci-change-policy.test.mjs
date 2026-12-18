import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isNonRuntimePath, requiresPackageValidation, requiresPackageRegression } from './ci-change-policy.mjs';

test('AST audit tooling is validated in its separate job without package validation', () => {
  for (const path of [
    'scripts/ast-symbol-reference-audit.js',
    'scripts/ast-cross-module-dynamic-reachability-audit.test.js',
    'scripts/ast-executable-source-coverage-audit.js',
    'scripts/ast-executable-source-coverage-audit.test.js',
    'scripts/verify-ast-audit-concurrency-equivalence.mjs',
    'AUDIT-CARRYFORWARD-1107.md',
    'scripts/classify-ast-audit-scope.mjs',
    'scripts/classify-ast-audit-scope.test.mjs',
    'scripts/ast-audit-input-fingerprint.mjs',
    'scripts/ast-audit-input-fingerprint.test.mjs'
  ]) {
    assert.equal(isNonRuntimePath(path), true, path);
    assert.equal(requiresPackageValidation(path), false, path);
    assert.equal(requiresPackageRegression(path), false, path);
  }
});

test('workflow and checkpoint-only edits skip package and runtime regression work', () => {
  for (const path of [
    '.github/workflows/browser-tests.yml',
    '.github/workflows/ci-command-router.yml',
    '.github/actions/ci-section-checkpoint/action.yml',
    'scripts/ci-change-policy.test.mjs',
    'scripts/classify-ci-changes.mjs',
    'scripts/ci-section-checkpoint.mjs',
    'scripts/ci-section-checkpoint.test.mjs',
    'scripts/ci-checkpoint-fingerprints.mjs',
    'scripts/ci-checkpoint-fingerprints.test.mjs',
    'scripts/run-checkpointed-playwright-audit.mjs',
    'scripts/ci-workflow-efficiency-contracts.sh'
  ]) {
    assert.equal(isNonRuntimePath(path), true, path);
    assert.equal(requiresPackageValidation(path), false, path);
    assert.equal(requiresPackageRegression(path), false, path);
  }
});

test('disposable guarded-entry experiment sources and builders do not trigger production browser suites', () => {
  for (const path of [
    'experiments/guarded-content-entry-prototype/README.md',
    'experiments/guarded-content-entry-prototype/guarded-content-entry-handler.cjs',
    'experiments/guarded-content-entry-prototype/guarded-content-entry.js',
    'experiments/guarded-content-entry-prototype/registration-migration.cjs',
    'scripts/build-guarded-content-entry-baseline.js',
    'scripts/build-guarded-content-entry-experiment.js',
    'scripts/build-guarded-entry-ablation-matrix.js',
    'scripts/test-guarded-content-entry-baseline.js',
    'scripts/test-guarded-content-entry-build.js',
    'scripts/test-guarded-content-entry-lifecycle-integration.js',
    'scripts/test-guarded-content-entry-migration.js',
    'scripts/test-guarded-content-entry-prototype.js'
  ]) {
    assert.equal(isNonRuntimePath(path), true, path);
    assert.equal(requiresPackageValidation(path), false, path);
    assert.equal(requiresPackageRegression(path), false, path);
  }
});

test('disposable guarded-entry experiment sources and builders do not trigger production browser suites', () => {
  for (const path of [
    'experiments/guarded-content-entry-prototype/README.md',
    'experiments/guarded-content-entry-prototype/guarded-content-entry-handler.cjs',
    'experiments/guarded-content-entry-prototype/guarded-content-entry.js',
    'experiments/guarded-content-entry-prototype/registration-migration.cjs',
    'scripts/build-guarded-content-entry-baseline.js',
    'scripts/build-guarded-content-entry-experiment.js',
    'scripts/build-guarded-entry-ablation-matrix.js',
    'scripts/test-guarded-content-entry-baseline.js',
    'scripts/test-guarded-content-entry-build.js',
    'scripts/test-guarded-content-entry-lifecycle-integration.js',
    'scripts/test-guarded-content-entry-migration.js',
    'scripts/test-guarded-content-entry-prototype.js'
  ]) {
    assert.equal(isNonRuntimePath(path), true, path);
    assert.equal(requiresPackageValidation(path), false, path);
    assert.equal(requiresPackageRegression(path), false, path);
  }
});

test('runtime and regression-suite inputs still require package validation and package regressions', () => {
  for (const path of [
    'extension/background.js',
    'extension/manifest.json',
    'regression-suite/tests/package-tests.mjs',
    'package.json',
    'package-lock.json'
  ]) {
    assert.equal(requiresPackageValidation(path) || !isNonRuntimePath(path), true, path);
    assert.equal(requiresPackageRegression(path), true, path);
  }
});

test('screenshot generator workflow changes trigger store branding validation on pull requests and main pushes', () => {
  const workflow = readFileSync(new URL('../.github/workflows/verify-store-assets.yml', import.meta.url), 'utf8');
  const pullRequest = workflow.split('  pull_request:\n')[1]?.split('\n  push:')[0] ?? '';
  const push = workflow.split('  push:\n')[1]?.split('\n  workflow_dispatch:')[0] ?? '';
  const generator = "'.github/workflows/generate-store-screenshots.yml'";
  assert.ok(pullRequest.includes(generator), 'PRs changing screenshot generator must run store branding validation');
  assert.ok(push.includes(generator), 'main pushes changing screenshot generator must run store branding validation');
});

test('extension icon and manifest changes trigger store asset validation on pull requests and main pushes', () => {
  const workflow = readFileSync(new URL('../.github/workflows/verify-store-assets.yml', import.meta.url), 'utf8');
  const pullRequest = workflow.split('  pull_request:\n')[1]?.split('\n  push:')[0] ?? '';
  const push = workflow.split('  push:\n')[1]?.split('\n  workflow_dispatch:')[0] ?? '';
  for (const path of ["'extension/icons/**'", "'extension/manifest.json'"]) {
    assert.ok(pullRequest.includes(path), `PRs changing ${path} must run store asset validation`);
    assert.ok(push.includes(path), `main pushes changing ${path} must run store asset validation`);
  }
});

test('packaged extension assets require package validation but not runtime or package regressions', () => {
  for (const path of [
    'extension/icons/icon16.png',
    'extension/icons/icon48.png',
    'extension/icons/icon128.png',
    'extension/store-assets/screenshot.png'
  ]) {
    assert.equal(isNonRuntimePath(path), true, path);
    assert.equal(requiresPackageValidation(path), true, path);
    assert.equal(requiresPackageRegression(path), false, path);
  }
});

test('selector and CI routing changes retain their targeted validation without running package regressions', () => {
  for (const path of [
    'tests/selector/browser-selector-decisions.test.mjs',
    'scripts/select-browser-specs.mjs',
    'scripts/test-ci-routing-selector.js',
    'scripts/ci-change-policy.mjs'
  ]) {
    assert.equal(requiresPackageValidation(path), true, path);
    assert.equal(requiresPackageRegression(path), false, path);
  }
});

test('HARD-GATE separates package validation from bounded concurrent repository AST audits', () => {
  const workflow = readFileSync(new URL('../.github/workflows/browser-tests.yml', import.meta.url), 'utf8');
  assert.match(workflow, /Run selected repository-wide AST audits with per-audit checkpoints/);
  assert.match(workflow, /if \(\( active >= 4 \)\)/);
  assert.match(workflow, /wait -n/);
  assert.ok(workflow.includes('tee "$log_dir/$name.log" | sed -u'));
  assert.match(workflow, /if \(\( failed != 0 \)\)/);
  const auditJobStart = workflow.indexOf('  repository-ast-audits:\n');
  const packageJobStart = workflow.indexOf('  regression-package:\n');
  const behavioralJobStart = workflow.indexOf('  regression-behavioral:\n');
  const summaryJobStart = workflow.indexOf('  regression-gate-summary:\n');
  assert.ok(auditJobStart >= 0 && packageJobStart > auditJobStart && behavioralJobStart > packageJobStart);
  const auditJob = workflow.slice(auditJobStart, packageJobStart);
  const packageJob = workflow.slice(packageJobStart, behavioralJobStart);
  const summaryJob = workflow.slice(summaryJobStart);
  assert.match(auditJob, /Run selected repository-wide AST audits with per-audit checkpoints/);
  assert.match(auditJob, /cache_prefix: blb-ast-audits-v1/);
  assert.match(auditJob, /always_run: 'true'/);
  assert.match(auditJob, /ast-audit-input-fingerprint\.mjs/);
  assert.match(auditJob, /Reusing completed audit/);
  assert.match(auditJob, /safely restored from matching input checkpoints/);
  assert.doesNotMatch(packageJob, /Classify repository-wide AST audit scope|Install pinned AST audit dependencies|Run selected repository-wide AST audits with per-audit checkpoints/);
  assert.match(summaryJob, /repository-ast-audits/);
  for (const [name, testFile, auditFile] of [
    ['symbol', 'scripts/ast-symbol-reference-audit.test.js', 'scripts/ast-symbol-reference-audit.js'],
    ['repository', 'scripts/ast-repository-reachability-audit.test.js', 'scripts/ast-repository-reachability-audit.js'],
    ['owner', 'scripts/ast-owner-aware-node-reachability-audit.test.js', 'scripts/ast-owner-aware-node-reachability-audit.js'],
    ['cross_module', 'scripts/ast-cross-module-dynamic-reachability-audit.test.js', 'scripts/ast-cross-module-dynamic-reachability-audit.js'],
    ['runtime', 'scripts/ast-runtime-flow-reachability-audit.test.js', 'scripts/ast-runtime-flow-reachability-audit.js'],
    ['unified', 'scripts/ast-unified-dynamic-runtime-reachability-audit.test.js', 'scripts/ast-unified-dynamic-runtime-reachability-audit.js'],
    ['computed', 'scripts/ast-computed-property-reachability-audit.test.js', 'scripts/ast-computed-property-reachability-audit.js'],
    ['executable_source', 'scripts/ast-executable-source-coverage-audit.test.js', 'scripts/ast-executable-source-coverage-audit.js'],
    ['metaprogramming', 'scripts/ast-runtime-metaprogramming-uncertainty-audit.test.js', 'scripts/ast-runtime-metaprogramming-uncertainty-audit.js']
  ]) {
    assert.ok(workflow.includes(`start_audit ${name} ${testFile} ${auditFile}`), name);
  }
});

test('CI release command dispatch forwards the required release_tag workflow input', () => {
  const router = readFileSync(new URL('../.github/workflows/ci-command-router.yml', import.meta.url), 'utf8');
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.ok(release.includes("      release_tag:\n        description:") && release.includes("        required: true\n        type: string"));
  assert.ok(
    router.includes(`--arg ref "$release_tag" --arg release_tag "$release_tag" '{ref: $ref, inputs: {release_tag: $release_tag}}'`),
    'release dispatch must send both the ref and the required release_tag input'
  );
});

test('release publishing checkout does not persist its write-capable GitHub token', () => {
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const publishingCheckout = release.split('      - name: Checkout tagged source')[1]?.split('      - name: Build reproducible extension package')[0] ?? '';
  assert.ok(publishingCheckout.includes('uses: actions/checkout@'));
  assert.ok(publishingCheckout.includes('ref: ${{ needs.validate.outputs.tag }}'));
  assert.ok(publishingCheckout.includes('persist-credentials: false'));
  assert.ok(
    release.includes('GH_TOKEN: ${{ github.token }}'),
    'release publishing must continue to receive its token explicitly at the publish step'
  );
});
test('screenshot workflow scopes its write token to the push step', () => {
  const workflow = readFileSync(new URL('../.github/workflows/generate-store-screenshots.yml', import.meta.url), 'utf8');
  const renderJob = workflow.split('  render:\n')[1] ?? '';
  const checkout = renderJob.split('      - name: Set up Python and Chromium')[0] ?? '';
  const pushStep = renderJob.split('      - name: Commit screenshots to this branch')[1] ?? '';
  assert.ok(checkout.includes('persist-credentials: false'));
  assert.ok(pushStep.includes('GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}'));
  assert.ok(pushStep.includes('git -c http.extraheader='));
  assert.ok(pushStep.includes('push origin HEAD:chore/chrome-web-store-screenshots'));
});
