# Dynamic import census follow-through

Continues the executable-source audit after merged PR #1107. This stage improves bounded static provenance for dynamic ES module import specifiers while preserving uncertainty whenever the target cannot be proven.

## Current stage

- [x] Carry forward from PR #1107 on latest `main` (merge commit `7a7b09fc9ac9089f767f8482339705ba3f7e27fa`).
- [x] Identify the remaining expression-level gap: dynamic imports accepted literals and immutable identifier aliases, but not safely composed constant expressions.
- [x] Resolve string concatenation when both operands are statically known strings.
- [x] Resolve template literals when every interpolation is statically known.
- [x] Resolve conditional expressions only when both result branches are the same statically known string.
- [x] Bound recursive expression evaluation to prevent unbounded AST recursion.
- [x] Preserve uncertainty for dynamic conditionals and unsupported expression forms.
- [ ] Add/verify focused regression tests for concatenation, template interpolation, identical conditional branches, divergent conditional branches, unknown interpolation, shadowed/reassigned aliases, and depth-bound behavior.
- [ ] Run focused executable-source tests and required PR CI on the final head.
- [ ] Review new uncertainty output and reconcile every newly proven root against the executable-source inventory.

## Carried-forward investigations

- [ ] Cross-module provenance for imported/exported string constants used as dynamic-import specifiers; preserve module-binding identity and re-export-barrel uncertainty.
- [ ] Statically bounded object/config property provenance used to construct dynamic-import specifiers, including computed literal keys and shadowed receivers.
- [ ] Dynamic import targets derived from supported URL APIs beyond the currently proven `new URL(..., import.meta.url/runtime.getURL)` paths.
- [ ] Runtime-generated module maps, import maps, and environment-selected module targets: classify evidence without promoting unresolved targets to roots.
- [ ] Reconcile dynamic-import uncertainty with worker, blob/data URL, script-loader, and cross-module census reports without double-counting or claiming dead code.

## Guardrails

- Audit tooling and tests only; no production extension behavior changes.
- No version bump or release.
- No automatic dead-code deletion or unsupported unused-code claims.
- Treat all unresolved dynamic targets as uncertainty, never as proof of unused code.
- Keep the PR draft and unmerged until final-head tests and required CI are verified.
