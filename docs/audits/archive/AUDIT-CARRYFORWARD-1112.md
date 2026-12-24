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


### Second local-helper boundary: current conservative limit — 2026-12-01

- Added a regression for `extensionWorker.evaluate` → uniquely called `forwardCleanup(cleanupKey)` → `executeCleanup(cleanupKey)` → `chrome.scripting.executeScript({ args: [cleanupKey] })`.
- The analyzer currently follows only one local helper boundary from the evaluate callback. The second helper remains opaque: `globalThis[key]` must remain an unresolved computed-property observation, and the matching fixture filename must not become an executeScript file edge.
- This is a measured analysis limit, not evidence that the nested callback executes. A future expansion must prove each helper's unique local declaration/callsite, primitive argument transfer, parameter-only safe use, and absence of aliasing, mutation, escape, or additional callers at every hop before resolving the final key.


### MessagePort receiver loader-family coverage — 2026-12-01

- Added a receiver-side regression for a transferred MessagePort whose worker-side receiver consumes `event.data` through classic `importScripts()` and dynamic `import()`, then forwards the ServiceWorker URL to a window-side MessagePort receiver for `navigator.serviceWorker.register()`.
- Each site must remain unresolved and none of the matching fixture files may become a local dependency edge. The test keeps the API contexts valid: `importScripts()` and dynamic `import()` run in the Worker; ServiceWorker registration runs in the Window. Sender-side message construction and transferred-port ownership do not establish that either receiver event is delivered or that any loader call executes.
- This complements existing Worker/SharedWorker/Worklet, DOM script insertion, structured-clone, and multi-hop MessagePort negative coverage without conflating their loader semantics.


### Validation correction — second-hop helper fixture — 2026-12-01

- The first CI attempt exposed a fixture-construction error in the new second-helper regression: its source-line array was joined with a literal backslash-plus-`n`, not actual newline separators. The analyzer therefore received malformed/nonrepresentative fixture text and the expected unresolved computed-property observation was absent.
- Corrected the fixture to use the same newline join convention as adjacent regression tests. No analyzer behavior or uncertainty policy was weakened.


### Native Promise provenance from async function calls — 2026-12-01

- Extended the bounded native-Promise proof to cover immediately invoked async function expressions and statically resolved async function bindings (including imported/local callable owners supported by the existing resolver).
- JavaScript async functions always return native Promises, including when their returned values are thenables that are assimilated by async semantics. This does not make a normal function returning a thenable native or transparent.
- Added positive callback-owner regressions for async function declarations, async arrow bindings, and async IIFEs, plus a negative ordinary function returning a custom thenable. The latter must remain `unresolved-opaque-thenable-callback-owner`.
- No dynamic callback arguments, non-async function return values, or opaque thenables are promoted.


### Async Promise regression fixture correction — 2026-12-01

- Corrected the new async-Promise test fixture's source-line join to use actual newline separators. The analyzer change remains limited to async function return semantics; this correction affects only fixture construction.


### Async callback owner test hardening — 2026-12-01

- The first CI attempt showed that the analyzer intentionally labels native Promise callback registrations by method (for example `.then`), rather than embedding the entire chained expression. The test had filtered on full expressions and therefore selected zero records even though all four async callbacks were resolved.
- Updated the assertion to verify the four callback identities directly.
- Added a reassigned async-function negative case. A declaration whose binding has any observed assignment is not accepted as a stable async Promise source; its subsequent `.then` remains opaque/unresolved.
- Tightened the analyzer to accept only stable identifier-bound async function owners (or direct async IIFEs), rejecting member-expression guesses and any binding/alias with observed writes.


### Async function reassignment guard — 2026-12-01

- The second CI run exposed an ESLint-scope global-script case: the callsite resolver used its exact-name fallback when no identifier binding was available, so the binding-key-only mutation guard did not see a reassignment of the async function declaration.
- Added a file-and-name write census alongside the binding-key write census. The async Promise proof now rejects a function name if any same-file assignment to that name is observed, including when scope analysis cannot supply a binding key. This is intentionally conservative for same-named shadowed declarations.
- The regression asserts the reassigned async function remains opaque, while stable async declarations, async arrows, and async IIFEs retain native-Promise callback ownership.


### Synchronous local Promise-return wrapper provenance — 2026-12-01

- Added a bounded return-summary rule for a statically resolved, stable same-file function identifier when its body has exactly one direct top-level `return` and that return expression is already proven to be a native Promise.
- This covers wrappers such as `runStudyMutation(...)` returning a locally tracked queue Promise without assuming arbitrary synchronous functions are Promise-producing.
- Added negative cases for a function returning a custom thenable and a conditional return whose Promise result does not cover every control-flow path. Both remain unresolved.
- Reassigned function names, imported/opaque return summaries, nested/conditional returns, multiple return sites, and non-Promise values are not promoted by this rule.


### Synchronous wrapper fixture newline correction — 2026-12-01

- Corrected the local Promise-return wrapper regression fixture to join its source lines with actual newline separators, matching the analyzer's other source fixtures. The proof rule is unchanged.


### Chrome MV3 Promise API return contracts — 2026-12-01

- Added a small exact-path allowlist for the observed Promise-returning Chrome APIs `chrome.tabs.query`, `chrome.windows.getLastFocused`, and `chrome.storage.local.get`, with their Promise overload arities.
- Promise inference is rejected when a callback argument is present, the global `chrome` identifier is shadowed, the member path is computed, or the method is assigned/deleted in the same file.
- Added positive Promise callback ownership tests for each API, a callback-overload case, an unknown API negative case, a shadowed-global negative case, and a same-file method-mutation negative case.
- This is a narrow MV3 API contract, not a blanket assumption that arbitrary Chrome/browser methods return Promises.


### Chrome API test isolation correction — 2026-12-01

- Isolated the method-mutation and shadowed-global negative cases into separate fixture files. The analyzer correctly invalidates a Promise API method for the entire source file if that method is reassigned anywhere in the file, so the positive API cases must not share a fixture file with the deliberate mutation.
- Corrected all fixture joins to actual newlines.


### Guarded Promise-valued Map provenance — 2026-12-01

- Added a conservative proof for const, empty `new Map()` bindings that do not escape and whose only uses are direct `get`, `set`, and `delete` calls. Every `set` value must already be proven to be a native Promise.
- A `Map.get()` result is not treated as always-present: it is recognized as a Promise only when assigned once to a local binding and used within a truthy `if` consequent (or the left side of a positive `&&` guard) for that exact binding.
- Added positive coverage for guarded Promise-lock reads, plus negative coverage for unguarded reads and Maps that escape through a return. Custom thenables, aliasing, mutation, computed method names, and other Map operations remain opaque.


### Promise-valued Map fixture correction — 2026-12-01

- Corrected the guarded Map regression's source-line joins to actual newlines and aligned the two negative assertions with their fixture line numbers. No inference rule changed.


### Promise Map scope-name correction — 2026-12-01

- The first CI attempt found a duplicate block-scoped `parents` declaration in the analyzer's enclosing per-file scope. Renamed the new Map-specific parent lookup to `promiseMapParents`; no provenance rule or test expectation changed.


### Additional Chrome MV3 Promise API contracts — 2026-12-01

- Expanded the exact-path allowlist for Promise-returning MV3 APIs observed in the lifecycle fixtures: `tabs.remove`, `storage.local.set/remove/clear`, `alarms.clear`, `scripting.unregisterContentScripts`, and `runtime.sendMessage`.
- Added direct callback-argument detection so the Promise overload is not selected when a function callback is passed, including the two-argument `runtime.sendMessage(message, callback)` overload.
- Existing guards remain: unshadowed global `chrome`, static dot-member path, no same-file method reassignment/deletion, and exact per-method argument ranges.


### Expanded Chrome API assertion correction — 2026-12-01

- Updated the positive `onStorage` callback count to account for all seven API methods in the expanded fixture and moved the unknown-API negative assertion to its actual fixture line. No analyzer behavior changed.


### Playwright extensionWorker.evaluate Promise provenance — 2026-12-01

- Added a narrowly scoped Promise return contract for `extensionWorker.evaluate(pageFunction[, arg])` in browser spec files, matching the existing execution-boundary model for that Playwright fixture.
- Requires a bound `extensionWorker` identifier, one or two non-spread arguments, and a function-valued pageFunction (inline or statically resolved). Same-file reassignment/deletion of `extensionWorker.evaluate` invalidates the proof.
- Added positive tests for inline and locally named page functions, plus negative cases for a differently named worker, a non-browser script, and a reassigned evaluate method.


### Playwright fixture negative-case isolation — 2026-12-01

- Separated the deliberate `extensionWorker.evaluate` reassignment into its own fixture file because the method-write guard intentionally invalidates the method for the entire file. Added an explicit bound-parameter shape for both positive and negative fixtures; the non-browser and differently named worker cases remain unresolved.
- Corrected the fixture source joins to actual newlines.


### Additional Chrome MV3 Promise API contracts — tabs, windows, and scripting — 2026-12-01

- Extended the exact-path Promise contract inventory for `chrome.tabs.get/create/update`, `chrome.windows.update`, and `chrome.scripting.executeScript/registerContentScripts/getRegisteredContentScripts`.
- Each entry has an explicit accepted argument count. Callback-overload calls remain outside Promise inference; same-file method reassignment/deletion and shadowed `chrome` roots remain rejected.
- Added paired positive callback-owner tests for all seven API methods and negative cases for callback overloads, a mutated scripting method, and a shadowed `chrome` binding.
- This extends callback-owner evidence only for documented MV3 Promise-returning APIs actually used by the suite. It does not generalize Promise semantics to unknown browser methods, thenables, or dynamic API names.


### Playwright page.evaluate Promise callback ownership — 2026-12-01

- Added a narrowly scoped Promise-return contract for bound `page.evaluate(pageFunction[, arg])` calls in browser spec files, parallel to the existing `extensionWorker.evaluate` rule.
- The page receiver must be a bound identifier named `page`; pageFunction must be inline or statically resolved; one or two non-spread arguments are allowed.
- Any same-file assignment/deletion of that receiver's `evaluate` method invalidates the inference. Other receiver names, production scripts, opaque thenables, and mutated methods remain unresolved.
- Added positive inline/named page-function callback tests and negative non-browser, differently named receiver, and reassigned-method cases.


### Playwright Promise scope-root correction — 2026-12-01

- The focused HARD-GATE run exposed that the Playwright `evaluate` Promise contract was never eligible: the analyzer stores absolute file paths, but the scope guard tested them with `file.startsWith('tests/')`.
- Corrected the guard to test the repository-relative path via `rel(root, file)`. This restores the intended `extensionWorker.evaluate` proof and applies the same bounded rule to `page.evaluate`.
- The rule still requires a bound named receiver in a browser `.spec.js`, a static function-valued first argument, no spread arguments, and no same-file mutation/deletion of that receiver's `evaluate` method. No production-script or arbitrary-object inference is added.


### Playwright fixture binding-map limitation — 2026-12-01

- The unified AST regression showed that the parser's binding map does not expose the custom `extensionWorker` fixture parameter in the synthetic browser-spec fixture, despite the exact receiver and page-function shape.
- Removed only that unsupported binding-map prerequisite. The rule remains limited to browser spec files, exact `extensionWorker`/ `page` receiver names, function-valued pageFunction arguments, one or two non-spread arguments, and no same-file method reassignment/deletion. Non-browser and differently named receiver cases remain unresolved.


### Playwright fixture assertion line correction — 2026-12-01

- The next CI run confirmed the two browser-spec `extensionWorker.evaluate` Promise registrations resolve. The remaining failure was only an off-by-one line assertion for the non-browser negative fixture (the call is on line 2, not line 3); corrected the expected line without changing analyzer behavior.


## Callback-owner continuation — 2026-12-01 (PR #1115)

- Re-open the two ScriptTagger queue sites as one repeated implementation pattern, while retaining each source location as a distinct observation.
- The queue starts as `Promise.resolve()`, passes an operation to both `.then()` branches, and is reassigned to the returned Promise's `.catch()` chain. The focused regression now models the mutable queue inside a returned object method and checks both positive callback identities.
- A separate custom-thenable queue fixture is a negative control. It must remain unresolved; no generic `.then()`/ `.catch()` promotion is allowed.
- This stage is pending HARD-GATE / selected AST validation. Do not count the regression as passed until CI confirms it.
- Continue the trackedLock wrapper separately: its `then(...args)` and `catch(...args)` forwarding is project-defined and must remain opaque unless its own wrapper implementation and callback ownership are independently proven.
- The older seven-observation census in this document is historical. Refresh the current unified-runtime callback-owner count from the latest audit output before reporting any current total; do not substitute the previously reported 523 observation count without reconciling its source/report and counting semantics.
- No production behavior, version metadata, or release artifact changes.


## TrackedLock and refreshed callback-owner continuation — 2026-12-01 (after merged PR #1115)

- PR #1115 was merged to `main` at merge commit `5349ff009742b68cad9542e9cc9f02e49463fd7e`. Its native Promise queue regression covers the mutable ScriptTagger queue chain `Promise.resolve() -> .then(operation, operation) -> .catch()` reassignment and verifies the exact statically supplied callback target set. This does not resolve the distinct `trackedLock` wrapper observations.
- The concrete wrapper site remains in `tests/browser/service-worker-lifecycle.spec.js`: `trackedLock.then(...args)` forwards to `gate.then(...args)`, and `trackedLock.catch(...args)` forwards to `gate.catch(...args)`. The wrapper is installed in `contentScriptInjectionLocks` and consumed through the lifecycle's lock protocol. Do not infer that the wrapper's callbacks are repository-owned merely because its implementation forwards to a native Promise.
- Next bounded question: can the analyzer prove a specific caller passes a known callback through this wrapper's rest parameter to the native Promise method? Calls made implicitly by Promise resolution / `await` do not expose statically authored callback identities and must remain unresolved. Explicit spread forwarding remains unresolved unless the spread array and each callback slot are proven with exact provenance.
- Add paired regressions for a transparent wrapper with explicit known callbacks, an `await`/thenable assimilation consumer, opaque rest/spread arguments, mutated wrapper methods, reassigned gate aliases, and a custom thenable. Only the exact fully proven explicit-callback case may resolve; all opaque or runtime-supplied callback cases must remain unresolved.
- Refresh the callback-owner report from a current full analyzer execution before quoting any total. Reconcile by exact `file:line:expression` observations and report duplicate callback-argument observations separately from unique source expressions. The older seven-observation and 523-observation counts are historical and not current baselines.
- Continue the remaining nested loader/generated-source census independently of callback work. Preserve separate classifications for Worker, SharedWorker, ServiceWorker registration, Worklet modules, `importScripts`, dynamic `import()`, DOM script insertion, Blob/data URLs, and runtime-generated source. Static fixture names and message payload strings are not execution edges.
- No production source, version metadata, or release artifact changes. Keep this cumulative PR draft and unmerged; selector-skipped checks are not passes.


## Callback-owner census and nested loader continuation — 2026-12-01

- Reworked the unified runtime report so it no longer emits only a 40-row sample. It now retains every unresolved callback-owner observation, groups observations by exact `file:line:expression:registrationApi` source location, reports duplicate observations separately, and includes per-file totals.
- Each group is joined to the corresponding callback-registration record and reports the callback label, statically known callback targets (if any), and ownership certainty. This is a reporting reconciliation, not a new inference rule: unknown callback identities remain unresolved and are not promoted from matching names or API labels.
- Added a regression for an interprocedurally forwarded but externally supplied callback. It asserts the exact source location, registration API, unresolved certainty, empty callback target set, and reconciled observation/location counts.
- Added a cross-boundary regression that keeps SharedWorker, importScripts, dynamic import, DOM script src/append/inline source, and AudioWorklet module loading as distinct inventory kinds. These paths do not create local execution edges merely because a fixture-like target name is present.
- Existing dedicated regressions continue to cover generated Worker Blob/data URLs and ServiceWorker Blob/data URLs, aliases, and reassigned URL values. Generated source remains unresolved; its embedded strings are not parsed as executable local modules.
- The current 137-observation figure is not repeated as a reconciled total until the updated full analyzer output runs. The new report will provide the exact observation count, unique source-location count, duplicate count, complete location groups, and per-file breakdown.
- No production source, version metadata, or release artifact changes. Keep PR #1116 draft and unmerged.


## Reconciled callback-owner and loader census — 2026-12-01

The unified runtime audit completed with 252/252 tests passing after SharedWorker was split into its own loader kind. Its refreshed callback-owner census reports:

- 137 callback-owner observations.
- 36 unique source expressions and 134 unique source locations.
- 3 additional observations at already-counted source locations. They occur at `tests/browser/scripttagger-global-injection.spec.js:289` (two callback arguments named `operation`), `:354` (two `operation` callback arguments), and `tests/browser/extension-lifecycle.spec.js:1709` (two callback observations at the same expression).
- Ownership classification: 131 opaque thenable callback owners, 4 unresolved callback-parameter owners, and 2 unresolved spread-forwarded callback owners.
- The 4 callback-parameter observations are `queue.then(operation, operation)` at ScriptTagger fixture lines 289 and 354. The callback parameter is supplied through the VM context used to run the extracted background script; the test harness does not provide a statically traversable source edge back to the caller. Keep unresolved rather than inferring ownership from the identifier `operation`.
- The 2 spread observations are `gate.then(...args)` and `gate.catch(...args)` at `tests/browser/service-worker-lifecycle.spec.js:3368` and `:3371`. These are the intentionally opaque `trackedLock` forwarding boundary.
- By file, 17 observations are in extension production files, 10 in `scripts/test-popup-cross-browser-rendering.js`, and 110 in browser tests. The largest test concentrations are service-worker lifecycle (37), optional-host-permission lifecycle (28), and replaced-tab lifecycle races (14). The production locations are 5 in `extension/background.js`, 4 in `extension/popup.js`, 4 in `extension/Tutorial.js`, 3 in `extension/blb-page-selection-button.js`, and 1 in `extension/content.js`.
- The 131 opaque thenable observations do not prove 131 custom thenables or defects. They are unresolved `.then/.catch` ownership sites, predominantly in test harnesses; exact API/Promise provenance is required before promotion.

The nested loader/generated-source inventory on this revision found 14 recognized sites:
- 13 `importScripts` startup imports in `extension/background.js:21`, each resolved to a local file.
- 1 unresolved Worker launch in `tests/browser/message-port-forwarding.spec.js:43`.
- 0 generated-source boundary observations in the repository inventory. This is a result of recognized patterns, not proof that no unrecognized runtime-generated execution exists.
- No extension production Worker/SharedWorker/ServiceWorker/Worklet dynamic target remained unresolved in this inventory. Synthetic regressions still ensure message-derived Worker/SharedWorker/Worklet targets and Blob/data-URL generated sources are not promoted to local execution edges.
- SharedWorker is now represented separately as `shared-worker-constructor` and generated SharedWorker sources as `generated-shared-worker-source`, rather than being merged into dedicated Worker categories.

The same validation reported cross-module inventory: 150 JavaScript modules analyzed, 230 cross-module links, 0 unresolved import/export links, 445 dynamic loader/process sites, 128 resolved dynamic execution edges, 1 unresolved dynamic site in reachable modules (the MessagePort forwarding browser fixture), and 0 definite-unreachable candidates. These counts are evidence inventories, not a dead-code proof.

Follow-on callback-owner work now targets the 17 production observations conservatively:
- Exact Promise contracts are being added only for documented Chrome `permissions.request/contains` and Web `navigator.clipboard.writeText`, with mutation/shadowing negatives.
- Synchronous wrappers are being widened only where every direct return path yields a proven native Promise and the function ends in a terminal return; wrappers with fallthrough or custom thenables remain unresolved.
- The two production Promise-lock Map paths in `extension/background.js` (runtime content-script registration locks and content-script injection locks) still require bounded Map-value provenance; do not resolve them from variable names or a `Map.get` call alone.
- The `suiteSettingsReadyPromise` and `refreshDoubleClickBlb` values injected into the page-selection module remain opaque across the module initializer parameter boundary unless the actual caller-to-parameter identity can be established.


## Post-reconciliation Promise and generated-loader pass — verified at 2e755801

The follow-up audit run completed **255/255 unified runtime tests** with zero failures. Relative to the earlier 137-observation baseline, exact Promise contracts and bounded synchronous-wrapper proof reduced the callback-owner census to:

- **128 observations** across **32 unique source expressions** and **125 unique source locations**.
- **3 additional observations at already-counted locations** (the two ScriptTagger queue lines each carry two callback arguments, plus the extension-lifecycle duplicate callback slot).
- Ownership classification: **122 opaque thenable**, **4 unresolved callback-owner**, and **2 unresolved spread-callback-owner** observations.
- 20 source files: 8 observations in extension production files, 10 in `scripts/test-popup-cross-browser-rendering.js`, and 110 in browser tests.
- The exact Promise contracts resolved the 4 popup permissions observations (`chrome.permissions.request/contains`) and 4 Tutorial clipboard observations (`navigator.clipboard.writeText`). The all-return-path native Promise proof resolved the `handleReplacedTabIdentity(...).catch` observation in `extension/background.js`.
- The four unresolved callback-owner observations remain the two `queue.then(operation, operation)` locations at ScriptTagger lines 289 and 354, where the callback parameter crosses the VM fixture boundary. The two spread-forwarding observations remain `trackedLock.then(...args)` / `trackedLock.catch(...args)` at service-worker-lifecycle lines 3368 and 3371.

The remaining 8 production observations at that verified revision are:
- `extension/background.js:3236`: the `runtimeContentScriptRegistrationLocks` queue's `previous.catch().then()` chain, whose Map value is reached through `map.get(id) || Promise.resolve()`.
- `extension/background.js:7813`: the guarded `contentScriptInjectionLocks` value's chained `.catch().then()` use. A follow-on change now propagates guarded Map provenance through chained Promise methods; its focused regression and full audit are pending on the current PR head.
- `extension/blb-page-selection-button.js:562`: a callback/Promise value injected through the page-selection module initializer.
- `extension/blb-page-selection-button.js:680`: the injected `suiteSettingsReadyPromise` chain.
- `extension/content.js:3556`: `ensureDoubleClickSettingsReady()`, whose Promise cache begins as `null` and is assigned a Promise before the returned cache is consumed. The analyzer has not yet proven that nullable-cache control flow.

The refreshed nested loader census at 2e755801 found 16 sites:
- 13 `importScripts` startup imports in `extension/background.js:21`, all resolved locally.
- One unresolved Worker constructor at `tests/browser/message-port-forwarding.spec.js:43`.
- One generated Blob-backed Worker source at the same location.
- One generated Blob URL message payload, `sinkUrl`, at `tests/browser/message-port-forwarding.spec.js:55`. It remains `unresolved-generated-source-payload`; the nested `new Worker(event.data.sinkUrl)` is inside generated source text and is deliberately not parsed as an executed static edge.
- This test already provides a real browser execution path for the nested Worker and transferred-port forwarding. The AST inventory records the outer generated Worker and the transferred nested Blob URL without claiming static reachability into the generated source.

The new immutable Blob URL alias tracking covers direct and const-aliased `URL.createObjectURL(new Blob(...))` and const Blob-value aliases across Worker, SharedWorker, ServiceWorker, Worklet, DOM script, dynamic import, and `importScripts`. Mutable aliases, shadowed URL/Blob globals, and same-file method mutation remain unresolved. SharedWorker constructors and generated SharedWorker sources remain distinct from dedicated Worker kinds.

Current follow-on on the same draft PR:
- Added guarded Promise Map provenance through chained `.then/.catch/.finally` methods, with a positive regression for a guarded Map value and negative controls for unguarded/escaped maps.
- The current head is awaiting its next HARD-GATE and browser validation run. Keep PR #1116 draft and unmerged; no production changes, version bump, or release.


## Latest verified callback and nested-loader state — 2026-12-01, head 8512147a

The current unified runtime audit passed **255/255 tests**. The guarded Promise Map chain extension resolved the two `extension/background.js:7813` observations without weakening the negative cases for unguarded or escaped Maps. The reconciled callback-owner census is now:

- **126 observations**, **31 unique source expressions**, **123 unique source locations**, and **3 duplicate observations at already-counted locations**.
- Ownership: **120 opaque thenable**, **4 unresolved callback-owner**, **2 unresolved spread-callback-owner**.
- 20 files: **6 extension production observations**, 10 in `scripts/test-popup-cross-browser-rendering.js`, and 110 in browser tests.
- The 4 callback-owner observations remain the two `queue.then(operation, operation)` VM-boundary sites at ScriptTagger lines 289 and 354. The 2 spread observations remain `trackedLock.then(...args)` and `trackedLock.catch(...args)` at service-worker-lifecycle lines 3368 and 3371.

The remaining 6 production observations are exactly:
- `extension/background.js:3236`: `runtimeContentScriptRegistrationLocks` uses `map.get(id) || Promise.resolve()`; its Promise queue value still needs bounded fallback-Map provenance.
- `extension/blb-page-selection-button.js:562`: injected `refreshDoubleClickBlb` callback/Promise provenance.
- `extension/blb-page-selection-button.js:680`: injected `suiteSettingsReadyPromise` chain (the `.then` and downstream `.catch` observations).
- `extension/content.js:3556`: `ensureDoubleClickSettingsReady()` returns a nullable Promise cache that is assigned before use; no cache-dominance proof has been added yet.

The current nested loader inventory has 16 observations:
- 13 local `importScripts` startup imports in `extension/background.js:21`.
- 1 unresolved outer Worker constructor and 1 generated Blob-backed Worker source at `tests/browser/message-port-forwarding.spec.js:43`.
- 1 unresolved generated Blob URL payload (`sinkUrl`) at `tests/browser/message-port-forwarding.spec.js:55`, reported as `generated-worker-message-payload`.
- The generated source string contains the nested `new Worker(event.data.sinkUrl)`; it is intentionally not parsed as static execution. The Blob URL payload is recorded but remains unresolved until runtime provenance is proven. The browser fixture separately exercises the nested Worker and transferred-port path.
- Generated-source classification remains distinct from payload classification. No generated source is promoted to a local file edge.

Latest checks at head 8512147a:
- HARD-GATE succeeded; unified runtime audit 255/255 passed.
- Latest-main ancestry succeeded; PR base still matches current `main`.
- Full Browser Concurrency Equivalence succeeded: checkpoint recovery validator and focused retired content-bundle listener race regression passed; the complete inventory/deep repetition stages were selector-skipped.
- References & Double-click workflow succeeded at the selector/gating level, but the individual feature groups and focused behavior tests were skipped.
- Package validation and general regression matrix were selector-skipped. Skipped jobs are not test passes.
- PR #1116 remains draft and unmerged. No production behavior changes, version bump, or release.


## Promise fallback Map and classic-script initializer provenance — 2026-12-01

- Added bounded Promise-queue fallback Map recognition for map.get(key) || Promise.resolve().
- A Map is eligible only when it is a non-escaping const native Map whose observed uses are limited to get, set, and delete; every insertion/replacement and every initial iterable entry must carry a proven native Promise. Deletion is safe because the fallback path supplies a native Promise when the key is absent.
- Rejected Map escapes, method replacement, spread/opaque writes, unsupported constructor iterables, non-Promise initial entries, and direct unguarded get() without a Promise fallback. If post-scan write validation rejects a candidate, dependent Promise aliases/chains are invalidated.
- Added regressions for an empty queue, seeded Map initialization, insert/replace/delete, fallback retrieval, escaping and mutated Maps, opaque and non-Promise initial values, and direct unguarded retrieval.
- Added a classic-script initializer prepass constrained to one manifest content-script group, script execution order, one IIFE-published initializer, one unique later callsite, exact destructured-property/argument mapping, and immutable caller provenance. It follows const Promise aliases and unique non-spread nested helper parameter forwarding; it also maps immutable function aliases to their actual function declarations.
- Added positive regressions for nested helper forwarding, Promise aliases, and async function aliases. Negative controls retain uncertainty for name-only matches, reassignment, conflicting callers, and reversed manifest order.
- This implementation is committed on PR #1116. Latest fresh validation on head c1728c7: the unified dynamic-runtime suite passed 261/261 tests; repository, symbol, owner, computed, cross-module, metaprogramming, runtime, and unified AST audit sections completed and checkpointed; HARD-GATE passed; Full Browser Concurrency Equivalence passed; References & Double-click passed; latest-main ancestry passed. Package validation and focused regression groups were skipped by the selector and are not claimed as executed. No production behavior, version metadata, or release artifact changes.

- Final JavaScript syntax parsing of both the unified analyzer and its regression test file succeeded on head e4a315c9. This is syntax validation only; the Node test suite and repository audit remain pending a fresh workflow execution.

- Refined classic-script function alias recovery after fresh tests exposed missing binding references for some top-level script-global declarations. Recovery is restricted to immutable const aliases in the same Program scope as exactly one top-level function declaration; duplicate declarations and reassigned aliases remain unproven. Nested parameter forwarding now follows that proven alias.
- Expanded the Promise-queue regression to exercise an actual Map replacement and a fallback retrieval after deletion, including callback ownership from the fallback Promise.

- Unknown initializer callers are now conservatively detected through escaped globalThis/window/self module objects and initializer-function aliases. Immutable global-root aliases and immediately-invoked parameter forwarding are traced by binding identity; ambiguous or escaping access blocks transfer.
- Promise-queue Map proofs are invalidated when Map constructors or relevant prototype methods are reassigned or reflectively mutated in any manifest content-script group, not just in the file containing the Map instance.
