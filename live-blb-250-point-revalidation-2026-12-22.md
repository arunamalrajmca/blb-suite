# Live BLB 250-point revalidation — 2026-12-22

## Result

**Status:** validated successfully

The corrected experimental residual validator completed its full browser run successfully.

- Workflow run: [51076386325](https://github.com/arunamalrajmca/blb-suite/actions/runs/51076386325)
- Target job: **BROWSER E2E — References — multiverse-disjoint-chapter-post**
- Playwright result: **265/265 passed, 0 failed, 0 skipped**
- Source-point records: **250/250 completed**
- Source-point statuses:
  - 101 passed with one or more exact KJV phrase searches.
  - 149 passed with no searchable KJV residual.
- Actual BLB Criteria searches: **109**
- All 109 searches returned HTTP 200 and matched the requested BLB Criteria URL.
- Navigation failures: **0**
- Pagination errors: **0**

## Candidate quality gate

The experimental quality stage now requires every searchable phrase to be an exact, continuous KJV phrase. It rejects any phrase containing the standalone conjunction `and`, which is not a searchable connector under the project rule.

Across the 250 source points, it recorded **55 rejected candidates across 50 points**:

| Rejection reason | Count |
|---|---:|
| Not an exact continuous KJV phrase | 38 |
| Standalone `and` is a non-searchable connector | 14 |
| Known malformed phrase pattern | 3 |
| **Total** | **55** |

Rejected candidates were preserved with their source point and reason. They were not sent to BLB and were not counted as successful searches.

## BLB result pagination

| Reported pages | Searches |
|---:|---:|
| 1 | 93 |
| 2 | 8 |
| 3 | 4 |
| 6 | 4 |
| **Total** | **109** |

Single-page searches were captured without unnecessary pagination. All multi-page searches completed without a pagination error.

## Corrections made on the experimental branch

Branch: `fix/1485-residual-phrase-quality`

- `81a8f728` — require exact continuous KJV wording and reject standalone `and`.
- `0c83c2f4` — wait for the requested BLB Criteria URL before reading a result frame; preserve rejected-candidate diagnostics.
- `db2e474` — add regression coverage for exact-KJV and no-`and` quality behavior.
- `a6f796f` — align comparison assertions with the filtered 88-phrase set.
- `7d213688` — align the source-review and report-row expectations with the final counts.

The 88-phrase comparison set retains only exact KJV phrases without standalone `and`. The original 139 context-preserving candidates remain available as the unfiltered comparison inventory.

## Preserved evidence

[Download the workflow artifact](https://github.com/arunamalrajmca/blb-suite/actions/runs/51076386325/artifacts/17554029437)

The artifact contains the per-point JSONL checkpoint and Playwright results. It records all 250 source points, 109 live BLB searches, and 55 rejected candidates.

## Scope and PR state

- No production routing code was merged.
- The experimental changes remain on the draft #1486 branch.
- Temporary validation PR [#1489](https://github.com/arunamalrajmca/blb-suite/pull/1489) was closed **without merging** after validation.
- PR #1486 remains draft/unmerged.
- PR #1490 remains draft/unmerged.
- The controlling 250-point source and frozen 120-query inventory were not changed.
- No release or version change was made.
