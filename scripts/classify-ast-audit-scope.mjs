#!/usr/bin/env node
/**
 * Select repository-wide AST audits from the actual source areas they inspect.
 * Unknown analyzer/dependency changes fail safe to the full audit set.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

export const auditDefinitions = {
  symbol: ["scripts/ast-symbol-reference-audit.js", "scripts/ast-symbol-reference-audit.test.js"],
  repository: ["scripts/ast-repository-reachability-audit.js", "scripts/ast-repository-reachability-audit.test.js"],
  owner: ["scripts/ast-owner-aware-node-reachability-audit.js", "scripts/ast-owner-aware-node-reachability-audit.test.js"],
  cross_module: ["scripts/ast-cross-module-dynamic-reachability-audit.js", "scripts/ast-cross-module-dynamic-reachability-audit.test.js"],
  runtime: ["scripts/ast-runtime-flow-reachability-audit.js", "scripts/ast-runtime-flow-reachability-audit.test.js"],
  unified: ["scripts/ast-unified-dynamic-runtime-reachability-audit.js", "scripts/ast-unified-dynamic-runtime-reachability-audit.test.js"],
  computed: ["scripts/ast-computed-property-reachability-audit.js", "scripts/ast-computed-property-reachability-audit.test.js"],
  executable_source: ["scripts/ast-executable-source-coverage-audit.js", "scripts/ast-executable-source-coverage-audit.test.js"],
  metaprogramming: ["scripts/ast-runtime-metaprogramming-uncertainty-audit.js", "scripts/ast-runtime-metaprogramming-uncertainty-audit.test.js"]
};
const all = Object.keys(auditDefinitions);
const repoWideJs = ["owner", "runtime", "unified"];
const nonExtensionJs = ["symbol", "repository", "owner", "cross_module", "runtime", "unified", "computed", "metaprogramming"];
const repoWideModules = ["owner", "runtime", "unified"];
const nonExtensionModules = ["owner", "cross_module", "runtime", "unified", "computed", "metaprogramming"];
const metadataRoots = ["owner", "cross_module", "unified"];
const extensionMetadata = ["repository", "owner", "unified", "executable_source"];

function add(selected, names) { for (const name of names) selected.add(name); }

export function selectAstAudits(changedPaths, { full = false, versionOnlyPaths = [] } = {}) {
  const selected = new Set();
  if (full) return all;
  const versionOnly = new Set(versionOnlyPaths);
  for (const path of changedPaths) {
    if (versionOnly.has(path)) continue;
    if (path === "package.json" || path === "package-lock.json" ||
        path === "scripts/ast-audit-input-fingerprint.mjs" ||
        path === "scripts/ast-shared-utils.js") return all;

    // The selector and its dedicated contract tests are validated directly
    // by the HARD-GATE before audit selection. They do not alter any audited
    // application input and must not force all expensive repository scans.
    if (path === "scripts/classify-ast-audit-scope.mjs" ||
        path === "scripts/classify-ast-audit-scope.test.mjs" ||
        path === "scripts/select-browser-specs.mjs" ||
        path === "scripts/classify-ci-changes.mjs" ||
        path === "scripts/ci-change-policy.mjs" ||
        path === "scripts/ci-change-policy.test.mjs") continue;

    let matched = false;
    for (const [name, paths] of Object.entries(auditDefinitions)) {
      if (paths.includes(path)) { selected.add(name); matched = true; }
    }

    if (matched) {
      // Changes to an audit implementation or its fixtures run that audit's
      // own regression and repository scan. Do not fan one tooling-only edit
      // out to every scanner merely because the scripts live under scripts/.
      // Preserve the known cross-audit dependencies explicitly.
      if (path === auditDefinitions.owner[0] || path === auditDefinitions.owner[1]) add(selected, ["cross_module", "unified"]);
      if (path === auditDefinitions.runtime[0] || path === auditDefinitions.runtime[1]) selected.add("unified");
      if (path === auditDefinitions.unified[0] || path === auditDefinitions.unified[1]) selected.add("cross_module");
      continue;
    }

    // CI routing registries and their test harnesses describe test selection;
    // they are not application/runtime inputs for repository AST analysis.
    // Their behavior is covered by focused routing and selector contracts.
    if (path === "scripts/ci-routing-registry.mjs" ||
        path.startsWith("scripts/build-guarded-content-entry-") ||
        path === "scripts/build-guarded-entry-ablation-matrix.js" ||
        path === "scripts/test-suite-inventory.json" ||
        /^scripts\/test-[^/]+\.(?:js|cjs|mjs)$/i.test(path) ||
        /^scripts\/[^/]+\.test\.(?:js|cjs|mjs)$/i.test(path)) continue;

    if (/^scripts\/ast-.*(?:\.js|\.mjs)$/.test(path)) return all;

    // Browser and regression test files are validated by focused test workflows.
    // They are not application/runtime source inputs for repository AST scanners.
    if (/^(?:tests|regression-suite)\//.test(path) && /\.(?:js|cjs|mjs)$/i.test(path)) continue;

    // Disposable guarded-entry experiment sources have dedicated builder and
    // browser coverage. They are not shipped application roots for repository
    // AST reachability scans.
    if (path.startsWith("experiments/guarded-content-entry-prototype/") &&
        /\.(?:js|cjs|mjs)$/i.test(path)) continue;

    if (path.startsWith("extension/")) {
      if (/\.js$/i.test(path)) {
        add(selected, repoWideJs);
        selected.add("executable_source");
      } else if (/\.(?:cjs|mjs)$/i.test(path)) {
        add(selected, repoWideModules);
        selected.add("executable_source");
      } else if (/\.(?:html|json)$/i.test(path) || path === "extension/manifest.json") {
        add(selected, extensionMetadata);
      }
      // Cross-module Node graph intentionally excludes extension/ sources.
      if (!/\.(?:js|cjs|mjs|html|json)$/i.test(path)) matched = true;
    } else if (/\.js$/i.test(path)) {
      add(selected, nonExtensionJs);
    } else if (/\.(?:cjs|mjs)$/i.test(path)) {
      add(selected, nonExtensionModules);
    } else if (/\.html?$/i.test(path)) {
      selected.add("repository");
    } else if (/\.json$/i.test(path)) {
      add(selected, ["owner", "cross_module", "unified"]);
      if (/(^|\/)manifest[^/]*\.json$/i.test(path)) selected.add("repository");
    } else if (/^tests\/|^regression-suite\//.test(path) && /\.(?:html|json)$/i.test(path)) {
      add(selected, ["repository", "owner", "cross_module", "unified"]);
    } else if (path === ".github/workflows/browser-e2e-performance.yml" ||
               path === ".github/workflows/browser-e2e-reference.yml" ||
               path === ".github/workflows/manual-full-test-audit.yml" ||
               path === ".github/workflows/ast-audit-scope-regressions.yml" ||
               path === ".github/workflows/browser-tests.yml" ||
               path === ".github/workflows/ci-checkpoint-contract-validation.yml" ||
               path === ".github/workflows/workflow-syntax-validation.yml" ||
               path === ".github/workflows/ci-command-router.yml" ||
               path === ".github/workflows/release.yml" ||
               path === ".github/workflows/verify-store-assets.yml" ||
               path === ".github/workflows/audit-store-submission-assets.yml" ||
               path === ".github/workflows/verify-store-submission-tools.yml" ||
               path === ".github/workflows/generate-store-screenshots.yml" ||
               path === ".github/workflows/canonical-book-matrix-runtime.yml" ||
               path === ".github/workflows/cancel-pr-runs-on-close.yml" ||
               path === ".github/workflows/cancel-sibling-runs-on-failure.yml" ||
               path === ".github/workflows/require-latest-main-ancestry.yml" ||
               path === ".github/workflows/build-main.yml" ||
               path === ".github/workflows/browser-fixture-profile.yml") {
      // Performance reporting, manual packaging, and CI-only profiling orchestration do not
      // alter application execution roots. Dedicated workflow/selector contracts cover these edits
      // without launching repository-wide graph scans.
      continue;
    } else if (/^\.github\/workflows\/|^\.github\/actions\//.test(path) &&
               /(?:\.ya?ml|\.sh|\.js|\.mjs)$/.test(path)) {
      add(selected, metadataRoots);
    } else if (/\.ya?ml$/i.test(path) && (path.startsWith("tests/") || path.startsWith("regression-suite/"))) {
      add(selected, ["owner", "cross_module", "unified"]);
    } else if (path === "manifest.json" || /(^|\/)manifest[^/]*\.json$/i.test(path)) {
      add(selected, ["repository", "owner", "cross_module", "unified"]);
    } else if (!matched && /^scripts\/ast-.*(?:\.js|\.mjs)$/.test(path)) {
      return all;
    }
  }
  return all.filter(name => selected.has(name));
}

if (process.argv[1]?.endsWith("classify-ast-audit-scope.mjs")) {
  const base = process.argv[2];
  const head = process.argv[3];
  if (!base || !/^[0-9a-f]{7,40}$/i.test(base) ||
      (head && head !== "HEAD" && !/^[0-9a-f]{7,40}$/i.test(head))) {
    console.error("Usage: node scripts/classify-ast-audit-scope.mjs <base-sha> [head-ref]");
    process.exit(2);
  }
  // PR merge refs can be shallow and omit the merge-base ancestry even when
  // the exact base commit is fetched. An explicit head uses a direct diff,
  // which is correct for the synthetic PR merge commit and avoids broad fetches.
  const diffRange = head ? [base, head] : [base + "...HEAD"];
  const changed = execFileSync("git", ["diff", "--name-only", "--diff-filter=ACDMRT", ...diffRange], { encoding: "utf8" })
    .split("\n").filter(Boolean);
  // Version-only metadata edits do not change executable inputs or AST roots.
  const versionOnlyPaths = [];
  for (const path of ["package.json", "extension/manifest.json"]) {
    if (!changed.includes(path)) continue;
    try {
      const before = JSON.parse(execFileSync("git", ["show", base + ":" + path], { encoding: "utf8" }));
      const after = JSON.parse(execFileSync("git", ["show", (head || "HEAD") + ":" + path], { encoding: "utf8" }));
      delete before.version;
      delete after.version;
      if (JSON.stringify(before) === JSON.stringify(after)) versionOnlyPaths.push(path);
    } catch {
      // New/deleted/malformed metadata fails safe to its full normal scope.
    }
  }
  const selected = selectAstAudits(changed, { versionOnlyPaths });
  const output = process.env.GITHUB_OUTPUT;
  if (output) {
    for (const name of all) appendFileSync(output, "run_" + name + "=" + selected.includes(name) + "\n");
    appendFileSync(output, "run_any=" + (selected.length > 0) + "\n");
  }
  console.log("changed_files=" + changed.length);
  console.log("selected_ast_audits=" + (selected.length ? selected.join(",") : "none"));
}
