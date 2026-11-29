# Cumulative audit carry-forward after PR #1105

This checklist continues the conservative, cumulative reachability audit from merged PR #1105. It is a tracking plan for the next audit pass; unchecked items are unresolved and must not be interpreted as findings of dead code.

## Carried forward from #1105

- [ ] Continue deeper runtime-generated source and loader-alias tracing beyond statically bounded paths; add focused tests for concrete unhandled mechanisms and keep unresolved roots explicit.
- [ ] Reconcile every discovered runtime-generated source, loader, injection, worker, service-worker, and worklet root against the executable-source census; report unmatched roots as unaccounted.
- [ ] Preserve call-time alias identity across reassignment, branch joins, closures, module boundaries, and destructured aliases; test both proven and uncertain paths.
- [ ] Continue bound-loader target analysis for direct globals, proven global aliases, shadowed roots, unknown receivers, and reassigned receivers.
- [ ] Continue callback-owner tracing through opaque external invocation contracts, custom thenables, scheduling/listener APIs, returned callbacks, and rest/spread forwarding; retain uncertainty where contracts are opaque.
- [ ] Continue computed-property and reflective provenance through dynamic keys, Reflect/Proxy paths, indirect call/construct, and alias-return chains; do not guess pairing for opaque or cyclic returns.
- [ ] Re-run all focused audit suites and required final-head CI after each meaningful change; record skipped behavior/package groups as skipped, not passed.

## New audit tasks for this pass

- [x] Extend executable-source loader census to unshadowed `globalThis.importScripts`, `window.importScripts`, and `self.importScripts`; add direct-call tests for all three, a `globalThis.importScripts` alias test, and lexical-shadowing regression. These selected executable-source AST tests passed on code head `070fb8e5`.
- [ ] Trace bound `globalThis.importScripts` and `self.importScripts` aliases with proven global receivers; focused regression added, execution pending on latest head.
- [ ] Trace literal loader targets passed through unshadowed global-object `importScripts.call` and `.apply`; focused regressions added, execution pending.
- [ ] Trace direct and aliased `Reflect.apply` loader targets with static argument arrays; focused regression pending.
- [ ] Preserve uncertainty for reassigned loader aliases passed through `Reflect.apply`; focused regression pending.
- [ ] Exclude shadowed `Reflect` objects from native `Reflect.apply`/`Reflect.construct` alias proofs; focused negative regression pending.
- [ ] Preserve uncertainty when a proven loader alias is reassigned before reflective `.call`/`.apply`; focused regression added, execution pending. Alias-event processing now includes reflective call sites; verification pending.
- [ ] Cover computed-literal global loader access, aliasing, and binding paths; focused regression added, execution pending.
- [ ] Trace static loader filenames through array destructuring and rest bindings; focused regression added, execution pending.
- [ ] Trace statically bounded `Set` iterables through loader spreads and destructuring without accepting shadowed `Set`; focused regression pending. Extended to `Array.from` over bounded iterables.
- [ ] Count identifiers in nested destructuring patterns so unique-binding proofs and alias provenance are not lost; regression execution pending.
- [ ] Trace `importScripts` extracted from global objects through object destructuring and preserve call-time alias identity; regression execution pending. Includes a shadowed-`globalThis` negative case.
- [ ] Inventory runtime code-generation and source-loading APIs not yet represented in the census (including indirect, bound, borrowed, and global-object access paths); add a regression for each concrete new mechanism.
- [ ] Trace source strings and source-bearing values through arrays, iterators, generators, collection methods, destructuring, and callback-produced values where the flow is statically bounded.
- [ ] Audit Proxy traps, prototype mutation, accessor/property descriptors, and reflective method borrowing for reachable loader/code-generation/callback-owner paths; retain explicit uncertainty for dynamic trap behavior.
- [ ] Audit cross-module alias identity and re-export/reassignment paths for loader, code-generation, and callback registration values; distinguish proven identity from unresolved provenance.
- [ ] Add mutation/escape invalidation checks for source values, loader targets, callback lists, and computed-key/receiver provenance after unknown calls or writes.
- [ ] Compare the executable-source census with manifest and packaged artifacts again; identify newly introduced or unaccounted roots without treating absent static evidence as proof of absence.
- [ ] Review audit diagnostics for false certainty and false positives: ensure shadowed names, unknown receivers, opaque callbacks, dynamic keys, and unpaired returns remain classified conservatively.
- [ ] Update this checklist with any newly discovered concrete boundary before considering the audit pass complete.

## Completion gates

- [ ] Focused tests added for every new concrete mechanism and all carried-forward regressions pass (new global-object `importScripts` regressions are written; execution pending).
- [x] Selected repository-wide AST audits pass on code head `070fb8e5`; compatible passed checkpoints were reused where supported. The subsequent checklist-only head `0361a97d` also passed HARD-GATE.
- [x] HARD-GATE passes on checklist-only final head `0361a97d` (including package validation, selection, resolver, feature regressions, and selected AST audits).
- [x] Latest-main ancestry verified on final head `0361a97d`.
- [ ] References/Double-click check is still running on final head `0361a97d`; no failures reported at last check. Browser concurrency equivalence passed on that head (deep stages were skipped by selector).
- [ ] Any skipped focused behavior regression or package validation is explicitly reported as skipped, not passed.
- [ ] Final census reconciliation and uncertainty review are documented.

## Guardrails

- Audit tooling/tests only unless a separately demonstrated production defect requires a production change.
- No manifest/package version bump and no release.
- No automatic dead-code deletion and no unsupported unused-code claims.
- Keep the PR draft while checklist items remain; do not merge until the cumulative audit is complete.
