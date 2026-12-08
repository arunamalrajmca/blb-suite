# Continued runtime provenance audit — 2026-12-01 (after merged PR #1116)

## Starting point

PR #1116 was merged to `main`. It extended the unified dynamic-runtime audit with:

- Promise-queue fallback Map provenance, including safe insertion/replacement/deletion and fallback retrieval.
- Classic-script initializer parameter provenance constrained by manifest group and execution order.
- Immutable local `importScripts` path aliases through alias chains; message-derived paths and mutable aliases remain unresolved.
- External-caller markers for package-public entrypoints and explicit module/global publication, while internal imported/re-exported wrappers remain eligible for complete local tracing.
- Positive and negative regressions for these boundaries.

The latest verified results recorded before merge included unified runtime 261/261, HARD-GATE, Full Browser Concurrency Equivalence, References & Double-click, and latest-main ancestry passing. Selector-skipped package validation and focused regression groups are not counted as passes.

## Consolidated next audit scope

Keep the follow-up broad and connected in one draft PR. Add compatible audit tooling, regressions, and carry-forward findings to the same PR rather than splitting into narrow PRs.

1. **Refresh the post-merge callback-owner census.**
   - Run the analyzer against current `main` and reconcile every unresolved observation by exact file, line, expression, registration API, and callback ownership classification.
   - Separate duplicate callback argument observations from unique source locations.
   - Do not reuse historical counts from #1116 without matching current report output.

2. **Continue Promise queue and Map provenance.**
   - Exercise fallback Map initialization, aliases, replacement, deletion, guarded retrieval, and escape/mutation invalidation.
   - Follow immutable aliases only when all writes and retrievals are bounded and proven.
   - Preserve uncertainty for unguarded possibly-undefined retrieval, opaque initial values, mutated/escaped Maps, and ambiguous ownership.

3. **Continue classic-script and cross-script initializer provenance.**
   - Trace exact manifest group and script order, initializer declaration/publication, caller-to-parameter mapping, and nested helper forwarding.
   - Investigate additional immutable alias and parameter boundaries where actual repository sites justify them.
   - Keep unknown/external callers for package-public entrypoints and explicit global publication; do not infer exhaustive callers from observed local calls.

4. **Continue nested loader and generated-source boundaries.**
   - Keep Worker, SharedWorker, ServiceWorker registration, Worklet, `importScripts`, dynamic `import()`, DOM script insertion, Blob/data URLs, and runtime-generated source as distinct kinds.
   - Trace statically known immutable local script-path aliases where execution order and loader API are proven.
   - Keep message-derived targets, opaque generated source, and unexecuted payload paths unresolved; fixture names and matching strings are not execution evidence.

5. **Add paired regressions and report evidence.**
   - Positive tests must assert exact source location and resolved target/callback identity.
   - Negative tests cover mutation, reassignment, escaping aliases, unknown callers, opaque values, dynamic paths, and ambiguous execution order.
   - Report inventory and uncertainty counts only from a fresh completed run, with selector-skipped stages explicitly marked skipped.

## Guardrails

- Audit tooling/tests/checklist only unless a separately verified production defect is found.
- No production behavior change, version bump, release, or merge.
- Keep the PR draft while this cumulative audit continues.
- Do not claim dead code or unused code from candidate-only or uncertain classifications.


## Added in the current continuation

- Added a paired conservative regression for message-derived Worker, SharedWorker, ServiceWorker, Worklet, `importScripts`, dynamic-import, and DOM script targets. The fixture asserts each API retains its own unresolved certainty and creates no local execution edge from the payload.
- Added a nested exported-wrapper callback regression: locally observed callback targets remain visible, while the exported entrypoint's unknown external callers remain represented as uncertainty.
- These are test expectations only; the GitHub connector has not executed the Node test suite. Keep validation pending until an actual run reports completion.


## Callback census reconciliation and immutable loader alias continuation

- Callback-owner observations now carry the registration AST node's zero-based column and source offset in addition to file/line/API. Census grouping and source-expression uniqueness include these coordinates, preventing separate same-line registrations from being collapsed into one apparent duplicate. Per-file census output also retains the exact coordinates.
- Added a regression with two unresolved event callback expressions on one line; it expects two distinct source locations and no duplicate observation count.
- Added positive regression coverage for proven multi-hop immutable aliases of Worker, ServiceWorker, and Worklet capabilities, with exact local target edges.
- Added positive/negative `importScripts` alias coverage: nested immutable aliases resolve a static local path; a mutable alias reassigned from message data must remain unresolved and must not create an edge.
- Fresh full-repository callback-owner census is still not available in this session: no analyzer execution or current-head workflow result has been obtained. The change improves reconciliation output but does not claim the current repository observations have been reconciled.
- Current-head tests and AST audit remain pending until an actual completed run is available; no test result is inferred from authored fixtures.


- Loader capability bindings are now pre-scanned for reassignment, update/delete, and non-`const` declarations. A capability proven by an initializer or immutable alias chain is not used to resolve a local loader edge if its binding is mutable or written; the corresponding Worker, ServiceWorker, or Worklet site remains unresolved.
- Added a negative regression that reassigns `let` Worker, ServiceWorker-container, and Worklet aliases from message-derived values before invoking them. The expected result is distinct unresolved loader sites and no local execution edges.
- Callback census metrics now keep unique source-expression counts distinct from exact source-location counts; exact file/line/column/source-offset coordinates are retained in grouped and per-file output.


## Fresh callback-owner census — PR #1117 head `69239d75d5e390c10ea76fc7de025e866a7da6af`

The selected repository AST audit completed successfully on this head; the unified runtime suite passed 270/270 with zero parse errors. Fresh analyzer census:

- 124 unresolved callback-owner observations, 121 exact source locations, and 29 unique source expressions.
- 118 observations are `unresolved-opaque-thenable-callback-owner` (117 source-location groups).
- 4 observations are `unresolved-callback-owner` at two source locations in `tests/browser/scripttagger-global-injection.spec.js` (lines 289 and 354). Each is `queue.then(operation, operation)`; `operation` is supplied through the VM context/external enqueue callback boundary, so the analyzer does not assume all possible callers are local.
- 2 observations are `unresolved-spread-callback-owner` in `tests/browser/service-worker-lifecycle.spec.js` at lines 3368 (`gate.then(...args)`) and 3371 (`gate.catch(...args)`). Spread callback identity remains opaque.
- The three extra observations at an already-counted source location are separate callback argument observations, not duplicate analyzer emissions: one two-callback `.then` in `tests/browser/extension-lifecycle.spec.js:1709`, and the two `operation` callback slots at the two `queue.then` callsites above.
- No owner was promoted from matching names alone. Opaque thenables, spread arguments, and externally callable VM boundary parameters remain unresolved.

The census and 270/270 unified suite were confirmed on the noted audit head after the mutable-alias fixture was corrected. The subsequent commit changes only this carry-forward documentation.

## Promise-Map alias and cross-script initializer follow-on

- Extended the fallback-Promise Map candidate boundary to follow only `const` identifier aliases through bounded chains. The alias family is accepted only when every observed use remains in the local `get`/`set`/`delete` protocol; return/passing/other escape, reassignment, update, unsupported method calls (including `clear`), and spread `set` arguments invalidate inference.
- Each alias binding is included in the candidate set only after the whole family passes the bounded-use check. This permits the `get(key) || Promise.resolve()` fallback proof through immutable aliases without treating arbitrary Map references as safe.
- Added positive coverage for a two-hop immutable alias read/write chain and negative cases for returned, passed, and `clear()`-mutated aliases.
- Added a cross-script initializer negative case where a nested helper parameter has multiple callers, one supplying a native Promise and another supplying an opaque thenable. The caller-to-parameter mapping must not select the native Promise from only one observed invocation.
- This change is audit tooling/tests only. Current targeted test execution and selected AST audit workflow are pending; do not treat the authored expectations as passing evidence. Continue examining Map key/value identity and cross-script initializer publication/alias boundaries after validation.


## Map value provenance and initializer caller identity — current continuation

- Tightened fallback-Promise Map alias acceptance: every observed `set(key, value)` must store a value independently proven to be a native Promise, and every constructor-supplied entry must have exactly two non-spread elements with a proven native-Promise value. This closes the prior gap where an escaped-looking opaque thenable could be inserted/replaced while a later `get(key) || Promise.resolve()` was treated as a native Promise solely because the fallback branch was native.
- Replacement and deletion remain valid only inside the bounded local Map protocol. A deleted/missing key may safely use the explicit Promise fallback; a replacement must itself be Promise-proven. Unknown values, unsupported methods, alias escape, and reassignment invalidate the candidate family.
- Added positive coverage for immutable multi-hop aliases, Promise-valued replacement, deletion, and fallback retrieval; added negative coverage for opaque replacement writes and opaque constructor entries, alongside existing escape/pass/clear cases.
- Added cross-script initializer tests for one exact published initializer call forwarded through a single helper parameter, plus negative cases for an aliased publication and duplicate callsites. The earlier multi-caller nested-helper test continues to require uncertainty when one caller supplies an opaque thenable.
- These are analyzer/test-only changes. The latest head's CI is still pending; no new targeted test pass or fresh repository census is claimed until the relevant current-head job completes.


### Follow-on key and publication identity coverage

- Extended the immutable Map alias regression with an object-key alias: insertion uses the alias, deletion uses the original binding, and a later guarded lookup after deletion must be treated as the explicit Promise fallback. The inserted value is independently Promise-proven; the test checks its callback separately from the deleted-key fallback callback.
- The Map family remains globally conservative for any opaque constructor value, opaque replacement write, alias escape, reassignment, or unsupported mutation. No key spelling or matching expression is used as proof that an opaque value is safe.
- Added initializer negatives for mutation of the published `FeatureModule.initialize` property by a later script and for a second script publishing a competing `FeatureModule.initialize`. Neither case may inherit the first publisher's callback/parameter identity.
- Current validation must be read from the newest PR head only. Earlier runs exposed the Promise-binding initialization-order defect and then an expected-count mismatch after valid Map callbacks became resolvable; those earlier failures are not considered final validation.


## Additional Map key/value and nested initializer regressions

- Added a positive Map regression that uses immutable aliases for the Map instance, object key, and native Promise value; it checks lookup through the original/aliased key, Promise-valued replacement, and fallback after deletion.
- Added negative Map regressions for extracting Map.prototype.set, extracting an instance get method, and replacing an instance get method through Object.defineProperty. These cases must not inherit native Map semantics merely because the source expression resembles a Map operation.
- Added a positive cross-script initializer regression where a single manifest-ordered caller reaches the published initializer through a uniquely called helper, a helper-parameter alias, and an immutable function alias.
- These are newly authored expectations only. The current PR head must complete the targeted unified runtime suite and selected AST audits before any of these cases are reported as passing. The callback-owner census also remains a separate fresh-output requirement; no new census count is claimed by these fixtures.


## Source-location and callback-owner reconciliation — head `6f709da505cf532fb78824785fe363491ea1d5cc`

The current-head repository AST audit log was parsed from the complete grouped census, not inferred from the earlier carry-forward text:

- 124 callback-argument observations, 121 exact source-location groups, and 29 unique source expressions.
- 118 observations at 117 source-location groups are `unresolved-opaque-thenable-callback-owner`. These are `.then`/`.catch` receiver sites for which the analyzer does not establish the receiver's native-Promise identity at that location. No callback target was promoted from method spelling, variable naming, or a nearby Promise constructor alone.
- Four observations at two locations are `queue.then(operation, operation)` in `tests/browser/scripttagger-global-injection.spec.js:289` and `:354`. The queue itself is locally initialized with `Promise.resolve()`, but the callback parameter `operation` crosses the externally supplied `enqueueBlbTabCreation` VM-context function boundary. The harness does not prove the complete caller set or callback ownership, so both callback slots remain unresolved rather than being attributed from the test's current callers.
- Two observations are spread callback arguments at `tests/browser/service-worker-lifecycle.spec.js:3368` (`gate.then(...args)`) and `:3371` (`gate.catch(...args)`). The receiver is an intentionally constructed wrapper around a native Promise, but the callback identities are hidden by spread arguments. Keep both unresolved; do not expand the spread based on the wrapper's local `gate`.
- The three additional observations beyond the 121 unique source expressions are multiple callback argument slots at already represented locations, not duplicate source locations: the two callbacks at `tests/browser/extension-lifecycle.spec.js:1709`, plus the second `operation` slot at each of the two queue callsites. The report's duplicate-observation count is 3; exact location grouping remains 121.
- Therefore the 6 non-opaque observations are explained by two distinct boundary classes (externally supplied callback parameters and spread callback lists). They are not proven native-Promise callback owners. The remaining 118 stay opaque because receiver provenance is not statically closed. No census item is reclassified as definitely unreachable or proven local solely from naming.

## Further cross-script and generated-source regressions — current head continuation

Added two audit-only regressions after the census head:

- A mixed-payload Blob source test composes Worker and AudioWorklet source with message-derived body fragments, creates Blob URLs, invokes the respective loader APIs, and revokes the URLs. Expected behavior is to retain the distinct unresolved Worker/Worklet target and generated-source classifications and emit no local execution edge from partially dynamic source.
- A cross-script initializer test publishes the initializer in the first manifest-ordered classic script, forwards its Promise parameter through a uniquely called nested registration helper and immutable function alias, and supplies one native Promise from the following script. It expects the callback owner to resolve only through that unique caller/parameter chain.

These fixtures were authored on the current PR continuation; their pass/fail status is pending the latest-head HARD-GATE run. The prior census is explicitly tied to `6f709da...`; it must not be presented as a fresh census for later heads. Keep opaque Promise receivers, external callback parameters, and spread callbacks uncertain unless a subsequent analyzer run proves their identity.

## Escaped nested initializer-helper caller boundary — current continuation

- Found a caller-identity gap in `stableNativePromiseSource`: it accepted a single syntactic callsite for a nested helper parameter without first proving that the helper itself remained local. A returned or otherwise escaped nested helper can have additional callers that supply opaque thenables, even when the file contains only one visible direct call.
- Tightened the transfer rule: the parameter-owning function and its immutable alias family must be used only as a declaration, immutable local alias, or direct call callee. Returning, passing, storing, or otherwise escaping the helper blocks Promise identity transfer.
- Added a negative cross-script initializer regression where the nested forwarding helper is called once with a native Promise and then returned and invoked with an opaque thenable. The initializer callback must remain unresolved.
- This is audit tooling/test-only. The latest completed repository AST audit and callback census predate this change (the census is tied to commit `294f0643149f1a8c7277b0e2f6dd1a32f75bc899`: 124 observations, 121 exact locations, 29 unique expressions). The new test and implementation change still require a fresh targeted test and current-head AST audit; no pass is claimed yet.
- Continue Map value/key provenance and cross-script initializer publication/parameter ownership only with the same closed-caller and non-escape requirements. Preserve uncertainty for any alias family with opaque writes, mutable publication, or unbounded callers.

## Native Promise method mutation and Map-value identity — current continuation

- Extended Promise-Map provenance to invalidate native Promise assumptions when the global Promise constructor/prototype or its chaining methods are observably replaced. This check is separate from Map-intrinsic mutation and is shared conservatively across the manifest-ordered content-script set.
- Added instance-level invalidation for own `then`, `catch`, `finally`, or `constructor` overrides, including direct property writes and reflective property definition. The invalidated Promise binding is propagated through immutable aliases before Map constructor entries and replacement writes are validated.
- Added negative regressions for a mutated Promise instance stored through an alias, a reflective `then` override, and a preceding classic script that replaces `Promise.prototype.catch`. These cases must not promote the Map retrieval callback.
- The previous section's escaped nested initializer-helper check is also in the current audit continuation. Both additions are tooling/tests only. No test result is claimed until a current-head run executes the unified suite and repository AST audits.
- The callback-owner census remains pinned to the completed audit at commit `294f0643149f1a8c7277b0e2f6dd1a32f75bc899`; refresh it after the new logic passes because Promise-owner classifications may change.

## Current-head validation and callback-owner census refresh

- HARD-GATE run `46692382595`, Repository AST audits job `142803119465`, completed successfully on commit `96cc23ebcdb96f121b1ccff84cfa9a9540f3855e`.
- Unified dynamic/runtime suite: **285/285 passed, 0 failed**. Selected repository, symbol, owner, computed-property, cross-module, metaprogramming, runtime, and unified audit sections passed or were restored from matching input checkpoints.
- Callback-owner census refreshed from that exact completed run: 124 observations; 121 exact source locations; 29 unique expressions; 3 duplicate observations at the same location. Ownership: unresolved-opaque-thenable-callback-owner=118, unresolved-callback-owner=4, unresolved-spread-callback-owner=2.
- Per-file source-location ledger from the same report (line and column are exact for this run; expressions are kept separate even when they share a location):
- `extension/blb-page-selection-button.js` — 3 observations / 3 locations: 562:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 680:6 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 680:6 suiteSettingsReadyPromise.then [unresolved-opaque-thenable-callback-owner; obs=1]
- `extension/content.js` — 1 observations / 1 locations: 3556:11 .then [unresolved-opaque-thenable-callback-owner; obs=1]
- `scripts/test-popup-cross-browser-rendering.js` — 10 observations / 10 locations: 120:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 124:30 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 172:28 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 172:28 .then [unresolved-opaque-thenable-callback-owner; obs=1]; 193:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 238:30 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 292:14 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 293:14 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 331:14 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 332:14 .catch [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/content-feature-refresh-races.spec.js` — 2 observations / 2 locations: 640:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 767:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/context-menu-visibility-event-lifecycle.spec.js` — 1 observations / 1 locations: 210:51 .catch [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/extension-lifecycle.spec.js` — 3 observations / 2 locations: 132:65 .then [unresolved-opaque-thenable-callback-owner; obs=1]; 1709:34 .then [unresolved-opaque-thenable-callback-owner; obs=2]
- `tests/browser/extension-reference-actions.spec.js` — 3 observations / 3 locations: 205:16 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 686:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1509:34 .catch [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/master-toggle-four-action-recovery.spec.js` — 1 observations / 1 locations: 250:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/multiverse-post-failure-regressions.spec.js` — 3 observations / 3 locations: 282:14 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 286:14 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 290:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/multiverse-tab-reuse.spec.js` — 1 observations / 1 locations: 926:17 .then [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/native-prerender-activation.spec.js` — 1 observations / 1 locations: 342:6 .then [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/optional-host-permission-lifecycle.spec.js` — 28 observations / 28 locations: 179:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 180:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 306:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 472:33 pendingActivation.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 655:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 776:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 778:29 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1171:25 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1172:30 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1196:81 operation.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1197:91 operation.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1200:91 operation.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1237:93 operation.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1302:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1327:81 operation.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1328:91 operation.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1331:91 operation.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1353:93 operation.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1408:14 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1714:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1767:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1768:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1812:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1995:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2103:8 globalThis.__permissionRegrantRace.injectionStarted.then [unresolved-opaque-thenable-callback-owner; obs=1]; 2134:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2135:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2136:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/popup-master-toggle-regression.spec.js` — 1 observations / 1 locations: 399:57 .then [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/replaced-tab-lifecycle-races.spec.js` — 14 observations / 14 locations: 50:8 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 55:39 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 152:25 pending.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 277:25 pending.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 317:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 319:41 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 419:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 625:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 626:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 642:41 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 760:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 761:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 762:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 778:41 .catch [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/scripttagger-global-injection.spec.js` — 4 observations / 2 locations: 289:21 queue.then [unresolved-callback-owner; obs=2]; 354:21 queue.then [unresolved-callback-owner; obs=2]
- `tests/browser/service-worker-lifecycle.spec.js` — 37 observations / 37 locations: 609:6 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 610:6 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 616:41 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1137:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1143:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1147:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1266:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1267:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1486:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1487:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1566:52 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1578:6 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1631:84 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1637:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1638:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1725:73 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1731:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1732:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1794:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1795:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1887:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1916:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1919:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 1920:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2055:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2056:36 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2058:27 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2059:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2067:42 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2069:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2240:10 reconciliation.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2241:38 operation.catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2333:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 2339:39 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 3179:48 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 3368:25 gate.then [unresolved-spread-callback-owner; obs=1]; 3371:15 gate.catch [unresolved-spread-callback-owner; obs=1]
- `tests/browser/site-registration-opt-out-race.spec.js` — 3 observations / 3 locations: 69:12 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 224:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 279:10 .catch [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/source-page-button-redirect-separation.spec.js` — 7 observations / 7 locations: 255:20 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 344:34 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 404:32 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 411:33 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 514:34 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 574:32 .catch [unresolved-opaque-thenable-callback-owner; obs=1]; 581:33 .catch [unresolved-opaque-thenable-callback-owner; obs=1]
- `tests/browser/study-backup-restore.spec.js` — 1 observations / 1 locations: 129:10 .then [unresolved-opaque-thenable-callback-owner; obs=1]
- Census is a current audit observation, not a dead-code finding. The three same-location duplicates are preserved in the grouped output rather than collapsed into a single expression.

## Further Map key/value and initializer-publication boundaries

- Tightened exact `Map.has(key)` reasoning: the guarded `get(key)` must occur inside the same consequent after the test; the proof is rejected if a `set`, `delete`, or `clear` on that exact Map occurs between the guard and retrieval. A guard cannot prove a cached pre-guard retrieval or a retrieval inside a deferred nested function.
- Extended key identity through immutable `const` alias chains, including object identity and primitive aliases. Mutable/reassigned key aliases and unsupported patterns remain opaque. Added positive alias and negative mutable-alias coverage.
- Tightened classic-script initializer publication: only a top-level immediately executed IIFE and a direct unconditional assignment expression in its body may establish publication. Nested/deferred publisher functions and conditional assignments do not establish that a later content script necessarily sees the initializer.
- Added regression cases for stale/deferred Map guards, deletion between `has` and `get`, immutable versus mutable key aliases, and deferred/conditional initializer publication. These latest additions are committed in this same PR; their current-head CI is pending and must be checked before marking this continuation complete.


## Current-head validation and next exact-owner reconciliation — 2026-12-02

PR #1117 current head `bbb25d197b1ff72cfca9288ed27ba33939b4dced` remains draft and unmerged. The current-head workflow records were checked directly:

- HARD-GATE — PR run 8973: **success**.
- Latest-main ancestry run 7238: **success**.
- Full Browser Concurrency Equivalence run 1989: **success** (selector-skipped deep groups remain skipped).
- References & Double-click — PR run 8526: **success** (selector-skipped groups remain skipped).
- Focused regressions — PR run 2436: **skipped**.
- Master-Toggle Registration Diagnostics run 2140: **skipped**.
- The latest unified dynamic/runtime suite reported in the PR audit record completed **288/288** with zero failures. This does not imply the skipped focused/browser/package groups ran.

### Reconciliation decisions carried forward

The 124-observation census is historical to its explicitly recorded analyzer head, not a fresh census of `bbb25d1`. The current workflow status confirms validation of the existing head, but no new full-repository census artifact was obtained during this continuation; therefore do not refresh the inventory counts or claim every observation has been newly reconciled.

The two spread-callback sites at `service-worker-lifecycle.spec.js:3368` and `:3371` were inspected. They are deliberately forwarding `...args` through a custom thenable whose underlying `gate` is native Promise-backed. Native receiver provenance does not prove callback argument identity: caller-supplied spread elements may be absent, non-functions, or opaque. Keep both `unresolved-spread-callback-owner` rather than resolving from the local `gate` alone.

The largest unresolved file groups remain lifecycle-test promise chains. In particular, the per-location census distinguishes receiver expressions and callback argument slots at a shared line; no same-line observations are collapsed. Opaque receiver/thenable identity remains unresolved until a source-specific proof establishes the actual native Promise chain and callback owner.

### Next implementation boundary

Continue with the Promise-Map and cross-script initializer work already scoped in this PR, but require full mutation/escape/caller closure before propagating identity. For callback-owner census work, obtain a fresh complete report from the selected repository AST audit, then reconcile exact source coordinates against receiver construction and callback parameter provenance. Keep this PR audit-only, draft, and unmerged; no production behavior, version, or release changes.


### CI failure and regression correction — 2026-12-02

The HARD-GATE AST audit failed only in the newly added Promise-static-mutation regression (288/289 unified tests passed). The failure was at the baseline assertion: the test fixture joined source lines with the literal two-character sequence `\\n`, so its synthetic script did not parse into the expected callback observation. Corrected both fixture joins to use actual newline separators. This was a test-fixture defect, not an analyzer assertion against production code.

The static-Promise mutation analyzer changes remain in place. The corrected regression must be validated on the new head; do not mark the stage passed until the unified test and selected AST audit rerun successfully.


## Callback-owner identity reconciliation — current continuation

- Changed opaque-thenable callback reporting to record callback identity independently from receiver provenance. The census now retains a locally resolved callback name/target when available, while the observation and callback registration remain explicitly `unresolved-opaque-thenable-callback-owner`.
- This separates two questions that were previously collapsed: whether the callback expression maps to a local function, and whether the receiver is proven to provide native Promise callback semantics. A known callback target does not promote an opaque thenable to a native Promise and does not create a resolved dynamic callback edge.
- Added a focused positive/negative regression asserting that a known local callback is visible in the source-location census while ownership remains unresolved and no resolved callback site is emitted.
- This is analyzer/test-only. The latest fresh census (124 observations, 121 locations, 29 expressions; ownership 118 opaque thenable, 4 unresolved external callback, 2 spread) is tied to head `eb6f1e814bb49f7457c7634a98523e61e2b0d970`. It must not be reused as the post-change census. Validate the new test and refresh all counts from the new head's completed repository AST audit.
- Nested loader inventory on the previous head showed the production service-worker `importScripts` list resolving locally, while the remaining Worker/generated-source uncertainty was concentrated in `tests/browser/message-port-forwarding.spec.js` (Blob-backed relay Worker and message-provided sink URL). Keep that payload unresolved until its cross-message source identity and execution are actually proven; do not infer it from the variable name `sinkUrl`.


## Nested generated Worker/message-port boundary regression — current continuation

- Added a focused fixture mirroring the browser MessagePort relay: a Blob-backed relay Worker receives a sinkUrl through postMessage, and its generated source constructs a second Worker from event.data.sinkUrl.
- The audit expectation is intentionally conservative: retain the outer Worker constructor and generated-source classifications, record the message-supplied sinkUrl payload, and do not create a local execution edge for the nested Worker whose code exists only inside generated source.
- This complements the real browser forwarding regression without treating successful runtime delivery as static proof of the generated nested target. The target remains opaque unless source text and message provenance can be joined soundly.
- The new fixture must be validated with the latest-head unified suite before its result is considered established.


## Current-head validation and refreshed callback-owner census — 2026-12-02

PR #1117 head `d4ae06145b4d4bfbb657c4e705e7d487510fc60c` completed HARD-GATE run 8988 successfully. The Repository AST audits job completed successfully; the scope selector and input-fingerprinting checks passed, and all selected AST audit sections passed or were restored from matching input checkpoints. The full-browser concurrency equivalence, References & Double-click, and latest-main ancestry workflows also passed. Focused regressions and package validation were selector-skipped; they are not counted as passes.

The completed Repository AST audits log contains a fresh callback-owner census for this exact head:

- 124 callback-argument observations, 121 exact source-location groups, 29 unique source expressions, and 3 additional callback observations at already represented locations.
- Ownership remains 118 `unresolved-opaque-thenable-callback-owner`, 4 `unresolved-callback-owner`, and 2 `unresolved-spread-callback-owner`.
- The four externally supplied `queue.then(operation, operation)` observations remain at `tests/browser/scripttagger-global-injection.spec.js:289` and `:354`; retain uncertainty because the callback parameter crosses the VM enqueue boundary and the complete caller set is not closed.
- The two spread observations remain at `tests/browser/service-worker-lifecycle.spec.js:3368` (`gate.then(...args)`) and `:3371` (`gate.catch(...args)`); native Promise backing of the wrapper does not prove the identities or validity of spread callback arguments.
- The two callback slots at `tests/browser/extension-lifecycle.spec.js:1709` remain two observations at one exact source location. The grouped report retains their distinct callback-expression names and one local target location.
- The analyzer now records locally resolvable callback targets independently from opaque receiver ownership. A known target does not resolve a thenable receiver or create a resolved callback edge.

The grouped census is present in the workflow log and includes exact file, line, column, source offset, registration expression/API, callback target, and ownership classification. The counts above are fresh for `d4ae061`; do not carry them forward as the next head's census without another completed run.

### Next connected audit pass

Continue the same audit-only scope with:
1. Reconcile the 118 opaque-thenable observations by exact receiver construction and mutation/escape path, prioritizing groups where the local callback target is now known. Promote only when native Promise receiver provenance is closed at the registration site; keep custom thenables, unbounded aliases, and cross-realm/VM values unresolved.
2. Continue Promise-Map identity through object/symbol/primitive keys, immutable Map aliases, guarded get results, and mutation through aliases or reflective/native intrinsic paths. Add a regression only for a demonstrated analyzer gap; retain uncertainty when alias use escapes or an intrinsic can be replaced.
3. Continue cross-script initializer publication and caller identity through global-root aliases, IIFE parameter transfer, manifest ordering, publication replacement, and nested helper escape. Require one complete caller family and stable publication; do not infer closure from a single observed call.
4. Keep nested generated Worker/message-payload targets unresolved unless source text and message provenance can be joined without guessing.

No production behavior, version, release, or merge change is included. PR #1117 remains draft and unmerged.


## Fresh callback-owner census and source-family reconciliation — PR #1117 head `f058194cf4a433182b9f97d33903a7f92a338325`

The completed HARD-GATE Repository AST audit job for this exact head emitted a fresh grouped census. Do not reuse the earlier 124-observation census from `d4ae061`:

- **121** unresolved callback-owner observations, **118** exact source-location groups, and **27** unique source expressions.
- Ownership: **115** `unresolved-opaque-thenable-callback-owner`, **4** `unresolved-callback-owner`, and **2** `unresolved-spread-callback-owner`.
- Three observations are additional callback slots at already represented source locations; they are not three additional source locations.
- Largest groups by source location: `tests/browser/service-worker-lifecycle.spec.js` (37 groups, 37 observations, including the two spread sites); `tests/browser/optional-host-permission-lifecycle.spec.js` (28/28); `tests/browser/replaced-tab-lifecycle-races.spec.js` (14/14); `scripts/test-popup-cross-browser-rendering.js` (10/10); and `tests/browser/source-page-button-redirect-separation.spec.js` (7/7).
- The two externally supplied `queue.then(operation, operation)` locations remain 4 unresolved callback-argument observations at `tests/browser/scripttagger-global-injection.spec.js:289` and `:354`. Their VM/enqueue callback parameter caller family is not closed.
- The two spread sites remain `tests/browser/service-worker-lifecycle.spec.js:3368` (`gate.then(...args)`) and `:3371` (`gate.catch(...args)`). A native Promise-backed receiver does not prove the identity or validity of spread callback elements.

### Receiver-provenance triage

- The dominant lifecycle-test groups are Promise-like cleanup chains, including `page.close().catch(...)`, `reconcileRuntimeContentScriptRegistrations().catch(...)`, and related Playwright/browser harness operations. These APIs return asynchronous values, but the current repository analyzer does not have a complete trusted native-Promise contract for every external API and wrapper. Retain opaque-thenable ownership unless a particular call is traced through a local implementation or a narrowly verified API contract.
- The `extension/content.js:3556` `.then` callback is a production-source observation and should be separately traced through its receiver construction; do not generalize from the test-harness Promise patterns.
- Known local callback targets remain useful census data but do not resolve the receiver. The current grouped output deliberately records target identity separately from `unresolved-opaque-thenable-callback-owner`.

### Promise-Map and initializer boundary review

- Re-read the guarded Map value classifier and its tests on this head. Key identity follows immutable identifier aliases, stable object-producing const bindings, and primitive literal identity; the same Map binding and canonical key are required for `.has(key)` to guard `.get(key)`.
- The guard is invalidated by `.set`, `.delete`, or `.clear` on the same Map between the `.has` and `.get`; deferred/cross-function uses do not qualify. The candidate Map protocol rejects unsupported methods, escapes, and unsafe writes. Existing regressions cover alias replacement with a custom thenable, deletion before guarded retrieval, escaped intrinsic aliases, and alias-chain mutation.
- No new Map inference rule is justified by this review yet. Continue probing reflective mutation, intrinsic aliasing, helper boundaries, and key aliases with paired negative tests before broadening accepted cases.
- The production-shaped `suiteSettingsReadyPromise` initializer case now passes with no initializer global-object escape blocker sites. The resolved `MouseEvent` `view: window` false positive was narrowly exempted only for an unshadowed `MouseEvent` construction. Continue with other publication/caller identity cases: publication replacement, aliasing of the published module/function, nested IIFE/global-root parameter transfer, conflicting callers, and external escape. Do not infer complete callers from one observed call.

## Current-head continuation — 2026-12-02

Exact validated head: `61415616eaf6bb7b8af59864cbee1b93c55e39b5`.

### Promise-Map intrinsic aliases
- Track immutable aliases of `Map.prototype`, extracted mutator methods, and immutable aliases of `Reflect.apply`.
- Treat `Map.prototype.set/delete/clear` aliases and aliased `Reflect.apply(Map.prototype.clear, map, ...)` as possible mutation paths. Keep Promise-Map inference opaque when these paths can mutate the candidate Map.
- Distinguish non-mutating prototype aliases (`get`, `has`, `entries`, `keys`, `values`, `forEach`) from mutators. Bounded local prototype aliases no longer disable Promise-Map inference merely by existing; escaping aliases remain conservative.
- Added regressions for direct and chained mutator aliases, aliased `Reflect.apply`, and safe non-mutating aliases.

### Receiver and initializer provenance
- Added a bounded synchronous-wrapper proof for a cached Promise initialized to `null`, assigned exactly once to a proven native Promise inside an `if (!cache)` guard, and returned as the function's terminal return. The paired negative test retains uncertainty when the guarded assignment comes from an unknown value.
- This resolves the production `extension/content.js` receiver at `ensureDoubleClickSettingsReady().then(...)`; no production `extension/` callback-owner groups remain in the refreshed census.
- Added positive coverage for nested initializer-local forwarding through two helpers and immutable helper aliases. Added negative coverage for top-level forwarding whose caller family is not closed and for initializer-local helpers that escape. The tests preserve uncertainty in those cases.

### Fresh callback-owner census at this exact head
- **120 observations**, **117 unique source locations**, **26 unique source expressions**, and **3 duplicate observations at already represented locations**.
- Ownership: **114** `unresolved-opaque-thenable-callback-owner`, **4** `unresolved-callback-owner`, and **2** `unresolved-spread-callback-owner`.
- All 114 opaque-thenable observations are in tests/harness code. The four externally supplied callback-argument observations remain at `tests/browser/scripttagger-global-injection.spec.js:289` and `:354`; the two spread sites remain at `tests/browser/service-worker-lifecycle.spec.js:3368` and `:3371`.
- The dominant remaining receiver groups are Playwright/browser lifecycle cleanup chains and wrapper results whose exact native-Promise receiver contract is not closed. Do not infer native Promise identity from `.then`/`.catch` spelling, callback identity, or API naming alone.

### Validation
- HARD-GATE passed; Repository AST audits passed.
- Unified dynamic/runtime suite: **305/305**, zero failures, zero skips, zero parse errors.
- Computed-property 49/49; Metaprogramming 51/51; Owner-aware 50/50; Cross-module 147/147; Runtime 169/169.
- Full Browser Concurrency Equivalence, References & Double-click, and latest-main ancestry passed.
- Focused regressions and package validation were selector-skipped, not passed.
- PR #1117 remains draft and unmerged. Audit-only scope; no production behavior, version, or release changes.


## Native Map constructor alias continuation — current PR head

- Added immutable `const` alias-chain discovery for the intrinsic `Map` constructor, allowing Promise-Map candidate recognition when a local map is created with a proven alias rather than the global `Map` identifier.
- Alias use is deliberately bounded: direct construction through `new Alias()` and const alias forwarding are accepted; passing/returning the constructor or using mutating/unknown prototype methods invalidates Map inference for that file.
- Added a positive regression for a two-hop constructor alias and negative regressions for prototype `clear` extraction, constructor escape, and reassignment to an unknown constructor.
- These changes are analyzer/test-only. The current-head test and repository AST audit results are pending; no pass is claimed until the workflow executes on the resulting head.

- Follow-up hardening also tracks immutable aliases of `NativeMap.prototype` and prototype-method aliases derived through those chains. Mutating methods reached indirectly through `const prototype = NativeMap.prototype; const clear = prototype.clear;` now invalidate the Map proof, rather than being mistaken for ordinary constructor alias use.

- Added a second invalidation boundary for constructor-derived prototype objects passed to reflective writers (for example `Object.defineProperty(prototype, "clear", ...)`), plus a positive control proving read-only `get`/`has` aliases do not disable a safe Map proof. The direct and indirect mutator paths are now paired with positive/negative fixtures.


## Cross-script initializer module-alias caller identity — current continuation

- Added bounded caller census for immutable aliases of published module objects and their `initialize` functions, including alias chains. Direct calls through these aliases now contribute to the same callsite inventory as direct `globalThis.Module.initialize(...)` calls.
- Escaping, non-call, or malformed alias uses conservatively mark the initializer as having unknown callers. This prevents one known native-Promise call from being treated as the unique caller when a second opaque invocation is hidden behind a module/function alias.
- Added paired regressions: a unique native-Promise caller through module-object and initializer-function aliases should resolve; a second aliased call supplying an opaque thenable must keep attribution unresolved.
- Validation remains pending on the newest head. No current-head test or AST audit pass is claimed.

- Adjusted the direct global-publication scan so a `const` alias declaration itself is not mistaken for an unknown caller; the alias-use census then decides whether that immutable alias is used only for a bounded initializer call or escapes. Mutable aliases remain unknown, and a second call through a const module/function alias is counted as a second caller.


### First validation feedback and correction

- The first current-head unified run reached 310 tests and found one failure in the new two-hop native Map constructor alias positive case (309 passed, 1 failed). The negative constructor/prototype cases and both cross-script module-alias caller tests passed.
- Root cause: the alias safety scan accepted `new NativeMapAlias()` but initially treated the intermediate `NativeMap` identifier used to initialize `const NativeMapAlias = NativeMap` as an escape. The scan now explicitly permits that use only when the target is another immutable alias in the proven constructor family.
- The correction is committed; all current-head validation must be rerun before this stage is reported as passing.


### Global-root alias validation correction

- The new immutable global-root/computed-property initializer test initially failed (310/311 unified tests passed). The module alias census used a flattened static member path that did not recognize a bound immutable alias of `globalThis` as the path root.
- Corrected path resolution to walk the member-expression chain, resolve its root through the conservative immutable global-root alias census, and inspect only the remaining static property segments. Computed static properties remain supported; unknown/dynamic segments remain unresolved.
- Re-run the unified audit and inspect both positive attribution and existing opaque/escape safeguards before considering this correction complete.


## Current-head validation and next provenance boundary — 2026-12-02

Validated head before the next regression addition: `0267bf4393a1f4189b728b1f65aedf58b807d3b9`.

- The corrected immutable global-root/computed-property initializer regression passed. The earlier failure was caused by the fixture joining source lines with a literal backslash-n sequence; the fixture now supplies real newlines.
- HARD-GATE and Repository AST audits passed. Unified runtime provenance: **311/311**; computed-property: **49/49**; owner-aware: **50/50**; cross-module: **147/147**; runtime: **169/169**; repository: **6/6**; symbol: **17/17**. The other selected AST sections also completed successfully.
- References & Double-click, latest-main ancestry, and Full Browser Concurrency Equivalence passed. Focused regressions and package validation were selector-skipped, not passed.
- Fresh unresolved callback-owner census for this exact head: **120 observations**, **117 unique source locations**, **26 unique source expressions**, **3 duplicate observations at already represented locations**; ownership is **114 opaque-thenable**, **4 unresolved callback-owner**, and **2 unresolved-spread callback-owner**.
- No production-source callback-owner observation remains in this census. The 114 opaque-thenable observations are in tests/harness code. The four VM-supplied callback-argument observations remain at `tests/browser/scripttagger-global-injection.spec.js:289` and `:354`; the two spread callback sites remain at `tests/browser/service-worker-lifecycle.spec.js:3368` and `:3371`. Keep these unresolved until enqueue/caller closure and spread-element identity are proven.

### Next targeted initializer test

- Added a positive regression for a single manifest-ordered initializer caller reached through an immediately-invoked arrow-function parameter, then an immutable local global-root alias, a module-object alias, and a computed `["initialize"]` alias.
- This specifically tests the bounded IIFE global-object parameter transfer already implemented by the analyzer; it does not broaden the accepted rule beyond a direct IIFE argument and immutable alias chain.
- Run the unified audit on the new head. If it fails, fix the analyzer only if the fixture demonstrates a real supported-boundary gap; retain uncertainty for opaque global-object escapes, non-IIFE forwarding, mutable aliases, dynamic properties, competing publishers, and additional callers.
- Continue Map reflective mutation/key-value provenance and generated Worker/message payload boundaries only where a concrete source/test case demonstrates a tractable provenance join. Do not promote unresolved harness thenables based solely on API spelling.

PR #1117 remains draft and unmerged. This remains audit tooling/tests/documentation only: no production behavior, version, or release change.


### IIFE global-root regression fixture correction

- The first IIFE global-root alias regression run failed at its expected dynamic-site assertion (311/312 unified tests passed).
- The analyzer's bounded IIFE global-object parameter transfer is present; inspection found the new fixture repeated the prior test-authoring mistake by joining source lines with the literal two-character sequence `\\n`, rather than an actual newline.
- Corrected both fixture snippets to use real newline separators. This changes only the regression fixture, not analyzer inference.
- Re-run the unified suite on the corrected head before drawing any conclusion about IIFE parameter support. If the corrected fixture still fails, inspect the exact publication/caller proof path; do not broaden global-root transfer until the failure identifies the missing bounded case.


## Signed numeric Map-key identity continuation — 2026-12-02

Validated head before this continuation: `e28d00e122d2e4b4a7abe3a80fc522938ea7ab0e`.

- The corrected IIFE global-root initializer regression passed; unified runtime was **312/312**, zero failures/skips/parse errors.
- Computed-property **49/49**, metaprogramming **51/51**, owner-aware **50/50**, cross-module **147/147**, runtime **169/169**, repository **6/6**, and symbol **17/17** all passed.
- HARD-GATE, References & Double-click, latest-main ancestry, and Full Browser Concurrency Equivalence passed. Focused regressions and package validation were selector-skipped, not passed.
- Fresh callback-owner census remained **120 observations / 117 source locations / 26 source expressions**, with 114 opaque-thenable, 4 unresolved-callback-owner, and 2 unresolved-spread-callback-owner observations.

### Concrete Map key identity gap

- The guarded Promise-Map key classifier already handled literals and immutable identifier aliases, but treated unary numeric literal expressions such as `-7`, `+7`, and `-0` as unknown.
- JavaScript Map key comparison uses SameValueZero: `+0` and `-0` are the same key. A bounded unary numeric literal is statically evaluable without executing code or following mutable state.
- Added support only for unary `+` and `-` applied directly to numeric literals, normalizing signed zero to the same identity token as numeric zero.
- Added positive tests for negative numeric keys, unary plus, and both directions of signed-zero matching. Added a negative control for `-key` where the operand is a binding; arithmetic over identifiers remains unresolved.
- This is an analyzer/test-only extension. No Map mutation, custom coercion, dynamic expression, or computed arithmetic is accepted.

Run the full selected AST audit on the new head. If the new tests expose a mismatch, fix the identity proof narrowly and preserve uncertainty for expressions whose runtime value depends on bindings or coercion.


## Extended Map identity and reflective mutation continuation — 2026-12-03

- Extended guarded Map-key identity for directly written BigInt literals and unary-negative BigInt literals. Unary plus on BigInt remains unresolved because JavaScript throws rather than producing a BigInt key.
- Recognize the unshadowed intrinsic `NaN` identifier as the SameValueZero NaN key; a shadowed `NaN` binding is not treated as the intrinsic.
- Added positive tests for positive/negative BigInt, NaN and `-NaN`, plus a negative unary-plus BigInt case.
- Added paired negative regressions for reflective replacement of `Map.prototype.get` through `Object.defineProperty` and `Reflect.set`. These must invalidate the native Map receiver proof rather than accept method spelling as evidence.
- Audit tooling and regression tests only. Validate on the resulting PR head; no result is claimed until the corresponding workflow completes. Continue initializer caller closure and nested generated Worker/Blob payload provenance, preserving uncertainty for competing publishers, escaped aliases, and opaque message-derived source.


## Map BigInt AST and reflective intrinsic mutation correction — 2026-12-03

- The first current-head HARD-GATE run failed two new unified regressions (313/315 passed): the parser represents BigInt literals in ESTree's `bigint` string field rather than `Literal.value`, and reflective writes to the unshadowed `Map.prototype` were not being recognized by the existing static-path guard in these fixtures.
- Updated key identity to consume the parser's BigInt literal representation, including unary-negative BigInt. Unary plus remains unresolved because it throws for BigInt.
- Added a direct AST-structure fallback for reflective `Object.defineProperty(Map.prototype, ...)` and `Reflect.set(Map.prototype, ...)` method writes. It is restricted to the unshadowed intrinsic Map and known Map method names; it does not infer arbitrary reflective writes as Map mutation.
- No test pass is claimed until a fresh selected AST run completes on the corrected head.


## Receiver-provenance census detail and SharedWorker/ServiceWorker generated-source coverage — 2026-12-03

- Opaque thenable callback observations now retain the exact receiver expression, AST node type, local binding identity when present, and direct receiver callee/member path. The grouped census and per-file source-location records carry these fields so the 114 opaque observations can be partitioned by actual receiver expression shape and binding, rather than method spelling alone.
- This is diagnostic evidence only: receiver syntax and binding IDs do not prove native Promise identity. Existing uncertainty remains unchanged until a bounded producer/caller chain is proven.
- Added a paired nested generated-source regression for SharedWorker Blob URLs and ServiceWorker registration Blob URLs. Both source kinds remain distinct and unresolved when their source includes message-derived content; no local execution edge is inferred.
- Cross-script initializer publication, caller identity, and the 114-observation receiver census remain active investigation targets. Fresh counts and validation must come from a completed run on the exact current PR head.


## Correct malformed test-fixture separators — 2026-12-03

- The two HARD-GATE failures were caused by the newly added regression fixtures joining source lines with a literal backslash-plus-n sequence instead of actual newline characters. This caused the AST harness to receive a single malformed logical source line and report no Map observations, rather than exercising BigInt key identity or reflective Map.prototype writes.
- Corrected all three affected joins (the BigInt/NaN positive cases, the unsupported BigInt unary-plus negative case, and the reflective mutation cases). The audit implementation remains unchanged in this correction; validation will determine whether the underlying cases pass when the fixtures are parsed as intended.


## Fresh callback-owner census and initializer/generated-source validation — 2026-12-03

Validated PR branch head: `b83b6f390da9cc291aec2e75306cb11bc17d26e8`; HARD-GATE analyzed merge ref `64cca87623b472d8df2d78e552d715f4846d047d`.

- Unified dynamic-runtime suite: **316/316 passed**, zero failures, skips, cancellations, or parse errors.
- The selected repository AST audit suite completed successfully and recorded its checkpoint. HARD-GATE passed. References & Double-click, Full Browser Concurrency Equivalence, and latest-main ancestry passed on this head.
- Focused regressions and package validation were selector-skipped, not passed. Executable-source audit was not selected; do not infer it passed.

### Fresh callback-owner census

The completed unified report emitted **120 callback-owner observations**, **117 exact source-location groups**, and **26 unique source expressions**:

- **114** `unresolved-opaque-thenable-callback-owner`
- **4** `unresolved-callback-owner`
- **2** `unresolved-spread-callback-owner`

The 114 opaque observations are not one homogeneous receiver class. The exact location report groups them across 17 files. Highest-volume files are:

- `tests/browser/service-worker-lifecycle.spec.js`: 37 observations
- `tests/browser/optional-host-permission-lifecycle.spec.js`: 28
- `tests/browser/replaced-tab-lifecycle-races.spec.js`: 14
- `scripts/test-popup-cross-browser-rendering.js`: 10
- `tests/browser/source-page-button-redirect-separation.spec.js`: 7

Receiver-expression reconciliation shows several distinct boundaries:

- Calls such as `reconcileRuntimeContentScriptRegistrations()` and `unregisterRuntimeContentScriptForPattern(...)` occur in test code that invokes extension-worker evaluation contexts. The similarly named functions are async/Promise-returning in the extension worker, but the test-file AST does not own those runtime bindings. Function-name matching across that execution boundary is not proof of a native Promise at the test callsite.
- `page.close()`, `button.isVisible()`, and related Playwright calls are fixture/object API receivers. The report does not establish the relevant fixture or locator provenance for every occurrence; method names alone are insufficient.
- `extensionStorage.set(...)`, `operation`, `pending`, and `reconciliation` include helper-return and local-binding cases whose producing write/caller chain is not fully closed by the current proof. Keep these unresolved until exact producer and escape analysis proves the Promise identity.
- The two spread observations remain `gate.then(...args)` and `gate.catch(...args)` in `tests/browser/service-worker-lifecycle.spec.js`; the native Promise receiver does not establish the identities hidden in the spread callback list.
- The four externally supplied callback observations remain the two `queue.then(operation, operation)` callsites in `tests/browser/scripttagger-global-injection.spec.js`. The callback crosses the VM context's `enqueueBlbTabCreation` boundary; current callers in this fixture do not prove the complete external caller set.

No observation was promoted from receiver method spelling, identifier naming, or same-name functions in another execution context. The fresh census count matches the previous 120/117/26 inventory, but this is a new run on the current merge ref and its grouped receiver metadata is now available for source-location follow-up.

### Initializer and generated-source regression status

The current unified run passed the competing-publisher/publication-replacement, aliased-publication, duplicate-caller, escaped nested helper, multi-caller opaque-thenable, immutable helper-alias, and production `suiteSettingsReadyPromise` cross-script initializer regressions. The generated-source regressions for nested Worker Blob source, SharedWorker and ServiceWorker Blob URLs, and message-derived nested loader targets also passed. These are test-level validations of the current modeled boundaries, not a claim that all repository initializer or generated-loader uncertainties are resolved.

### Next source-level work

Continue from the 117 exact groups, not the old 124-observation census. Prioritize tracing the 37 service-worker and 28 optional-host-permission observations by actual producer and execution context; distinguish extension-worker evaluation callbacks from Playwright fixture APIs and local Promise variables. In parallel, keep checking initializer publication and generated-loader message payloads for additional real repository paths. Preserve unresolved status wherever the producer, caller set, alias escape, or runtime execution context remains open.


## Source-level Promise producer and lock-Map flow — 2026-12-03

Inspected the actual lock producers in `extension/background.js` and the test-side evaluation boundaries:

- `contentScriptInjectionLocks` is a worker-local `const Map`. `ensureContentScriptInTab` stores the result of an immediately invoked async function (`operation`) under the tab ID, awaits that same Promise, and deletes the entry in `finally` only if the Map still contains that exact operation. Existing reads use `existing.catch(...)` under a truthy guard. This is a bounded Promise producer/read/delete protocol.
- `runtimeContentScriptRegistrationLocks` is a worker-local `const Map`. `ensureRuntimeContentScriptRegistered` reads the prior operation or `Promise.resolve()`, builds `previous.catch(...).then(() => registerRuntimeContentScriptForPattern(...))`, stores the resulting Promise, awaits it, and conditionally deletes the same operation in `finally`. The stored value is therefore a native Promise chain when the Map intrinsics and local bindings remain intact.
- `runtimeContentScriptReconciliationQueue` is a separate worker-wide Promise variable initialized with `Promise.resolve()`. Each reconciliation call builds a `.catch().then()` operation, stores a settled-to-undefined `.then()` chain back into the queue, and returns the original operation. Do not classify this scalar queue as a Map value.
- Test files access these worker-local Maps inside `extensionWorker.evaluate(...)`. The test AST sees the callback's local code but does not share the extension worker's lexical Map bindings or runtime realm. Therefore similarly named Maps/functions or `operation` locals in the test file do not prove the actual worker-side Promise identity at a test-side receiver.
- The service-worker lifecycle fixture also deliberately inserts a `trackedLock` object whose `then` and `catch` methods forward to a native `gate` Promise. This is a custom thenable wrapper, not a native Promise Map value; keep its receiver unresolved even though its internal gate is native.

Added paired analyzer regressions for the two concrete producer shapes (async-IIFE Map values with truthy-guarded reads; previous-Promise `.catch().then()` Map values with fallback reads) and a negative control for `Map.values()` iteration spread into `Promise.all`. The latter remains unresolved until the iterator, spread, array, and `.map()` callback parameter provenance can be closed end-to-end.

These fixtures are authored on the current head; run the selected unified AST suite before claiming they pass. No production files are changed.


## Current-head validation and worker lock-Map receiver reconciliation — 2026-12-03

Validated PR head: `3a236fbd155684fd5405f51bc57c097e6fd11597`; HARD-GATE analyzed merge ref: `4c91f5dd6ffa42e5e660e8e461aa61c9a2788619`.

- HARD-GATE passed. The selected repository AST audit job completed and checkpointed successfully.
- Unified dynamic-runtime suite: **319/319 passed**, zero failures and zero parse errors. The lock-Map async-IIFE and previous-`.catch().then()` positive regressions passed; the `Map.values()`/spread/array/`.map()` callback negative regression also passed and remains unresolved as intended.
- Other selected AST suites: symbol 17/17, repository 6/6, owner 50/50, cross-module 147/147, runtime 169/169, computed-property 49/49, and metaprogramming 51/51. Computed-property and unified parse-error counts were zero; runtime reported zero files failed to parse.
- Full Browser Concurrency Equivalence, References & Double-click, and latest-main ancestry passed. Focused regressions and package validation were selector-skipped; they are not counted as passes. Executable-source audit was not selected.
- PR remains open, draft, and unmerged. No production source, version, or release was changed.

### Exact worker/test realm boundary

A further exact-source review confirms why the remaining lock observations in test code must not be promoted just because their worker-side producers are now understood:

- In `extension/background.js`, `contentScriptInjectionLocks` is created at line 3098 and `runtimeContentScriptRegistrationLocks` at line 3101. The former stores the immediately invoked async-function Promise in `ensureContentScriptInTab` (around lines 3446–3722), awaits it, and deletes only when the current Map value is the same operation. The latter stores the `previous.catch().then(...)` chain in `ensureRuntimeContentScriptRegistered` (around lines 3227–3244), then conditionally deletes that same Promise.
- `runtimeContentScriptReconciliationQueue` is separately initialized with `Promise.resolve()` at line 3388. `reconcileRuntimeContentScriptRegistrations()` replaces it with a settled `.then()` chain and returns the original operation. It is not a Map value.
- `tests/browser/service-worker-lifecycle.spec.js` around lines 2230–2245 reads `runtimeContentScriptReconciliationQueue` and spreads `runtimeContentScriptRegistrationLocks.values()` inside `extensionWorker.evaluate(...)`, then maps each `operation` to `operation.catch(...)`. `tests/browser/optional-host-permission-lifecycle.spec.js` similarly drains both lock Maps from inside worker-evaluation callbacks. The test AST sees those callback bodies, but the Maps and their lexical declarations belong to `extension/background.js` in the extension-worker realm. The worker-side producer proof does not automatically establish the callback parameter's identity after `Map.values()` → spread → array → `.map()` across this test/worker boundary.
- Therefore the local `operation` callback parameter and `reconciliation` identifier at the service-worker fixture observations remain unresolved in the test-file census. Resolving them safely requires a cross-file, cross-realm bridge that ties the exact evaluated callback to the worker lexical bindings and proves the iterator/array callback flow. Identifier spelling, same-name functions, or the fact that a worker-side Map stores native Promises is not enough.
- The `trackedLock` fixture around lines 3360–3375 deliberately installs a custom object whose `then` and `catch` forward to a native `gate` Promise. Its receiver is a thenable wrapper, not a native Promise; the `gate.then(...args)` and `gate.catch(...args)` spread callback identities also remain opaque. Keep both observations unresolved.

### Next connected investigation

Continue with a narrowly bounded cross-realm callback provenance model for `extensionWorker.evaluate` only if the analyzer can establish the exact worker script, callback body, and worker-side lexical bindings without relying on test names or runtime assumptions. Pair it with positive and negative fixtures: exact worker-owned native Promise Map values should resolve only when the entire iterator/spread/array/map-parameter chain is closed; custom thenables, escaped Maps, unknown evaluated scripts, and mismatched worker sources must remain unresolved. In parallel, continue the production `suiteSettingsReadyPromise` initializer publication/caller-identity trace and nested generated-source/message-payload boundaries. Do not reduce the 120/117/26 callback census or the 114 opaque-owner count absent fresh, source-backed reclassification.


## Production page-selection initializer caller/parameter trace — 2026-12-03

The exact `suiteSettingsReadyPromise` path into `BLBPageSelectionButtonModule` is now source-reconciled:

- `extension/manifest.json` lists `blb-page-selection-button.js` immediately before `content.js` in the same classic content-script `js` array, with `run_at: document_start`. This establishes the manifest-ordered publication-before-call relationship for this module in that content-script execution context.
- `extension/blb-page-selection-button.js` publishes `global.BLBPageSelectionButtonModule = { initialize }` at the end of the IIFE. Its `initialize` function destructures `suiteSettingsReadyPromise` from the argument object (function declaration at line 3).
- `extension/content.js` creates `suiteSettingsReadyPromise` at lines 120–133 from `chrome.storage.local.get({masterEnabled:true, doubleClickBlbSites:{}}).then(...).catch(...)`. It passes that exact identifier as the `suiteSettingsReadyPromise` property in the single `BLBPageSelectionButtonModule.initialize({...})` call around lines 4117–4138.
- Inside the module initializer, the exact parameter is consumed at lines 680–690 by `suiteSettingsReadyPromise.then(() => { if (pageButtonModuleActive) refreshBlbPageSelectionButton().catch(()=>{}); }).catch(()=>{});`. The callback is local to the initializer and guarded by the module-active flag; it is not an externally published callback parameter.
- The analyzer's existing positive cross-script initializer fixture at `scripts/ast-unified-dynamic-runtime-reachability-audit.test.js` around lines 4307–4324 exercises the same manifest order, published initializer, destructured Promise parameter, immutable caller/helper aliases, and native Promise producer. Competing callers, aliased publication, duplicate callsites, and opaque-thenable callers have separate negative coverage.

This source trace closes the specific production caller-to-parameter chain requested for `BLBPageSelectionButtonModule`. It does not close every `suiteSettingsReadyPromise` consumer or every initializer publication in the repository. Continue the same exact mapping for the other consumers in `content.js` (including Auto Hyperlinker, verse-link navigation, and passive new-tab targets), then compare each with its own module publication and manifest order. Keep unknown publishers, additional callers, mutable aliases, and dynamic script ordering unresolved.

## Remaining `suiteSettingsReadyPromise` consumer trace — 2026-12-03

Inspected the exact current-head source for the three remaining production consumers in `extension/content.js`:

- **Auto Hyperlinker:** `extension/manifest.json` loads `blb-auto-hyperlinker.js` before `content.js` in the same classic content-script list at `document_start`. The module publishes `global.BLBAutoHyperlinkerModule = Object.freeze({ initialize })`. The visible caller in `content.js` passes the exact `suiteSettingsReadyPromise` binding as an object property. Its initializer destructures that property and uses `Promise.resolve(suiteSettingsReadyPromise).catch(() => {}).then(...)` before installing the copy listener; the clipboard wrapper separately awaits the supplied `isSuiteEnabled` function.
- **Verse-link navigation:** `blb-verse-link-navigation.js` is also loaded before `content.js`. It publishes `global.BLBVerseLinkNavigationModule = { initialize }` (the published object is not frozen). The visible caller passes the exact Promise binding directly. The initializer destructures it and waits through `Promise.resolve(suiteSettingsReadyPromise).catch(() => {}).then(...)` before processing existing links. Other processing paths use the supplied synchronous `isSuiteEnabledNow` callback.
- **Passive new-tab targets:** `blb-passive-new-tab-targets.js` is loaded before `content.js`. It publishes `global.BLBPassiveNewTabTargetsModule = Object.freeze({ initialize })`. The visible caller passes the exact Promise binding directly. The initializer destructures it and waits through `Promise.resolve(suiteSettingsReadyPromise).catch(() => {}).then(...)` before scheduling the initial target update.

The manifest order is explicit: Auto Hyperlinker and Passive New-tab Targets occur earlier in the `js` array; Verse-link Navigation also occurs before the final `content.js` entry. All are classic scripts in the same content-script declaration. The producer remains the single `chrome.storage.local.get(...).then(...).catch(...)` Promise created at `content.js` lines 120–133. No alias or wrapper intervenes at these three callsites.

**Proof boundary:** this closes the source-level producer → direct argument property → destructured initializer parameter → local Promise wait path for these three concrete modules. It does not prove a repository-wide closed set of publishers or callers beyond the inspected source, nor does it establish that the existing analyzer's generic initializer fixture independently exercises each real production module. The page-selection module has its own production-shaped fixture; these three consumers still need corresponding source-shaped positive coverage, paired with negative cases for wrong manifest order, missing publication, competing caller, and opaque replacement. No production files changed.


## Cross-realm lock-Map and nested message-port source review — 2026-12-03

### Worker-local Promise Map reads from Playwright evaluation callbacks

Revisited the concrete `extensionWorker.evaluate()` callsites in `tests/browser/service-worker-lifecycle.spec.js` and the worker-side producers in `extension/background.js`:

- The service-worker test's `settleRegistrationWork` callback reads the worker-global `runtimeContentScriptReconciliationQueue` and snapshots `runtimeContentScriptRegistrationLocks.values()`. It awaits the queue and each value via `.catch(() => {})`, then checks queue identity and Map emptiness before continuing. This is a real Playwright evaluation callback intended to execute in the extension service-worker execution context; the source file containing the callback is not itself the runtime realm.
- The same test later installs `trackedLock` into `contentScriptInjectionLocks`. That value is a deliberately constructed thenable forwarding to `gate`, not a native Promise. Its `then` and `catch` methods are local test-created behavior and must not be conflated with the production async-IIFE Promise values.
- Production `runtimeContentScriptRegistrationLocks` values originate in `ensureRuntimeContentScriptRegistered` as `previous.catch(...).then(...)` chains. Production `contentScriptInjectionLocks` values originate in `ensureContentScriptInTab` as async-IIFE Promises. The reconciliation queue remains a separate scalar Promise chain.

**Analyzer boundary:** runtime execution in the worker context is established by the Playwright fixture's API usage and worker fixture, but the static analyzer still needs an explicit model connecting the evaluated callback's serialized function body to the exact target worker realm and the lexical top-level declarations it can resolve. Do not resolve the test-file callback parameters from Map producer names alone. A safe model must distinguish: (1) an exact known extension worker target and exact evaluated callback; (2) unknown or variable worker targets; (3) worker-side lexical bindings from test-side locals; and (4) custom thenables inserted by the test from production Promise values. Until that bridge is implemented and paired with negative fixtures, keep the `Map.values()` → spread → array → `.map()` callback-owner chain unresolved in the static census.

### Nested Worker and MessagePort payload boundary

Inspected `tests/browser/message-port-forwarding.spec.js`. It creates two Blob-backed classic Worker sources as literal strings, constructs a relay Worker and a nested sink Worker from the `sinkUrl` delivered in a `configure` message, then transfers MessagePorts through the relay to the sink. The final string payload is delivered over the transferred port.

This fixture demonstrates a real nested worker/MessagePort transport path, but the message-carried `sinkUrl` is a Blob URL created by the outer page and the worker source bodies are static source literals. The transferred payload is ordinary data; it is not concatenated into or evaluated as JavaScript source. Therefore it supports a nested worker-construction and message/port provenance regression, but it is not evidence of message-derived generated code. Keep those categories distinct.

The unified analyzer tests already cover unresolved SharedWorker and ServiceWorker Blob-source generation where message-derived source fragments are concatenated, and assert that no generated execution edge is inferred. The next generated-source work should extend those cases to the real relay/sink shape above, including a negative case where the message-supplied URL is unknown and another where a payload is only data. No execution edge should be inferred from a MessagePort transfer or URL-shaped message field alone.

No production files changed in this review. The existing 120 callback-owner observations / 117 source-location groups / 26 source expressions remain the last emitted census; this review does not reclassify or reduce those counts.


## Playwright extension-worker fixture provenance gate — 2026-12-03

The unified audit's native `extensionWorker.evaluate()` Promise contract is now guarded by a source-checked fixture precondition:

- The spec must import the `test` binding from the shared `./fixtures` module.
- The evaluated receiver must be the `extensionWorker` property binding from the first destructured parameter of a direct test callback invoked through that imported `test` binding. A same-named local, ordinary function parameter, or worker-like object created inside the callback is not accepted.
- The actual `tests/browser/fixtures.js` AST must contain the `extensionWorker` fixture inside `base.extend(...)`, and that fixture must call `context.serviceWorkers()`, retain the `context.waitForEvent('serviceworker')` fallback, and yield `worker` through `use(worker)`.
- Positive and negative synthetic fixtures cover the injected parameter, a same-named local/unbound object, and a deliberately mismatched fixture that yields a page.

This establishes the exact Playwright fixture-to-worker-object precondition only. It does **not** yet connect the serialized callback body to worker-global lexical bindings in `extension/background.js`, nor does it prove the worker-side Map values through iterator/spread/array/Map callback propagation. The production Promise-Map and custom-thenable distinction remains unchanged. Do not reclassify the callback-owner census or reduce any unresolved observations until that separate cross-realm bridge is implemented and tested.

CI for the current draft PR head is pending/in progress; the fixture regression tests are not yet reported as passed.

## Exact worker-realm source inventory — 2026-12-03

A fresh source inspection at the current PR head confirms the target for the service-worker lifecycle evaluation is not an inferred worker name: `extension/manifest.json` declares `background.service_worker` as `background.js`, and the shared Playwright fixture yields the service worker object obtained from `context.serviceWorkers()` (with the `serviceworker` event fallback).

The callback in `tests/browser/service-worker-lifecycle.spec.js` reads these free worker-realm names:

- `runtimeContentScriptReconciliationQueue` — a separate scalar Promise queue.
- `runtimeContentScriptRegistrationLocks` — a top-level `const Map`; `ensureRuntimeContentScriptRegistered` stores the `previous.catch(...).then(...)` operation and deletes the entry only when it still owns the key.
- `contentScriptInjectionLocks` — a separate top-level `const Map`; its production values are created by the async-IIFE path in `ensureContentScriptInTab`.

The evaluated callback's `pending.map(operation => operation.catch(() => {}))` is therefore a worker-realm read of Map values, not a read of same-named test-file declarations. The later test-only `trackedLock` remains a custom thenable and is not evidence that production Map values are arbitrary thenables.

**Implementation boundary for the next analyzer change:** the source inventory now identifies the manifest-selected worker file and exact top-level declaration sites, but the analyzer still does not transport those worker bindings into the free-reference set of a serialized Playwright callback. The next implementation must do that only after the existing shared-fixture guard succeeds, preserve callback-local shadowing, and leave unresolved any name absent or ambiguous in the target worker. It must then transfer native-Promise value provenance for each Map separately; merely resolving the Map identifier is not sufficient to resolve callbacks passed to `.catch()`. No callback-owner census values are changed by this source inspection.


## PR #1118 latest-head validation and remaining implementation gate — 2026-12-03

Rechecked commit `f3f43ce1b122be091569fdf2b844ff3a1de955fa` against its pull-request workflow runs:

- HARD-GATE — PR: passed.
- Require latest main ancestry: passed.
- Full Browser Concurrency Equivalence: passed.
- References & Double-click: workflow completed successfully, but its browser test groups were skipped by the selector; this is not evidence that those groups ran.
- Focused regressions — PR: skipped by the selector; the new fixture-specific regression test has not been independently reported as executed.
- Master-Toggle Registration Diagnostics: skipped by the selector.
- No package-validation run is present for this head, so package validation must not be reported as passed.

These workflow results validate the selected gates only. They do not close the cross-realm lexical-binding bridge or the Promise-Map value/callback-owner chain described above. The callback-owner census remains stale and must be regenerated only after the analyzer changes and a fresh audit execution. PR #1118 remains draft/open/unmerged on `main`; no production code, version, or release change is included here.


## Focused AST audit CI execution guard — 2026-12-03

The previous PR checks skipped the focused-regressions workflow and therefore did not execute the new fixture-provenance unit tests. Added `.github/workflows/ast-audit-regressions.yml` so changes to repository AST audit implementation or test files automatically run:

1. `node --test scripts/ast-unified-dynamic-runtime-reachability-audit.test.js`
2. `node scripts/ast-unified-dynamic-runtime-reachability-audit.js`

The workflow installs the same pinned `acorn@8.15.0` and `eslint-scope@8.4.0` dependencies used by the full AST audit. It is deliberately narrow: it does not launch browser suites, package/release validation, or the full repository test audit. The workflow was added to this draft PR; its first execution must be observed before treating either command as passed. The analyzer's cross-realm worker-binding and Map-value provenance implementation remains open.


## Latest-head focused AST CI and fresh callback-owner census — 2026-12-03

On PR head `9534bee3dabbb4e3d938bd70af14e9d4cd652293`:

- The new **AST Audit Focused Regressions** workflow completed successfully. Both the unified dynamic-runtime regression test command and the unified analyzer command executed and passed.
- HARD-GATE's selected repository AST audit section completed successfully and recorded its checkpoint. The workflow's explicit full-audit override remained skipped; this was a change-aware selected audit run, not a manual all-audits run.
- The latest unified runtime TAP output reached test 274 and the analyzer emitted its complete report. No package validation or browser regression group is claimed from selector-skipped jobs.

Fresh callback-owner census from that analyzer report:

- 121 unresolved callback-owner observations.
- 118 exact source locations.
- 26 unique source expressions.
- 115 `unresolved-opaque-thenable-callback-owner`, 4 `unresolved-callback-owner`, and 2 `unresolved-spread-callback-owner` observations.
- Three additional observations beyond unique source locations are multiple callback observations at the same callsite; they are not duplicate analyzer emissions.
- `tests/browser/service-worker-lifecycle.spec.js` remains a major source of unresolved callback observations (37 in the per-file report). The source-backed `runtimeContentScriptRegistrationLocks` and `contentScriptInjectionLocks` flow is not yet reclassified by the analyzer. The fixture guard proves the Playwright worker target, but serialized callback free references are not yet rebound to the worker's lexical environment; therefore the Map values and downstream `.catch()` receivers remain unresolved where that proof is needed.

This census supersedes the older 124-observation census for the checked analyzer run only. It is not a claim that the outstanding cross-realm worker/Map provenance work is complete. The next implementation must add a manifest-selected worker-realm binding bridge scoped strictly to a verified `extensionWorker.evaluate()` callback, then prove each Map's constructor, all insertions/replacements/deletions, iterator/spread values, and the `.map(operation => operation.catch(...))` receiver path. Negative cases must cover a different worker target, local shadowing, a custom thenable, an opaque write, and an escaped/mutated Map. Preserve unresolved classifications unless every link in that chain is proven.


## Manifest-scoped serialized worker callback owner bridge — 2026-12-03

Added the first narrow cross-realm owner bridge to the unified dynamic-runtime analyzer:

- It reads the MV3 `background.service_worker` target from `extension/manifest.json` and resolves only that exact in-repository file.
- Within an already verified `extensionWorker.evaluate()` callback, an otherwise-free callback identifier may resolve to a **unique top-level FunctionDeclaration** in that manifest-selected worker file.
- A declaration in the Playwright test realm is still rejected as a closure that cannot cross serialization. A declaration local to the serialized callback keeps precedence. Nested worker functions, duplicate top-level declarations, names absent from the worker, non-fixture evaluate receivers, and ambiguous worker targets remain unresolved.
- The paired synthetic regression now checks all four cases: test-realm-only callback remains unresolved; a unique manifest worker-global callback resolves to its exact source binding; a nested worker function remains unresolved; and a callback declared inside the serialized function resolves locally.

This is a callback-owner binding bridge only. It does **not** yet prove the two production Promise Maps' values or iterator/spread/array propagation. In particular, `runtimeContentScriptRegistrationLocks` and `contentScriptInjectionLocks` remain separate Map families; no callback-owner census reduction is claimed from this change. The production source path still needs Map constructor/write/delete/escape analysis and the exact `values() -> spread -> map(operation => operation.catch(...))` chain. The custom `trackedLock` test thenable remains a separate negative boundary.

Current-head focused AST CI must execute after this commit before the new regression or analyzer output is treated as passing. PR #1118 remains draft/open/unmerged on `main`; no production code, version bump, or release change.


## Manifest-worker Promise Map values bridge — 2026-12-03

Added a first narrow cross-realm value-provenance bridge in the unified analyzer:

- While analyzing the exact manifest-selected `background.service_worker`, the existing non-escaping `const Map` classifier must prove the Map's observed initial values and every `.set()` value are native Promises. A worker Map is exported to the cross-realm proof set only when its binding passes that classifier.
- The first exported family is deliberately limited to `runtimeContentScriptRegistrationLocks`. In the verified serialized `extensionWorker.evaluate()` callback, the analyzer accepts only the exact shape `const pending = [...runtimeContentScriptRegistrationLocks.values()]` followed by `pending.map(operation => operation.catch(...))`. The pending array must be a local `const` inside the serialized callback, and the `catch` receiver must be the first parameter of that exact `map` callback.
- `contentScriptInjectionLocks` is deliberately not exported through this bridge. Although its production writes are async-IIFE Promises, the lifecycle browser test writes a custom `trackedLock` thenable into it. The worker-source-only Promise proof is insufficient to override that test-side mutation boundary.
- Added positive and negative regressions: the registration-lock `values() -> spread -> map(operation => operation.catch(...))` path resolves; the injection-lock path remains opaque; and an unknown replacement write to the registration Map prevents the cross-realm proof.

This is a deliberately scoped bridge, not a general Map-iterator analysis. It does not yet cover other iterators, aliases, destructuring, `entries()`, helper-returned arrays, external mutation through additional evaluated snippets, or a complete callback-owner census. No census reduction is claimed until current-head CI passes and the full analyzer report is regenerated. PR #1118 remains draft/open/unmerged on `main`; audit tooling/tests/docs only, no production changes, version bump, or release.


## Worker Promise-Map proof follow-up — 2026-12-03

The fresh analyzer report at the preceding head still showed the lifecycle spec's inline `pending.map(operation => operation.catch(...))` callback as opaque. Source inspection identified the precise mismatch: the real callback also reads `pending.length` to confirm the snapshot is empty, while the first bridge rejected every additional use of the snapshot array. This read does not mutate, alias, or escape the array. The proof now permits that exact read-only `.length` access while continuing to reject assignments, aliases, passing the array to helpers, and any other use outside the one proven `.map()` receiver. The positive synthetic fixture now includes the `.length` guard; the existing escape negative remains. Re-run the focused test and analyzer before changing the census; the current 121-observation census remains the last verified report until then.


The source census also found a second real consumer shape in `tests/browser/optional-host-permission-lifecycle.spec.js`: `[...runtimeContentScriptRegistrationLocks.values()].map(operation => operation.catch(...))` is passed directly to `Promise.all`, without first assigning the snapshot to a local variable. The bridge now recognizes this direct array-literal receiver as a separate exact case, while retaining the manifest-worker binding proof and the single-spread `values()` requirement. A positive synthetic regression covers it. The `contentScriptInjectionLocks` consumer remains excluded because the service-worker lifecycle test writes `trackedLock` into that Map; no generic Promise inference is applied to it.


## Lifecycle Map consumer reconciliation and manifest initializer caller identity — 2026-12-03

A fresh read of the current-head analyzer report and the production/test source separates the remaining lifecycle callback observations by their actual receiver:

- `tests/browser/service-worker-lifecycle.spec.js:2240` is `reconciliation.catch(...)`, where `reconciliation` snapshots the mutable `runtimeContentScriptReconciliationQueue`. It is not a value from either lock Map. The queue is reassigned as reconciliation work is scheduled, so do not infer its identity from the Promise-valued registration-lock Map.
- `tests/browser/optional-host-permission-lifecycle.spec.js:1196` and `:1327` are `operation.catch(...)` callbacks from `contentScriptInjectionLocks.values()`. The production Map is written with the async-IIFE operation in `ensureContentScriptInTab`, but the service-worker lifecycle suite deliberately writes a custom `trackedLock` thenable into this same Map. The Map family therefore remains opaque across the evaluated test boundary; no Promise-only classification is valid for these consumers.
- The registration-lock Map remains separate: `ensureRuntimeContentScriptRegistered` stores the `previous.catch(...).then(...)` operation and conditionally deletes only the exact operation it inserted. Its proven `values() -> spread -> map(operation => operation.catch(...))` bridge remains limited to that exact Map and immutable snapshot shape.
- Other lifecycle `.catch()` observations in these specs are Playwright browser/page/context APIs, reconciliation functions, or cleanup operations—not lock-Map values. They are not promoted from their method spelling.

The cross-script initializer source inspection also found an actual representation mismatch in the three suite-settings consumers. The manifest loads `blb-auto-hyperlinker.js`, `blb-verse-link-navigation.js`, and `blb-passive-new-tab-targets.js` before `content.js`; the latter passes the same `suiteSettingsReadyPromise` to each module's unique `initialize` call. Two publishers wrap the module object in the exact `Object.freeze({ initialize })` form, while the verse-navigation publisher uses a plain object literal. The initializer publication census previously accepted only a bare object literal, so it could not establish the frozen publishers' module identity.

The analyzer now recognizes that exact one-argument `Object.freeze` wrapper only when `Object` is the unshadowed global identifier. Added source-shaped coverage for all three manifest-ordered modules and a negative fixture with a locally shadowed `Object`. This closes only the publisher-shape gap; it does not waive the existing requirements for one publication, one later callsite, no competing/opaque global access, and a proven Promise argument. Current-head focused CI and the refreshed analyzer census must be inspected before claiming the new cases pass or changing callback-owner totals.


## Latest-head lifecycle Map reconciliation, frozen initializer bridge, and validation — `cb636f3c55b632fe52a2420fba112e116b0ecf23`

### Lifecycle producer/consumer findings

The full current-head analyzer report retains the following lifecycle observations as unresolved, with the receiver identity now explicitly separated:

- `tests/browser/service-worker-lifecycle.spec.js:2240` — `reconciliation.catch(...)` receives a snapshot of the mutable scalar `runtimeContentScriptReconciliationQueue`. This is not either lock Map. The queue starts at `Promise.resolve()`, then each reconciliation call replaces it with `operation.then(() => undefined, () => undefined)`; the queue's mutation and cross-realm scalar binding are not part of the current Map-value bridge, so keep it unresolved.
- `tests/browser/optional-host-permission-lifecycle.spec.js:1196` and `:1327` — `operation.catch(...)` receives values from `contentScriptInjectionLocks.values()`. Keep these opaque: `tests/browser/service-worker-lifecycle.spec.js:3379` deliberately writes a custom `trackedLock` thenable into this Map. The production async-IIFE write at `extension/background.js:3718` does not close the test-side write set.
- `tests/browser/optional-host-permission-lifecycle.spec.js:472` and `tests/browser/replaced-tab-lifecycle-races.spec.js:152,277` — `pendingActivation.catch(...)` / `pending.catch(...)` read `contentScriptInjectionLocks.get(...)`; same custom-thenable exclusion applies.
- The separate `runtimeContentScriptRegistrationLocks` Map has a closed production write path: its top-level constructor is a native Map; `ensureRuntimeContentScriptRegistered` writes the `previous.catch(...).then(...)` operation and deletes only if the same operation still owns the key. The service-worker lifecycle `values() -> spread -> map(operation => operation.catch(...))` consumer and the optional-host-permission direct inline values-spread/map consumers are now recognized by the exact manifest-worker Promise-Map bridge. The corresponding registration-map `operation.catch` callsites no longer appear in the unresolved callback-owner groups.
- The remaining lifecycle `.catch()` groups in these specs are Playwright page/context/browser methods, reconciliation/unregister function results, the mutable reconciliation queue, or spread callback lists. They are not promoted based on method spelling.

### Cross-script initializer caller identity

- The manifest loads `blb-auto-hyperlinker.js`, `blb-verse-link-navigation.js`, and `blb-passive-new-tab-targets.js` before `content.js`.
- `content.js` supplies the same `suiteSettingsReadyPromise` to each module's single later `initialize` call.
- Auto Hyperlinker and Passive New Tab Targets publish with `Object.freeze({ initialize })`; Verse Link Navigation publishes a plain object literal. The initializer publisher scan now accepts the exact one-argument frozen-object form only when `Object` is unshadowed and the manifest-loaded scripts up to that publisher have not mutated or escaped the global `Object.freeze` intrinsic.
- Added a positive source-shaped test covering all three modules and negative tests for local `Object` shadowing and an earlier manifest script replacing `Object.freeze`. Existing caller uniqueness, later manifest order, immutable alias, and opaque competing-caller constraints remain active.

### Verified current-head checks

- Commit: `cb636f3c55b632fe52a2420fba112e116b0ecf23`.
- **AST Audit Focused Regressions:** both commands executed and passed. Unified runtime tests: **328/328 passed**; the analyzer completed successfully.
- **HARD-GATE — PR:** passed. Selected repository, symbol, owner, computed-property, metaprogramming, runtime, cross-module, and unified AST sections passed and checkpointed. Browser regression matrix and package validation were selector-skipped.
- **Full Browser Concurrency Equivalence:** workflow passed, but complete-inventory screening and deep repetition stages were selector-skipped; the checkpoint validator and focused retired-listener race regression did execute and pass.
- **References & Double-click:** workflow passed, but the browser spec groups were selector-skipped for this audit-only diff.
- **Latest-main ancestry:** passed.
- Fresh callback-owner census from the completed analyzer report: **114 observations**, **111 exact source locations**, **25 unique source expressions**, **3 additional observations at already represented locations**; ownership = **108 opaque thenable**, **4 unresolved callback**, **2 unresolved spread callback**. This matches the preceding 114-observation census; the initializer publisher expansion did not change callback-owner classifications.
- No production files changed. PR #1118 remains draft/open/unmerged on `main`; no version bump or release.


## Mutable reconciliation queue provenance bridge — 2026-12-03

The worker-global `runtimeContentScriptReconciliationQueue` is now treated as a separate scalar Promise binding, not as a lock-Map value.

The analyzer exports this exact binding only when the manifest-selected service worker proves all of the following:

1. A unique top-level `let runtimeContentScriptReconciliationQueue = Promise.resolve()` initializer with the unshadowed native Promise intrinsic.
2. A unique top-level `reconcileRuntimeContentScriptRegistrations` function.
3. One direct local `const operation` whose initializer is `runtimeContentScriptReconciliationQueue.catch(...).then(...)`.
4. One direct assignment in that function: `runtimeContentScriptReconciliationQueue = operation.then(() => undefined, () => undefined)`.
5. Exactly three worker-file identifier references to the queue binding: declaration, Promise receiver, and that one assignment. Additional reads, writes, aliases, or escapes invalidate this narrow proof.

Inside a verified serialized `extensionWorker.evaluate()` callback, the only accepted consumer is a local `const reconciliation = runtimeContentScriptReconciliationQueue` snapshot. That alias must be used for the `.catch()` receiver and the exact strict identity comparison against the current worker queue; it cannot be reassigned, escaped, or used in other ways.

Added source-shaped tests:
- Positive: native worker queue producer, snapshot, `.catch(onReconciliationFailure)`, and identity comparison.
- Negative: a same-named local custom thenable in the serialized callback.
- Negative: the worker queue is reassigned from an opaque replacement instead of the exact `operation.then(...)` normalization.

The separate `runtimeContentScriptRegistrationLocks` Map proof is unchanged. The `contentScriptInjectionLocks` Map remains opaque because `service-worker-lifecycle.spec.js` writes a custom `trackedLock` thenable; its `.get()` and `.values()` consumers must not inherit the registration Map proof. The test-controlled spread callbacks `gate.then(...args)` and `gate.catch(...args)` also remain unresolved. Other Playwright cleanup/API Promise receivers and test-controlled Promise fields are not promoted by `.catch()` / `.then()` spelling alone.

Current head `5c7c1c68932334e8948d571cea46c57c1acc7dcd`: the focused unified runtime regression-test step passed. The full analyzer command and selected HARD-GATE AST audit were still in progress when this note was written. Do not update the callback-owner census or claim the queue callsite reclassified until the analyzer completes and its report is inspected.


## Reconciliation queue analyzer verification and next lifecycle boundary — 2026-12-03

The exact mutable `runtimeContentScriptReconciliationQueue` bridge has now completed its first full analyzer run on PR #1118 head `1e702f195a51e5c94d2ff350a8ea10aa855a75d1`:

- Focused unified runtime tests: **330/330 passed**, zero failures, zero skipped.
- Unified analyzer: completed across **192 files**, **0 parse errors**, 144 execution roots, 54,556 graph edges, 4,688 dynamic/runtime sites, and 1,482 scoped uncertainty sites.
- Fresh unresolved external callback-owner census: **113 observations / 110 unique source locations / 24 unique source expressions**; ownership = **107 opaque thenable / 4 unresolved callback / 2 unresolved spread callback**. Compared with the immediately preceding verified census (114 / 111 / 25; 108 / 4 / 2), one observation, one location, and one expression left the unresolved census. The reconciliation-queue consumer was the intended candidate; the report no longer contains the old queue-specific catch receiver. No broader Map or callback-owner reduction is claimed.
- HARD-GATE — PR passed its selected repository AST audit section and checkpointed results. Package validation and browser regression matrix were selector-skipped. The separate Full Browser Concurrency Equivalence, References & Double-click, and latest-main ancestry workflows completed successfully; References & Double-click browser groups were selector-skipped for this audit-only change. Focused AST workflow passed both test and analyzer commands.

### Next lifecycle owner boundary: ScriptTagger tab-creation queue

The remaining `queue.then(operation, operation)` observations in `tests/browser/scripttagger-global-injection.spec.js` at lines 289 and 354 are a different boundary from the worker reconciliation queue. The production worker owns a top-level `let blbTabCreationQueue = Promise.resolve()`; `enqueueBlbTabCreation(operation)` chains the supplied operation with both fulfillment and rejection handlers, then replaces the queue with `run.catch(() => {})`. The tests construct a VM context with their own local `let queue = Promise.resolve()` and inject an `enqueueBlbTabCreation` function into that context; its `operation` parameter is a callback supplied by the extracted production ScriptTagger manager. This test harness is an external VM boundary, not proof that arbitrary same-named queue variables or callback parameters elsewhere are native-Promise-owned.

Do not generalize the worker queue bridge to this VM harness. A future bridge must prove the exact VM context injection, the native queue initializer and sole reassignment in the harness, and the callback argument's producer from the extracted ScriptTagger manager. The two test callsites are observations of that harness callback parameter; the production function's own Promise queue is independently source-backed. Until a dedicated positive/negative source-shaped bridge proves every link, retain both observations as unresolved.

The `contentScriptInjectionLocks` custom-`trackedLock` exclusion, spread callback lists, Playwright cleanup receivers, and externally controlled Promise fields remain unresolved. PR #1118 remains draft/open/unmerged; no production code, version bump, or release change.


## Reconciliation-function return bridge verification — 2026-12-03

Current PR head `bede0b976809f5dab83b6f34abe0d03856a836a1` completed both focused AST commands:

- Unified runtime regression tests: **330/330 passed**, zero failures, zero skipped.
- Analyzer: **192 files**, **zero parse errors**, 144 execution roots, 54,571 graph edges, 4,690 dynamic/runtime sites, and 1,466 scoped uncertainty sites.
- The new positive case confirms that a free call to the exact manifest-worker `reconcileRuntimeContentScriptRegistrations()` is Promise-valued only when the worker function returns the exact operation proved by the queue producer. A local same-named thenable function remains unresolved in the negative case.
- Refreshed unresolved callback-owner groups: **97 observations / 94 unique source locations**; ownership = **91 opaque thenable / 4 unresolved callback / 2 unresolved spread callback**. Compared with the prior 113 / 110 / 24 census, this removes 16 observations and 16 locations. The remaining four unresolved-callback observations are the two ScriptTagger VM harness sites at lines 289 and 354 (two callback positions per site); the two spread-callback observations remain the deliberate `gate.then(...)` / `gate.catch(...)` cases. Do not interpret this reduction as closure of the broader audit.

### ScriptTagger VM boundary — source inspection

The two remaining unresolved callback sites are test harness adapters, not the production worker queue:

- Each test creates a local `let queue = Promise.resolve()` in a Playwright spec and exposes `enqueueBlbTabCreation(operation)` as a property on a VM context object.
- That injected adapter calls `queue.then(operation, operation)`, then replaces the queue with `result.catch(() => {})`.
- The VM executes a source slice of `extension/background.js`. The production `openScriptTaggerDestination` function supplies an inline async operation to the injected `enqueueBlbTabCreation` function.
- The two source slices are extracted with different test helpers: one direct `background.slice(start, end)` and one `extractFunction(...)` helper. The VM callback owner therefore depends on proving the exact source extraction, VM context property injection, and production call argument together; the production `blbTabCreationQueue` is a separate queue and must not be confused with the test-local queue.
- Keep these four callback observations unresolved until that entire cross-file source-slice/VM parameter flow is proven. No generic inference from the name `enqueueBlbTabCreation`, from a VM context property name, or from `.then(operation, operation)` is justified.

### Current selected CI

- AST Audit Regressions: focused tests and full analyzer both completed successfully.
- HARD-GATE — PR: selected repository AST audit/checkpoint step passed; package validation and browser regression matrix were selector-skipped.
- Full Browser Concurrency Equivalence: passed, but complete-inventory screening and deep repetition stages were skipped by the selector.
- References & Double-click: workflow passed; browser spec groups were selector-skipped.
- Latest-main ancestry: passed.

PR #1118 remains draft/open/unmerged on `main`. Audit tooling/tests/docs only; no production code, version bump, or release change.


## ScriptTagger VM adapter callback provenance bridge — 2026-12-03

The two remaining ScriptTagger VM adapter sites have now been reconciled with a narrowly source-backed bridge.

### Proven source-to-VM flow

- The proof is restricted to `tests/browser/scripttagger-global-injection.spec.js`, with the actual `node:fs`, `node:path`, and `node:vm` imports.
- The test's `background` source must be the immutable `readFileSync(path.resolve(__dirname, '../../extension/background.js'), 'utf8')` value.
- Both VM calls must evaluate `background.slice(start, end)`, where the start marker is the ScriptTagger destination-manager comment and the end marker is `async function openBlbDestination(`; the exact `openScriptTaggerDestination` function must lie within that extracted source interval.
- The second VM argument must be the exact local context object containing the injected `enqueueBlbTabCreation` adapter. The context may be passed to the VM, read only through `openScriptTaggerDestination`, or returned directly by the same helper; other context escapes or uses do not qualify.
- The adapter's single `operation` parameter must be forwarded twice, unchanged, to `queue.then(operation, operation)`. Its local queue must be a `let` initialized by unshadowed native `Promise.resolve()`, with exactly one write replacing it by `result.catch(() => {})`; the queue and operation references must match the verified shape.
- The extracted production function must contain exactly one `enqueueBlbTabCreation(async () => ...)` call. That inline async callback is the sole callback owner transferred to the adapter parameter.

This is the test-local VM queue, not production `blbTabCreationQueue`. No ownership is inferred from a function name, VM context property name, or Promise method spelling alone.

### Regression coverage and current analyzer result

- Added a positive source-shaped regression covering both VM adapter contexts, including the helper-returned context.
- Added a negative source-shaped regression where the queue replacement comes from an unknown value; the callback remains `unresolved-opaque-thenable-callback-owner`.
- AST Audit Regressions passed **332/332 tests**, then the full analyzer completed with **192 files**, **0 parse errors**, **144 execution roots**, **54,768 graph edges**, **4,725 dynamic/runtime sites**, and **1,462 scoped uncertainty sites**.
- The refreshed unresolved callback-owner census is **93 observations / 92 unique source locations / 23 unique source expressions**: **91 opaque thenable** and **2 unresolved spread callback**. There are now **zero unresolved callback-owner observations**. The four ScriptTagger observations (two source locations, two callback arguments at each) no longer appear in the unresolved callback-owner groups.
- This reduces the prior census from 97 observations / 94 locations / 4 unresolved callbacks to 93 / 92 / 0 unresolved callbacks. The 91 opaque thenable and 2 spread-callback observations remain unresolved; no broader ownership inference is claimed.

### Current selected CI

- AST Audit Regressions: focused tests and full analyzer passed.
- Latest-main ancestry: passed.
- Full Browser Concurrency Equivalence: checkpoint validator and focused retired-listener race regression passed; complete-inventory screening and deep repetition stages were selector-skipped.
- References & Double-click: workflow completed successfully; browser spec groups were selector-skipped.
- HARD-GATE — PR: repository AST audit/checkpoint section is still running at the time of this update; package validation and browser regression matrix are selector-skipped.

PR #1118 remains draft/open/unmerged on `main`. Audit tooling/tests/docs only; no production code, version bump, or release change.


## CommonJS helper Promise-return boundary — 2026-12-03

A source-backed candidate was inspected at `tests/browser/extension-reference-actions.spec.js:1509`:

- The receiver is `waitForNewMultiVerseTab(extensionWorker, beforeIds)`, imported by immutable destructuring from `./extension-test-helpers`.
- The helper is an `async function` in `tests/browser/extension-test-helpers.js`, and its CommonJS `module.exports` object exposes that function.
- Async-function invocation is intrinsically native-Promise-valued, but the current analyzer's imported-function resolver does not yet connect this destructured CommonJS binding to the exported function. A source-shaped positive test exposed this gap; the negative custom-thenable export remained unresolved as intended.
- The attempted CommonJS import/export bridge was not retained because it did not resolve the actual binding in CI. No callback-owner reclassification or census reduction is claimed from this investigation.
- Next work is to establish the exact eslint-scope binding identity for destructured CommonJS imports and the matching explicit `module.exports` property, with shadowing/reassignment negatives, before allowing async-return provenance to cross that boundary.

Keep this `.catch()` observation unresolved until that bridge is source-proven and the focused analyzer workflow passes.


## CommonJS destructured async helper provenance — 2026-12-03

- Traced the `extension-reference-actions.spec.js` `.catch()` receiver to the immutable destructured CommonJS import of `waitForNewMultiVerseTab` from `extension-test-helpers.js`.
- The helper is an async function and is published through a direct top-level `module.exports = { waitForNewMultiVerseTab, ... }` object. Its invocation therefore returns a native Promise; this does not rely on the helper's internal Playwright operations or a method-name assumption.
- Added a narrow importer bridge for immutable `const { name } = require('./relative-module')` declarations and a direct CommonJS export bridge. Shorthand export references are recovered only through one unique top-level function declaration with the same lexical name and no competing top-level variable declaration. Multiple direct `module.exports` assignments disable the export proof.
- Regression coverage uses the production helper name and import shape. It proves the async helper resolves, while mutable destructuring, nested same-name shadowing, custom-thenable functions, and a replaced export object remain unresolved.
- Focused AST tests passed **334/334**; the full analyzer completed with **0 parse errors**, 144 execution roots, 56,629 graph edges, 4,729 dynamic/runtime sites, and 1,461 scoped uncertainty sites.
- Fresh callback-owner census at this checkpoint: **92 observations / 91 unique source locations / 23 source expressions**; ownership = **90 opaque thenable / 2 unresolved spread callback**. This is one fewer observation and source location than the preceding 93 / 92 census. The CommonJS async helper is no longer counted as an opaque thenable owner. Other opaque thenable and spread callback cases remain unresolved.
- No production code, version bump, release, or merge. PR #1118 remains draft/open against `main`.


## Manifest-worker async function Promise producers — 2026-12-03

- Extended the exact manifest-selected service-worker bridge from the queue reconciler to unique top-level `async function` declarations in that same worker file. An async invocation is a native Promise by language semantics; it is admitted only when the declaration binding has no observed reassignment and the serialized `extensionWorker.evaluate()` callback uses an unbound/free identifier.
- Positive source-shaped coverage proves `recoverConfiguredTabsOnStartup()` and `unregisterRuntimeContentScriptForPattern()` inside the verified serialized worker callback. Negative coverage keeps callback-local same-name shadowing, duplicate worker declarations, and reassigned worker functions unresolved.
- This removed five actual opaque-thenable observations in `tests/browser/service-worker-lifecycle.spec.js` (the startup recovery call and four unregistration calls). The unrelated Playwright receiver calls (`page.close()`, `page.goto()`, `context.newPage()`, CDP cleanup, etc.) remain unresolved; no generic Playwright Promise assumption was added.
- Focused AST tests passed **336/336**; the full analyzer completed with **0 parse errors**, 144 execution roots, 56,663 graph edges, 4,730 dynamic/runtime sites, and 1,454 scoped uncertainty sites.
- Fresh callback-owner census: **85 observations / 84 unique source locations / 23 source expressions**; ownership = **83 opaque thenable / 2 unresolved spread callback**. This is seven fewer observations and locations than the preceding 92 / 91 census. The CommonJS async helper and five manifest-worker async calls are now source-proven; the remaining opaque thenable and spread observations stay unresolved.
- CommonJS provenance safeguards were tightened: the importer must use the unshadowed Node `require`; the publisher must use unshadowed `module`; only one direct top-level `module.exports` assignment is accepted. Mutable imports, nested shadowing, custom thenables, duplicate/replaced exports, and shadowed `module`/`require` remain negative cases.
- At the time of this note, AST focused tests/analyzer, latest-main ancestry, References & Double-click, and Full Browser Concurrency Equivalence had passed. HARD-GATE repository AST audits/checkpoints were still running; package validation and feature/browser matrices were selector-skipped.

No production behavior change, version bump, release, or merge. PR #1118 remains draft/open on `main`.


## Additional MV3 Chrome Promise API receiver — 2026-12-03

- The unresolved cleanup at `tests/browser/context-menu-visibility-event-lifecycle.spec.js:210` calls `chrome.windows.remove(id)` without a callback inside a `Promise.all(...map(...))` cleanup.
- The official Chrome Extensions API reference documents `chrome.windows.remove(windowId, callback?)` as returning `Promise<void>` for Manifest V3 (Chrome 88+). The analyzer's MV3 Promise API registry already covered `chrome.windows.update` but omitted `chrome.windows.remove`.
- Added the exact one-argument no-callback contract. Regression coverage also verifies that supplying the callback overload does not receive Promise ownership, and that mutation or local `chrome` shadowing remains opaque.
- This is a static analyzer contract correction only; it does not change extension production code.

## Chrome Promise API realm-scoped mutation correction — 2026-12-03

- The post-#1118 analyzer census found a remaining `.then()` observation at `tests/browser/extension-lifecycle.spec.js:132`, where the receiver is the documented MV3 Promise-returning `chrome.storage.local.get(...)` call inside the Playwright service-worker evaluation callback.
- The same spec later mutates `chrome.storage.local.get` inside the exact `func` callback passed to `chrome.scripting.executeScript({ world: 'ISOLATED' })`. That callback executes in the target tab's isolated world, not in the Playwright service-worker realm.
- The mutation collector already assigns that callback a separate realm scope. The invalidation predicate incorrectly treated every scoped mutation as affecting a call whose realm scope was unknown (`null`), causing a target-tab-only override to taint the unrelated worker API call.
- Corrected the predicate so a mutation affects a call only when it is global/unscoped or both mutation and call are proven to share the same non-null realm scope. Applied the same rule to prior-mutation checks for bound API aliases.
- Added positive/negative source-shaped tests: an isolated-world mutation no longer taints a worker-realm API call; the same isolated-world call remains opaque; a truly global mutation still taints calls in every realm.
- No production code or browser behavior changes. Callback ownership/census reduction is pending focused CI and a fresh analyzer run; do not count the line 132 observation as resolved until both pass.

## Playwright BrowserContext nullable cleanup provenance — 2026-12-03

- The remaining opaque `.catch()` sites at `tests/browser/service-worker-lifecycle.spec.js:1267` and `:1487` use optional `browserContext?.close()` cleanup.
- The source shape at line 1267 creates the context through a local immutable `launch` arrow returning `chromium.launchPersistentContext(...)`, assigns it once to an uninitialized `let browserContext`, closes it, then sets the binding to `null`; the `finally` cleanup is optional.
- The analyzer already traced BrowserContext values through single assignments and Page values through a single-value-plus-null lifecycle, but the latter lifecycle model was Page-only. Generalized the bounded lifecycle proof and added `BrowserContextOrNull` for a unique BrowserContext assignment plus literal-null clears, with only direct `close`, `serviceWorkers`, and `waitForEvent` uses allowed.
- Positive source-shaped coverage reproduces the launch/helper/assignment/close/null/finally sequence. Negative cases retain uncertainty for a custom thenable context and for an escaped context reference.
- The service-worker cleanup observation remains unresolved in the census until the focused regression suite and full analyzer both pass. No generic BrowserContext method-name inference is introduced.

## Post-realm and nullable BrowserContext analyzer verification — 2026-12-03

- Focused unified dynamic-runtime regression tests: 365/365 passed on PR #1119 head `551ac92a43b143061389706c6c4d59a6bc54c4e1`.
- The full unified analyzer also passed on that exact head: 192 files analyzed, 0 parse errors, 144 execution roots, 57,711 graph edges, 4,793 dynamic/runtime sites, 1,376 scoped uncertainty sites, 178 reachable files, and 14 files held in the uncertain dynamic-target inventory.
- Fresh unresolved external callback-owner census: 4 observations at 4 unique source locations — 2 opaque thenable owners and 2 unresolved spread callback owners. The former 7-observation census is superseded.
- The `extension-lifecycle.spec.js:132` `chrome.storage.local.get(...).then(...)` observation is now resolved because an isolated `chrome.scripting.executeScript({ func })` override no longer taints a different worker realm.
- Both `service-worker-lifecycle.spec.js` optional `browserContext?.close().catch(...)` observations are now resolved through the exact BrowserContext launch-helper, single assignment, and literal-null lifecycle proof.
- Remaining opaque observations: `optional-host-permission-lifecycle.spec.js:2103` (`globalThis.__permissionRegrantRace.injectionStarted.then`) and `popup-master-toggle-regression.spec.js:399` (`originalQuery(...args).then`). Remaining spread observations: `service-worker-lifecycle.spec.js:3368` (`gate.then`) and `:3371` (`gate.catch`). Keep all four unresolved pending further source proof.
- This run confirms the two provenance fixes; it does not complete the broader callback-owner audit. Continue with the two remaining opaque receiver producers, then assess the two custom spread callback owners without weakening their conservative boundaries.

## Post-#1118 analyzer soundness review — 2026-12-03

The nine automated P2 findings from merged PR #1118 are being addressed together on the existing connected draft audit PR #1119. The corrections are deliberately one-way: a failed proof gate retains the callback/thenable observation as unresolved.

### Analyzer corrections

1. **Worker-global callback fallback:** consult the manifest-worker global table only for a free identifier. A local binding (including a non-function parameter or variable) takes precedence and blocks the global name fallback.
2. **Reassigned manifest-worker functions:** exclude worker function declarations with binding writes or name-level writes before adding them as serialized callback owners. The existing reassigned-worker negative case remains in place.
3. **Promise-Map callback parameters:** reject the Map-value callback proof when its parameter is reassigned before the `.catch()` use.
4. **CommonJS export spreads:** reject an entire `module.exports` object literal containing a spread. A spread can overwrite an apparently explicit async helper property.
5. **Playwright `page.evaluate()`:** require `page` to have a source-proven `Page` receiver type; a local identifier named `page` in a spec is not a fixture proof.
6. **Playwright method overrides:** record per-binding method writes and invalidate the corresponding native Promise method proof, including `goto` and other Promise-returning Page methods. Computed writes invalidate all methods on that receiver.
7. **Blob receiver reassignment:** reject the guarded Blob proof when the receiver binding is assigned, updated, or deleted anywhere in its owning function; property writes remain rejected.
8. **ScriptTagger VM Promise intrinsics:** require the source file's native Promise intrinsics to pass the existing safety check before transferring queue callback ownership into the VM adapter.
9. **Shadowed CommonJS `require`:** require an unshadowed Node `require` at the `./fixtures` import site before recognizing the imported Playwright test binding.

### Regression coverage

- Added source-shaped negative coverage for a local non-function shadow of a manifest-worker callback, reassigned worker declarations, CommonJS export spreads, shadowed `./fixtures` loading, local Blob receiver reassignment, Playwright Page method replacement, and Promise-intrinsic mutation in the ScriptTagger VM harness.
- Extended the Promise-Map values regression with a reassigned callback parameter; the native Map value proof must not transfer to the replacement thenable.
- Tightened the page-evaluate fixture regression: an arbitrary local `page` parameter remains unresolved. Existing positive coverage through a source-proven Playwright Page producer remains the positive control.
- Existing positive and negative cases continue to cover unshadowed worker globals, immutable CommonJS async exports, valid Page fixture methods, stable Blob guards, and an unmutated ScriptTagger Promise queue.

### Validation status — analyzer/test tree at head 4f2e2e2801cd214843afc0f62c4d4e4a153cebaf

- Focused unified dynamic-runtime regression tests: **370/370 passed**, zero failures, zero skipped.
- Unified dynamic/runtime analyzer: **192 files**, **0 parse errors**, **144 execution roots**, **57,745 graph edges**, **4,793 dynamic/runtime sites**, **1,376 scoped uncertainty sites**, **178 reachable files**, and **14 files held in the uncertain dynamic-target inventory**.
- Fresh unresolved callback-owner census: **4 observations / 4 unique source locations / 4 unique source expressions** — **2 opaque thenable** and **2 unresolved spread-callback** observations. The exact remaining sites are `optional-host-permission-lifecycle.spec.js:2103`, `popup-master-toggle-regression.spec.js:399`, and `service-worker-lifecycle.spec.js:3368` and `:3371`.
- No callback-owner observation was promoted by name matching or weakened provenance. The nine soundness fixes did not justify reducing the remaining census.
- References & Double-click workflow passed, with browser feature/spec groups selector-skipped. Full Browser Concurrency Equivalence passed, with complete-inventory screening and deep repetition stages selector-skipped. Latest-main ancestry passed. HARD-GATE repository AST audit section was still running at the time of this record; package validation and browser feature matrices were selector-skipped.

The documentation-only follow-up commit records the completed analyzer/test evidence from the exact code/test tree above. The broader callback-owner audit remains incomplete; all four observations stay unresolved.

Audit tooling, tests, and carry-forward documentation only. No production behavior change, version bump, release, or merge.


## Optional-host-permission worker-global Promise provenance — 2026-12-03

Latest validated analyzer/test head: `c71198a29bb0018891889e566a38bd985b074b15`.

### Source-to-consumer proof

The `optional-host-permission-lifecycle.spec.js:2103` observation is now resolved by a narrow cross-`extensionWorker.evaluate()` proof:

- The producer and consumer are distinct serialized callbacks inside the same verified Playwright test callback.
- The producer declares `injectionStarted` as a `const` initialized by an unshadowed native `new Promise(resolve => ...)` while the file's native Promise intrinsics remain safe.
- That exact binding is published once through the explicit object literal assigned to the unshadowed `globalThis.__permissionRegrantRace`.
- The consumer reads the exact published `injectionStarted` property and calls its native `.then()`.
- The proof rejects custom thenables, different-test consumers, shadowed or mutated Promise intrinsics, replacement of the global object/property, and mutation through an object alias.
- Invalidation is use-site-sensitive: the test's cleanup deletion occurs after the consumer and therefore cannot invalidate the earlier read. Writes to sibling properties such as `grantPromise` and `revocationPromise` do not replace `injectionStarted` and do not invalidate its proof.

This is a test/analyzer provenance classification only. No production extension behavior changed.

### Fresh validation and census

- Focused unified dynamic-runtime regressions: **371/371 passed**, 0 failures, 0 skipped.
- Unified analyzer: **192 files**, **0 parse errors**, **144 execution roots**, **57,884 graph edges**, **4,797 dynamic/runtime sites**, **1,375 scoped uncertainty sites**, **178 reachable files**, and **14 uncertain dynamic-target inventory files**.
- Fresh unresolved callback-owner census: **3 observations / 3 unique source locations / 3 unique source expressions** — **1 opaque thenable** and **2 unresolved spread-callback** observations.
- The resolved observation is `optional-host-permission-lifecycle.spec.js:2103`.
- Remaining opaque observation: `popup-master-toggle-regression.spec.js:399` — `originalQuery(...args).then(resolve)`.
- Remaining spread observations: `service-worker-lifecycle.spec.js:3368` — `gate.then(...args)`; and `:3371` — `gate.catch(...args)`.
- References & Double-click, latest-main ancestry, and Full Browser Concurrency Equivalence passed on this head. HARD-GATE repository AST audits were still running; package validation and browser feature/spec matrices were selector-skipped.

This supersedes the earlier four-observation census above. Keep the three remaining observations unresolved until their own producer-to-consumer flows are source-proven. The broader audit remains incomplete; this is not a dead-code or unused-code conclusion.


## Follow-up source trace of the remaining three callback-owner observations — 2026-12-03

The latest validated census remains **3 observations / 3 unique source locations**. This section records the source trace only; none of these three has been promoted or reclassified.

### `popup-master-toggle-regression.spec.js:399` — bound `chrome.tabs.query` rest forwarding

- The test captures `chrome.tabs.query.bind(chrome.tabs)` as immutable `originalQuery` before replacing the API method.
- The replacement function receives `(...args)` and forwards that rest array to `originalQuery(...args)`; the delayed Promise resolver is passed to the returned value's `.then()`.
- `extension/popup.html` loads `regex-patterns.js` and `popup.js`. The five visible `chrome.tabs.query` call sites in `extension/popup.js` each pass one query-info object and no callback; `regex-patterns.js` has no tabs-query call.
- The remaining proof gap is the analyzer's lack of a complete source-backed connection from the serialized `page.addInitScript()` wrapper to the complete popup-page caller set. The rest parameter could carry a callback under the Chrome API overload, so the bound API identity alone is insufficient.
- Keep the `.then(resolve)` observation unresolved until the page-init boundary, popup script inventory, and callback-free rest-argument flow are proven together.

### `service-worker-lifecycle.spec.js:3368` and `:3371` — custom thenable forwarding

- The test creates a native `gate = new Promise(...)` and a custom `trackedLock` object whose `then(...args)` and `catch(...args)` methods forward to `gate.then(...args)` and `gate.catch(...args)`.
- The test inserts that custom object into the production `contentScriptInjectionLocks` Map from a verified `extensionWorker.evaluate()` callback.
- The service-worker consumers are source-visible: `ensureContentScriptInTab()` calls `existing.catch(() => false)` and `newerActivation.catch(() => false)`; the `chrome.tabs.onUpdated` listener calls `earlierActivation.catch(() => {})` and returns `earlierActivation` from an async callback. That async return assimilates the custom thenable and invokes its `then` method with Promise resolver callbacks.
- The existing `manifestWorkerPromiseMapSafeForTestUse` gate deliberately rejects the `contentScriptInjectionLocks` test override. The exact test-created thenable-to-Map producer bridge and all relevant consumer paths have not yet been encoded as a sound analyzer proof.
- Keep both spread observations unresolved until that exact Map override, the async-return thenable assimilation, and explicit `.catch()` callback forwarding are source-proven by positive and negative tests.

No classification reduction is claimed for these three observations. In particular, do not infer callback ownership merely from the native `gate` Promise, the bound Chrome API alias, or the shared Map name.


## Popup query and service-worker gate callback ownership — 2026-12-03

Validated analyzer/test head: `2f0b68548960f786477ed46489d32ff58497862d`.

### Popup `originalQuery(...args).then(resolve)` — resolved

- The test captures `chrome.tabs.query.bind(chrome.tabs)` before replacing `chrome.tabs.query`. The bound function preserves the original native API receiver and is not affected by the later property replacement.
- The popup wrapper has one actual query-info argument and no callback overload. Changed the test-only wrapper from a rest-parameter forwarder to an explicit `query` parameter and forwards exactly `originalQuery(query)`; the delayed resolver's `.then(resolve)` now has a source-proven MV3 Promise receiver and the Promise executor's known resolver callback.
- Added paired source-shaped analyzer coverage: the immutable bound native API with one query argument resolves to `resolved-promise-resolver`; a prior API replacement makes the same-looking bound call opaque.
- The fresh analyzer census no longer contains the popup observation. No popup production code changed.

### Service-worker `gate.then` / `gate.catch` — still unresolved

- The producer is a local `const gate = new Promise(...)` inside the serialized `extensionWorker.evaluate()` callback. It captures the release resolver and is stored only through the test-created `trackedLock` object in `contentScriptInjectionLocks`.
- The adapter now uses explicit Promise signatures: `then(onFulfilled, onRejected)` forwards to `gate.then(onFulfilled, onRejected)`; `catch(onRejected)` forwards to `gate.catch(onRejected)`. This preserves the native Promise method argument contract without spreading an opaque rest array.
- Added a bounded local native-Promise binding proof. It accepts only an unshadowed native `new Promise` in a `const` binding whose references are exclusively direct `.then`, `.catch`, or `.finally` receivers; reassignment, aliasing, escaping, other uses, or unsafe Promise intrinsics prevent the proof.
- Added positive source-shaped tests for explicit `then`/ `catch` adapter forwarding to a native Promise and negative coverage for a custom opaque gate. Both the bound Chrome API and gate adapter regressions pass.
- The complete source flow was inspected. The Map producer is the test's `contentScriptInjectionLocks.set(id, trackedLock)`. Production consumers include `ensureContentScriptInTab()` reading `existing.catch(() => false)`, and the tab-update listener reading `earlierActivation.catch(() => {}).then(async ...)` before returning `earlierActivation` from an async callback. The latter return assimilates the custom thenable and invokes its `then` method with Promise resolver callbacks.
- The analyzer still does not prove the exact test-created object identity through the Map read into those production consumers. Therefore callback parameters `onFulfilled`, `onRejected` remain unresolved; the local native-Promise identity of `gate` alone is not sufficient to establish the callback owners. Keep the observations unresolved until a narrow positive/negative Map-value-to-method-consumer bridge proves that complete flow.

### Fresh callback-owner census and validation

- Focused unified dynamic-runtime tests: **373/373 passed**, 0 failures, 0 skipped.
- Unified analyzer: **192 files**, **0 parse errors**, **144 execution roots**, **57,915 graph edges**, **4,798 dynamic/runtime sites**, **1,375 scoped uncertainty sites**, **178 reachable files**, and **14 files in the uncertain dynamic-target inventory**.
- Fresh unresolved callback-owner census: **3 observations / 2 unique source locations / 2 unique source expressions**. All three are `unresolved-callback-owner`: two callback arguments at `tests/browser/service-worker-lifecycle.spec.js:3368` (`gate.then`, `onFulfilled` and `onRejected`) and one at `:3371` (`gate.catch`, `onRejected`). The former popup observation is resolved.
- Focused browser behavior tests for `popup-master-toggle-regression.spec.js` and `service-worker-lifecycle.spec.js`: **64/64 passed**, 0 failures, 0 skipped.
- HARD-GATE repository AST audits: all eight audit families (symbol, repository, owner, cross-module, runtime, unified, computed, and metaprogramming) completed and checkpointed successfully. Their input fingerprints did not match the older saved audit results, so the runner correctly reran them rather than reusing stale checkpoints. The repository AST section's final checkpoint passed.
- Latest-main ancestry, References & Double-click, Full Browser Concurrency Equivalence, and HARD-GATE passed. Package validation and unrelated browser feature/spec matrices were selector-skipped; they are not counted as passes.

This supersedes the prior three-observation / three-location census above. The broader audit remains incomplete: the two service-worker source locations still account for three unresolved callback observations. No dead-code or unused-code conclusion is implied. Audit tooling and test changes only; no production behavior change, version bump, release, or merge.


## Latest callback-owner follow-up — 2026-12-03

Latest validated analyzer/test head: `55c41e9931acb21d1ca18e41ac29cfb65c54a361`.

### Resolved since the three-observation census

- **Optional-host permission:** `optional-host-permission-lifecycle.spec.js:2103` is resolved by the verified worker-global native Promise publication proof recorded above.
- **Popup query wrapper:** `popup-master-toggle-regression.spec.js:399` is resolved after narrowing the test wrapper to its actual one-argument `query` contract. The five `chrome.tabs.query` call sites in `extension/popup.js` each pass one query-info object; `extension/popup.html` loads only `regex-patterns.js` and `popup.js`, and the former has no tabs-query call. The wrapper now calls the immutable bound `originalQuery(query)`, so the callback overload is not forwarded. A positive bound-native-API test and a negative pre-binding mutation test pass.

### Remaining service-worker callback ownership

The test's `trackedLock` adapter now uses explicit Promise-like signatures:

- `then(onFulfilled, onRejected) => gate.then(onFulfilled, onRejected)`
- `catch(onRejected) => gate.catch(onRejected)`

This removes unrestricted spread forwarding but does **not** prove where the callback parameters originate. The exact remaining analyzer census is:

- **3 observations**
- **2 unique source locations**
- **2 unique source expressions**
- **3 unresolved callback-owner observations**

| Source location | Observations | Callback parameters |
|---|---:|---|
| `service-worker-lifecycle.spec.js:3370` — `gate.then` | 2 | `onFulfilled`, `onRejected` |
| `service-worker-lifecycle.spec.js:3374` — `gate.catch` | 1 | `onRejected` |

The producer-to-consumer trace remains:

1. A native Promise `gate` is created inside the verified worker-evaluate callback.
2. The custom `trackedLock` thenable is inserted into the production `contentScriptInjectionLocks` Map.
3. The service worker reads the Map value in `ensureContentScriptInTab()` and in the `chrome.tabs.onUpdated` listener.
4. Explicit `.catch()` consumers pass inline callbacks; returning `earlierActivation` from the async listener triggers thenable assimilation and supplies Promise resolver callbacks to `.then()`. The focused browser regression now sets and polls `thenObserved`, verifying that this implicit `.then()` invocation actually occurs.

The analyzer's deliberate test-override guard still prevents treating the Map name alone as proof. The next required bridge is the exact test-created Map value to those worker consumers, including the async-return assimilation path and the explicit catch callback callsites. Until that bridge has positive and negative source-shaped tests, all three callback-owner observations remain unresolved.

### Validation on `55c41e9931acb21d1ca18e41ac29cfb65c54a361`

- Focused unified dynamic-runtime regressions: **373/373 passed**, 0 failures, 0 skipped.
- Unified analyzer: **192 files**, **0 parse errors**, **144 execution roots**, **57,914 graph edges**, **4,798 dynamic/runtime sites**, **1,375 scoped uncertainty sites**, **178 reachable files**, and **14 uncertain dynamic-target inventory files**.
- References & Double-click: passed, including the focused changed-spec browser run: **64/64 passed**, 0 failures, 0 skipped. The selected specs were `popup-master-toggle-regression.spec.js` and `service-worker-lifecycle.spec.js`.
- Latest-main ancestry: passed.
- Full Browser Concurrency Equivalence: passed.
- HARD-GATE: passed.
- Package validation and browser feature/spec matrices: selector-skipped.

The callback-owner census is now **3 observations / 2 unique source locations**, all classified `unresolved-callback-owner`. This supersedes the earlier three-location census. The broader audit remains incomplete; no dead-code or unused-code conclusion is implied.


## Dynamic-execution source provenance across Playwright page.evaluate — 2026-12-08

### Fresh starting evidence

- The latest completed repository AST audit on PR #1137 head `fd0d902741fda3402d36cb4cdac28cae48780bf6` reported **0 unresolved callback-owner observations**. This supersedes the older three-observation service-worker census recorded above; do not continue treating those three observations as outstanding.
- Its dynamic-execution inventory contained **47 boundaries**: 46 Node VM boundaries and one Function constructor. All listed execution-boundary source files were under `scripts/` or `tests/`, not production `extension/` code.
- A source scan of all **42 `extension/*.js` files** found no `eval`, `new Function`, Worker/SharedWorker construction, ServiceWorker registration, Worklet module loading, or dynamically created script element. The background service worker uses a fixed 13-entry `importScripts` filename array. Its `chrome.scripting.executeScript` sites use packaged file arrays or inline functions; no arbitrary source-string injection was found in those sites.

### Identified source-origin gap

- `tests/browser/rediscover-sagacity-button.spec.js` builds `helpers` from source fragments read/extracted from `extension/content.js` and `extension/source-page-collector.js`, then passes the string as the argument to a verified Playwright `page.evaluate()` callback. That serialized callback passes its `helperSource` parameter to `new Function()`.
- The current dynamic-boundary report correctly identifies the Function-constructor boundary but reports no `sourceOriginScopes`, because the source-provenance walk does not transfer argument identity across the verified Page.evaluate serialization boundary.
- Added a narrow analyzer proof for inline callbacks passed to a verified, unmodified Playwright Page fixture: exact argument/parameter arity, identifier parameters only, no spread arguments, and no parameter reassignment. The source argument is then traced through the existing immutable source-origin analysis.
- Added a positive two-file source-origin regression and negative regressions for parameter reassignment and an overridden `page.evaluate` method. These expectations are authored but remain pending execution by the latest-head unified audit test suite.

Audit tooling/tests/documentation only. No production extension behavior, manifest, permissions, storage schema, version, or release changes.
