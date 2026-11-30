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


## Current consolidated-head audit snapshot — PR #1112 head `97d0da10dadc0930fc7974e37e09dc432b7902a9`

The selected repository AST audit job completed successfully on this exact head. This is a scoped snapshot; do not combine counts from different analyzers as though they describe one shared inventory.

### Cross-module / dynamic loader and process census

- [x] Selected cross-module regression suite passed, including the 12 selector fixture-copy callsites and conservative-negative cases.
- [x] Full selected cross-module analyzer report: **149 modules**, **31 modules with exports**, **228 cross-module links**, **0 unresolved import/export links**.
- [x] Dynamic loader/process report: **443 observed sites**, **127 resolved dynamic execution edges**, **0 unresolved dynamic sites in reachable modules**, **0 definite-unreachable candidates**, and **0 candidates suppressed by dynamic uncertainty** in this analyzer's candidate calculation.
- [x] Owner-aware module report: **149 JavaScript modules analyzed**, **21 unreachable module candidates**, and **0 owner-attributed property/method candidates**. Candidate status is observational only.
- [x] Selected repository AST audits passed on this head: symbol, repository, owner-aware, cross-module, runtime-flow, unified dynamic-runtime, computed-property, and metaprogramming audit groups.
- [x] Latest-main ancestry passed.
- [x] HARD-GATE completed successfully; package validation and regression matrix were selector-skipped, not passed.
- [x] References & Double-click workflow completed successfully, but the unrelated browser E2E sub-items were selector-skipped; this is not a full browser-suite pass.
- [x] Full Browser Concurrency Equivalence workflow completed successfully at the top level; do not infer that selector-skipped deep serial/parallel stages executed.
- [ ] Executable-source coverage audit was **not selected** (`RUN_EXECUTABLE_SOURCE=false`). Its own fingerprint is intentionally scoped to packaged extension inputs, so this audit-only PR did not independently re-run that extension-only census. Do not mark it passed on this head.

### Separate unified-runtime uncertainty inventory

- [x] Unified runtime report retained **22 files** in its unreachable inventory only; these are not deletion candidates.
- [x] The same report conservatively held back those files as `uncertain-dynamic-target`, with uncertainty attributed to **26 affected roots**. This is a different scope from the cross-module process-site summary above; its nonzero uncertainty must not be erased by the cross-module report's zero unresolved reachable process sites.
- [x] Highest uncertainty-source counts in the report include `extension/background.js` (165), `tests/browser/replaced-tab-lifecycle-races.spec.js` (89), and `extension/content.js` (66). The counts include multiple uncertainty kinds and are not unique loader counts.
- [ ] Inspect the 26 affected roots and 22 held-back files by uncertainty kind; determine which cases can be proven with bounded owner/callsite evidence and which must remain uncertain.
- [ ] Continue worker/worklet/service-worker, Blob/data-URL, import-map/module-map, script insertion, and generated-source ownership reconciliation.
- [ ] Reconcile the unified-runtime uncertainty report against the cross-module and owner-aware reports without deduplicating distinct observations or treating candidate-only files as unused.

### Next audit stage

1. Start with the unified-runtime report's 26 affected roots and 22 held-back files, grouping by actual uncertainty kind rather than file count.
2. Trace only bounded static evidence: lexical owner, exact callback/loader identity, argument construction, and source-to-target provenance.
3. Add positive and negative regressions for each newly proven pattern; shadowed globals, reassigned aliases, dynamic arguments, and unknown owners must remain uncertain.
4. Re-run the affected focused audit family, then the selected repository AST audits on the new head. Keep the executable-source extension-only audit separate unless packaged extension inputs change or a deliberate full run is requested.
5. Update the inventory only after the corresponding tests and analyzer report pass on the same head.



### Focused computed-property / callback-owner triage

The unified-runtime report contains **1,391 uncertainty observations** in total across its seven reported kinds. The following counts are observations, not unique source files or unique runtime paths:

| Kind | Observations |
|---|---:|
| unresolved computed property | 602 |
| require | 262 |
| reflective property enumeration | 166 |
| static import | 159 |
| prototype or descriptor mutation | 148 |
| unresolved dynamic execution | 47 |
| unresolved external callback owner | 7 |

The seven unresolved computed-property call/construct sites are now isolated for focused review:

| Source | Expression | Initial audit disposition |
|---|---|---|
| `regression-suite/tests/resolver-tests.mjs:225` | `syntax[next(syntax.length)]` | Keep uncertain: selected index comes from a runtime helper |
| `tests/browser/extension-lifecycle.spec.js:1418` | `globalThis[key]` | Investigate whether the `executeScript` argument list proves the cleanup key at the serialized function boundary |
| `tests/browser/extension-lifecycle.spec.js:1493` | `globalThis[key]` | Same serialized-function argument provenance question; retain uncertainty until proven |
| `tests/browser/popup-master-toggle-regression.spec.js:601` | `pending[index]` | Investigate helper callsites for a unique literal index; otherwise retain dynamic array-index uncertainty |
| `tests/browser/popup-site-toggle-independence.spec.js:625` | `window.__permissionResolvers[name]` | The caller iterates a finite `resolutionOrder` and the map is populated from `['pageButton','doubleClick']`; investigate bounded loop-value propagation |
| `tests/browser/redirect-toggle-isolation.spec.js:160` | `resolvers[index]` | Investigate helper callsites for finite literal indices; otherwise retain uncertainty |
| `tests/browser/source-page-button-redirect-separation.spec.js:104` | `console[level]` | Resolved by the bounded const-literal-loop finite-key rule; both positive and mutable-let negative regressions passed |

The seven unresolved external callback-owner observations are concentrated in two browser tests: four in `tests/browser/scripttagger-global-injection.spec.js` (opaque `queue.then` ownership) and three in `tests/browser/service-worker-lifecycle.spec.js` (opaque `gate.then` ownership). Preserve these as unresolved unless the thenable/queue implementation and every forwarding path establish the callback owner; a method named `then` alone is not proof of native Promise semantics.

The 47 unresolved dynamic-execution observations are a separate boundary inventory (eval/Function/Node VM/module compilation/WebAssembly/string timers). They must not be conflated with unresolved module-loader targets. Generated or evaluated source remains uncertain unless its complete source and execution owner are statically proven.

- [ ] Implement bounded finite-key / finite-index propagation only for immutable arrays, uniquely assigned loop sources, and uniquely resolved helper callsites; add paired negative tests for mutation, unknown callers, reassignment, and shadowing.
- [ ] Investigate serialized `chrome.scripting.executeScript({func,args})` argument provenance without treating inline function bodies as file roots.
- [ ] Reconcile the seven external callback-owner sites; keep opaque thenables unresolved.
- [ ] Keep the 47 dynamic-execution boundaries as their own category and inspect only cases where complete generated source is recoverable.


### Bounded finite-key implementation in progress

- [x] Add a narrowly scoped resolver for computed property keys when the property is a const loop binding iterating a direct literal array containing only string/number literals.
- [x] Keep the existing broader loop-value summary separate; the new computed-key proof does not accept let/var, aliases to mutable arrays, spreads, dynamic array elements, or reassigned loop bindings.
- [x] Add a positive regression for `for (const level of ['warn', 'error']) console[level](...)`.
- [x] Add a negative regression for a mutable `let level` loop binding.
- [x] Validate both regressions and the unified-runtime audit; both passed on the subsequent consolidated head, and the unresolved call/construct list is now six sites.

- [x] First HARD-GATE exposed a test-harness assertion bug: the unified analyzer returns `dynamicSites`, not `sites`. Both new assertions were corrected to inspect the public `dynamicSites` result; the analyzer implementation itself was not changed for this failure.
- [x] Re-run the focused unified-runtime tests and selected AST audits after the test-harness correction; the selected audit job passed on the subsequent consolidated head.

- [x] The rerun exposed a second fixture-only issue: the two generated source strings used a literal backslash-n separator, so the fixture did not contain separate JavaScript statements. Both were corrected to use actual newline separators; the analyzer implementation remains unchanged by this repair.
- [x] Re-run the focused unified-runtime tests and selected AST audits after the fixture newline correction; both finite-key regressions passed.


### Finite-key follow-up — validated on consolidated PR head

- [x] Fix the fixture newline construction and the test's public result-field reference; the earlier failures were test-fixture/assertion issues, not analyzer regressions.
- [x] Both new unified-runtime regressions passed: finite const literal-loop keys resolve, while mutable let loop keys remain unresolved.
- [x] Selected repository AST audit suite passed on PR head `a3bf67dbf3aadbd7208795bc0e6c9ec0520e12e9` (HARD-GATE run `46378308267`); all selected audit groups completed and checkpointed.
- [x] The unified-runtime report's unresolved computed-property observations decreased from **602 to 585**. The unresolved computed-property call/construct inventory decreased from **7 to 6**; `console[level]` is no longer unresolved.
- [x] Updated uncertainty observation total: **1,374** (585 unresolved computed-property, 262 require, 166 reflective enumeration, 159 static import, 148 prototype/descriptor mutation, 47 dynamic-execution boundaries, 7 unresolved external callback owners).
- [ ] Continue with the six remaining computed-property call/construct sites; do not assume that their property values or callback targets are known merely because they are finite in nearby code.



### Next bounded index-provenance stage — global helper callsites

The remaining `pending[index]` and `resolvers[index]` callsites have exact local call evidence: their assigned `window.__resolveStudyStop` and `window.__resolveRedirectPermission` helpers are called with literal indices 0 and 1. This stage adds a generic but tightly bounded rule: accept only one unshadowed `window.<name> = function` assignment, direct call-only references after that assignment, and finite primitive arguments at every observed callsite. Any extra property read/write, duplicate assignment, pre-assignment call, or unknown argument keeps the parameter unresolved.

- [x] Add the bounded helper-parameter value propagation to the unified-runtime analyzer.
- [x] Add positive regression for a uniquely assigned global-window helper called with literal indices 0 and 1.
- [x] Add negative regression proving one unknown caller invalidates the finite argument set.
- [ ] Run focused unified-runtime tests and selected AST audits on the latest PR head.
- [ ] Only after validation, use the rule to reassess the two repository callsites; it must not be used for `page.evaluate` callback parameters or serialized `executeScript` arguments unless separate provenance is proven.


### Global helper index-provenance follow-up — validated

- [x] Positive regression passed for a uniquely assigned global-window helper called with literal indices 0 and 1.
- [x] Negative regression passed: one unknown argument callsite keeps the computed key uncertain.
- [x] Selected repository AST audit passed on code head `6da65e9820ddafcb7857a088a3920024310096b9`; unified-runtime subtests 196 and 197 passed.
- [x] The report's unresolved computed-property observations decreased from **585 to 583**. The computed-property call/construct inventory decreased from **6 to 4**: `pending[index]` and `resolvers[index]` are now finite-key resolved.
- [x] Updated uncertainty observation total: **1,372** (583 unresolved computed-property, 262 require, 166 reflective enumeration, 159 static import, 148 prototype/descriptor mutation, 47 dynamic-execution boundaries, 7 unresolved external callback owners).
- [ ] Continue with the four remaining computed-property call/construct sites; keep the random resolver index `syntax[next(...)]` uncertain and separately investigate `executeScript` serialized-function args and the Playwright evaluate callback parameter.


### Browser callback argument provenance — new bounded stage

Scope: recognize only inline callback functions passed to Playwright `page.evaluate(fn, ...args)` where `page` is a bound identifier, and Chrome `chrome.scripting.executeScript({ func, args })` with the unshadowed Chrome global. A callback parameter is finite only when its corresponding argument is a statically known primitive. Unknown, missing, or non-primitive arguments remain unresolved. This does not infer values through enclosing wrapper callbacks, fixture objects, or serialized closures.

- [x] Add finite-argument propagation for these two explicit browser callback APIs.
- [x] Add positive Playwright `page.evaluate` regression for finite indices 0 and 1.
- [x] Add positive `chrome.scripting.executeScript` regression for finite `args` indices 0 and 1.
- [x] Add negative `page.evaluate` regression proving a dynamic argument remains unresolved.
- [ ] Run focused unified-runtime tests and selected AST audits on the current PR head.
- [ ] Reconcile whether the three browser callback callsites in the repository are resolvable; `extension-lifecycle.spec.js` currently passes `cleanupKey` through an outer `extensionWorker.evaluate` wrapper and fixture object, which this stage intentionally does not unwrap.
- [ ] Keep the runtime-random syntax formatter index unresolved.

### Nested fixture cleanup-key provenance — validated

- [x] Extend bounded browser callback argument provenance through the extensionWorker.evaluate test wrapper when its inline callback receives a finite object literal argument.
- [x] Resolve property values from a const loop over a finite array of plain object literals, only when the requested property is present on every candidate object.
- [x] Propagate finite primitive cleanupKey values through nested chrome.scripting.executeScript({ func, args }) callback parameters.
- [x] Cover the second cleanup path where fixture.cleanupKeys is a finite array iterated by a nested const loop.
- [x] Add negative coverage proving dynamic fixture properties remain unresolved.
- [x] Fix duplicate observation of a nested executeScript call: once it is traced through the outer extensionWorker.evaluate wrapper, do not also record it as an independent unwrapped call with an unknown argument.
- [x] Selected repository AST audits passed on head 3c19b3307af851e85ce85a1f31f8647492d5d887 (HARD-GATE run 46383733535); nested provenance tests 200–203 passed.
- [x] Unresolved computed-property observations decreased from 583 to 581. The call/construct inventory decreased from four to two; only the runtime-random syntax[next(syntax.length)] lookup and window.__permissionResolvers[name] remain.
- [ ] Continue with the seven unresolved external callback-owner observations: four queue.then parameter callbacks and three spread-forwarded gate.then / gate.catch callbacks. Preserve uncertainty for the custom thenable/spread-forwarding boundary unless its owner can be proven.
- [ ] Continue worker/worklet and generated-source boundary reconciliation, including Blob/data-URL source handling, script insertion, and import-map/module-map interactions.

### External callback-owner investigation — classified, retained as unresolved

- [x] Inspected all seven observations. Four queue.then entries are two callback arguments at each of two ScriptTagger test-harness helper sites; the queue is initialized with Promise.resolve(), but the operation callback enters from vm.runInNewContext and its originating function cannot be statically connected across that host/VM boundary.
- [x] The remaining three entries are gate.then / gate.catch rest-spread forwarding inside the trackedLock custom thenable in service-worker-lifecycle.spec.js. The Promise-backed gate is visible, but the forwarded callback slots are not statically known.
- [x] Retained all seven as unresolved. A native-Promise-only classification was deliberately rejected because the existing tests require callback-target evidence and preserve uncertainty for opaque queue parameters and spread-forwarded thenables.

### Worker/worklet and generated-source execution boundaries — inventoried

- [x] Added generated-source uncertainty for data: URLs used by script src, Worker constructors, and Worklet addModule, and for Blob-backed Worklet modules; retained existing inline-script, document.write, and Blob-worker boundaries.
- [x] Added report inventories for execution-boundary types, generated-source boundaries, and worker/worklet loader sites.
- [x] Added conservative fixture-object mutation/escape checks so const-loop object properties are propagated only while the fixture binding remains unescaped and unmutated.
- [x] Selected repository AST audits passed on code head 3984a1caa7829e565a779c6839e26bfd3cf0cf35 (HARD-GATE run 46386406870). Tests 46 and 200–205 passed, including data-URL/Blob source, both nested cleanup-key paths, dynamic fixture negatives, and fixture mutation negative.
- [x] Repository-wide dynamic execution inventory: 47 observations total — 46 node-vm and one function-constructor. All 47 originate in scripts/test-* or tests/ harness files; no production extension file has an eval, string-timer, WebAssembly, module-compile, or dynamic Function execution boundary in this inventory.
- [x] Worker/worklet inventory: 13 importScripts sites in extension/background.js, all resolved-local. No Worker, SharedWorker, ServiceWorker registration, or Worklet module site is present in the production repository inventory.
- [x] Generated-source uncertainty inventory is empty in the current repository scan. Blob/data-URL generated-source cases are covered by synthetic regression fixtures to guard against future additions.
- [ ] Continue remaining runtime-generated source census reconciliation only if a new production generated-source site appears; retain the 47 test-harness VM/function-constructor observations as explicit boundaries rather than treating them as production dynamic execution.

### Unified-runtime uncertainty reconciliation — current validated report

Source: HARD-GATE repository AST audit run 46386406870, code head `3984a1caa7829e565a779c6839e26bfd3cf0cf35`. This is the validated report available for the current audit stage; later checklist-only commits do not change the code inventory.

- [x] Reconcile the 22 files held back by `uncertain-dynamic-target` with their affected-root inventory: all 22 files are held back by the same set of 26 affected execution roots. They are audit tooling/tests plus `scripts/generate-kjv-gzip-assets.cjs`; none is a production extension file.
- [x] Confirm the 47 unresolved dynamic-execution observations are separate from module-loader uncertainty: 46 are Node VM execution sites and one is a Function-constructor site. The observed sites originate in test harnesses under `scripts/test-*` and `tests/browser/*`; none is in a production extension file.
- [x] Confirm the 13 production `importScripts` sites in `extension/background.js` resolve locally. The production inventory contains no Worker, SharedWorker, ServiceWorker registration, or Worklet module site.
- [x] Confirm the current generated-source uncertainty inventory is empty; synthetic Blob/data-URL tests cover future boundary detection.
- [ ] Trace the 26 affected roots to their individual VM/Function source expressions and exact source provenance. Distinguish direct static file reads, source slices, concatenated source, fixture-generated source, and truly opaque strings.
- [ ] For each statically recovered source string, add a bounded source-to-execution edge only when the complete executed source and its owner are proven; preserve uncertainty for partial slices, dynamic concatenation, mutations, and unknown inputs.
- [ ] Add paired positive/negative regressions for any new source-provenance rule, including dynamic source and shadowed/reassigned source values.
- [ ] Recompute the held-back-file set after the focused unified-runtime tests and selected AST audit pass on the same code head. Do not claim any of the 22 files is unused or safe to delete.

### Source-level triage notes

The 22 held-back paths in the validated report are:

`scripts/ast-computed-property-reachability-audit.js`,
`scripts/ast-computed-property-reachability-audit.test.js`,
`scripts/ast-cross-module-dynamic-reachability-audit.js`,
`scripts/ast-cross-module-dynamic-reachability-audit.test.js`,
`scripts/ast-executable-source-coverage-audit.js`,
`scripts/ast-executable-source-coverage-audit.test.js`,
`scripts/ast-manifest-resource-integrity-audit.js`,
`scripts/ast-manifest-resource-integrity-audit.test.js`,
`scripts/ast-owner-aware-node-reachability-audit.js`,
`scripts/ast-owner-aware-node-reachability-audit.test.js`,
`scripts/ast-repository-reachability-audit.js`,
`scripts/ast-repository-reachability-audit.test.js`,
`scripts/ast-runtime-flow-reachability-audit.js`,
`scripts/ast-runtime-flow-reachability-audit.test.js`,
`scripts/ast-runtime-metaprogramming-uncertainty-audit.js`,
`scripts/ast-runtime-metaprogramming-uncertainty-audit.test.js`,
`scripts/ast-symbol-reference-audit.js`,
`scripts/ast-symbol-reference-audit.test.js`,
`scripts/ast-unified-dynamic-runtime-reachability-audit.js`,
`scripts/ast-unified-dynamic-runtime-reachability-audit.test.js`,
`scripts/ci-checkpoint-fingerprints.test.mjs`,
`scripts/generate-kjv-gzip-assets.cjs`.

The report shows 0 files in the definite-unreachable inventory on this code head; the 22 are a separate uncertainty-held-back inventory. This is not a dead-code result. Continue by proving source ownership at the VM boundary rather than weakening the uncertainty classification.


### Fixture-object escape provenance follow-up
- [ ] Add and validate a negative regression proving a const-loop fixture object's finite property is invalidated when the object is passed to an opaque helper before nested `extensionWorker.evaluate` / `executeScript` provenance is derived.
- [ ] Re-run the unified dynamic-runtime audit test and selected repository AST audits on the corrected PR head; preserve uncertainty if the fixture object escapes.


### External callback-owner boundary audit — reviewed on consolidated head

- [x] Inspect the exact seven unified-runtime callback-owner observations from the selected AST-audit job on PR head `44a983eeb5a72d6fdb42b7caaa7185a0ad51bcee`; retain the full per-site evidence rather than treating the count as seven independent owners.
- [x] Reconcile four `queue.then` observations at `tests/browser/scripttagger-global-injection.spec.js:289,354`. Both test harnesses initialize a local queue with `Promise.resolve()`, pass the same injected `operation` parameter as fulfillment and rejection callback, and replace the queue with `result.catch(() => {})`. However, `enqueueBlbTabCreation` is supplied into the VM context and its operation argument crosses that host/VM harness boundary; the analyzer cannot prove every caller or the exact callback owner from the extracted source alone.
- [x] Reconcile three `gate.then`/`gate.catch` observations at `tests/browser/service-worker-lifecycle.spec.js:3368,3371`. The `trackedLock` is a custom thenable whose methods forward rest arguments to a local Promise, but the callback slots are forwarded through a user-defined thenable contract. Do not treat the method name or forwarding shape alone as a native Promise contract.
- [x] Keep all seven observations unresolved. This is a supported conservative disposition, not an analyzer omission; do not globally resolve callback arguments for arbitrary `.then`, `.catch`, or thenable methods.
- [x] Confirm the selected repository AST audit job passed on this head (HARD-GATE run `46391018650`, repository AST audit job `141753278600`); References & Double-click, browser concurrency equivalence, and latest-main ancestry also passed. Selector-skipped regression/package stages remain skipped.
- [ ] Next audit: worker/worklet/service-worker, Blob/data-URL, import-map/module-map, script insertion, and generated-source boundaries. Start from the exact unresolved dynamic-execution observations, group by source-construction and execution API, and add only bounded source-owner rules with paired opaque/mutation negatives.


### Generated-source and execution-boundary census — reviewed against selected audit output

- [x] Refresh the exact dynamic-execution boundary summary from selected AST audit head `44a983eeb5a72d6fdb42b7caaa7185a0ad51bcee`: **47 observations**, comprising **46 Node VM execution sites** and **1 Function-constructor site**.
- [x] Inspect the emitted site inventory. The 47 observations are confined to test/script harnesses (including `scripts/test-*` and `tests/browser/*`); no production extension file is listed as a direct eval/Function/Node-VM boundary in this report.
- [x] Confirm the analyzer's existing worker/worklet tests cover direct and aliased Worker/SharedWorker, service-worker registration, audio/CSS worklet module loading, and paired unresolved dynamic URL / shadowed-global cases.
- [x] Confirm existing generated-source regressions preserve scoped uncertainty for inline script source, Blob-backed workers, data URLs, Blob-backed worklets, and message-driven `importScripts(event.data)`; no generated source is promoted to a static file edge without complete source evidence.
- [x] Keep the 47 VM/Function observations as their own dynamic-execution boundary inventory. Do not count them as unresolved module imports or assert that all source fragments are recoverable.
- [ ] Continue source-by-source provenance only where a VM input can be fully reconstructed from exact immutable fragments or a proven static file read. For extracted function slices, dynamic string assembly, or incomplete harness inputs, retain uncertainty.
- [ ] Refresh the worker/worklet/service-worker registration inventory separately from these 47 VM execution observations; the two reports describe different execution mechanisms and must not be merged into one count.

### Consolidated-head uncertainty delta

- [x] Selected unified-runtime report on head `44a983eeb5a72d6fdb42b7caaa7185a0ad51bcee`: **1,370 total uncertainty observations** — 581 unresolved computed properties, 262 `require`, 166 reflective property enumeration, 159 static import, 148 prototype/descriptor mutation, 47 dynamic-execution boundaries, and 7 unresolved external callback owners.
- [x] These are analyzer-specific observations, not unique sites across the repository; keep the cross-module process census and owner-aware module census separate.


### Script-element generated-source coverage follow-up

- [x] Identify a gap in the DOM script loader audit: `script.src = ...` classifies `data:` and native Blob URLs as generated source, but equivalent `script.setAttribute('src', ...)` paths were only recorded as generic unresolved script injection.
- [x] Add generated-source classification for `setAttribute('src', dataUrl)` and the directly bounded native `URL.createObjectURL(new Blob(...))` form. This adds no executable-source edge and leaves both sites unresolved.
- [x] Add a paired regression covering data-URL and Blob-backed script sources through `setAttribute`; assert both remain generated-source uncertainty.
- [ ] Validate the focused unified-runtime audit test and selected repository AST audits on this PR head.
- [ ] Continue with alias/mutation and shadowed-global negatives for generated-source constructor chains; do not infer native URL/Blob behavior when those globals are shadowed or values escape.


### Generated script-source alias and mutation boundary follow-up

- [x] Add a negative regression for script.setAttribute('src', ...) with shadowed URL/Blob parameters; do not classify those constructor names as native browser globals.
- [x] Add negative coverage for aliased URL.createObjectURL / Blob values. The current bounded recognizer intentionally does not follow those aliases, so they remain generic unresolved script-injection observations.
- [x] Add negative coverage for a Blob URL value reassigned through an opaque helper before script insertion; do not retain a generated-source claim across that mutation.
- [ ] Validate the focused unified-runtime audit test and selected repository AST audits on the current PR head. These are conservative non-recognition tests; they do not establish that the underlying runtime source is harmless or unused.
- [ ] Continue the separate Worker/SharedWorker, ServiceWorker, Worklet, and module-worker source-construction census. Do not transfer this DOM script recognizer's evidence to other loader APIs without their own paired tests.


### Worker and Worklet generated-source alias boundary follow-up

- [x] Add paired negative coverage for shadowed URL/Blob globals inside Worker and Worklet loader calls.
- [x] Add paired negative coverage for aliased URL.createObjectURL and Blob values passed to Worker and Worklet loaders; retain unresolved loader observations rather than promoting aliases to generated-source certainty.
- [x] Add paired negative coverage for Blob URL values reassigned through an opaque helper before Worker and Worklet loading.
- [ ] Run the unified-runtime test file and selected repository AST audit on the same current PR head; do not infer that unresolved Worker/Worklet inputs are harmless or unused.
- [ ] Continue the source-owner census for module workers, service-worker registration, and worklet loading separately. Static relative URLs, data URLs, Blob URLs, and opaque computed inputs require distinct provenance evidence.


### ServiceWorker generated-source provenance follow-up

- [x] Add positive boundary coverage for `navigator.serviceWorker.register(dataUrl)` and the directly bounded native `URL.createObjectURL(new Blob(...))` form. Both remain unresolved generated-source observations and create no local executable-file edge.
- [x] Add negative coverage for shadowed URL/Blob globals, aliased URL.createObjectURL / Blob values, and reassigned Blob URL values passed to ServiceWorker registration.
- [ ] Validate the focused unified-runtime audit test and selected repository AST audits on the current PR head; distinguish analyzer classification of a generated input from whether a browser accepts that URL for ServiceWorker registration.
- [ ] Reconcile actual production ServiceWorker registrations and their complete URL provenance separately from test fixtures. Do not treat unsupported runtime URL schemes as proof that the attempted source is unreachable.


### Worker URL constructor provenance and module-entrypoint boundary

- [x] Confirm the existing message-driven worker test already covers `importScripts(event.data)`; retain it as a scoped unresolved loader boundary rather than duplicating it.
- [x] Confirm the positive module Worker case uses `new URL('./module-worker.js', import.meta.url)` with `{ type: 'module' }` and resolves the worker entrypoint independently of its nested loader behavior.
- [x] Identify and correct a provenance gap: `staticLoaderSpecifier` previously treated any identifier named `URL` as the native URL constructor, even when that identifier was lexically shadowed.
- [x] Add paired regression coverage for shadowed URL constructors at Worker, ServiceWorker, and Worklet entrypoints; all three remain unresolved and create no local executable-file edges.
- [x] Selected unified-runtime audit passed on head `279d054d40dd9babde66c7546269e35b48a08062` (HARD-GATE run `46400989408`); the test file reported 213 passed, 0 failed, including the shadowed URL regression. This validation predates the alias follow-up below.
- [x] Confirm module Worker entrypoint resolution remains independent of its `{ type: 'module' }` option; the existing positive test covers a module Worker URL based on `import.meta.url`.
- [ ] Validate the new immutable `importScripts` alias boundary test and the alias classifier on the same current PR head.
- [ ] Continue mutation/escape cases for message-driven loader aliases and option-object provenance; retain uncertainty for dynamic message payloads, mutable aliases, and opaque URL bases.


### Mutable message-driven importScripts alias provenance

- [x] Extend alias recognition to `let` aliases initialized from the native worker global and aliases assigned from that global after declaration.
- [x] Keep mutable aliases explicitly unresolved, including a value passed through an opaque reassignment helper; do not infer that the alias still refers to the native loader with enough certainty to resolve its payload.
- [x] Add regression coverage for both mutable initialization and post-declaration assignment in message handlers receiving `event.data`; assert no local executable-file edges are created from posted path strings.
- [ ] Validate the mutable-alias regressions and the unified dynamic-runtime audit on the same current PR head.
- [ ] Continue tracing message payload provenance across `postMessage`, worker message handlers, and nested worker creation. Keep sender-side values, receiver-side values, and loader capabilities as separate evidence; do not resolve dynamic payloads from string-shaped fixtures alone.
- [ ] Audit `SharedWorker`, module Worker options, and nested worker/worklet execution contexts separately; no loader-family conclusions should be transferred without paired evidence.

- [x] Add a paired message-routing regression where `event.data` feeds nested Worker and SharedWorker constructors; both remain unresolved and create no local executable-file edge even when a matching fixture file exists.
- [ ] Validate the mutable-alias and nested-worker message-routing regressions on the same current PR head.

### Structured-clone and MessagePort message provenance

- [x] Add a paired sender/receiver regression where the sender posts a structured-clone object containing a fixture-shaped worker URL, and the receiver mutates that URL before passing it to nested Worker and SharedWorker constructors.
- [x] Add a transferred MessagePort regression where the receiver installs a port message handler and passes portEvent.data to a nested Worker constructor.
- [x] Assert all three nested loader observations remain unresolved and no matching fixture path becomes a local executable edge. Sender-side payload shape, receiver-side event data, transferred-port delivery, and loader construction remain distinct evidence.
- [ ] Validate the structured-clone and MessagePort regressions plus the unified dynamic-runtime audit on the same current PR head.
- [ ] Continue auditing message-event aliases, MessageChannel/MessagePort forwarding, and message payloads used as Worker options or URL bases. Promote a target only when the complete source-to-sink provenance is statically proven; fixture existence and string shape alone are insufficient.
