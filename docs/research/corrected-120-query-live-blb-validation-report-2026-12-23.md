# Corrected 120-Query Live BLB Validation Report

**Project:** KJV Scripture Tools  
**Validation date:** 2026-12-23  
**Diagnostic branch:** `tools/local-live-blb-criteria-comparison`  
**Status:** COMPLETE — 120/120 successful

## 1. Purpose

Validate all 120 distinct phrases in the corrected query inventory using actual quoted KJV Criteria searches against the official Blue Letter Bible website.

The validation checks:
- Whether each query returns a usable BLB search result.
- Whether KJV verse links can be extracted.
- Whether the exact query phrase occurs in the extracted KJV verse text.

## 2. Approved input provenance

| Item | Value |
|---|---|
| Inventory | `final-126-corrected-120-query-inventory.md` |
| Inventory blob SHA | `e5e66dd82153e58fc3bafe01310fa14f284823f0` |
| Approved source | `docs/research/revised-holy-spirit-250-point-source.md` |
| Source branch | `research/apply-approved-group-w-source-dispositions` |
| Source blob SHA | `6d6a184a12eb9d148f38a697e207a120ad06448f` |
| Validation input | `inputs/corrected-120-query-live-blb-input.json` |
| Validation input SHA | `cba2b71df5e12c07dc1c5509dc2783a9144bfec8` |
| Expected queries | 120 |
| Distinct phrases | 120 |
| Distinct mapped source points | 115 |

The validation input references the approved inventory and source by their recorded blob SHAs.

## 3. Execution method

- Actual browser-based searches using Playwright.
- Official BLB KJV Criteria Search pages.
- Quoted search phrases.
- Separate temporary Chromium profile.
- No browser extension loaded.
- Concurrency: 2.
- Navigation timeout: 45 seconds.
- Checkpoint and result files retained for resumability.

The initial run completed 119 searches successfully. The remaining query, `created all things` (source point 3), returned HTTP 200 but did not initially yield extractable verse links.

A targeted resume reused the 119 successful searches and retried only that unresolved query.

The retry returned:
- HTTP 200.
- Two KJV verse links.
- Two verses.
- Successful result status.

The runner then reported 120 successful searches and zero failures.

## 4. Final results

| Measure | Final result |
|---|---:|
| Candidate phrases | 120 |
| Searches attempted | 120 |
| Usable BLB results | 120 |
| Successful searches | 120 |
| Failed searches | 0 |
| Exact phrase matches in KJV verse text | 120 |
| Queries without an exact phrase match | 0 |
| Queries with unavailable phrase-match metrics | 0 |

**Final runner exit code:** `0`

The separate KJV verse-body extraction test also passed:

`BLB verse-body phrase extraction tests passed.`

## 5. Evidence files

Local output directory:

`artifacts/corrected-120-query-live-blb/`

Evidence files:

- `results.json` — structured search and phrase-match results.
- `results.csv` — tabular results for review.
- `checkpoint.json` — resumable execution checkpoint.

These files were generated on the user's local machine. Their contents have not been uploaded to this branch as part of this report commit.

## 6. Conclusion

All 120 queries returned usable live BLB results, and all 120 had at least one exact phrase match detected in the extracted KJV verse text.

The initial unresolved result for `created all things` was resolved by retrying only that query. No inventory phrase correction was necessary as a result of that transient failure.

The corrected 120-query inventory therefore passes the defined live-search and exact-phrase validation checks.

## 7. Scope and limitations

This validation establishes search availability, extractable KJV verse links, and exact phrase occurrence in the extracted verse text.

It does not independently establish:
- The theological accuracy of every source-point statement.
- The contextual or doctrinal suitability of every phrase as an anchor.
- Whether every returned verse is the best contextual reference.
- The correctness of production selection routing.

Those questions remain separate editorial and functional review tasks.

## 8. Change and approval boundaries

- Approved 250-point source: unchanged by this validation.
- Corrected 120-query inventory: unchanged by this validation.
- Production routing: unchanged.
- Extension package and release: unchanged.
- PR merges: none authorized or performed.

**Final disposition:** Research validation complete. Preserve the local evidence package and use this report as the validation record. No production implementation or release approval is implied.
