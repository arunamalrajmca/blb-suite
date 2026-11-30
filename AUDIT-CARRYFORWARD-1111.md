# Dynamic-site provenance and executable-source census — PR #1111

## Scope

Continue the cumulative audit from merged PR #1110 on current `main`. Keep this as one connected audit-only PR covering dynamic-site provenance, unresolved process/loader investigations, and executable-source census reconciliation.

## Carry-forward status

- [x] Start from current `main` after merged PR #1110; do not copy or replay its completed URL provenance, Node process classification, native-tool classification, deterministic unresolved-site reporting, or manifest-derived validation-runner resolver.
- [x] Preserve the conservative audit contract: unresolved means not statically proven; it does not mean unreachable or unused.
- [ ] Re-run the full cross-module and executable-source inventories on this PR's current head before publishing any new counts. The previous 15-site snapshot predates the manifest-derived validation-runner resolver and is therefore not a current count.
- [ ] Reconcile the carried-forward 55 process-launch observations against the fresh inventory. Keep observations distinct from unique unresolved local-JavaScript roots; record resolved-local, external-native, external-package, syntax-only, generated-fixture, and unresolved outcomes with evidence.

## Remaining dynamic-site investigations

- [ ] Resolve `scripts/test-ci-routing-selector.js` wrapper callsite provenance only where the local Node invocation's argument tuple and target are statically tied to the exact callsite; preserve literal `git` command classifications and negative cases.
- [ ] Resolve `scripts/verify-ast-audit-concurrency-equivalence.mjs` directory-inventory provenance only when the enumerated targets are proven to belong to the analyzer's exact scanned file set.
- [ ] Investigate the selector-test Node launches whose cwd points to generated temporary fixture workspaces. Trace target paths from fixture writes through the relevant callsites; retain unresolved entries when any link is dynamic or ambiguous.
- [ ] Reconcile all remaining child-process observations, including aliases, wrapper factories, argument mutation, cwd overrides, and process API distinctions. Do not reinterpret `fork` arguments as Node CLI arguments.
- [ ] Extend cross-module provenance for extension/index resolution, aliases, query/hash suffixes, cyclic imports, namespace exports, and ambiguous/conflicting bindings. Keep ambiguous exports unresolved.
- [ ] Continue runtime URL/API provenance for import maps/module maps, environment-selected targets, workers, worklets, service workers, Blob/data URLs, script insertion, and generated source. Resolve only when both source and base/target ownership are statically established.
- [ ] Reconcile dynamic import, worker, Blob/data-URL, script-loader, process-launch, and generated-source inventories without double-counting the same execution root or suppressing uncertainty boundaries.

## Executable-source census

- [ ] Recompute extension executable-source roots and packaged-data classifications after provenance changes.
- [ ] Reconcile unaccounted-for files and runtime-generated sources against the dynamic-site inventory; retain an explicit ownership-review category where evidence is incomplete.
- [ ] Verify that every newly proven root has a corresponding source-census entry and that no unresolved target is silently promoted to a root.
- [ ] Add focused positive and negative regression tests for each bounded provenance rule, including shadowing, reassignment, mutation, ambiguous exports, missing files, and generated fixtures as applicable.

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
