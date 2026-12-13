# Indirect Runtime Reachability Audit — Next Follow-up

This checklist carries forward the unfinished cumulative repository-wide audit after PR #1096 (merged as `abe77a70bd3aaa50ecd8d6150c7fe1e7deb6c5e7`). PR #1096 completed the scheduler callback-rooting regression correction and the sensitive-site classifier additions. Do not repeat those completed changes unless new evidence exposes a regression.

## Completed in PR #1096

- [x] Add conservative native scheduler callback-root handling for `queueMicrotask`, `requestAnimationFrame`, and `requestIdleCallback`.
- [x] Add positive coverage for native scheduler callbacks and negative coverage for a locally shadowed scheduler name, with correct lexical scope across separate source files.
- [x] Expand sensitive-site classification for requested domain families and browser-internal `chrome://` and `brave://` schemes.
- [x] Validate the merged head with HARD-GATE, ZIP integrity, References & Double-click, browser concurrency equivalence, and latest-main ancestry. Focused regressions and Performance were skipped by CI selection, not reported as failures.

## Completed in PR #1097

### Implementation and initial validation

Verified on implementation commit `cca4967a1e8c773617e247d95ff5a5ee9a7caec8`:

- [x] Add native `scheduler.postTask`, `setImmediate`, and `process.nextTick` callback-root recognition to the runtime-flow audit.
- [x] Add positive callback-registration and asynchronous-scheduling fixtures for those native APIs.
- [x] Add negative fixtures for locally declared/shadowed scheduler, process, and `setImmediate` names; include named callback references as well as inline callbacks.
- [x] Include function parameters in the local-binding inventory so locally shadowed `Promise` and `Object` names are not mistaken for native globals.
- [x] Add deterministic unified-reachability coverage for reversed module discovery order.
- [x] Confirm fixed-point/cycle termination coverage remains in the runtime-flow audit.
- [x] Validate the change-based AST audit scope selector and input fingerprinting tests.
- [x] Confirm generated-source boundary coverage exists for eval/Function, string timers, VM, inline scripts, and Blob workers. Source-map parsing is not applicable to the current repository layout: no source-map artifacts or bundler pipeline were found.

### Additional audit review and regression coverage

Verified on final implementation/test head `80586917574d93e26e52b60de627a7627084e460`:

- [x] Review behavioral invocation paths beyond direct call edges, including callbacks, event handlers, native schedulers, collection mappers, object/array/Map/Set containers, Promise chains, and sync/async iterator protocols.
- [x] Review cross-module callback ownership coverage for aliases, wrapper chains, imported/re-exported functions, object event handlers, callback factories, and multiple known callers. Unknown or conflicting owners remain explicitly uncertain.
- [x] Review loader coverage and record supported and unresolved cases in the inventory below.
- [x] Review generated-source boundaries: eval/Function, string timers, Node VM, WebAssembly, inline scripts, Blob workers, and message-driven worker loading remain explicit boundaries or scoped uncertainty where static targets cannot be established. Source maps remain not applicable to the current repository layout.
- [x] Inventory invocation primitives and callback containers with proven, uncertain, and not-currently-modeled classifications below.
- [x] Add focused negative coverage for reassigned `scheduler`, `process`, and `setImmediate` aliases.
- [x] Verify unknown callers, ambiguous callback ownership, reassigned listener objects, and dynamic registry access remain unresolved in the existing unified audit fixtures.
- [x] Add deterministic declaration-order coverage in addition to module-discovery-order determinism and fixed-point cycle termination.
- [x] Review remaining repository-wide findings; computed-property and reflection boundaries remain explicitly uncertain rather than being promoted to proven reachability.
- [x] Validate change-based selection and fingerprinted checkpoint behavior. The final run selected eight AST sections; their input fingerprints changed because the edited JavaScript test files are themselves scanned inputs, so all eight ran rather than being reused. Each selected section recorded a passed checkpoint.
- [x] Avoid unnecessary execution of unrelated executable-source audit coverage; that section was not selected because no extension source files changed.
- [x] Report selected, skipped, passed, and failed sections separately.
- [x] Run targeted audit tests, selected repository-wide audits, and required CI gates on the final PR head.

## Coverage inventory

| Area | Proven/static coverage | Uncertain or not currently modeled |
|---|---|---|
| Callback invocation | Direct calls; immutable aliases; local and cross-module wrappers; imports/re-exports; callback factories; known event listener owners; Promise executors/handlers; timers and native scheduler callbacks; observer and lifecycle callbacks | Unknown callers, conflicting owners, computed callback registries, external contracts without a statically known owner |
| Callback containers | Object/array properties; Map/Set storage and retrieval; collection callback parameters; Promise aggregate results; WeakRef; FinalizationRegistry holdings; sync/async iterables, generators, iterator protocol values; class instance properties | Dynamic keys and runtime-dependent container mutation where the owner/value cannot be established |
| Reflection and metaprogramming | Statically named Object/Reflect operations and selected immutable aliases; explicit Proxy/Reflect boundary detection | Dynamic computed API names, reflective enumeration, Proxy-mediated access, uncertain prototype/descriptor mutations |
| Module loading | Static imports/re-exports; literal and statically composed dynamic imports; CommonJS require/module.require/createRequire aliases; package self-references, imports, exports, and conditional mappings | Nonliteral/dynamic specifiers, unknown package targets, external runtime resolution, reassigned or shadowed loader bindings |
| Browser and worker loading | `importScripts`; Chrome `scripting.executeScript` file lists and registered content scripts; Worker/SharedWorker; ServiceWorker; Worklet; DOM script injection; HTML script entrypoints | Dynamic worker/service-worker/worklet URLs, message-driven worker loading, inline generated source and Blob worker bodies |
| Process and automation roots | Node child-process fork/spawn targets; Node command roots in workflows and composite actions; shell working-directory roots | Dynamic command strings and launch targets that cannot be statically resolved |
| Generated source | Static recognition of eval/Function and string-timer boundaries; Node VM and WebAssembly boundary reporting; inline script and Blob worker uncertainty | Runtime-generated source whose contents or origin are not statically available; source-map tracing is not applicable until a source-map-producing pipeline exists |

The inventory describes what the current analyzers can establish; it is not a claim that reflective, computed, external, or runtime-generated behavior is fully resolved. Preserve those boundaries as uncertain unless new static evidence justifies a stronger classification.

## Additional findings resolved in the current PR head

- [x] Resolve a DOM listener function stored by one direct assignment when the assignment precedes registration in the same lexical block. Permit null-only cleanup writes in separate blocks, but reject multiple function assignments, non-null writes, ambiguous conditional-block assignments, use-before-assignment, wrapper calls before assignment, and null clears between assignment and registration.
- [x] Resolve the third parameter of an unshadowed `chrome.runtime.onMessage.addListener` callback as the API-supplied `sendResponse` callback. The binding is not promoted if it is reassigned; arbitrary parameters named `sendResponse` and shadowed `chrome` namespaces remain unresolved.
- [x] Add positive and negative regression fixtures for both callback-owner improvements.
- [x] Confirm the actual `pageButtonStartupListener` cleanup pattern is covered: its callback assignment and registration share the same block, while its null reset occurs in the separate cleanup function.
- [x] Confirm the `.then(sendResponse)` callback owner in the background message listener is resolved from the Chrome API contract. A general Promise-return summary for `runMasterToggle` is not required to establish this callback identity.
- [x] Propagate bounded string-array values through known local/imported function parameters, including default parameter values and multi-hop wrapper calls.
- [x] Union distinct, fully known array callsite values as a conservative reachability over-approximation; reject array propagation when a parameter is reassigned, mutated, or supplied by any unknown caller.
- [x] Treat unshadowed `Array.isArray(files)` and `JSON.stringify(files)` as read-only checks for the bounded loader array; arbitrary unknown functions and array-mutating methods do not qualify.
- [x] Resolve the actual runtime registration file list from `contentScriptFilesForTab` through `ensureRuntimeContentScriptRegistered` and `registerRuntimeContentScriptForPattern`. The function-return summary covers 24 possible script files, including the full bundle and both redirect-only handlers.
- [x] Add positive and negative fixtures for bounded array forwarding, mutation, unknown callsites, and read-only validation/serialization.

## Additional safety coverage

- [x] Reject bounded-array propagation when a function parameter is mutated directly or through a local alias such as `const alias = files; alias.push(...)`.
- [x] Propagate mutation uncertainty backwards through known local wrapper calls. If a wrapper forwards its array parameter to a known helper that mutates the corresponding parameter, the wrapper parameter is no longer treated as a stable static file list.
- [x] Add focused negative fixtures for direct mutation, local-alias mutation, transitive mutation through a known local helper, and unknown caller inputs. The positive production-pattern fixture continues to prove the non-mutating forwarding chain resolves.

## Final-head validation — `59d9521bbdcdad4de79a6b7784c4f914da47c8f0`

- **Selected and passed:** symbol (17), repository (6), owner (49), cross-module (132), runtime-flow (169), unified runtime (176), computed-property (15), and metaprogramming (26) AST test cases. All eight selected sections recorded passed checkpoints; no selected section failed.
- **Audit selection:** all eight selected AST sections ran because the changed analyzer and test files had changed input fingerprints. The executable-source audit section was not selected because no extension production source changed.
- **Passed CI gates:** HARD-GATE, References & Double-click, latest-main ancestry, and Full Browser Concurrency Equivalence.
- **Additional passed jobs within concurrency validation:** focused retired content-bundle listener-race regression and checkpoint-recovery validator unit tests.
- **Skipped by workflow selection:** Focused regressions, Master-Toggle Registration Diagnostics, Package validation, and unrelated/deep browser stages. Skipped jobs are not reported as passes or failures.
- **Failed selected sections:** none.
- No extension production source was changed; no separate production smoke test was required by this audit-only change.

## Specific unresolved findings retained from the repository scan

These are 15 test-only `unresolved-external-callback-owner` observations, not production defects. They remain uncertain until the analyzer can establish the exact callback contract and ownership without guessing:

- `tests/browser/extension-lifecycle.spec.js:723`: `chrome.scripting.getRegisteredContentScripts.apply`; the wrapper forwards an argument array through `Function.prototype.apply`.
- `tests/browser/replaced-tab-lifecycle-races.spec.js:295`: `chrome.tabs.sendMessage.apply`; the wrapper forwards an argument array to the Chrome API.
- `tests/browser/site-registration-opt-out-race.spec.js:27`: another `chrome.scripting.getRegisteredContentScripts.apply` wrapper.
- `tests/browser/scripttagger-global-injection.spec.js:289,354`: `queue.then`; the queue is a Promise chain reassigned through `.catch`, but this test-local Promise-like variable flow is not yet modeled as a callback owner.
- `tests/browser/service-worker-lifecycle.spec.js:3371`: `gate.catch`; this is a custom then/catch wrapper over a Promise gate, not a direct native Promise binding.
- `tests/browser/source-page-collector-behavior.spec.js:41,123,221,343,480,542,593`: `chrome.runtime.onMessage.addListener` receives callbacks stored on `globalThis` properties. The Chrome listener API contract is known, but resolving these property-backed callback values is not yet modeled.
- No `test.setTimeout` callback-owner observation appeared in the final audit output; it is not carried as an unresolved finding.
- Computed-property access, reflection, external callback contracts without a statically known owner, and runtime-generated source remain conservative uncertainty boundaries.

## Carried-forward checklist status

- [x] Classify remaining test-only `.apply`, Promise-like `.then/.catch`, and global-property callback samples by their observed source and API contract; leave unresolved cases explicit.
- [x] Review behavioral invocation paths newly exposed by this audit and add focused positive/negative fixtures before recognizing new paths.
- [x] Review cross-module callback ownership, wrapper propagation, aliases, re-exports, callback containers, and iterator protocols.
- [x] Review repository-used module/browser loaders, including dynamic/static imports, CommonJS loaders, `importScripts`, Chrome script injection/content scripts, workers, service workers, worklets, and DOM script injection.
- [x] Review generated-source/template-origin handling. No statically analyzable source-generation build pipeline is present in the current repository; retain uncertainty for runtime-generated sources.
- [x] Review source-map applicability. No source-map-producing pipeline or source-map artifacts are present in the current repository; revisit if that changes.
- [x] Review computed-property and reflection findings; preserve conservative uncertainty rather than promoting unproven paths.
- [x] Validate change-based audit selection, input fingerprinting, and checkpoint backup/restore. The checkpoint recovery validator passed. All eight AST sections ran on the final implementation head because their JavaScript inputs changed; no unchanged-section reuse is claimed.
- [x] Avoid unrelated full-audit reruns: executable-source coverage was not selected because production source did not change; unrelated/deep browser stages were skipped by workflow selection.
- [x] Run targeted audit tests, selected repository-wide AST audits, and required CI gates on the final implementation/test head.

No further implementation task from this carried-forward tranche remains open. The unresolved samples above are intentionally retained as uncertainty, not silently treated as completed reachability.

## Validation constraints

- Do not weaken existing conservative unresolved-boundary behavior to make tests pass.
- Do not add a cache or lock optimization without measuring it against the recorded baseline.
- Keep unrelated browser suites out of audit-only changes unless the changed code affects them.
- Require current-head required checks and latest-main ancestry before merge.
- No version bump or release is included or authorized.
- Do not include unrelated site-specific references in the PR scope.

## Next tranche — callback ownership through test harness wrappers

This tranche starts from merged main at `8653c26462e6dc8703adf28e4077097552ddaacf`. It carries forward only the observations that remain uncertain after PR #1097; it does not reclassify them as production defects.

### Carried-forward observations

- [x] Inspect the `.apply()` wrappers around `chrome.scripting.getRegisteredContentScripts` and `chrome.tabs.sendMessage`. The first two are promise-based data/options forwarding; the dynamic `sendMessage.apply` rest-argument wrapper remains an unresolved forwarding boundary, not a proven callback registration.
- [x] Inspect Promise-like reassignment patterns in `queue.then(...)` followed by `queue = result.catch(...)` and the custom `gate.catch(...)` wrapper. The native Promise queue's inline rejection handler is understood; the custom thenable remains unresolved.
- [x] Inspect Chrome message-listener callbacks stored on `globalThis` properties and implement bounded same-block, prior-write resolution with ambiguity and reflection guardrails.
- [x] Re-run the repository-wide finding inventory and record remaining callback-owner observations by source location and uncertainty reason.
- [x] Add positive and negative fixtures for newly supported property patterns and unsupported `.apply()`/mutation cases, including multiple writes, dynamic keys, reflection, shadowing, and data-only arguments.
- [x] Preserve unresolved status for dynamic property keys, external Promise-like objects, ambiguous callback ownership, and unknown mutation.
- [x] Run focused audit tests, fingerprint-selected AST sections, and current-head required CI gates; report selected, reused, skipped, passed, and failed separately.

### Initial source review

- [x] Confirmed the `.apply()` sites at `tests/browser/extension-lifecycle.spec.js:723` and `tests/browser/site-registration-opt-out-race.spec.js:27` wrap `getRegisteredContentScripts` and forward an argument array; they are not automatically evidence of a callback argument.
- [x] Confirmed `tests/browser/replaced-tab-lifecycle-races.spec.js:295` is a separate `chrome.tabs.sendMessage.apply` wrapper and requires inspection of its argument array before classifying it as callback registration.
- [x] Confirmed the Promise-like queue reassignment sites at `tests/browser/scripttagger-global-injection.spec.js:289,354` and the custom gate catch site at `tests/browser/service-worker-lifecycle.spec.js:3371`.
- [x] Confirmed seven source-page collector fixtures store message callbacks on named `globalThis` properties before registering those properties with `chrome.runtime.onMessage.addListener`.
- [x] The initial inventory commit made no analyzer change; the later bounded resolver implementation and its validation are documented below.

### Guardrails

- Do not infer that a method named `then` or `catch` is a native Promise contract without evidence.
- Do not treat every final argument to `.apply()` as a callback; inspect the literal/known argument list and API signature.
- Do not resolve `globalThis` property callbacks when writes are ambiguous, reassigned, dynamically keyed, or exposed to unknown mutation.
- Do not modify extension production behavior merely to reduce test-only uncertainty.
- No version bump, release, or merge without explicit authorization.

### Contract findings from focused source inspection

- [x] The two `chrome.scripting.getRegisteredContentScripts.apply(chrome.scripting, args)` sites only forward the API's filter/options arguments. The wrapped API is promise-based in these tests; these sites are not callback registrations and should not be "fixed" by treating the final data argument as a callback.
- [x] The `chrome.tabs.sendMessage.apply(chrome.tabs, args)` site forwards a dynamic rest-argument list. The source does not prove whether an optional callback is present at every callsite, so callback ownership remains unresolved until the argument list and invocation sites are traced.
- [x] The `queue.then(operation, operation)` / `queue = result.catch(() => {})` pattern is a native Promise chain used for queue recovery. It is not evidence that the `.catch()` receiver itself is a callback owner; the registered callback is the inline rejection handler.
- [x] The `trackedLock.catch(...args)` test wrapper delegates to a native Promise's `gate.catch(...args)`, but the lock-map value is a custom thenable object. Do not infer that arbitrary `.catch()` methods are native Promise contracts.
- [x] Trace the `chrome.tabs.sendMessage.apply` wrapper and its forwarding contract; the dynamic rest-argument array does not establish a statically bounded callback position, so it remains unresolved.
- [x] Determine that the custom thenable wrapper is a test-only external boundary; no generic `.then()`/`.catch()` callback-container rule is justified.
- [x] Add bounded static global-property callback resolution for the seven collector fixtures, constrained to a single known write before registration in the same callback block and invalidated by ambiguous/reflective writes.

### Bounded global callback-property ownership implementation

- [x] Add a narrow resolver for callbacks assigned directly to a static property on an unshadowed `globalThis`, `window`, or `self` root and then passed as a callback in the same lexical block.
- [x] Require exactly one statically visible property write, with a known function owner and a write that precedes the registration. Multiple writes, unknown computed writes, reflective `Object.assign`/`Reflect.set` mutation, or a shadowed global root do not resolve.
- [x] Add positive coverage for a uniquely assigned `globalThis` callback property.
- [x] Add negative coverage for multiple writes, dynamic property writes, writes after registration, conditional writes in a different block, reflective mutation, and a shadowed `globalThis` parameter.
- [x] Run the focused unified audit tests, correct the `.apply()` false positive found by the suite, and verify the final focused result.
- [x] Confirm the seven existing source-page collector fixtures resolve only where their assignments meet the single-write/same-block constraints; none remain in the callback-owner uncertainty inventory.

### Remaining callback-owner boundaries

- [x] The `chrome.tabs.sendMessage.apply(chrome.tabs, args)` wrapper in `tests/browser/replaced-tab-lifecycle-races.spec.js` forwards a dynamic rest-argument array. No statically bounded callback position is established by that wrapper; retain uncertainty rather than treating the final `.apply()` argument as a callback.
- [x] The queue's `result.catch(() => {})` is an inline rejection callback on a native Promise chain; it does not establish ownership for an arbitrary `.catch()` receiver.
- [x] The content-script lock-map test value is a custom thenable forwarding to a native Promise. Its `.then()`/`.catch()` surface remains a custom external boundary unless a stronger, repository-specific contract is proven.
- [x] Add a focused `Reflect.set(globalThis, dynamicKey, value)` negative fixture and confirm it invalidates global callback-property resolution.
- [x] Re-run fingerprint-selected AST sections and current-head required CI; the exact inventory and remaining uncertainty are recorded below, with skipped manual-only browser stages distinguished from passes.

- [x] Add a `Reflect.set(globalThis, dynamicKey, value)` negative fixture and a data-only/shadowed `chrome.tabs.sendMessage.apply` fixture. These remain unresolved/non-callback cases rather than being promoted to callback roots.


### Source-page collector callback fixture verification

- [x] Re-inspected all seven source-page collector callback fixtures in `tests/browser/source-page-collector-behavior.spec.js`.
- [x] Each fixture assigns its callback directly to a static `globalThis` property and registers that same property from the same `extensionWorker.evaluate(() => { ... })` callback block.
- [x] Two fixtures reuse the `__blbSourceCollectorCapture` property name, but they are separate callback blocks with independent single writes. The resolver now scopes write uniqueness to the registration's lexical callback block, so this legitimate reuse does not create a false ambiguity.
- [x] Added a regression fixture proving that the same global property name can be resolved independently in two distinct callback blocks.
- [x] Confirm the repository inventory reports all seven collector registrations as resolved; the current-head CI reused the matching passed audit checkpoint.


### `.apply()` callback-argument correction

- [x] The previous focused test exposed a false positive: the analyzer treated the final argument to `Function.prototype.apply` (the argument-list array) as if it were the callback itself.
- [x] Exclude `.apply()` from direct extension-API callback registration inference. Its argument-list contents may be dynamic and the callback slot is API-signature-dependent; do not infer ownership from the array expression.
- [x] Preserve `chrome.tabs.sendMessage.apply(chrome.tabs, args)` as an unresolved forwarding boundary rather than a callback registration.
- [x] Add the focused regression covering data-only forwarding and a shadowed `chrome` namespace.
- [x] Confirm the corrected unified audit tests passed 183/183 and the selected repository AST audit sections passed; the unchanged current-head inputs reused their matching passed checkpoints.
- [x] Confirm all seven collector registrations resolve as expected in the latest completed repository finding inventory.


## Callback-owner continuation — validation results on `5b474ecda8fba9940301f66d5c3383995967a156`

- [x] Focused unified runtime-reachability suite passed: **183 tests, 183 passed, 0 failed**.
- [x] Selected computed-property audit passed: **15 tests, 15 passed, 0 failed**.
- [x] Selected metaprogramming audit passed: **26 tests, 26 passed, 0 failed**.
- [x] Selected repository-wide AST audit sections completed and recorded passed checkpoints; no selected AST section failed.
- [x] Current inventory no longer reports `unresolved-external-callback-owner` observations in `tests/browser/source-page-collector-behavior.spec.js`. The seven previously identified global-property collector registrations are therefore resolved by the bounded resolver; the source file still has a separate unresolved dynamic-execution boundary, which is not a callback-owner finding.
- [x] The unified audit inventory still reports one test-only unresolved callback-owner observation in `tests/browser/service-worker-lifecycle.spec.js` and four in `tests/browser/scripttagger-global-injection.spec.js`. These are the custom thenable and Promise-like queue boundaries already inspected; they remain intentionally unresolved rather than being guessed as native Promise contracts.
- [x] The `.apply()` wrappers are no longer misclassified as direct callback registrations. The `getRegisteredContentScripts` wrappers forward data/options; the `sendMessage.apply` wrapper remains a dynamic argument-list forwarding boundary.
- [x] Full Browser Concurrency Equivalence workflow's focused retired content-bundle listener-race regression passed, and checkpoint-recovery validator unit tests passed.
- [x] Latest-main ancestry check passed.
- [x] Deep browser concurrency stages are manual-dispatch-only; PR validation ran the focused lifecycle-race and checkpoint-recovery tests successfully, while the deep stages remain explicitly unrun and are not represented as passes.
- [x] The initial run skipped the regression matrix/package validation; a subsequent explicitly requested HARD-GATE run passed package validation and all three deterministic regression groups on the current PR head.

### Remaining evidence-based boundaries

- [x] Retain the dynamic `chrome.tabs.sendMessage.apply` argument-list as an unresolved forwarding boundary; no safe callback position can be inferred from the current dynamic array.
- [x] Retain the custom `gate.catch(...args)` thenable contract as unresolved; the custom lock value is not itself proven to be a native Promise.
- [x] Retain the Promise-like queue callback-container modeling question as unresolved even though the specific queue recovery uses a native Promise chain; no generic `.then/.catch()` ownership rule is justified.
- [x] Preserve all reflection, dynamic-key, computed-property, and unknown-mutation uncertainty guardrails.
- [x] No extension production behavior, version metadata, or release artifacts changed. PR remains draft and unmerged pending explicit merge authorization.


## Current-head validation follow-up — `8e80ca13da2bed35c6efd2a501081d6bd0357222`

Triggered the full deterministic HARD-GATE suite using the repository's `ci-run-hard-gate` label. The PR head and base were unchanged.

- [x] HARD-GATE completed successfully: [run 46150884973](https://github.com/arunamalrajmca/blb-suite/actions/runs/46150884973).
- [x] Package validation passed, including the package regression group, KJV corpus/search-index integrity, build/module-contract validation, selector decision tests (**127/127**), and CI browser-routing inventory contract (**61 browser specs** covered).
- [x] All deterministic regression groups passed: selection (**20/20**), resolver (**9/9**), and features (**17/17**).
- [x] Repository AST audit job passed. All eight relevant AST sections reused matching successful checkpoints because their fingerprinted inputs were unchanged; executable-source audit was not selected because no extension production source changed.
- [x] References & Double-click PR workflow passed: [run 46150885062](https://github.com/arunamalrajmca/blb-suite/actions/runs/46150885062).
- [x] Latest-main ancestry had passed on this unchanged head; base remains `8653c26462e6dc8703adf28e4077097552ddaacf`.
- [x] The focused browser-concurrency PR workflow had already passed its retired content-bundle listener-race regression and checkpoint-recovery validator tests.
- [x] Deep full-inventory concurrency stages remain manual-dispatch-only and were not run. This is recorded as a limitation, not a pass or failure; no extension production behavior changed.
- [x] No version bump, release, or production extension change was introduced.


## Follow-up callback-owner boundary review

This follow-up re-inspected the remaining Promise queue and custom-thenable samples after #1098. The goal is to distinguish a known callback passed through a local wrapper from a callback value whose caller is outside the statically analyzed source.

- [x] In the ScriptTagger destination-manager fixtures, the queue is initialized with Promise.resolve() and chained with queue.then(operation, operation); the recovery assignment is queue = result.catch(() => {}). The queue itself is a native Promise in the fixture, but operation crosses the vm.runInNewContext extraction boundary and the audit source does not establish its owner at that callsite. Keep those two handler-owner observations unresolved.
- [x] In the overlapping-activation lifecycle fixture, trackedLock is an intentionally custom thenable whose then and catch forward to a native gate Promise. The catch(...args) forwarding call has a spread argument list; it does not prove the callback value or its owner. Keep that forwarding observation unresolved rather than treating the wrapper object as a native Promise.
- [x] Add a focused analyzer regression that proves a callback passed through a same-module Promise queue helper resolves when the callsite names a known function, while opaque queue parameters and spread-forwarded custom-thenable handlers remain unresolved.
- [x] Re-inspect the replaced-tab race wrapper: chrome.tabs.sendMessage is temporarily wrapped to count and gate calls, then invokes the saved native API with original.apply(chrome.tabs, args). The rest-argument array can contain optional API arguments; this test wrapper does not establish a fixed callback slot. Preserve the apply exclusion and do not infer callback ownership from the array.
- [x] No production change is justified by these test-harness-only observations. No generic then/catch receiver rule or dynamic apply argument inference was added.

The remaining uncertainty is intentional: statically known Promise callback callsites are resolvable, while the VM-crossing operation parameter, custom thenable spread-forwarding, and dynamic API argument list remain unresolved. This is a narrower evidence statement, not a claim that all callback owners are statically known.

## Source-page collector test-harness VM boundary — reviewed after #1100

The remaining `unresolved-dynamic-execution` observation in
`tests/browser/source-page-collector-behavior.spec.js` is the
`vm.runInNewContext` call in the startup-registration cleanup test.

- The executed text is assembled from `helperMatch[0]`, extracted by a fixed,
  anchored regular expression from one of three literal module names:
  `source-page-collector.js`, `kings-bible-collector.js`, or
  `webster-collector.js`.
- Each file path is resolved beneath the repository's `extension/` directory.
  No page content, browser message, URL parameter, user input, or network
  response contributes to the executed source.
- The VM sandbox exposes only a small test double for `document`,
  `setTimeout`, and `clearTimeout`; it does not inject Node's `require`,
  `process`, filesystem, or network clients.
- The VM is used to execute the actual startup helper definitions so the test
  can assert that cleanup removes pending DOM-ready listeners and retry timers.
  This is test-only execution of repository-owned source, not an extension
  runtime path or a production dynamic-code sink.
- A one-second VM execution timeout now bounds accidental synchronous hangs.

**Disposition:** retain the analyzer's conservative `unresolved-dynamic-execution`
classification. The current analyzer cannot prove the provenance and contents
of the interpolated source string, and suppressing the finding based only on
this test's present allowlist would create a fragile special case. No analyzer
rule or production change is justified. Revisit if the test starts incorporating
external or runtime-generated source, or if the harness gains broader sandbox
capabilities.


## Dynamic-code generation audit continuation — global-object access

Reviewed after PR #1101 on main `a10f76c86d41e05d0b4a21a4ccbaacd3505265f6`.

- [x] Re-inspect the metaprogramming audit's dynamic-code-generation recognizer and its scope-aware handling of direct `eval(...)` and `Function(...)` calls.
- [x] Add recognition for statically named `eval` and `Function` properties accessed through unshadowed `globalThis`, `window`, and `self`, including literal computed properties such as `window['Function']`.
- [x] Require the global-object root identifier to be unresolved in the lexical scope analysis, so a locally shadowed `globalThis`, `window`, or `self` is not mislabeled as the host global.
- [x] Add positive fixtures for dot and literal-computed property access and a negative fixture for a shadowed global-object parameter; correct the fixture's newline separator to exercise three separate statements.
- [ ] Continue inventorying aliases copied from global code-generation APIs (for example, `const compile = eval`), reassigned aliases, destructured globals, reflective property access, and indirect constructor chains. Do not infer alias identity without binding and mutation evidence.
- [ ] Compare the executable-source inventory with the metaprogramming census so every detected execution boundary has a documented classification and no parse failure silently drops a file.
- [ ] Run focused analyzer tests, selected AST audits, and required current-head CI; distinguish skipped jobs from passes.

**Current scope limitation:** this change detects direct calls through statically named global-object properties. It does not claim to resolve copied aliases, dynamic property names, reflective access, or arbitrary constructor chains. Those remain explicit follow-up audit targets; no production extension behavior or version metadata is changed.


### Review-driven corrections for global-object access

- [x] Ensure global-object `eval`/`Function` calls themselves trigger lexical shadow analysis, even when they are the only relevant construct in a file.
- [x] Restrict detection to a direct property on the global-object identifier; nested paths such as `globalThis.plugin.eval()` are not the global eval API.
- [x] Add regression tests for scope-analysis activation and nested-property false positives.


## Dynamic-code generation alias and executable-source census — continuation after #1102

- [x] Record direct copied aliases from unshadowed `eval` and statically named `globalThis/window/self` `Function` properties as provenance leads.
- [x] Record statically named destructured `eval` and `Function` properties from an unshadowed global object.
- [x] Keep alias observations explicitly unresolved: an alias finding does not prove invocation, stable identity, or absence of reassignment.
- [x] Add positive tests for copied and destructured aliases and negative tests for shadowed roots.
- [ ] Trace alias reads, writes, reassignment, parameter passing, and invocation with binding-identity evidence before promoting any alias to an executable sink.
- [ ] Inventory reflective/dynamic property access and indirect constructor chains; retain uncertainty for computed keys, reflection, and ambiguous receiver identity.
- [ ] Reconcile executable-source coverage results with metaprogramming observations by file and location; account for parse failures and out-of-inventory sources explicitly.
- [ ] Run focused analyzer tests, fingerprint-selected AST audits, and required current-head CI. Skipped or manual-only stages must remain separately identified.

**Disposition:** This increment adds a conservative alias-provenance observation only. It does not infer that aliases are called, does not resolve reassignment, and does not suppress reflection or dynamic-key uncertainty. No extension production source, manifest, version metadata, or release artifact is changed.


## Global-object alias provenance — PR #1132

- [x] Extend scope-analysis selection so files containing local aliases of `globalThis`, `window`, or `self` receive lexical binding analysis.
- [x] Trace immutable, statically initialized global-object aliases through simple local alias chains.
- [x] Recognize `eval` and `Function` property access through those aliases, including direct invocation, copied property aliases, and object destructuring.
- [x] Preserve `unresolved-alias-identity` when the global-object alias is reassigned; do not classify its later property access as a proven host code-generation API.
- [x] Keep shadowed global-object parameters outside the host-global classification.
- [x] Add positive and negative regressions for stable alias chains, destructuring, reassignment, and shadowed roots.
- [x] Current-head metaprogramming audit tests passed: **80/80**; selected repository AST audit passed. The metaprogramming census reported **1,281 uncertainty observations**; these remain observational findings, not reachability or dead-code conclusions.
- [x] Trace global-object aliases through exact local zero-argument helper returns only when the lexical function binding is unique, all reads are direct no-argument callsites, the helper is not reassigned, and its straight-line return resolves to a stable global-object alias.
- [x] Preserve `unresolved-alias-identity` for parameterized helpers, function declarations whose exact binding is unavailable, ambiguous/escaped helper references, reassigned helpers, and external call-result objects; do not promote these boundaries to host-global identity.
- [ ] Continue reflective/computed-property and indirect-constructor alias review; do not promote dynamic keys or reflective accesses to exact API identity without proof.
- [ ] Reconcile executable-source inventory with metaprogramming observations by file and location, including parse failures and source types outside the scanner's current inventory.

**Disposition:** stable local alias chains are now recognized without treating reassigned or shadowed aliases as host-global identity. Parameterized or ambiguously bound helper returns, reflective/dynamic property access, escaped aliases, and external callers remain explicit unresolved boundaries. No extension production behavior, manifest, version metadata, or release artifact changed.


## Consolidated PR #1131 — fresh combined-head audit census

Validated combined head `5c9ce4d1ad0622586686737392d6bc2685b76916` (workflow run [47846199102](https://github.com/arunamalrajmca/blb-suite/actions/runs/47846199102)). The repository AST audit completed successfully on this combined head. This section supersedes the earlier pre-consolidation census for the selected audit families.

- [x] Runtime-flow regression suite: **170/170 passed**, 0 failed.
- [x] Unified runtime/reachability regression suite: **389/389 passed**, 0 failed.
- [x] Metaprogramming and callback-uncertainty regression suite: **80/80 passed**, 0 failed.
- [x] Runtime-flow repository inventory: **57,224 findings** and **38,589 explicit runtime-flow edges**. These are conservative inventory metrics, not a dead-code conclusion.
- [x] Unified audit inventory: **192 files analyzed**, **60,069 graph edges**, **4,931 dynamic/runtime sites**, and **1,380 scoped uncertainty sites**.
- [x] Metaprogramming inventory: **192 files scanned**, **64 files requiring global-shadow scope analysis**, and **1,282 uncertainty observations**.
- [x] Runtime-flow phase profile: **438.85s** total; the unified analyzer self-file accounts for **396.76s** (6,480 flow edges; 5,426 findings). The next-largest file is `scripts/ast-runtime-flow-reachability-audit.js` at **34.74s**.
- [x] Unified analyzer profile: **41,141 traversal calls**, **220,287,350 visited nodes**, **68.15s** traversal time, and **192 binding analyses** taking **0.49s** total. Traversal work, not binding analysis, remains the dominant measurable cost.
- [x] The metaprogramming inventory retains computed-property, descriptor/prototype mutation, callback-contract, and higher-order callback uncertainty. No uncertainty category was suppressed from the summary census.
- [ ] Focused regression matrix and package validation were skipped by the change-based selector in this run; obtain an explicit full deterministic HARD-GATE validation before treating those areas as passed.
- [ ] Continue parameter-forwarding helper analysis only where all callsites, argument origins, binding identity, and non-escape/non-mutation constraints are proven. Keep parameterized/ambiguous helper returns unresolved otherwise.
- [ ] Continue reflective/computed-property and indirect-constructor review; do not infer API identity from computed keys, reflective enumeration, prototype mutation, or a matching fixture path.
- [ ] Reconcile executable-source coverage against this metaprogramming census by file and source location. This run selected runtime-flow, unified, and metaprogramming audits; it did not select every other repository-wide AST family.
- [ ] Preserve the current profile as the combined-head baseline for subsequent measured performance changes; do not retain an optimization that alters findings or uncertainty classifications.

**Validation disposition:** the selected repository AST audit and its three regression suites passed. This does not imply that the full eight-family AST inventory, package validation, deterministic browser regression matrix, or deep/manual browser-concurrency stages passed on this combined head. No production extension source, version metadata, or release artifact changed; PR #1131 remains draft and unmerged.


### PR #1131 — timing-independent serial/parallel comparison

The corrected 6 GiB heap allowed the complete AST audit stage to finish. All ten audit units completed in the serial reference and the AST test suite passed; the first parallel comparison then found output differences only in the runtime-flow and unified analyzers. Inspection showed those outputs include wall-clock-only diagnostics: the slowest-file rankings and traversal/runtime-flow profile durations. Those values naturally vary with scheduling and are not semantic audit results.

The concurrency verifier now removes only those three explicitly identified timing-diagnostic lines before comparing analysis output. All other analysis output remains byte-for-byte compared, including inventory totals, finding/edge counts, uncertainty summaries, parse errors, and other substantive diagnostics. Added regression tests prove that changed timing diagnostics are ignored while changed finding counts still fail comparison. The verifier's exported normalizer is import-safe and creates no temporary directory unless the CLI comparison is actually run.

Validation on the latest head is in progress. The full audit must still complete both parallel repetitions and all remaining repository/browser suites before this stage is considered complete.


## Executable-source / metaprogramming reconciliation — next tranche after PR #1131

Starting baseline: merged main at `9c9f60fe2b465a87d20603d66cb1d85112fffc27`.

- [ ] Reconcile every extension JavaScript entry from the executable-source inventory against the repository-wide metaprogramming census, by normalized path.
- [ ] Report parse failures from either scanner without silently dropping files; keep executable-source unaccounted entries as ownership-review items, never as unused-code conclusions.
- [ ] Preserve the distinct symlink root boundaries: both scanners follow eligible file symlinks, but the executable-source inventory only follows targets contained within the extension root while the metaprogramming census permits targets contained within the repository root. Report one-sided symlink paths separately from genuine coverage gaps.
- [ ] Report extension files visible to the metaprogramming census but absent from the executable-source inventory, and inspect every genuine inventory mismatch before changing either scanner.
- [ ] Attribute metaprogramming observations to exact extension source files and kinds; do not collapse observations from tests/tools into the extension census.
- [ ] Continue copied `eval`/`Function` alias tracing through reads, writes, reassignment, parameter forwarding, escape and invocation. Promote identity only with binding-level proof.
- [ ] Review reflective/computed-property access, descriptor/prototype mutation and indirect constructor chains; preserve unresolved classifications for dynamic keys, proxies, escaped aliases and ambiguous receivers.
- [ ] Run the new reconciliation unit tests, all AST audit test families, the executable-source and metaprogramming analyses, and required CI on the current PR head.

### Initial implementation

- Added `scripts/ast-executable-metaprogramming-reconciliation-audit.js` to join the existing executable-source and metaprogramming inventories by normalized repository-relative path.
- The report keeps parse failures from both analyzers, observation counts by file and kind, unaccounted executable files, and two-sided inventory discrepancies separate.
- Symlink paths are classified using each scanner's actual containment boundary: the executable-source scanner is rooted at `extension/`, while the metaprogramming census is rooted at the repository. One-sided symlink paths are reported separately from genuine source-inventory gaps.
- Added source-shaped unit fixtures for exact-file observation attribution, parse failures, two-sided inventory gaps, empty uncertainty output, unaccounted source retention, and symlink exclusions.
- This first increment is an inventory reconciliation layer only. It does not alter either underlying scanner's classifications or claim that unaccounted source is unused.
- Validation is pending on the draft PR; no pass is claimed until CI executes the new tests and both underlying scans.


## Current-main revalidation after PR #1273 — 2026-12-13

Validated merge commit: `38320f6fc1a4049369a87ec0e156b7b9612c4826`. Post-merge HARD-GATE run: [49081288772](https://github.com/arunamalrajmca/blb-suite/actions/runs/49081288772).

### Selected audit results

- [x] Changed-file scope selected only `cross_module` and `unified` (`changed_files=2`); the manual all-audits selector was skipped.
- [x] Cross-module audit completed and checkpointed successfully.
- [x] Unified dynamic-runtime regression suite: **391/391 passed**, 0 failed.
- [x] Unified analysis: **208 files**, **0 parse errors**, **158 execution roots**, **61,106 graph edges**, and **5,509 dynamic/runtime sites**.
- [x] The executable-source/metaprogramming reconciliation unit-test step passed.
- [ ] The reconciliation command itself was not run in this selected post-merge job; the unit tests do not substitute for a fresh real-repository reconciliation report.
- [ ] The other AST audit families were not selected. The manual all-audits selector, package validation, and general regression matrix were skipped; they are not passes.

### Fresh callback-owner census

The unified report records **23 unresolved external callback-owner observations**, **22 exact source locations**, and **8 unique source expressions**. One additional observation shares an already-counted location (two callback arguments at the same `snapshot.then` call); all 23 are conservatively classified as `unresolved-opaque-thenable-callback-owner`.

- **Production extension:** one location, `extension/webster-collector.js:163`, `suiteSettingsReadyPromise.then`.
- **Tests:** the other 22 observations are in browser test files, primarily cleanup calls such as `.catch()` on CDP detach/page-close results and one test `snapshot.then` site.
- The Webster receiver is created in `extension/content.js:131` from `chrome.storage.local.get(...).then(...)`, then passed into `BLBWebsterCollectorModule.initialize()` at lines 735–749. The receiver's native-Promise provenance is visible at the producer, but the analyzer has not yet proved the destructured cross-script initializer-property flow into the Webster parameter. Keep this one production callback-owner observation unresolved until a narrow positive/negative regression proves that exact flow. No production defect is established.

This census supersedes older callback-owner totals in the historical sections above. Do not interpret unresolved thenable observations as evidence of a defect or unused code.

### Computed-member alias follow-up

A source review found a bounded analyzer gap: `reportComputedMemberAliasIdentity()` marked a binding initialized from a dynamic computed member, but did not carry that uncertainty through identifier-copy edges. The constructor and Reflect alias analyzers already recurse through such copies. The follow-up adds cycle-protected propagation using the existing binding-aware `aliasCopyTargets()` index, while retaining unresolved identity rather than guessing the selected member.

Paired regression coverage exercises a multi-hop copy, a later reassignment, invocation after the copy, and a shadowed parameter that must not inherit the outer binding's identity. This is analyzer/test-only; no extension production behavior changes.

### Remaining final validation

- [ ] Run the full eight-family AST audit and all AST audit test files once on the consolidated final head.
- [ ] Execute the real executable-source/metaprogramming reconciliation report and review every inventory mismatch, parse failure, symlink difference, and unaccounted executable entry.
- [ ] Review the one production Webster thenable observation; resolve only if the exact cross-script Promise flow can be proved without weakening uncertainty rules.
- [ ] Complete the full deterministic regression/package validation and record skipped/manual-only browser coverage separately.

No dead-code or unused-code conclusion is implied. No production extension source, manifest, permissions, storage schema, version metadata, or release artifact is changed.


## 2026-12-13 — Webster frozen global initializer Promise provenance

- [x] Added a bounded positive resolver case for the actual Webster publication shape: a top-level `globalThis.BLBWebsterCollectorModule = Object.freeze({ initialize(...) { ... } })` in a manifest-ordered classic content script, followed by the later content script passing an immutable `chrome.storage.local.get(...).then(...)` Promise through the optional `.initialize()` call.
- [x] Added negative fixtures for an unfrozen/mutable global publication, later reassignment of the global module binding, and a prior mutation of `Object.freeze`.
- [x] The focused unified AST regression suite passed **576/576**. The selected repository unified AST audit also passed against the actual production source.
- Actual-source result: the previous Webster production `unresolved-opaque-thenable-callback-owner` observation is gone. The report now has **zero production callback-owner uncertainty groups**; the remaining 21 unique source locations (22 observations, one duplicate) are all test files.
- The report still records other kinds of uncertainty in some production files, including Webster; this change resolves only the Promise callback-owner observation and does not claim that all dynamic uncertainty is gone.
- No extension production behavior change. The exhaustive repository-wide test audit remains deferred.
