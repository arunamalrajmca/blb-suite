# Archived repository audit carry-forward notes

These files were moved from the repository root into this archive to keep the root focused on active project entry points.

## Preservation

- The six documents below are preserved byte-for-byte; only their paths changed.
- Their historical checklists and unresolved items are retained as they appeared at the time.
- An unchecked item in an archived carry-forward is historical context, not automatically a current task or a statement about the present repository.
- Revalidate any proposed follow-up against current `main`, merged pull requests, and current test coverage before acting on it.

## Archived notes

- [AUDIT-CARRYFORWARD-1105.md](./AUDIT-CARRYFORWARD-1105.md) — runtime-source census and alias-boundary audit after PR #1105.
- [AUDIT-CARRYFORWARD-1106.md](./AUDIT-CARRYFORWARD-1106.md) — dynamic import specifier provenance continuation.
- [AUDIT-CARRYFORWARD-1107.md](./AUDIT-CARRYFORWARD-1107.md) — dynamic import and export provenance follow-through.
- [AUDIT-CARRYFORWARD-1111.md](./AUDIT-CARRYFORWARD-1111.md) — consolidated dynamic-site and executable-source census.
- [AUDIT-CARRYFORWARD-1112.md](./AUDIT-CARRYFORWARD-1112.md) — message, nested-loader, and runtime provenance continuation.
- [AUDIT-CARRYFORWARD-1117.md](./AUDIT-CARRYFORWARD-1117.md) — continued runtime provenance audit dated 2026-12-01.

This is an organization-only change. It does not alter extension code, test execution, CI workflows, packaging, permissions, or release behavior.

## Archived page-impact safety audit — baseline v5.2.51.66

- Original path: `docs/page-impact-safety-audit-v5.2.51.66.md`
- Reviewed baseline: KJV Scripture Tools v5.2.51.66.
- Archive reason: the document describes an old source snapshot and records the historical page-reload issue addressed by PR #186. Its findings should not be treated as a current audit of `main`.
- Preservation: the report is retained unchanged; only its repository path changes.

For current behavior, inspect the implementation and focused browser regressions on the current `main` branch. In particular, do not use this historical report as evidence that current selectors, event handlers, navigation paths, or observer lifecycles remain unchanged.
