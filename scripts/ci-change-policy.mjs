/**
 * Shared CI path policy used by both the HARD-GATE classifier and browser
 * suite selector. Unknown paths deliberately remain runtime-affecting.
 */

function isAstAuditToolingPath(path) {
  return /^scripts\/ast-(?:symbol-reference|repository-reachability|owner-aware-node-reachability|cross-module-dynamic-reachability|runtime-flow-reachability|unified-dynamic-runtime-reachability|computed-property-reachability|executable-source-coverage|runtime-metaprogramming-uncertainty)-audit(?:\.test)?\.js$/i.test(path);
}

export function isNonRuntimePath(path) {
  return isAstAuditToolingPath(path)
    || path === "scripts/classify-ast-audit-scope.mjs"
    || path === "scripts/classify-ast-audit-scope.test.mjs"
    || path === "scripts/ast-audit-input-fingerprint.mjs"
    || path === "scripts/ast-audit-input-fingerprint.test.mjs"
    || path === "scripts/verify-ast-audit-concurrency-equivalence.mjs"
    || /^AUDIT-CARRYFORWARD-\d+\.md$/i.test(path)
    || path === ".github/actions/ci-section-checkpoint/action.yml"
    || path === "scripts/ci-change-policy.test.mjs"
    || /^scripts\/(?:ci-(?:section-checkpoint|checkpoint-fingerprints)(?:\.test)?|ci-change-policy)\.mjs$/i.test(path)
    || /^scripts\/run-checkpointed-playwright-[^/]+\.mjs$/i.test(path)
    || /^experiments\/guarded-content-entry-prototype\//.test(path)
    || /^scripts\/(?:build-guarded-content-entry-(?:baseline|experiment)|build-guarded-entry-ablation-matrix|test-guarded-content-entry-(?:baseline|build|lifecycle-integration|migration|prototype))\.js$/i.test(path)
    || /^(?:docs\/|README(?:\.|$)|LICENSE(?:\.|$)|CHANGELOG(?:\.|$)|CONTRIBUTING(?:\.|$)|\.github\/(?:workflows\/|ISSUE_TEMPLATE\/|PULL_REQUEST_TEMPLATE\/)|tests\/selector\/|scripts\/(?:classify-ci-changes|select-browser-specs|select-reference-matrix|ci-routing-registry|ci-change-policy)\.mjs|scripts\/reference-e2e-matrix\.json$|scripts\/test-ci-routing-selector\.js)/i.test(path)
    || /^scripts\/test-(?:cross-feature-contracts|extraction-safety-contracts|module-loading-contracts|multiverse-reference-helpers|omnibox-boolean-operators|omnibox-gibberish-filter|omnibox-search-normalization|reference-core-characterization|selection-marker-stripping|selection-text-normalization|single-word-selection-normalization|study-session-export|study-session-normalization)\.js$/i.test(path)
    || path === "scripts/package-release.sh"
    || path === "regression-suite/Verify-BLB-Zip.ps1"
    || path === "scripts/validate-build.js"
    || path === "scripts/run-validation-tests.js"
    || path === "scripts/test-suite-inventory.mjs"
    || path === "scripts/ci-workflow-efficiency-contracts.sh"
    || path === "scripts/test-file-inventory-helpers.mjs"
    || path === "scripts/test-file-inventory-helpers.test.mjs"
    || path === "scripts/validation-test-manifest.json"
    || path === "scripts/test-suite-inventory.json"
    || path === "scripts/test-suite-inventory.mjs"
    || path === "scripts/test-file-inventory-helpers.mjs"
    || path === "scripts/test-file-inventory-helpers.test.mjs"
    || path === "regression-suite/Run-BLB-Regression.ps1"
    || path === "regression-suite/README.md"
    || /^regression-suite\/tests\//.test(path)
    || path === "scripts/test-popup-cross-browser-rendering.js"
    || path === "tests/browser/extension-test-helpers.js"
    || /^tests\/browser\/[^/]+\.spec\.js$/i.test(path)
    || /^(?:scripts\/(?:verify-store-assets|verify-store-branding|verify-store-package|verify-store-submission-assets)\.py|tests\/test_verify_store_(?:package|submission_assets)\.py)$/i.test(path)
    || /^(store-assets\/|assets\/store\/|extension\/(icons|store-assets)\/)/i.test(path);
}

export function requiresPackageValidation(path) {
  // Extension assets are non-runtime for browser E2E, but still need package
  // validation so missing or malformed packaged resources are caught.
  return path.startsWith("extension/icons/")
    || path.startsWith("extension/store-assets/")
    || path.startsWith("tests/selector/")
    || path.startsWith("regression-suite/")
    || path === "scripts/select-browser-specs.mjs"
    || path === "scripts/select-reference-matrix.mjs"
    || path === "scripts/ci-routing-registry.mjs"
    || path === "scripts/ci-change-policy.mjs"
    || path === "scripts/run-validation-tests.js"
    || path === "scripts/validation-test-manifest.json"
    || path === "scripts/reference-e2e-matrix.json"
    || path === "scripts/test-ci-routing-selector.js"
    || /^scripts\/test-(?:cross-feature-contracts|extraction-safety-contracts|module-loading-contracts|multiverse-reference-helpers|omnibox-boolean-operators|omnibox-gibberish-filter|omnibox-search-normalization|reference-core-characterization|selection-marker-stripping|selection-text-normalization|single-word-selection-normalization|study-session-export|study-session-normalization)\.js$/i.test(path)
    || path === "scripts/test-popup-cross-browser-rendering.js"
    || path === "tests/browser/extension-test-helpers.js"
    || path === "scripts/package-release.sh"
    || path === "scripts/validate-build.js"
    || path === "package.json"
    || path === "package-lock.json"
    || path === "extension/manifest.json"
    || path === "playwright.config.js"
    || path === "playwright.config.ts";
}

export function requiresPackageRegression(path) {
  return (path.startsWith("extension/")
      && !path.startsWith("extension/icons/")
      && !path.startsWith("extension/store-assets/"))
    || path.startsWith("regression-suite/")
    || path === "package.json"
    || path === "package-lock.json";
}
