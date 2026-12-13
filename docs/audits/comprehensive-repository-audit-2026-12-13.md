# Comprehensive repository audit — 2026-12-13

## Baseline

- Repository: `arunamalrajmca/blb-suite`
- Product: KJV Scripture Tools
- Starting `main`: `b0a9da8ef9c5b174142527b0665709002bf6b2f9`
- Starting state: no open pull requests.
- Post-merge HARD-GATE run 49133962775: passed.
- Post-merge References & Double-click run 49133962748: passed.
- This document is an audit record and checklist. It does not claim the full audit is complete.

## Audit goals

Establish current repository-wide correctness and release readiness without assuming that passing selected CI gates means every suite or platform has been exercised.

### 1. Production implementation

- [ ] Review MV3 manifest, service-worker startup, imports, and initialization ordering.
- [ ] Review message routing, sender/document validation, callback ownership, and error handling.
- [ ] Review tab creation/reuse, pending navigation, activation intent, replacement/removal/update lifecycle, and restart recovery.
- [ ] Review dynamic content-script registration, optional-host permissions, toggle reconciliation, and cleanup.
- [ ] Review selection/reference extraction, KJV corpus search, MultiVerse, Strong's, redirects, clipboard, Omnibox, Study Sessions, popup/options, and PDF/local-file paths.
- [ ] Review DOM observers, event listeners, timers, and reinjection lifecycle for bounded work and cleanup.
- [ ] Record confirmed defects separately from uncertain/static-analysis boundaries.

### 2. Test and CI completeness

- [ ] Run the repository test inventory checker and verify every discovered suite has an owner and is actually invoked.
- [ ] Run every AST audit test and analysis, plus serial/parallel equivalence.
- [ ] Run build validation, selector contracts, standalone JavaScript tests, Python tests, and KJV corpus integrity.
- [ ] Run package, resolver, selection, and feature regression groups.
- [ ] Run every Playwright browser test through the complete checkpointed eight-shard audit; account for delegated native/performance cases separately.
- [ ] Report every passed, failed, skipped, delegated, or unverified group distinctly.
- [ ] Inspect failures and artifacts; do not treat a workflow-level green status as proof that selector-skipped tests ran.

### 3. Performance and resource use

- [ ] Review current retained-memory and startup CPU baselines and their measurement limitations.
- [ ] Check lazy KJV corpus loading, service-worker and renderer memory, content-script startup, repeated DOM work, and listener/observer costs.
- [ ] Do not retain a production optimization without matched, reproducible before/after evidence and behavior qualification.

### 4. Browser/platform compatibility

- [ ] Reconcile native Chromium tests and delegated X11 tests with the complete test inventory.
- [ ] Keep Playwright Chromium evidence separate from manual Google Chrome Stable and Brave evidence.
- [ ] Confirm whether any browser-specific release contract remains unverified; do not infer Firefox/WebKit support.

### 5. Packaging and release readiness

- [ ] Verify manifest/package version consistency, packaged resources, ZIP integrity, store assets, and end-user tutorial.
- [ ] Review permission scope and optional-host permission behavior.
- [ ] Do not bump versions, create a release, or publish during this audit.

## Initial evidence reviewed

- `main` was clean of open PRs at the start of this audit.
- The post-merge HARD-GATE and References & Double-click workflows for `b0a9da8ef9c5b174142527b0665709002bf6b2f9` both completed successfully.
- The repository contains 296 tracked blob paths in the Git tree; the test inventory spans Playwright browser specs, AST audit suites, standalone JavaScript tests, Python tests, deterministic regression groups, corpus integrity, and delegated native/performance cases.
- `.github/workflows/manual-full-test-audit.yml` is the intended exhaustive runner. It checks inventory ownership, AST analyses and serial/parallel equivalence, build and selector contracts, standalone and Python tests, corpus integrity, regression groups, then bypasses normal test selection and executes the complete Playwright inventory in eight checkpointed shards.
- That workflow is deliberately gated by the `ci-full-test-audit` label on a PR after prerequisite checks pass. The full run has not yet been executed for this audit.
- The current performance audit explicitly prohibits conditional content-script loading based on file names alone; feature dependency boundaries and retained-memory measurements are required before such an optimization.
- The native compatibility audit records user-reported Chrome Stable and Brave checks for specific PDF, context-menu, permission, prerender, and Alt+B workflows. Those remain separate from Playwright Chromium evidence.

## Guardrails

- Audit first; change production code only for a demonstrated defect.
- Prefer one consolidated PR for connected audit tooling, tests, documentation, or fixes.
- Use the latest `main` as the base for every new work branch.
- Do not delete code based on uncertain reachability or candidate-only classifications.
- No merge, release, or version bump without the repository owner's explicit authorization.
- A manual native-browser test is required only where the behavior depends on native browser UI or a platform capability that CI does not exercise; explain exactly why when requested.
