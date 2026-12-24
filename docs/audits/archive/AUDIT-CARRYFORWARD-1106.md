# Cumulative audit continuation after PR #1106

This audit increment extends executable-source discovery for dynamic ES module imports. It is intentionally conservative and does not claim that unresolved module targets are unused.

## Scope

- [x] Identify that dynamic import handling accepted only inline string literals even though the audit already collected bounded immutable string aliases.
- [x] Resolve `import('./module.js')` and `import(specifier)` when `specifier` is a uniquely bound, statically known string.
- [x] Resolve dynamic import targets through URL aliases with explicit `import.meta.url` or extension `runtime.getURL` bases.
- [x] Reuse the existing bounded string-alias propagation so simple immutable copies are followed.
- [x] Ensure a later unknown assignment invalidates the prior string value and leaves the import target unresolved.
- [x] Preserve external/import-map and nonliteral dynamic-import classifications.
- [x] Follow immutable string-alias copies and `runtime.getURL`-based URL aliases used by dynamic imports.
- [x] Reject URL-constructor alias proofs when `URL` is shadowed; retain the target as unresolved.
- [x] Require unique identifier binding identity before using a URL alias as a dynamic-import root.
- [x] Invalidate string and URL alias proofs after destructuring assignments, `for-in`/`for-of` writes, and update expressions.
- [x] Run focused executable-source audit tests and required PR CI on the final head, including alias-copy, runtime URL-base, reassignment, shadowed-`URL`, shadowed-alias, destructuring, loop-write, and update-expression cases (59/59 executable-source tests passed; HARD-GATE, latest-main ancestry, Full Browser Concurrency Equivalence, and References & Double-click passed).
- [x] Review newly exposed dynamic-import uncertainty and carry unresolved cases forward: 454 overall dynamic/uncertain sites retained; cross-module audit reports 55 unresolved dynamic sites and 23 candidates suppressed by dynamic uncertainty. No dead-code claims made.

## Final verification

- PR #1107 merged to `main` on 2026-11-29.
- Merge commit: `7a7b09fc9ac9089f767f8482339705ba3f7e27fa`.
- Final head: `535c2799e6e2672ad6a050359a6509d848aeae99`.
- Final workflow results: HARD-GATE passed; latest-main ancestry passed; Full Browser Concurrency Equivalence passed; References & Double-click passed. Focused regressions and Master-Toggle diagnostics were skipped by workflow selection and are not counted as passed.

## Guardrails

- Audit tooling/tests only; no extension production behavior changes.
- No version bump or release.
- No automatic dead-code deletion or unsupported unused-code claims.
- Keep the PR draft and unmerged until the focused tests and required CI are verified.
