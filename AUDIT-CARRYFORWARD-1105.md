# Cumulative audit carry-forward after PR #1105

This checklist carries forward the remaining audit scope from merged PR #1105 and records the work completed in draft PR #1106. It is an observational reachability and source-census audit, not a dead-code detector.

## Carried-forward audit scope

- [x] Continue runtime-generated source and loader-alias tracing beyond the earlier statically bounded cases. Added bounded generator/async-generator, Set, Array.from, Reflect.get, bound code-generation, and document.write coverage; dynamic or opaque targets remain explicit uncertainty.
- [x] Reconcile runtime-generated source, loader, injection, Worker, service-worker, Worklet, manifest, HTML, and packaged-data roots against the executable-source census. No unmatched JavaScript source files remain in the current census.
- [x] Preserve call-time loader alias identity across reassignment, branch joins, closures, reflective invocation, and destructured aliases. Unknown branch/closure writes invalidate static proofs rather than selecting a convenient branch.
- [x] Preserve module-boundary uncertainty for named and namespace-imported loader aliases passed through re-export barrels; no unproven cross-module identity is promoted to a root.
- [x] Cover direct global loader APIs, proven global-object aliases, computed literal properties, bound aliases, shadowed globals, dynamic keys, unknown receivers, and reassigned receivers.
- [x] Continue callback-owner tracing across opaque invocation contracts, custom thenables, scheduling/listener APIs, returned callbacks, and rest/spread forwarding. Unknown ownership remains explicitly uncertain.
- [x] Continue computed-property and reflective provenance through dynamic keys, Reflect/Proxy paths, indirect call/construct, alias-return chains, descriptors, prototypes, and cyclic/opaque returns. No arbitrary receiver/return pairing is inferred.
- [x] Re-run focused audit suites and required final-head CI; skipped groups are identified as skipped and are not counted as passed.

## New audit tasks completed in this pass

- [x] Normalize unshadowed `globalThis.importScripts`, `window.importScripts`, and `self.importScripts`, including proven global-object aliases and lexical-shadowing negatives.
- [x] Trace bound global-object `importScripts` aliases and literal targets passed through `.call` and `.apply`.
- [x] Trace direct and aliased `Reflect.apply` loader targets with static argument arrays; preserve call-time identity before reassignment and uncertainty after reassignment.
- [x] Exclude shadowed `Reflect` and shadowed `importScripts` from native-loader proofs.
- [x] Recognize computed-literal global loader access and computed `.bind` properties.
- [x] Trace loader filenames through array destructuring/rest, statically bounded `Set` and `Array.from` iterables, synchronous generators, async generators, `for-of`, and `for-await-of`.
- [x] Reject shadowed `Set` and preserve uncertainty for generator yields whose values are not statically known.
- [x] Preserve unique-binding proofs for nested destructuring and object-destructured global loader aliases.
- [x] Trace static `Reflect.get(globalThis/window/self, 'importScripts')` aliases; retain uncertainty for dynamic keys and shadowed `Reflect`.
- [x] Invalidate loader alias proofs for assignments inside conditional branches, logical branches, loops, try paths, and closures; preserve an earlier proven call when a later closure write appears.
- [x] Record named and namespace-imported loader aliases through re-export barrels as unresolved cross-module identity rather than silently dropping them or claiming a root.
- [x] Record Proxy traps, global loader property assignments, reflective descriptor/property mutation, and prototype mutation as explicit uncertainty boundaries.
- [x] Resolve statically named `document.write` script roots only when the document base is sufficiently clear; retain uncertainty for runtime markup and inert fragment insertion.
- [x] Trace computed and bound `eval`/`Function` aliases while excluding shadowed constructor names.
- [x] Retain callback uncertainty for project-defined object/class thenables and callback lists forwarded through rest/spread parameters.
- [x] Preserve unresolved dynamic source, callback, worker, and reflective targets; no automatic dead-code deletion or unsupported unused-code claims were introduced.

## Final census reconciliation

Current executable-source audit output on code head `a50ae249a4f05fac47b923dfdb8999abc6f2376a`:

| Measure | Result |
|---|---:|
| JavaScript files discovered | 42 |
| JavaScript files parsed | 42 |
| Statically rooted/imported | 36 |
| Unaccounted-for JavaScript files | 0 |
| Dynamic/uncertain sites retained | 454 |
| JavaScript data resources fetched as text (not executable roots) | 6 |
| Runtime audit files failed to parse | 0 |

The six text/data resources are the KJV corpus/index files. The census distinguishes them from executable roots. The 454 uncertain sites remain reported as uncertainty; they are not treated as proof that a source or callback is unused.

The focused fixture test for manifest HTML pages, runtime Worker roots, and packaged JavaScript data passed. Runtime/metaprogramming and computed-property audits also retained their uncertainty reports for opaque callbacks, dynamic keys, descriptors, proxies, and unresolved cross-module targets.

## Verification on code head `a50ae249a4f05fac47b923dfdb8999abc6f2376a`

- [x] HARD-GATE — PR passed, including selected repository AST audits, package validation, and feature/selection/resolver regression groups.
- [x] Latest-main ancestry check passed.
- [x] References & Double-click workflow passed; all 30 jobs completed successfully.
- [x] Browser concurrency equivalence workflow passed. Checkpoint recovery validation and the focused retired content-bundle listener-race regression passed.
- [x] The focused regressions workflow and Master-Toggle Registration Diagnostics were skipped by their selectors; they are not counted as passed.
- [x] The deeper browser-concurrency stages and complete-inventory screening were skipped by selector; they are not counted as executed or passed.
- [x] All added executable-source, metaprogramming/callback, computed-property, runtime-flow, and cross-module focused AST tests passed. The executable-source test output reported 0 parse failures.
- [x] No extension production code changed, no manifest/package version bump occurred, and no release was created.

## Guardrails and disposition

- Audit tooling/tests only unless a separately demonstrated production defect requires a production change.
- No version bump or release.
- No automatic dead-code deletion and no unsupported unused-code claims.
- PR #1106 remains draft and unmerged for user review; completion of this checklist does not authorize merging.
