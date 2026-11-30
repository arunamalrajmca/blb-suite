# Dynamic-site provenance and executable-source census — PR #1111

## Scope

Continue the cumulative audit from merged PR #1110 on current `main`. Keep this as one connected audit-only PR covering dynamic-site provenance, unresolved process/loader investigations, and executable-source census reconciliation.

## Current verified baseline

- [x] Start from current `main` after merged PR #1110; do not replay its completed URL provenance, Node process classification, native-tool classification, deterministic unresolved-site reporting, or manifest-derived validation-runner resolver.
- [x] Confirm bounded resolver implementations and regression tests are already present for the CI-routing wrapper, AST concurrency directory inventory, validation-test manifest, and selector-fixture source-copy patterns.
- [x] Current cross-module audit snapshot from PR #1110 validation head `2ce248d53a7860729d5f6bf57bbcb20da8af77f2`: **12 unresolved dynamic sites**, all literal `node` child-process launches in six selector test files. The previous 15-site snapshot is superseded.
- [x] The earlier 55 process-launch observations have been substantially reconciled: known native tools and statically proven Node/package/browser launches are classified separately; the current unresolved subset is 12 generated-fixture launches. Do not equate the historical observation count with unique unresolved local-JS roots.
- [x] Wrapper/inventory resolver regressions passed in that run: AST concurrency verifier directory inventory (subtest 138), CI-routing wrapper positive and dynamic-negative cases (subtests 140–141), and validation-manifest positive and dynamic-negative cases (subtests 142–143).
- [ ] Re-run cross-module and executable-source inventories on this PR's current head before publishing final counts; the 12-site snapshot is a verified baseline from the merged #1110 validation run, not a final #1111 result.

## Remaining dynamic-site investigations

- [ ] Investigate the 12 unresolved `execFileSync('node', ...)` launches in generated temporary selector fixtures. Current locations:
  - `tests/selector/browser-selector-decisions.test.mjs`: lines 148, 753, 781, 913
  - `tests/selector/contract-test-script-routing.test.mjs`: lines 50–51
  - `tests/selector/deterministic-suite-routing.test.mjs`: lines 46–47
  - `tests/selector/feature-fixture-routing.test.mjs`: line 42
  - `tests/selector/store-only-routing.test.mjs`: line 38
  - `tests/selector/version-only-routing.test.mjs`: lines 44–45
- [ ] Trace each target from fixture creation/source writes through the exact callsite and cwd binding. Extend the bounded resolver only when the target and fixture copy are statically demonstrated; preserve any ambiguous cases as unresolved.
- [ ] Reconcile remaining child-process observations, including aliases, wrapper factories, argument mutation, cwd overrides, and process API distinctions. Do not reinterpret `fork` arguments as Node CLI arguments.
- [ ] Extend cross-module provenance for remaining extension/index resolution, aliases, query/hash requests, cyclic imports, namespace exports, and ambiguous/conflicting bindings. Keep ambiguous exports unresolved.
- [ ] Continue runtime URL/API provenance for import maps/module maps, environment-selected targets, workers, worklets, service workers, Blob/data URLs, script insertion, and generated source. Resolve only when source and base/target ownership are statically established.
- [ ] Reconcile dynamic import, worker, Blob/data-URL, script-loader, process-launch, and generated-source inventories without double-counting the same execution root or suppressing uncertainty boundaries.

## Executable-source census

- [ ] Recompute extension executable-source roots and packaged-data classifications on this PR's final head.
- [ ] Reconcile unaccounted-for files and runtime-generated sources against the dynamic-site inventory; retain explicit ownership-review categories where evidence is incomplete.
- [ ] Verify every newly proven root has a corresponding source-census entry and no unresolved target is silently promoted to a root.
- [ ] Add focused positive and negative regression tests for each new bounded provenance rule, including shadowing, reassignment, mutation, ambiguous exports, missing files, and generated fixtures as applicable.

## Validation

- [ ] Run focused tests for every changed analyzer and its regression suite.
- [ ] Run selected repository AST audits and executable-source census on the final PR head.
- [ ] Run HARD-GATE and required package validation; verify latest-main ancestry.
- [ ] Confirm CI routing runs only relevant audit validation for this audit-only change; report skipped jobs as skipped, not passed.
- [ ] Recompute and record final inventory counts, unresolved-site records, and evidence-based reconciliation on the final head.

## Guardrails

- Audit tooling, tests, and this checklist only; no production extension changes unless a separately verified production defect is demonstrated.
- No version bump, release, or merge without explicit instruction.
- Keep this PR draft and unmerged while investigations and final-head validation remain.
- No dead-code deletion or unsupported unused-code claims.
- Preserve unresolved dynamic sites and uncertainty; a zero definite-unreachable count is not proof that all executable code has been found.
