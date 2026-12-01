# Audit carry-forward from PR #1112

Base: `main` at merge commit `7a202be5c27dde0e858d287dac432155b57cb198`.

PR #1112 was merged. Its unified dynamic-runtime audit reached 218 passing tests on its final head, and the structured-clone / MessagePort regression passed. Continue the broad connected provenance audit here; do not split the work into narrow PRs.

## Guardrails
- Audit tooling, tests, reports, and checklist only unless a separately proven production defect is found.
- Do not infer reachability or unreachability from fixture existence, matching strings, or source-side payload shape alone.
- Keep sender, receiver, structured-clone, MessagePort, loader capability, nested execution context, and each loader family as separate evidence.
- Preserve unresolved classifications whenever source-to-sink provenance is incomplete.
- No version bump or release. Keep this PR draft and unmerged while work continues.

## Immediate continuation — message and nested-loader provenance
- [x] Add paired regression coverage for message-event aliases, destructuring, optional chaining, and nested object payloads; dynamic loader targets remain unresolved and fixture files do not become edges.
- [x] Add array payload, reassignment, nested URL-base, and Worker-options regression cases; fixture-shaped targets remain unresolved/no edges.
- [x] Add message-derived ServiceWorker registration and `importScripts` cases as separate unresolved loader families.
- [x] Validate the expanded message/loader and opaque-helper regressions on the current PR head through HARD-GATE; focused-regressions workflow was selector-skipped.
- [x] Add a multi-hop MessagePort forwarding/reassignment regression; transferred-port contents and downstream loader target remain unresolved.
- [x] Audit message-event aliases and destructuring: direct aliases, destructuring, optional chaining, nested objects, arrays, and reassignment have paired positive/negative unresolved-target regressions.
- [x] Audit MessageChannel / MessagePort forwarding, transferred ports, `port.start()`, `onmessage`, and `addEventListener('message')`; direct and multi-hop forwarding remain unresolved where payload provenance is incomplete.
- [x] Add paired tests for message payloads used as Worker options, URL bases, and nested URL construction (including `new URL(payload.url, import.meta.url)`); dynamic payloads remain unresolved.
- [x] Trace nested Worker → receiver → Worker/SharedWorker/Worklet/importScripts/ServiceWorker boundaries independently; message-derived loader families remain distinct and unresolved.
- [x] Run the unified-runtime regression and selected repository AST audits on head `d54f831ee53875adb4a26363659c92374e2a4fee`; unified tests: 223/223, parse errors: 0.

## Remaining fixture-object provenance
- [x] Add a negative regression showing a const-loop fixture object loses finite-property provenance after being passed to an opaque helper before nested `extensionWorker.evaluate` → `executeScript` cleanup-key derivation.
- [x] Reconcile both nested cleanup-key paths and the outer wrapper argument provenance with positive finite fixtures plus mutated, dynamic, and opaque-helper negative cases; escaped or dynamic properties remain unresolved.
- [x] Validate the multi-hop MessagePort case and selected repository AST audits on head `d54f831ee53875adb4a26363659c92374e2a4fee`; HARD-GATE and all selected AST sections passed.

## Loader and generated-source census
- [x] Refresh the current repository loading/injection census: 145 repository JavaScript files (42 extension files), 316 runtime loading/injection sites, and 4,492 unified dynamic/runtime sites. Keep per-loader categories separate; do not infer a browser execution path from a static inventory.
- [x] Reconcile the checked-in production entrypoints and registration families separately from synthetic test fixtures (manifest, startup imports, runtime registrations, current-tab injections, optional redirects, MAIN-world guard, and document-targeted probe/fallback). URL provenance within each dynamic family remains open where the target is derived through runtime state.
- [x] Add a SharedWorker-specific generated-source regression covering direct data URLs, Blob URLs, aliased createObjectURL, and reassigned source values; assert unresolved targets and no local file edge.\n- [ ] Finish per-loader alias, shadowing, mutation, opaque-helper, data-URL, Blob URL, and generated-source boundaries. Analyzer classification of a generated input is not proof that the browser accepts or executes it.
- [x] Add a negative import-map boundary regression: mapping destinations are not execution edges, and an inline dynamically inserted module's opaque source does not establish a local dependency.
- [ ] Continue module-map/import-map and script insertion boundaries where repository evidence exists; preserve uncertainty for dynamic or incomplete source.
- [x] Refresh the dynamic-execution boundary census separately: 46 `node-vm` sites and 1 `function-constructor` site (47 total); do not conflate this with loader or callback counts.

## Remaining uncertainty and audit census
- [ ] Reconcile current unified-runtime uncertainty categories with the cross-module process census and owner-aware module census; do not combine their counts or describe observations as unique tasks.
- [x] Refresh the unresolved computed call/construct inventory: 2 observations remain (one resolver-test computed call and one popup permission-resolver call); preserve them as unresolved pending specific provenance.
- [x] Reconcile the current callback-owner census: 7 unresolved test-harness observations remain (3 in `tests/browser/service-worker-lifecycle.spec.js`, 4 in `tests/browser/scripttagger-global-injection.spec.js`); retain them as uncertainty, not defects.
- [x] Refresh candidate-only / uncertainty-held-back inventory: the unified scan reports 0 files outside configured roots; computed-property candidates remain review evidence only, and no dead-code or unused-code claim is inferred.

## Validation and completion record
- [ ] Reconcile all inherited unchecked checklist items against current source and latest reports; mark stale or superseded items explicitly rather than counting them as active tasks.
- [x] Validate head `d54f831ee53875adb4a26363659c92374e2a4fee`: HARD-GATE success, selected repository AST audits success, References & Double-click success, latest-main ancestry success, and Full Browser Concurrency Equivalence success. Focused regressions and Master-Toggle diagnostics were selector-skipped; Package validation and regression groups were skipped within HARD-GATE.
- [ ] Report selector-skipped package, regression, E2E, or deep concurrency stages as skipped, not passed.
- [ ] Final review: audit coverage and unresolved limitations documented; no release/version change.


## Current-head audit census — 2026-11-30

Validated on PR #1113 head `d54f831ee53875adb4a26363659c92374e2a4fee` (base `main` at `7a202be5c27dde0e858d287dac432155b57cb198`).

- Repository census: 145 JavaScript files analyzed; 42 extension JavaScript files included; 316 runtime loading/injection sites.
- Unified runtime audit: 223/223 tests passed; 0 parse errors; 4,492 dynamic/runtime sites; 1,370 scoped uncertainty sites; 169 reachable files.
- Unified uncertainty categories: 581 unresolved computed-property; 262 require; 166 reflective property enumeration; 159 static import; 148 prototype/descriptor mutation; 47 unresolved dynamic execution; 7 unresolved external callback-owner observations.
- Dynamic execution boundaries: 46 Node VM and 1 Function-constructor site. These are boundary observations, not proof that all are runtime reachable or externally controlled.
- Unresolved computed call/construct observations: 2. Keep both unresolved until binding and invocation provenance is proven.
- Metaprogramming audit: 51/51 tests passed; 1,591 uncertainty observations. These are observational counts and must not be treated as unique tasks or dead-code findings.
- Selected AST audit sections passed: symbol (17), repository (6), owner-aware (50), runtime-flow (169), unified runtime (223), computed-property (15), metaprogramming (51), and cross-module (132). Executable-source audit was not selected because no extension production source changed.
- HARD-GATE: success. Package validation and regression groups were skipped by selector. Focused-regressions and Master-Toggle Registration Diagnostics workflows were also skipped. References & Double-click, latest-main ancestry, and Full Browser Concurrency Equivalence passed.
- Seven callback-owner observations remain unresolved in test harnesses: three in service-worker lifecycle and four in ScriptTagger global injection. No generic Promise/custom-thenable or dynamic `.apply()` inference was added.
- No production source, version metadata, or release artifact changed.


### Import-map boundary review — 2026-11-30

- Added a negative fixture proving that an import-map entry pointing at a local fixture does not by itself create an execution edge. A dynamically inserted inline module whose source is represented as runtime text remains opaque to the file-level graph; no dependency is inferred from the mapping alone. This is a regression guard, not a claim that all browser import-map semantics or runtime module resolution are modeled.

### Two remaining computed-call boundaries — reviewed 2026-11-30

- `regression-suite/tests/resolver-tests.mjs:225` — `syntax[next(syntax.length)]`: the index is selected through a deterministic seeded pseudo-random helper and the syntax array is finite, but the unified audit does not currently prove the helper's bounded return range through this computed call. Keep the indirect call unresolved; do not infer that the test-only generator proves a particular formatter invocation.
- `tests/browser/popup-site-toggle-independence.spec.js:625` — `window.__permissionResolvers[name]`: `name` flows through a Playwright `page.evaluate` callback from a finite resolution-order array, while the resolver functions are stored dynamically in a page-global object by a separate permissions-request callback. The cross-context argument and property-value ownership are not fully modeled. Keep the call unresolved rather than inferring callback identity from the finite key list alone.
- Neither observation is a production extension defect. Both remain explicit bounded/opaque analysis gaps.


## Production loader and registration trace — 2026-11-30

Checked against `main` at base `7a202be5c27dde0e858d287dac432155b57cb198`; this is a source inventory, not a claim that every branch executed in a browser session.

- `extension/manifest.json`: Manifest V3 service-worker entrypoint is `background.js`. Static content-script entrypoint is a 22-file classic-script list on BLB pages and the declared PDF/HTML file matches. The static manifest list is a separate root from runtime registrations.
- `extension/background.js:1-21`: service-worker startup imports 13 named classic scripts via the finite `BLB_BACKGROUND_STARTUP_IMPORTS` array and `importScripts(scriptFile)`. These are service-worker startup dependencies, not Worker/SharedWorker or page-message-derived imports.
- `extension/background.js:2870-2901`: runtime full content bundle has 22 files; optional redirect-only families are distinct one-file lists (`redirect-scripttagger.js`, `redirect-bibleref-ranges.js`).
- `extension/background.js:2928-2960`: `contentScriptFilesForTab` selects among full bundle, optional redirect pair, or combined bundle based on host/settings and sensitive-site exclusion. This is selection logic, not a static guarantee that all listed resources are injected for every tab.
- `extension/background.js:3113-3175`: persistent isolated-world registration is keyed by origin pattern; a separate conditional MAIN-world registration uses `redirect-christianity-main-world.js` only when the shared collector registry requests the guard and the core bundle is present. Stale MAIN-world registrations are explicitly removed.
- `extension/background.js:3227-3247`: registration calls are serialized by registration ID. `3250-3271` begins independent unregister/reconciliation logic.
- `extension/background.js:3501-3550`: activation rechecks the live tab after async eligibility, avoids duplicating manifest coverage on BLB destinations, and falls back to current-tab injection if persistent registration fails.
- `extension/background.js:3515-3535` and `3599-3657`: optional redirect files are injected independently; MAIN-world guard is a separate injection; core bundle injection is pinned to the probed document ID. The probe's inline `func` is an executeScript function payload, not a packaged file edge.
- `extension/background.js:3046-3081`: persisted registration audit reads the browser's registered scripts and checks packaged resource URLs using `chrome.runtime.getURL` + `fetch`; this is diagnostic inspection, not a registration or execution edge by itself.
- `extension/background.js:3848-3884` and `7248-7285`: executeScript is also used for sender-document identity probing and a selection-text fallback. These function payloads are not file-path targets and must not be counted as packaged script dependencies.

Remaining provenance gaps: the complete dynamic host/settings decision space and persisted browser registry cannot be proven from this source-only trace; current tab URL, permission state, settings, existing registrations, and browser document identity determine which branch runs. Keep those runtime-dependent outcomes unresolved until execution evidence exists. This source trace does not claim that every host or script branch ran.


### SharedWorker generated-source boundary — 2026-11-30

- Added a dedicated regression for SharedWorker data URLs, direct Blob object URLs, aliased `URL.createObjectURL`, and a reassigned/mutated object-URL variable.
- The expected contract is unresolved worker target, no local fixture edge, and a generated-worker-source uncertainty observation. This keeps SharedWorker separate in test coverage while reusing the analyzer's Worker-family site kind.
- Browser acceptance/execution of these generated sources is not inferred by the static audit.


### Exact callback-owner observations — 2026-11-30

The latest-head unified audit log identifies seven observations at three source expressions, not seven independent code locations:

| Source expression | Observations | Evidence and disposition |
| --- | ---: | --- |
| `tests/browser/scripttagger-global-injection.spec.js:289 queue.then` | 2 | `queue` begins as `Promise.resolve()`; `operation` is supplied as both fulfillment and rejection callback. The queue is then reassigned through `result.catch(() => {})`. The existing focused analyzer regression resolves a simple immutable Promise queue, but does not yet prove this mutable/reassigned queue chain and the passed-in `operation` owner. Keep both unresolved. |
| `tests/browser/scripttagger-global-injection.spec.js:354 queue.then` | 2 | Same queue implementation in the reusable destination-manager fixture. It is a separate source site with the same ownership gap; do not collapse its result into the first fixture. Keep both unresolved. |
| `tests/browser/service-worker-lifecycle.spec.js:3368 gate.then` | 1 | `gate` is a Promise wrapped in a project-defined `trackedLock` object whose `then(...args)` forwards to `gate.then(...args)`. The wrapper deliberately models an opaque thenable boundary. Keep unresolved. |
| `tests/browser/service-worker-lifecycle.spec.js:3371 gate.catch` | 2 | `trackedLock.catch(...args)` forwards to `gate.catch(...args)`; the call is through the project-defined wrapper, not directly through the native Promise. Both callback argument observations remain unresolved. |

- The test suite already contains a focused contract test, `distinguishes statically owned Promise queue callbacks from opaque queue and custom-thenable forwarding`, which resolves a simple immutable `Promise.resolve()` queue and preserves opaque queue/custom-thenable uncertainty.
- The remaining actionable analyzer gap is narrower: determine whether a locally initialized native Promise queue remains native through a statically traced `.then(...).catch(...)` reassignment, and whether the callback parameter's actual callsite owner can be resolved. Add positive and negative regressions before changing classifications.
- Do not broadly classify every `.then` or `.catch` as native Promise semantics. The `trackedLock` wrapper is deliberate evidence that a project-defined thenable can intercept/forward callbacks.

### Follow-up loader and message-payload boundary tests — 2026-12-01

- Added a receiver-side boundary regression where a worker message supplies both a dynamic import specifier and a DOM-created script src. Both sites must remain unresolved and neither same-named fixture may become a local dependency edge. This covers separate dynamic-module and DOM-script insertion APIs; it does not imply the browser actually received or executed the message.
- Added a positive loader-family distinction: a module Worker entrypoint's static module dependency is recorded as a static-import edge, while a classic Worker entrypoint's importScripts dependency remains an importScripts edge. The constructor edge and each worker-internal loader edge are checked independently.
- Latest head CI for a78273c8fab37f0f3a52a035b2f03375735a38bb: HARD-GATE, References & Double-click, latest-main ancestry, and Full Browser Concurrency Equivalence succeeded. Focused regressions and Master-Toggle Registration Diagnostics were selector-skipped; other browser/package/regression/deep stages were skipped by selectors. Skipped stages are not passes.

### Structured-clone payload provenance — 2026-12-01

- Added a focused negative regression for sender-side object mutation, direct postMessage, structuredClone(payload), and spread payloads, then receiver-side destructuring, structuredClone(event.data), and JSON round-trip before Worker/SharedWorker construction.
- All three nested loader sites must remain unresolved with no edges to the same-named local fixture files. This explicitly avoids treating sender object identity or a matching payload string as proof of receiver-side execution.

### Fixture-object alias and mutation provenance — 2026-12-01

- Added a negative regression where a fixture object is aliased, passed through an opaque mutation helper, and its cleanup key is forwarded through extensionWorker.evaluate into nested executeScript args.
- The original literal cleanup key must not survive as a constant computed-property target after mutation; the nested globalThis[key] site must remain unresolved. This complements existing direct mutation, dynamic property, and object-escape cases.
- Current audit head after these additions: 08323808fe6a7042d4828700b6aeab9659a9bc45; its HARD-GATE, References & Double-click, latest-main ancestry, and Full Browser Concurrency Equivalence passed. Package validation, focused regressions, and Master-Toggle diagnostics were skipped by selectors; skipped results are not passes.


### Follow-up: mutable Promise queue and multi-hop MessagePort boundaries — 2026-12-01

- Added a regression for a locally initialized Promise queue that is reassigned through `.then(...).catch(...)`, with callback parameters and a separate project-defined `trackedLock` thenable. The test requires unresolved callback-owner evidence and forbids resolving the callback by name alone. This is a conservative boundary test; it does not claim native Promise chain ownership has been fully solved.
- Added a multi-hop MessagePort regression covering port aliases, transferred ports, receiver event payload cloning, nested port forwarding, and a worker target string. The nested Worker site must remain unresolved and must not gain an edge to the matching fixture.
- These additions expand negative coverage only. The mutable native Promise callback-owner gap and runtime delivery/execution of transferred MessagePort messages remain open investigations.

### Bounded native-Promise and browser MessagePort validation — 2026-12-01

- Added a bounded native-Promise identity tracker for direct unshadowed Promise construction/static factories, aliases, and reassignment through native `.then()`, `.catch()`, and `.finally()` chains. The analysis is capped at eight propagation passes and eight expression hops.
- Custom thenables are now retained as explicit unresolved callback-owner observations. A wrapper forwarding to a native Promise is not treated as a native Promise, even when its method names match.
- Added a positive mutable-queue regression that expects the callback parameter to resolve to its actual callsite owner, plus negative `trackedLock.then/catch` cases that must remain opaque.
- Added a dedicated real Chromium browser spec that transfers a MessagePort from the page to a relay Worker and then to a sink Worker, exercising actual browser structured-clone transfer and message delivery. Keeping it isolated lets the test-only selector run this regression without rerunning the entire service-worker lifecycle spec. It does not establish that a source-only message path executed in production; static message-derived loader targets remain unresolved until their own receiver/execution evidence is available.
- Validation on the updated head is pending. Do not count the browser test or analyzer changes as passed until CI runs them.

- Tightened the bounded Promise analysis so any observed reassignment to a non-Promise value invalidates the binding and dependent aliases/chains. Added a negative `replacedQueue = trackedLock` case; opaque thenable spread arguments remain unresolved rather than receiving a callback owner.


### Fixture argument duplicate-key and spread provenance — 2026-12-01

- Tightened nested `extensionWorker.evaluate` argument tracing: a destructured fixture property is propagated only when the supplied object has exactly one direct, non-computed data property for that key and contains no spread element.
- Added negative regressions for JavaScript duplicate-key last-write-wins behavior and opaque object spreads that may overwrite a literal cleanup key. In both cases the earlier literal must not become a `globalThis[key]` constant-property target; the nested executeScript property access remains unresolved.
- This is deliberately conservative: even a spread that happens not to override the selected key is not treated as transparent without provenance for the spread source.


### CI correction — fixture provenance test syntax — 2026-12-01

- Corrected the two new regression fixture source strings so embedded single-quoted JavaScript property values are contained in valid outer double-quoted test strings. The prior version caused the repository AST audit parser to stop at the test file with an unexpected token; analyzer behavior itself had not yet been evaluated by that failing run.



### Worker and AudioWorklet generated-source alias boundaries — 2026-12-01

- Added paired Worker and AudioWorklet regressions for data URLs, direct Blob object URLs, aliased `URL.createObjectURL`, and reassigned/mutated object-URL variables.
- Each constructor/module-loading site remains unresolved, and strings naming matching local fixture files inside generated source do not become file dependency edges.
- This extends the earlier SharedWorker-specific generated-source coverage without conflating Worker, SharedWorker, and AudioWorklet execution semantics. Browser acceptance or execution of any generated source remains unproven by this static test.


### ServiceWorker generated-source provenance — 2026-12-01

- Added a four-case regression for ServiceWorker registration from a data URL, direct Blob object URL, aliased `URL.createObjectURL`, and reassigned/mutated object-URL variable.
- The four registration targets remain unresolved with no local file edge. Only the syntactically direct data/Blob forms receive generated-ServiceWorker-source observations; alias and mutation forms are not promoted to direct generated-source claims.
- This is static classification coverage only. It does not assert that browsers accept or execute data/Blob ServiceWorker registrations.


### Callback-owner and nested-loader follow-up — 2026-12-01

- Reconciled the two ScriptTagger queue.then sites against their VM test harnesses. The queue is a locally seeded native Promise and remains native through the then/catch chain, but the operation callback is injected through a context object and has no statically visible callsite in the analyzed source. Added a regression that confirms native Promise recognition does not invent an owner for that externally supplied parameter. The four callback observations across the two ScriptTagger fixtures remain unresolved for this reason.
- Reconciled the service-worker trackedLock then/catch observations. The object is a project-defined wrapper around a native Promise, so the three callback observations remain opaque; forwarding to a native Promise does not make the wrapper itself a native Promise.
- Added a nested loader boundary regression for an extensionWorker.evaluate callback that forwards a fixture cleanup key through a local helper object into chrome.scripting.executeScript. The current bounded wrapper analysis intentionally handles direct nested executeScript calls only; it does not yet carry finite argument provenance through this additional helper boundary. The globalThis[key] access therefore remains unresolved and no fixture path is promoted to a file edge.
- These are explicit bounded-analysis limitations, not production defects. The next implementation candidate is a narrowly scoped, uniquely resolved local-helper argument transfer for nested evaluate callbacks, with alias, multiple-caller, mutation, and opaque-helper negative cases before any positive propagation is enabled.

### Bounded local-helper transfer for nested executeScript provenance — 2026-12-01

- Extended the extensionWorker.evaluate wrapper analysis by one local helper boundary. Propagation is enabled only for a uniquely called local FunctionDeclaration, primitive arguments proven at the evaluate callsite, and helper parameters whose only reads are direct entries in a chrome.scripting.executeScript args array.
- Added a positive regression proving a finite cleanup key survives evaluate → unique helper parameter → executeScript args → inline func parameter → globalThis[key].
- Kept the object-options helper regression unresolved. Object aliasing, property mutation, helper escapes, multiple callsites, non-primitive arguments, and opaque helper bodies are not propagated by this narrow rule.
- The helper extension is bounded and test-only; it does not claim the browser executes every executeScript call or convert inline function bodies into packaged-file edges.

- Added a multiple-caller negative regression for the local-helper transfer: when the same helper also has a callsite outside the evaluate callback, the helper is no longer considered uniquely owned and the cleanup key remains unresolved.
