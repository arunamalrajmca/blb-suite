#!/usr/bin/env node
/**
 * Conservative feature-aware browser coverage selector.
 *
 * Runtime files with an explicit feature mapping select the corresponding browser specs.
 * Shared-core, dependency, non-version package/manifest, and unknown runtime changes use the full suite.
 * Known CI, deterministic-test, and package-only tooling changes skip browser E2E while retaining their own gates.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import {
  featureSpecs, mappedSpecs, separatelyManagedSpecs, studySessionSpecs,
  groupARequiredSpecs, groupBRequiredSpecs, referenceRequiredSpecs, referenceDelegatedSpecs,
  togglePermissionSpecs
} from "./ci-routing-registry.mjs";
import { isNonRuntimePath } from "./ci-change-policy.mjs";

const base = process.argv[2];
const event = process.env.GITHUB_EVENT_NAME || "";
const ref = process.env.GITHUB_REF || "";
// Main pushes should select coverage from the pushed diff, just like PRs. Keep a full run for manual dispatches and first pushes where GitHub provides an all-zero before SHA.
const alwaysFull = event === "workflow_dispatch" || (event === "push" && ref === "refs/heads/main" && (!base || /^0+$/.test(base)));
const run = (args) => execFileSync("git", args, { encoding: "utf8" }).trimEnd();
function readAt(ref, path) {
  try { return run(["show", `${ref}:${path}`]); }
  catch { return null; }
}
function sameExceptVersion(path) {
  const before = readAt(base, path);
  const after = readAt("HEAD", path);
  if (before === null || after === null) return false;
  try {
    const a = JSON.parse(before);
    const b = JSON.parse(after);
    if (typeof a.version !== "string" || typeof b.version !== "string") return false;
    delete a.version;
    delete b.version;
    return JSON.stringify(a) === JSON.stringify(b);
  } catch { return false; }
}
let changed = [];
if (!alwaysFull) {
  if (!base || !/^[0-9a-f]{7,40}$/i.test(base)) {
    console.error("Usage: node scripts/select-browser-specs.mjs <base-sha>");
    process.exit(2);
  }
  changed = run(["diff", "--no-renames", "--name-only", "--diff-filter=ACDMRT", `${base}...HEAD`])
    .split("\n").filter(Boolean);
}

const browserSpecPattern = new RegExp("^tests/browser/[^/]+\\.spec\\.js$");
// A spec whose only diff is removed lines does not need to execute: runtime
// changes are covered by mapped specs, while added/modified test content still runs.
function hasAddedSpecLines(path) {
  const row = run(["diff", "--numstat", base + "...HEAD", "--", path]).split("\n").find(Boolean);
  if (!row) return false;
  const added = row.split("\t", 1)[0];
  return added !== "0" && added !== "-";
}
const existingBrowserSpecs = new Set(run(["ls-tree", "-r", "--name-only", "HEAD", "--", "tests/browser"]).split("\n").filter(Boolean));
// Test-file edits alone must not launch feature E2E suites. Those suites are
// selected by production-file changes below; this prevents a double-click test
// edit, for example, from triggering double-click E2E when production is untouched.
// An explicit workflow_dispatch or main push remains a full verification run.
const changedBrowserSpecs = [];
const specs = new Set();
const ignoredNonRuntime = path => isNonRuntimePath(path) || path === "extension/THIRD-PARTY-NOTICES.txt";
// Shared-core, dependency, non-version package/manifest, and unknown runtime
// changes remain conservative and may require the full applicable browser suite.
// Shared background changes remain broad by default. Narrow only the exact, isolated
// omnibox runtime + regression-spec pair so an unrelated core E2E failure cannot
// block that independently covered fix. Background-only or mixed changes stay full.
const focusedOmniboxBackgroundChange = changed.length === 2
  && changed.includes("extension/background.js")
  && changed.includes("tests/browser/omnibox-command-routing.spec.js");
const focusedSourcePageRuntimeChange = changed.filter(path =>
  !ignoredNonRuntime(path) && !browserSpecPattern.test(path)
).length === 1
  && changed.includes("extension/background.js")
  && changed.includes("tests/browser/source-page-button-redirect-separation.spec.js")
  && changed.includes("tests/browser/scripttagger-global-injection.spec.js");
const focusedStudyServiceAllowedSpecs = new Set([
  ...studySessionSpecs,
  "tests/browser/background-worker-startup-initializers.spec.js"
]);
const focusedStudyServiceExtraction = changed.includes("extension/background.js")
  && changed.includes("extension/study-session-service.js")
  && changed.some(path => studySessionSpecs.has(path))
  && changed.every(path =>
    path === "extension/background.js" ||
    path === "extension/study-session-service.js" ||
    focusedStudyServiceAllowedSpecs.has(path) ||
    path === "scripts/select-browser-specs.mjs" ||
    path === "scripts/ci-routing-registry.mjs" ||
    path === "scripts/test-ci-routing-selector.js" ||
    path === "scripts/test-suite-inventory.json" ||
    path === "scripts/test-module-loading-contracts.js" ||
    path === "scripts/test-cross-feature-contracts.js" ||
    path === "scripts/classify-ast-audit-scope.mjs" ||
    path === "scripts/classify-ast-audit-scope.test.mjs" ||
    path === "tests/selector/browser-selector-decisions.test.mjs"
  );
const focusedFacebookVerseCueContext =
  changed.includes("extension/content.js") &&
  changed.includes("tests/browser/extension-lifecycle.spec.js") &&
  changed.every(path => [
    "extension/content.js",
    "tests/browser/extension-lifecycle.spec.js",
    "scripts/select-browser-specs.mjs",
    "scripts/select-reference-matrix.mjs",
    "scripts/ci-routing-registry.mjs",
    "scripts/test-ci-routing-selector.js"
  ].includes(path));
const focusedKjvClauseExtraction = changed.includes("extension/generic-clause-discovery.js")
  && changed.includes("tests/browser/kjv-residual-candidate-pruning.spec.js")
  && changed.every(path => [
    "extension/generic-clause-discovery.js",
    "tests/browser/kjv-residual-candidate-pruning.spec.js",
    "tests/browser/generic-selection-extraction.spec.js",
    "scripts/select-browser-specs.mjs",
    "scripts/ci-routing-registry.mjs",
    "scripts/test-ci-routing-selector.js",
    "tests/selector/browser-selector-decisions.test.mjs",
    "tests/selector/workflow-coverage-deduplication.test.mjs",
    ".github/workflows/browser-e2e-groups.yml"
  ].includes(path));
const focusedGenericClauseExtraction = changed.includes("extension/background.js")
  && changed.includes("extension/generic-clause-discovery.js")
  && changed.includes("tests/browser/generic-selection-extraction.spec.js")
  && changed.every(path =>
    path === "extension/background.js" ||
    path === "extension/generic-clause-discovery.js" ||
    path === "tests/browser/generic-selection-extraction.spec.js" ||
    path === "scripts/select-browser-specs.mjs" ||
    path === "scripts/ci-routing-registry.mjs" ||
    path === "scripts/test-ci-routing-selector.js" ||
    path === "scripts/test-suite-inventory.json" ||
    path === "tests/selector/browser-selector-decisions.test.mjs"
  );
const browserE2eControlFiles = new Set([
  "scripts/reference-e2e-matrix.json"
]);
// The reference-matrix data changes test allocation and therefore requires the
// complete applicable browser suite. Workflow-definition edits are validated by
// actionlint and the routing contract tests; they do not change extension behavior.
const browserE2eControlChanged = changed.some(path => browserE2eControlFiles.has(path));
const forceFull = alwaysFull || browserE2eControlChanged || changed.some(path =>
  !ignoredNonRuntime(path) && (
    (path.startsWith("scripts/") && !/^scripts\/(?:classify-ci-changes|select-browser-specs|select-reference-matrix|ci-routing-registry|ci-change-policy)\.mjs$/.test(path) && path !== "scripts/test-ci-routing-selector.js" && path !== "scripts/test-popup-cross-browser-rendering.js" && path !== "scripts/reference-e2e-matrix.json")
    || path.startsWith("regression-suite/")
    || (path.startsWith("tests/") && !/^tests\/selector\//.test(path) && !/^tests\/browser\/[^/]+\.spec\.js$/.test(path) && path !== "tests/pages/research-derived-smoke.html")
    || ((path === "package.json" || path === "extension/manifest.json") && !sameExceptVersion(path))
    || path === "package-lock.json"
    || path === "playwright.config.js"
    || path === "playwright.config.ts"
    || (path === "extension/background.js" && !focusedOmniboxBackgroundChange && !focusedSourcePageRuntimeChange && !focusedStudyServiceExtraction && !focusedGenericClauseExtraction)
    || (path === "extension/content.js" && !focusedFacebookVerseCueContext)
    || path === "extension/reference-core.js"
    || path === "extension/regex-patterns.js"
    || path === "extension/books.js"
    || path === "extension/book-aliases.js"
    || path.startsWith("extension/kjv-corpus-")
    || path === "extension/case-sensitive-search-core.js"
    || path === "extension/case-sensitive-routing.js"
    || path === "extension/multiverse-default-tool-view-entry.js"
    || path === "tests/browser/fixtures.js"
  )
);

// Explicit, conservative file-to-feature map. Mapped files only narrow browser
// coverage when the implementation is genuinely feature-scoped.



let unknownRuntime = false;
const hasRuntimeChangeAlongsideBrowserSpec = changed.some(path =>
  !ignoredNonRuntime(path) && !browserSpecPattern.test(path)
);
for (const path of changed) {
  if (focusedFacebookVerseCueContext && path === "extension/content.js") {
    specs.add("tests/browser/extension-lifecycle.spec.js");
    continue;
  }
  if (focusedFacebookVerseCueContext && path === "tests/browser/extension-lifecycle.spec.js") {
    specs.add(path);
    continue;
  }
  if (path === "tests/browser/criteria-end-to-end-profile.spec.js" && existingBrowserSpecs.has(path) && hasAddedSpecLines(path)) {
    // Route this test-only profiler through the changed-spec shard so it runs
    // without widening ordinary feature coverage.
    changedBrowserSpecs.push(path);
    continue;
  }
  if (browserSpecPattern.test(path)) {
    // This regression is deliberately matrix-managed, but test-only edits to
    // it must still execute its focused reference-matrix job. Otherwise a
    // failing reproduction can be edited without ever rerunning that test.
    if ((path === "tests/browser/source-page-button-redirect-separation.spec.js" ||
         (focusedSourcePageRuntimeChange && path === "tests/browser/scripttagger-global-injection.spec.js") ||
         path === "tests/browser/context-menu-visibility-event-lifecycle.spec.js" ||
         path === "tests/browser/multiverse-disjoint-chapter-post.spec.js" ||
         path === "tests/browser/arbitrary-webpage-selection-matrix.spec.js" ||
         path === "tests/browser/generic-selection-extraction.spec.js" ||
         path === "tests/browser/double-click-reference-routing.spec.js") &&
        existingBrowserSpecs.has(path) && hasAddedSpecLines(path)) {
      // These regressions have dedicated workflow routing: the source-page
      // refresh matrix, Group B ScriptTagger injection, Group A context-menu
      // lifecycle runner, the generic arbitrary-webpage selection matrix, and
      // the generic selection-extraction/clause-grammar research matrix.
      // Keep them out of changed_browser_specs so dedicated jobs do not suppress
      // themselves. Experimental quality-helper tests remain test-only; the
      // fixed-source live BLB audit is opt-in and excluded from routine CI.
      specs.add(path);
      continue;
    }
    // A test-only edit must not trigger E2E by itself, but when production code
    // changes in the same diff, run the changed spec alongside mapped coverage.
    if (hasRuntimeChangeAlongsideBrowserSpec && existingBrowserSpecs.has(path) &&
        hasAddedSpecLines(path) &&
        // Performance specs are invoked only by the dedicated interleaved
        // baseline/candidate workflow, which supplies per-sample environment
        // and output paths. Never run them in the generic Group A process.
        path !== "tests/browser/performance.spec.js" &&
        path !== "tests/browser/performance-batch.spec.js" &&
        path !== "tests/browser/kjv-corpus-memory.spec.js" &&
        path !== "tests/browser/omnibox-command-routing.spec.js" &&
        path !== "tests/browser/source-page-button-redirect-separation.spec.js" &&
        path !== "tests/browser/background-worker-startup-initializers.spec.js") {
      changedBrowserSpecs.push(path);
    }
    continue;
  }
  if (ignoredNonRuntime(path)) continue;
  if ((path === "package.json" || path === "extension/manifest.json") && sameExceptVersion(path)) continue;
  if (path === "extension/background.js" && focusedGenericClauseExtraction) {
    specs.add("tests/browser/generic-selection-extraction.spec.js");
    continue;
  }
  if (path === "extension/background.js" && focusedStudyServiceExtraction) {
    for (const spec of studySessionSpecs) specs.add(spec);
    continue;
  }
  if (path === "extension/background.js" && focusedSourcePageRuntimeChange) {
    specs.add("tests/browser/source-page-button-redirect-separation.spec.js");
    specs.add("tests/browser/scripttagger-global-injection.spec.js");
    continue;
  }
  const mapped = featureSpecs.find(group => group.paths.includes(path));
  if (mapped) {
    for (const spec of mapped.specs) specs.add(spec);
    continue;
  }
  if (!forceFull) unknownRuntime = true;
}

const missingMappedSpecs = [...specs].filter(path => !existingBrowserSpecs.has(path));
// A stale mapping must never silently drop behavioral coverage. Fall back to
// the full suite if any mapped target no longer exists in the checked-out tree.
const full = forceFull || unknownRuntime || missingMappedSpecs.length > 0;
const selected = [...specs].filter(path => existingBrowserSpecs.has(path)).sort();


const unmapped = selected.filter(path => !mappedSpecs.has(path) && !separatelyManagedSpecs.has(path));
const referenceGateRequired = full || selected.some(path => referenceRequiredSpecs.has(path));
const groupAChangedBrowserSpecs = changedBrowserSpecs.filter(path =>
  !studySessionSpecs.has(path) &&
  !togglePermissionSpecs.has(path) &&
  !(referenceGateRequired && (full || selected.includes(path)) && referenceDelegatedSpecs.has(path))
);


const values = {
  full_browser_suite: String(full),
  changed_specs: selected.join(","),
  changed_browser_specs: changedBrowserSpecs.join(","),
  group_a_changed_browser_specs: groupAChangedBrowserSpecs.join(","),
  unmapped_specs: unmapped.join(","),
  extension_spec_required: String(!focusedFacebookVerseCueContext && (full || selected.includes("tests/browser/extension-reference-actions.spec.js") || selected.includes("tests/browser/extension-lifecycle.spec.js"))),
  group_a_required: String(full || (!focusedFacebookVerseCueContext && [...groupARequiredSpecs].some(path => selected.includes(path) && !studySessionSpecs.has(path))) || unmapped.length > 0 || [...togglePermissionSpecs].some(path => changedBrowserSpecs.includes(path)) || (!focusedSourcePageRuntimeChange && !focusedKjvClauseExtraction && groupAChangedBrowserSpecs.length > 0)),
  study_sessions_required: String(full || [...selected, ...changedBrowserSpecs].some(path => studySessionSpecs.has(path))),
  group_b_required: String(full || [...groupBRequiredSpecs].some(path => selected.includes(path))),
  reference_required: String(referenceGateRequired)
};
const output = process.env.GITHUB_OUTPUT;
if (output) appendFileSync(output, Object.entries(values).map(([k,v]) => `${k}=${v}\n`).join(""));
for (const [key,value] of Object.entries(values)) console.log(`${key}=${value}`);
console.log(`changed_files=${changed.length}`);
if (selected.length) console.log("selected_specs:\n- " + selected.join("\n- "));
if (missingMappedSpecs.length) console.log("missing_mapped_specs:\n- " + missingMappedSpecs.join("\n- "));
