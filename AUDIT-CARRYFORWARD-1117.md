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
