# Dynamic import census follow-through

## Post-#1108 continuation (new PR stage)

- [x] Start from the merged #1108 result on current `main`; preserve the prior 55-site unresolved baseline.
- [x] Extend export provenance from direct named exports to named re-export barrels and `export *` chains.
- [x] Use a bounded fixed-point pass across local module graphs so export cycles can converge without unbounded traversal.
- [x] Keep conflicting export names unresolved rather than choosing one candidate.
- [x] Prior validation snapshot `d07ca9c5a78c3dfb675ff802cda030887f0735ef` passed the named re-export and barrel/cycle/ambiguity fixtures plus the selected repository AST audit (this does not validate subsequent commits).
- [ ] Recompute the reachable-module uncertainty inventory and reconcile all 55 carried-forward sites with newly proven roots.


Continues the executable-source audit after merged PR #1107. This stage improves bounded static provenance for dynamic ES module import specifiers while preserving uncertainty whenever the target cannot be proven.

## Current stage

- [x] Carry forward from PR #1107 on latest `main` (merge commit `7a7b09fc9ac9089f767f8482339705ba3f7e27fa`).
- [x] Identify the remaining expression-level gap: dynamic imports accepted literals and immutable identifier aliases, but not safely composed constant expressions.
- [x] Resolve string concatenation when both operands are statically known strings.
- [x] Resolve template literals when every interpolation is statically known.
- [x] Resolve conditional expressions only when both result branches are the same statically known string.
- [x] Bound recursive expression evaluation to prevent unbounded AST recursion.
- [x] Preserve uncertainty for dynamic conditionals and unsupported expression forms.
- [x] Add focused regression coverage for string concatenation, template interpolation, identical conditional branches, divergent conditional branches, and retained uncertainty for reassigned/shadowed aliases.
- [x] Run the focused executable-source AST suite on final head `a35ecccfb4d711170b0f296f181ea4941fdd30ff`: 59 passed, 0 failed.
- [x] Complete the selected References & Double-click browser batch on the final head. The generic verse-context gate initially failed, then its isolated rerun passed; the complete workflow concluded successfully. Group A feature batch passed. Selector-skipped jobs remain recorded as skipped, not passed.
- [x] Required PR validation on the final head: HARD-GATE, repository AST audits, package validation, latest-main ancestry, and Full Browser Concurrency Equivalence passed.
- [x] Add explicit focused cases for unknown template interpolation and recursion-depth overflow; both remain conservatively unresolved rather than becoming roots.
- [x] Verify the expanded executable-source AST suite on the current implementation: 59 passed, 0 failed; repository AST audits passed.
- [x] Verify current-head HARD-GATE (including package validation, feature/selection/resolver regressions), latest-main ancestry, and Full Browser Concurrency Equivalence.
- [x] Complete References & Double-click: all 29 non-generic jobs passed; the generic verse-context gate's initial failure was isolated and rerun successfully. The rerun passed both verse-context tests; the overall workflow concluded successfully.
- [ ] Review the full uncertainty inventory and reconcile every newly proven root against the executable-source census.

## Verified PR #1109 validation (head `d07ca9c5a78c3dfb675ff802cda030887f0735ef`)

- [x] Repository AST audits: completed successfully; named re-export and export-star/cycle/ambiguity executable-source regression tests passed; relevant parser reports show zero parse errors.
- [x] HARD-GATE: all 7 jobs completed successfully, including package validation and selected feature/resolver/selection regression jobs.
- [x] References & Double-click: all 30 jobs completed successfully.
- [x] Full Browser Concurrency Equivalence: completed successfully.
- [x] Latest-main ancestry: completed successfully.
- [x] Keep selector-skipped workflow jobs explicitly classified as skipped, not passed; no full manual AST run was selected by the selector.

## Current-head follow-up (2026-11-30)

- [x] Fix the object-property fixture's escaped newline so the generated JavaScript contains separate valid statements (commit `609796245314586ac5999f0d941d3faa4e9f92e4`).
- [x] Prevent namespace re-export descriptors (`export * as ns`) from being flattened into named string exports; retain uncertainty for namespace-object members (commit `c9ffb4c3c9639ce983fceec9bf0f51cfec27e654`).
- [x] Add a regression asserting a namespace-only member does not become a dynamic-import root (commit `3ed61fa3468c2a7bfe77901fff5d3f3f243da7a6`).
- [x] Reject direct object-property proofs when spread, accessors/methods, or unresolved computed keys may override the requested property; add a negative regression for spread and dynamic-key overrides (commits `a97541b9eda321609374862762c0b1ca5e50a5c6` and `0c7278be7f530bce7aa0f555c75a25c1740d70f9`).
- [ ] Re-run tests and required CI on final head `0c7278be7f530bce7aa0f555c75a25c1740d70f9`. The GitHub workflow/status lookup currently returns no runs or statuses for newer commits; earlier passing checks were attached to an older validation snapshot and must not be counted as current-head passes.

## Unresolved dynamic-site carry-forward baseline

- **55 unresolved dynamic sites** remain recorded in reachable modules from the preceding cross-module census. This is a count of unresolved call/import sites, not a count of files or proof of unused code.
- Carry all 55 forward into the next audit stage. Recompute and reconcile the inventory after each new provenance improvement; do not drop, deduplicate, or mark a site resolved without evidence.
- Preserve unresolved sites as uncertainty boundaries, including the related worker/blob/data-URL/script-loader and cross-module cases. No dead-code conclusion is permitted from this count.

## Carried-forward investigations

- [x] Direct cross-module provenance for imported/exported string constants and bounded named/`export *` re-export chains; verify cycles and conflicting exports in focused tests. Preserve unresolved module identities and ambiguous exports.
- [ ] Extend cross-module provenance to additional module-resolution cases (extension/index resolution, query/hash suffixes, aliases, and import cycles with ambiguous bindings).
- [x] Add bounded direct object-literal property provenance for static and computed literal keys, including parenthesized receivers; add focused regression coverage.
- [x] Correct the generated-source fixture newline and avoid flattening `export * as namespace` into named exports; add a negative regression fixture.
- [ ] Run the focused executable-source audit suite and repository AST audits against final head `3ed61fa3468c2a7bfe77901fff5d3f3f243da7a6`; current-head validation is not yet evidenced.
- [ ] Dynamic import targets derived from supported URL APIs beyond the currently proven `new URL(..., import.meta.url/runtime.getURL)` paths.
- [ ] Runtime-generated module maps, import maps, and environment-selected module targets: classify evidence without promoting unresolved targets to roots.
- [ ] Reconcile dynamic-import uncertainty with worker, blob/data URL, script-loader, and cross-module census reports without double-counting or claiming dead code.

## Manifest-derived validation runner provenance (2026-11-30)

- Added a bounded resolver for the exact `scripts/run-validation-tests.js` pattern: a const test path built from `__dirname` and the loop variable's `test.script`, where the loop iterates a const JSON.parse(fs.readFileSync(path.join(__dirname, 'validation-test-manifest.json')))` manifest.
- The analyzer parses the actual manifest, requires unique literal script names, requires every target to exist in the analyzed repository file set and remain inside the repository, and emits one resolved local launch edge per manifest entry.
- The rule is restricted to the exact runner path and validated AST shape. It does not infer targets from arbitrary JSON manifests, dynamic manifest paths, duplicate entries, missing targets, or unproven sources.
- Added positive fixture coverage for multiple entries (including a nested ESM script) and a negative fixture where the manifest source comes from an environment variable; the latter must remain unresolved.
- Targeted tests and current-head CI are pending; do not update the dynamic-site inventory until those tests pass and the analyzer output is rerun on the full repository.

## CI browser-suite routing correction (2026-11-30)

- Root cause: the root-level `AUDIT-CARRYFORWARD-1107.md` checklist was not included in the non-runtime documentation path policy. The selector conservatively treated it as an unknown runtime path, which set `full_browser_suite=true` and launched the complete References & Double-click matrix plus unrelated feature groups.
- Fix: classify only the explicit root filename pattern `AUDIT-CARRYFORWARD-<number>.md` as non-runtime; do not exempt arbitrary root Markdown files. The AST audit concurrency verifier is also explicitly classified as audit tooling.
- Regression coverage: the CI policy unit test now covers the exact current AST audit source/test paths, concurrency verifier, and carry-forward checklist. The CI routing selector fixture combines those exact paths and asserts that browser suite groups, feature specs, and reference matrix are not selected.
- Latest References & Double-click run `46368207611` on `bc43ee7`: change detection and selection validation passed; the reference matrix, generic verse-context gate, feature specs, Group A, Group B, toggle/permission, study-session, and focused behavior browser jobs were all skipped; the selected-feature-groups validation job passed. This is the intended audit-only routing result, not a browser E2E pass.

## Guardrails

- Audit tooling and tests only; no production extension behavior changes.
- No version bump or release.
- No automatic dead-code deletion or unsupported unused-code claims.
- Treat all unresolved dynamic targets as uncertainty, never as proof of unused code.
- Keep the PR draft and unmerged until final-head tests and required CI are verified.


## Post-#1109 continuation (next cumulative PR stage)

- [x] Start from merged #1109 on latest main (7153771e3bda00d5c74fdff839abcd5c60d79754); retain the **55 unresolved dynamic-site** carry-forward count.
- [x] Extend dynamic-import provenance to direct new URL(staticRequest, import.meta.url) and .href forms, including statically proven string aliases.
- [x] Extend the same bounded URL provenance to chrome.runtime.getURL('') / browser.runtime.getURL('') base URLs; reject shadowed runtime roots and keep unknown bases uncertain.
- [x] Require unshadowed global URL, a static relative/extension-root request, and exact import.meta.url base; preserve uncertainty for shadowed URL or unknown bases.
- [x] Add module resolution regressions for query/hash suffixes and extensionless directory index.js.
- [x] Add positive/negative URL-base tests for import.meta.url, runtime.getURL, statically aliased request strings, and shadowed URL/runtime roots.
- [x] Sort reachable unresolved loader/process sites deterministically and emit each as a JSON-line inventory record; add a regression that verifies the report output matches the analyzer's unresolved-site result.
- [x] Inventory snapshot from the #1110 pre-classification head: 55 reachable unresolved sites, all child-process launches across 28 files (21 git, 7 xdotool, 1 tar, 12 node, and 14 command-expression-unknown). The 55 are process-launch observations, not 55 dynamic imports.
- [x] Classify known native tool commands git/git.exe, tar, and xdotool as external-command rather than unresolved local-JavaScript roots; keep unknown commands and unresolved Node script targets conservative. Add positive/negative regression coverage.
- [x] Trace unshadowed process.execPath and literal node/nodejs invocations through immutable path-module aliases to local script targets; classify Node --check as syntax-only and node_modules CLI targets as external. Add positive/negative tests.
- [x] Fix the current-head regression where `fork(process.execPath, argv)` was incorrectly interpreted as a Node executable invocation; retain fork's module-path semantics.
- [x] Reject mutable argv arrays (element writes and mutator methods) before resolving a static Node script target.
- [x] Reject `cwd` objects with spreads or duplicate `cwd` properties that can override the statically observed working directory.
- [x] Resolve bare relative URL requests such as `new URL('worker.js', import.meta.url)` and check URL constructor shadowing at the call's lexical scope rather than file-wide.
- [x] Add regressions for the fork/process.execPath distinction, mutable argv, overridable cwd, bare relative URL requests, and unrelated lexical URL shadowing.
- [x] Re-run current-head AST audits and recompute the reachable process-site inventory on head 845d1de; selected AST audit groups passed, including cross-module tests 138/138.
- [x] Run focused executable-source AST tests and selected repository AST audits on the validated head; package validation and feature/selection/resolver regression groups passed.
- [x] Reconcile the previous 55 process-launch observations: known native tools and statically proven Node/package/browser launches are classified separately; the current reachable unresolved inventory is 15 sites (12 literal Node launches in selector tests using generated temporary fixture workspaces, plus 3 unresolved helper launches below). No definite-unreachable candidates; 22 candidates remain suppressed by dynamic uncertainty.
- [x] Historical inventory at code head `845d1de`: 149 modules, 228 cross-module links, 402 dynamic loader/process sites, 79 resolved dynamic execution edges, 15 unresolved reachable dynamic sites, 0 definite-unreachable candidates. Superseded by the later validated inventory recorded below.
- [x] Resolve bounded manifest-derived execution edges for `scripts/run-validation-tests.js:19`. The analyzer verifies the exact manifest-loading AST shape, unique literal script values, repository containment, and scanned-file existence; positive and dynamic-manifest negative regressions pass.
- [x] Resolve `scripts/test-ci-routing-selector.js:15` through its `run(args)` wrapper callsites. The static selector script argument resolves to `scripts/select-browser-specs.mjs`; literal `git` wrapper invocations remain external commands; dynamic command arrays remain unresolved in a negative regression.
- [x] Resolve `scripts/verify-ast-audit-concurrency-equivalence.mjs:108` from its exact AST audit directory inventory. The resolver binds the `run` and `executeTask` functions, matches the literal filename filters, and emits edges only to scanned files; dynamic directory inventory remains unresolved in a negative regression.
- [x] Complete References & Double-click run `46365229189`: 30/30 jobs passed, no failures or unfinished jobs.
- [x] Resolve all 12 selector-test Node launches in temporary fixture repositories. Each target is tied to the exact selector/classifier source imported from the repository and the corresponding fixture copy operation; environment-derived or otherwise dynamic copied source remains unresolved.
- [ ] Continue cross-module import/export resolution through extension/index variants, aliases, query/hash requests, and ambiguous cycles; retain conflicts/uncertain bindings.
- [ ] Continue runtime URL/API provenance (extension runtime.getURL, URL aliases, import maps/module maps, environment-selected targets) only where static ownership/base is proven.
- [ ] Reconcile dynamic-import sites with worker, blob/data-URL, script-loader and generated-source census without suppressing unresolved roots or treating them as dead code.
- [ ] Finish current-head References & Double-click workflow; report its remaining running jobs accurately. Full Browser Concurrency Equivalence run passed its focused race and checkpoint-validator jobs, while the deeper serial/parallel stages were selector-skipped (not a full equivalence pass).

## Post-#1110 merge carry-forward (new draft PR stage, 2026-11-30)

- PR #1110 was merged by the repository owner at merge commit `8845a2eba8238bc99da2030017c96e1425f4ceb7`. The following work was committed after its merged head and is being carried forward on a new branch based on that merge commit.
- [x] Resolve the 12 selector-test fixture launches with bounded copy provenance. The six selector tests copy `scripts/select-browser-specs.mjs` and/or `scripts/classify-ci-changes.mjs` into temporary roots; the analyzer only resolves a target when the test imports the exact repository source and the corresponding copy operation is present.
- [x] Resolve the validation manifest runner, CI routing `run(args)` wrapper, and AST concurrency verifier directory inventory with positive and conservative-negative regressions.
- [x] Add multiline GitHub Actions `node --test` entrypoint discovery. Direct script paths listed across shell line continuations become explicit workflow roots; dynamic `$TEST_PATH` / glob-like arguments remain unresolved workflow entrypoints rather than being silently ignored.
- [x] Add regressions for multiline workflow test commands and dynamic workflow test arguments.
- [x] Expose candidate-only module names in the cross-module audit report rather than reporting only a count.
- [x] Last completed full AST audit on merged head `b6b3fdef`: 443 dynamic loader/process sites, 127 resolved dynamic execution edges, 0 unresolved reachable dynamic sites. Two candidate-only files were identified as direct `node --test` workflow entrypoints: `scripts/ci-checkpoint-fingerprints.test.mjs` and `scripts/run-checkpointed-playwright-audit.test.mjs`.
- [ ] Re-run full AST audits on the new PR head to verify multiline workflow-root discovery removes those two candidates and that no new unresolved entrypoints are introduced.
- [ ] Reconcile the complete root/reachability inventory after workflow test discovery; candidate-only classifications remain observational and are not proof of dead code.
- [ ] Continue runtime URL/API provenance, import maps/module maps, environment-selected targets, workers, Blob/data URLs, script loaders, and generated-source census reconciliation.
- [ ] Continue cross-module import/export resolution through extension/index variants, aliases, query/hash requests, and ambiguous cycles.

## New-stage guardrails

- Audit tooling and tests only; no production extension behavior changes.
- No version bump or release.
- Do not merge this new PR; keep it draft until the remaining cumulative audit work and current-head validation are complete.
- Treat dynamic workflow arguments and unknown fixture-copy provenance as uncertainty, not as proof of unused code.


### Guardrails for this stage

- Audit tooling and tests only unless a separately verified production defect requires a fix.
- No version bump or release.
- No automatic dead-code deletion or unsupported unused-code claims.
- Keep unresolved dynamic sites explicit and preserve the carried-forward count until inventory reconciliation proves a change.
- Keep this cumulative PR draft and unmerged while investigations and final-head validation remain.
