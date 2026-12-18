import test from "node:test";
import assert from "node:assert/strict";
import { selectAstAudits } from "./classify-ast-audit-scope.mjs";

const nonExtensionJs = ["symbol", "repository", "owner", "cross_module", "runtime", "unified", "computed", "metaprogramming"];
const nonExtensionModules = ["owner", "cross_module", "runtime", "unified", "computed", "metaprogramming"];

test("audit implementation and fixture changes run their owned audit, not every scanner", () => {
  const cases = [
    ["scripts/ast-symbol-reference-audit.js", ["symbol"]],
    ["scripts/ast-repository-reachability-audit.test.js", ["repository"]],
    ["scripts/ast-owner-aware-node-reachability-audit.js", ["owner", "cross_module", "unified"]],
    ["scripts/ast-cross-module-dynamic-reachability-audit.test.js", ["cross_module"]],
    ["scripts/ast-runtime-flow-reachability-audit.js", ["runtime", "unified"]],
    ["scripts/ast-unified-dynamic-runtime-reachability-audit.test.js", ["cross_module", "unified"]],
    ["scripts/ast-computed-property-reachability-audit.js", ["computed"]],
    ["scripts/ast-runtime-metaprogramming-uncertainty-audit.js", ["metaprogramming"]]
  ];
  for (const [path, expected] of cases) assert.deepEqual(selectAstAudits([path]), expected, path);
});

test("the executable-source analyzer's own source change runs its dedicated audit", () => {
  assert.deepEqual(selectAstAudits(["scripts/ast-executable-source-coverage-audit.js"]), ["executable_source"]);
});

test("module-format changes select only scanners that parse CJS/MJS files", () => {
  assert.deepEqual(selectAstAudits(["scripts/helper.mjs"]), nonExtensionModules);
  assert.deepEqual(selectAstAudits(["scripts/helper.cjs"]), nonExtensionModules);
  assert.deepEqual(selectAstAudits(["scripts/classify-ast-audit-scope.test.mjs"]), []);
});

test("CI routing registries, browser selectors, change policies, and their test harnesses do not trigger repository-wide AST scans", () => {
  assert.deepEqual(selectAstAudits([
    "scripts/ci-routing-registry.mjs",
    "scripts/select-browser-specs.mjs",
    "scripts/classify-ci-changes.mjs",
    "scripts/ci-change-policy.mjs",
    "scripts/ci-change-policy.test.mjs",
    "scripts/test-suite-inventory.json",
    "scripts/test-ci-routing-selector.js"
  ]), []);
});

test("performance profiling workflow-only changes do not launch repository-wide AST scans", () => {
  assert.deepEqual(selectAstAudits([
    ".github/workflows/browser-e2e-performance.yml",
    ".github/workflows/browser-e2e-reference.yml",
    ".github/workflows/manual-full-test-audit.yml",
    ".github/workflows/ast-audit-scope-regressions.yml",
    ".github/workflows/browser-tests.yml",
    ".github/workflows/ci-checkpoint-contract-validation.yml",
    ".github/workflows/workflow-syntax-validation.yml",
    ".github/workflows/release.yml",
    ".github/workflows/canonical-book-matrix-runtime.yml",
    ".github/workflows/cancel-pr-runs-on-close.yml",
    ".github/workflows/cancel-sibling-runs-on-failure.yml",
    ".github/workflows/require-latest-main-ancestry.yml",
    ".github/workflows/build-main.yml",
    ".github/workflows/browser-fixture-profile.yml",
    ".github/workflows/workflow-syntax-validation.yml"
  ]), []);
});

test("store asset and screenshot workflow changes do not launch repository-wide AST scans", () => {
  for (const path of [
    ".github/workflows/verify-store-assets.yml",
    ".github/workflows/audit-store-submission-assets.yml",
    ".github/workflows/verify-store-submission-tools.yml",
    ".github/workflows/generate-store-screenshots.yml"
  ]) {
    assert.deepEqual(selectAstAudits([path]), [], path);
  }
});

test("other workflow and composite-action execution-root changes retain graph-root audits", () => {
  assert.deepEqual(selectAstAudits([".github/workflows/browser-e2e-groups.yml"]), ["owner", "cross_module", "unified"]);
  assert.deepEqual(selectAstAudits([".github/actions/nested/action/action.yaml"]), ["owner", "cross_module", "unified"]);
  assert.deepEqual(selectAstAudits([".github/workflows/browser-tests.yml"]), []);
});

test("this PR's selector, selector-test, and focused workflow paths select no repository-wide AST scans", () => {
  assert.deepEqual(selectAstAudits([
    "scripts/classify-ast-audit-scope.mjs",
    "scripts/classify-ast-audit-scope.test.mjs",
    ".github/workflows/ast-audit-scope-regressions.yml"
  ]), []);
});

test("performance profiling workflow plus test-tooling changes do not launch repository-wide AST scans", () => {
  assert.deepEqual(selectAstAudits([
    ".github/workflows/browser-e2e-performance.yml",
    "scripts/ci-routing-registry.mjs",
    "scripts/test-ci-routing-selector.js",
    "tests/browser/popup-startup-profile.spec.js",
    "tests/selector/browser-selector-decisions.test.mjs"
  ]), []);
});

test("extension JavaScript changes select lifecycle/runtime and executable-source audits, not unrelated whole-repository scanners", () => {
  assert.deepEqual(selectAstAudits(["extension/background.js"]),
    ["owner", "runtime", "unified", "executable_source"]);
});

test("extension module-format changes select lifecycle/runtime and executable-source audits", () => {
  assert.deepEqual(selectAstAudits(["extension/background.mjs"]),
    ["owner", "runtime", "unified", "executable_source"]);
});

test("extension manifest and HTML changes select only metadata/execution-root consumers", () => {
  assert.deepEqual(selectAstAudits(["extension/manifest.json"]),
    ["repository", "owner", "unified", "executable_source"]);
  assert.deepEqual(selectAstAudits(["extension/popup.html"]),
    ["repository", "owner", "unified", "executable_source"]);
});

test("browser and regression JavaScript test changes rely on focused tests, not repository-wide AST scans", () => {
  for (const path of [
    "tests/browser/example.spec.js",
    "tests/selector/example.test.mjs",
    "regression-suite/tests/example.js",
    "regression-suite/tests/example.mjs"
  ]) assert.deepEqual(selectAstAudits([path]), [], path);
});

test("non-test JavaScript changes still select repository-wide source consumers", () => {
  assert.deepEqual(selectAstAudits(["scripts/example.js"]), nonExtensionJs);
});

test("disposable guarded-entry experiment sources rely on their focused builder and browser tests", () => {
  for (const path of [
    "experiments/guarded-content-entry-prototype/guarded-content-entry.js",
    "experiments/guarded-content-entry-prototype/guarded-content-entry-handler.cjs",
    "experiments/guarded-content-entry-prototype/registration-migration.cjs",
    "scripts/build-guarded-content-entry-baseline.js",
    "scripts/build-guarded-content-entry-experiment.js",
    "scripts/build-guarded-entry-ablation-matrix.js"
  ]) assert.deepEqual(selectAstAudits([path]), [], path);

  // Shipped extension sources in the same PR still receive the relevant audits.
  assert.deepEqual(selectAstAudits([
    "experiments/guarded-content-entry-prototype/guarded-content-entry.js",
    "scripts/build-guarded-content-entry-experiment.js",
    "extension/background.js"
  ]), ["owner", "runtime", "unified", "executable_source"]);
});


test("standalone HTML and JSON changes select the consumers that inspect those inputs", () => {
  assert.deepEqual(selectAstAudits(["docs/reference.html"]), ["repository"]);
  assert.deepEqual(selectAstAudits(["scripts/runtime-data.json"]), ["owner", "cross_module", "unified"]);
  assert.deepEqual(selectAstAudits(["scripts/manifest-data.json"]), ["repository", "owner", "cross_module", "unified"]);
});

test("workflow and composite-action execution roots select only graph-root consumers", () => {
  assert.deepEqual(selectAstAudits([".github/workflows/browser-e2e-groups.yml"]), ["owner", "cross_module", "unified"]);
  assert.deepEqual(selectAstAudits([".github/actions/nested/action/action.yaml"]), ["owner", "cross_module", "unified"]);
});

test("shared package/parser inputs and unknown AST helper files fail safe to all audits", () => {
  for (const path of [
    "package.json", "package-lock.json", "scripts/ast-audit-input-fingerprint.mjs", "scripts/ast-shared-utils.js",
    "scripts/ast-new-shared-helper.js"
  ]) assert.equal(selectAstAudits([path]).length, 9, path);
});

test("version-only package and extension manifest changes select no repository-wide AST scans", () => {
  assert.deepEqual(selectAstAudits(["package.json", "extension/manifest.json"], {
    versionOnlyPaths: ["package.json", "extension/manifest.json"]
  }), []);
  assert.equal(selectAstAudits(["package.json"]).length, 9);
  assert.deepEqual(selectAstAudits(["extension/manifest.json"]), ["repository", "owner", "unified", "executable_source"]);
});

test("PR #1449 selects production-relevant and changed-audit scopes without scanning disposable experiment sources", () => {
  assert.deepEqual(selectAstAudits([
    ".github/workflows/browser-e2e-groups.yml",
    ".github/workflows/browser-e2e-reference.yml",
    ".github/workflows/browser-tests.yml",
    ".github/workflows/guarded-entry-test-build.yml",
    "experiments/guarded-content-entry-prototype/guarded-content-entry.js",
    "experiments/guarded-content-entry-prototype/guarded-content-entry-handler.cjs",
    "extension/background.js",
    "extension/popup.js",
    "extension/redirect-christianity-main-world.js",
    "extension/sensitive-site-url-main-world.js",
    "scripts/ast-runtime-metaprogramming-uncertainty-audit.test.js",
    "scripts/build-guarded-content-entry-baseline.js",
    "scripts/build-guarded-content-entry-experiment.js",
    "scripts/build-guarded-entry-ablation-matrix.js",
    "scripts/validation-test-manifest.json",
    "scripts/test-suite-inventory.json",
    "tests/browser/guarded-entry-early-interaction.spec.js",
    "tests/selector/browser-selector-decisions.test.mjs"
  ]), ["owner", "cross_module", "runtime", "unified", "executable_source", "metaprogramming"]);
});

test("manual full audit selection runs every audit", () => {
  assert.equal(selectAstAudits([], { full: true }).length, 9);
});

test("selector implementation and its dedicated contract tests do not trigger repository scans", () => {
  assert.deepEqual(selectAstAudits([
    "scripts/classify-ast-audit-scope.mjs",
    "scripts/classify-ast-audit-scope.test.mjs"
  ]), []);
});

test("unrelated documentation and styling changes select no AST audits", () => {
  assert.deepEqual(selectAstAudits(["README.md", "docs/audit-notes.md", "extension/popup.css"]), []);
});

test("multiple changes union their selected audit dependencies", () => {
  assert.deepEqual(selectAstAudits(["extension/background.js", ".github/workflows/browser-e2e-groups.yml"]),
    ["owner", "cross_module", "runtime", "unified", "executable_source"]);
});
