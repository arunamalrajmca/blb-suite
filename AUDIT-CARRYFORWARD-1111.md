# Cumulative dynamic-site provenance and executable-source census — consolidated PR #1112

## Scope

This checklist consolidates the carry-forward work previously tracked separately in PRs #1111 and #1112. Continue from merged PR #1110 on current `main`; do not duplicate or replay completed work.

## Verified carry-forward

- [x] Incorporate the 12 selector-test fixture launch investigation and regression from former PR #1111 into this PR.
- [x] Incorporate the workflow `node --test` multiline entrypoint discovery and negative dynamic-argument regression from former PR #1112.
- [x] Keep the validation-manifest runner, CI-routing wrapper, AST concurrency directory inventory, and selector-fixture source-copy resolvers bounded by exact source/callsite evidence.
- [x] Preserve uncertainty for dynamic `$TEST_PATH`, glob-like arguments, unproven fixture copies, ambiguous exports, and generated source whose owner cannot be established.
- [ ] Re-run all selected AST audits on this consolidated PR head and recompute final counts; snapshots from merged #1110 are historical baselines, not final counts.

## Dynamic-site and process provenance

- [x] Trace the 12 former unresolved selector fixture launches through imported repository sources and the matching fixture-copy operations; regression assertions now check all 12 callsites and exact targets.
- [x] Correct the expected target at `tests/selector/browser-selector-decisions.test.mjs:781` to `scripts/classify-ci-changes.mjs`, matching the actual fixture invocation.
- [x] Keep unrelated unowned files as candidates even when conservative uncertainty prevents a candidate-only classification.
- [ ] Reconcile remaining child-process observations, aliases, wrapper factories, argument mutation, cwd overrides, and process API distinctions. Do not reinterpret `fork` arguments as Node CLI arguments.
- [ ] Continue cross-module import/export resolution through extension/index variants, aliases, query/hash requests, cyclic imports, namespace exports, and ambiguous/conflicting bindings; retain uncertainty where proof is incomplete.
- [ ] Continue runtime URL/API provenance for import maps/module maps, environment-selected targets, workers, worklets, service workers, Blob/data URLs, script insertion, and generated source.
- [ ] Reconcile dynamic import, worker, Blob/data-URL, script-loader, process-launch, workflow-entrypoint, and generated-source inventories without double-counting execution roots or suppressing uncertainty boundaries.

## Workflow entrypoint and executable-source census

- [x] Discover direct GitHub Actions `node --test` paths across YAML block-scalar line continuations.
- [x] Retain unresolved workflow-entrypoint records for dynamic environment-selected or glob-like arguments instead of silently dropping them.
- [x] Report candidate-only module names, with conservative uncertainty labels where unresolved dynamic loaders or workflow entrypoints may reach them.
- [ ] Recompute the owner-aware Node module inventory and executable-source roots on this PR's final head.
- [ ] Reconcile candidate-only and unaccounted-for files against workflow roots, package scripts, dynamic loader edges, and runtime-generated source evidence.
- [ ] Verify every newly proven root is represented in the executable-source census and no unresolved target is silently promoted to a root.
- [ ] Keep census classifications observational; candidate-only is not proof of unused code.

## Validation and failure repair

- [x] Inspect failed HARD-GATE logs from both former PRs.
- [x] Repair owner-audit wording regression while retaining the original dynamic-loader uncertainty phrase and adding workflow-entrypoint uncertainty.
- [x] Repair the cross-module candidate-status test so it checks that the unowned file remains unreachable without requiring an unjustified `candidate-only` label when uncertainty exists.
- [x] Correct the selector-fixture regression's target expectation at line 781.
- [ ] Run focused tests for cross-module and owner-aware analyzers.
- [ ] Run all selected repository AST audits and executable-source census on the consolidated final head.
- [ ] Run HARD-GATE and required package validation; verify latest-main ancestry.
- [ ] Confirm audit-only CI routing skips unrelated browser E2E; report skipped jobs as skipped, not passed.
- [ ] Record exact final inventory totals, unresolved dynamic-site records, and evidence-based reconciliation on the final head.

## Guardrails

- Audit tooling, tests, and checklists only; no production extension changes unless a separately verified defect requires them.
- No version bump, release, or merge without explicit instruction.
- Keep this consolidated PR draft and unmerged while investigations and final-head validation remain.
- No dead-code deletion or unsupported unused-code claims.
- Preserve unresolved dynamic sites and uncertainty; zero definite-unreachable candidates does not prove every executable path has been discovered.
