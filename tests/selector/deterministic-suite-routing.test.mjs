import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const selectorSource = readFileSync(new URL("../../scripts/select-browser-specs.mjs", import.meta.url), "utf8");
const registrySource = readFileSync(new URL("../../scripts/ci-routing-registry.mjs", import.meta.url), "utf8");
const classifierSource = readFileSync(new URL("../../scripts/classify-ci-changes.mjs", import.meta.url), "utf8");
const policySource = readFileSync(new URL("../../scripts/ci-change-policy.mjs", import.meta.url), "utf8");
const workflowSource = readFileSync(new URL("../../.github/workflows/browser-tests.yml", import.meta.url), "utf8");
const zipWorkflowSource = readFileSync(new URL("../../.github/workflows/zip-integrity.yml", import.meta.url), "utf8");
const browserReferenceWorkflowSource = readFileSync(new URL("../../.github/workflows/browser-e2e-reference.yml", import.meta.url), "utf8");
const performanceWorkflowSource = readFileSync(new URL("../../.github/workflows/browser-e2e-performance.yml", import.meta.url), "utf8");

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function runScenario(changedPaths) {
  const paths = Array.isArray(changedPaths) ? changedPaths : [changedPaths];
  const root = mkdtempSync(join(tmpdir(), "blb-deterministic-routing-"));
  try {
    for (const [path, content] of [
      ["scripts/select-browser-specs.mjs", selectorSource],
      ["scripts/ci-routing-registry.mjs", registrySource],
      ["scripts/ci-change-policy.mjs", policySource],
      ["scripts/classify-ci-changes.mjs", classifierSource]
    ]) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    git(root, "init", "-q");
    git(root, "config", "user.email", "routing-test@example.invalid");
    git(root, "config", "user.name", "Routing test");
    const baselineSpec = join(root, "tests/browser/omnibox-boolean-operators.spec.js");
    mkdirSync(dirname(baselineSpec), { recursive: true });
    writeFileSync(baselineSpec, "import { test } from '@playwright/test';\\n");
    const mappedRuntime = join(root, "extension/omnibox-search-helpers.js");
    mkdirSync(dirname(mappedRuntime), { recursive: true });
    writeFileSync(mappedRuntime, "// baseline runtime helper\\n");
    git(root, "add", ".");
    git(root, "commit", "-qm", "baseline");
    for (const change of paths) {
      if (change && typeof change === "object" && change.rename) {
        mkdirSync(dirname(join(root, change.rename[1])), { recursive: true });
        git(root, "mv", change.rename[0], change.rename[1]);
        continue;
      }
      if (change && typeof change === "object" && change.delete) {
        git(root, "rm", change.delete);
        continue;
      }
      const target = join(root, change);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, "// mixed routing fixture change\\n");
    }
    git(root, "add", ".");
    git(root, "commit", "-qm", "deterministic tooling change");
    const base = git(root, "rev-parse", "HEAD~1");
    const env = { ...process.env, GITHUB_EVENT_NAME: "pull_request", GITHUB_REF: "refs/pull/1/merge" };
    const browser = execFileSync("node", ["scripts/select-browser-specs.mjs", base], { cwd: root, encoding: "utf8", env });
    const classification = execFileSync("node", ["scripts/classify-ci-changes.mjs", base], { cwd: root, encoding: "utf8", env });
    return { browser, classification };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("deterministic regression-suite edits run behavioral gates but skip browser E2E", () => {
  for (const path of [
    "regression-suite/tests/run-regression.mjs",
    "regression-suite/tests/fixtures.json",
    "regression-suite/tests/e2e-matrix.json",
    "regression-suite/tests/kjv-corpus-integrity.mjs"
  ]) {
    const { browser, classification } = runScenario(path);
    assert.match(classification, /runtime_changed=false/, path);
    assert.match(classification, /behavioral_validation_required=true/, path);
    assert.match(classification, /package_validation_required=true/, path);
    assert.match(browser, /full_browser_suite=false/, path);
    assert.match(browser, /group_a_required=false/, path);
    assert.match(browser, /group_b_required=false/, path);
    assert.match(browser, /reference_required=false/, path);
  }
  assert.match(zipWorkflowSource, /scripts\/package-release\.sh/);
  assert.match(zipWorkflowSource, /regression-suite\/Verify-BLB-Zip\.ps1/);
});

test("build and package tooling edits run package validation without browser or behavioral suites", () => {
  for (const path of [
    "scripts/validate-build.js",
    "scripts/package-release.sh",
    "regression-suite/Verify-BLB-Zip.ps1"
  ]) {
    const { browser, classification } = runScenario(path);
    assert.match(classification, /runtime_changed=false/, path);
    assert.match(classification, /behavioral_validation_required=false/, path);
    assert.match(classification, /package_validation_required=true/, path);
    assert.match(browser, /full_browser_suite=false/, path);
    assert.match(browser, /group_a_required=false/, path);
    assert.match(browser, /group_b_required=false/, path);
    assert.match(browser, /reference_required=false/, path);
  }
});

test("mixed documentation and mapped runtime changes retain focused behavioral coverage", () => {
  const { browser, classification } = runScenario([
    "README.md",
    "extension/omnibox-search-helpers.js"
  ]);
  assert.match(classification, /runtime_changed=true/);
  assert.match(classification, /behavioral_validation_required=true/);
  assert.match(classification, /package_validation_required=true/);
  assert.match(classification, /package_regression_required=true/);
  assert.match(browser, /full_browser_suite=false/);
  assert.ok(browser.includes("changed_specs=tests/browser/omnibox-boolean-operators.spec.js"));
  assert.match(browser, /group_a_required=true/);
});

test("documentation plus browser-spec-only changes do not escalate to production suites", () => {
  const { browser, classification } = runScenario([
    "docs/ci-routing.md",
    "tests/browser/omnibox-boolean-operators.spec.js"
  ]);
  assert.match(classification, /runtime_changed=false/);
  assert.match(classification, /behavioral_validation_required=false/);
  assert.match(classification, /package_validation_required=false/);
  assert.match(classification, /package_regression_required=false/);
  assert.match(browser, /full_browser_suite=false/);
  assert.match(browser, /group_a_required=false/);
  assert.match(browser, /group_b_required=false/);
  assert.match(browser, /reference_required=false/);
  assert.match(browser, /changed_browser_specs=$/m);
});

test("regression-suite edits do not trigger browser or performance workflows by path", () => {
  for (const workflow of [browserReferenceWorkflowSource, performanceWorkflowSource]) {
    assert.doesNotMatch(workflow, /^\s*-\s*['"]regression-suite\/\*\*['"]/m);
  }
});

test("deterministic regression changes remain required by the HARD-GATE", () => {
  assert.match(workflowSource, /behavioral_validation_required: \$\{\{ steps\.classify\.outputs\.behavioral_validation_required \}\}/);
  assert.match(workflowSource, /outputs\.behavioral_validation_required == 'true'/);
  assert.match(workflowSource, /outputs\.behavioral_validation_required == 'false'/);
});

test("runtime-file renames into documentation remain runtime changes and retain mapped coverage", () => {
  const { browser, classification } = runScenario([
    { rename: ["extension/omnibox-search-helpers.js", "docs/omnibox-search-helpers.md"] }
  ]);
  assert.match(classification, /runtime_changed=true/);
  assert.match(classification, /behavioral_validation_required=true/);
  assert.match(classification, /package_regression_required=true/);
  assert.match(browser, /full_browser_suite=false/);
  assert.ok(browser.includes("changed_specs=tests/browser/omnibox-boolean-operators.spec.js"));
  assert.match(browser, /group_a_required=true/);
});
