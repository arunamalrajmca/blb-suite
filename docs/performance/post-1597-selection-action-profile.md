# Post-1597 full selection-action profile

## Purpose

Re-run the existing full mixed-reference selection-action CPU profile against current `main` after PR #1597. The earlier PR #1595 profile predates the production candidate-pruning optimization and must not be used as a current baseline.

## Scope

This is test/research-only. It does not change extension production code or user-visible behavior.

The existing browser profile measures the complete selection action through first BLB tab creation under normal, approximately 4x constrained, and approximately 8x constrained CPU. It records:

- Total action duration.
- Time and call counts for corpus and word-index loading.
- Shared KJV unique-match lookup duration and calls.
- MultiVerse and Criteria destination handoff timing.
- Before/after lazy-loading state and created tabs.

The workflow also runs the regression that verifies the residual Criteria route reuses its completed unique-match lookup.

## Interpretation

Compare this run with PR #1595 only as historical context. The current run is the post-#1597 baseline. Identify the largest repeatable remaining stage before proposing any production optimization. Treat CI CPU-quota timings as comparative measurements, not device guarantees.

## Acceptance

- The focused no-duplicate-lookup regression passes.
- The profile completes 15 repetitions at each CPU condition.
- The artifact contains the raw per-run profile records and summary.
- No production files are changed.
