# Corrected 119-Query Live BLB Validation Report

**Project:** KJV Scripture Tools  
**Validation date:** 2026-12-23  
**Validation branch:** `tools/local-live-blb-criteria-comparison`  
**Evidence branch:** `diagnostics/live-blb-criteria-comparison-results`  
**Status:** COMPLETE — 119/119 successful

## 1. Purpose

Validate every phrase in the corrected 119-query research inventory through actual quoted KJV Criteria searches on the official Blue Letter Bible website. This is a fresh validation of the corrected inventory, not a relabeling of the earlier 120-query run.

The checks cover live search completion, extractable KJV verse links, and normalized contiguous phrase matches in extracted KJV verse-body text.

## 2. Input provenance

| Item | Value |
|---|---|
| Inventory path | `final-126-corrected-120-query-inventory.md` (historical filename; content identifies 119 intents) |
| Inventory branch | `diagnostics/live-blb-criteria-comparison-results` |
| Inventory blob SHA | `d789c52e8b6a513d2a398ee67046ae5042244b77` |
| Approved source | `docs/research/revised-holy-spirit-250-point-source.md` |
| Source branch | `research/apply-approved-group-w-source-dispositions` |
| Source blob SHA | `6d6a184a12eb9d148f38a697e207a120ad06448f` |
| Validation input | `inputs/corrected-120-query-live-blb-input.json` (historical filename; content expects 119) |
| Validation input branch | `tools/local-live-blb-criteria-comparison` |
| Validation input blob SHA | `415706087f8c9cdcaf78b20cca80372e4cc7dd44` |
| Expected queries | 119 |
| Distinct phrases | 119 |
| Distinct mapped source points | 112 |

The input's recorded inventory and source blob SHAs match the retrieved approved inventory and source files. The approved source contains all 250 top-level point IDs, 1–250. All 119 inventory mappings resolve to valid source-point IDs. The 119 phrases are distinct and none contains the standalone connector `and`.

## 3. Execution method

- Actual Playwright browser navigations to official Blue Letter Bible KJV Criteria Search pages.
- Quoted Criteria phrases.
- Separate temporary Chromium profile.
- No extension loaded.
- Search concurrency: 2.
- Navigation timeout: 45 seconds.
- Resumable checkpoint retained between the initial run and targeted retry.

The first fresh 119-query run completed 118 searches successfully. The only incomplete extraction was `created all things` (source point 3): BLB returned HTTP 200, but the page yielded no extractable KJV verse links and the phrase-match metric was unavailable.

The runner correctly marked that comparison incomplete. The failed query was then retried from the checkpoint; the 118 successful searches were reused. The targeted retry returned HTTP 200, two unique KJV verse links, and two exact phrase matches in verse-body text.

## 4. Final results

| Measure | Final result |
|---|---:|
| Candidate phrases | 119 |
| Searches attempted | 119 |
| Completed searches | 119 |
| Usable BLB results | 119 |
| Successful searches | 119 |
| Failed searches | 0 |
| Phrase-match metrics available | 119 |
| Queries with at least one exact phrase match | 119 |
| Queries without an exact phrase match | 0 |
| Queries with unavailable phrase-match metrics | 0 |
| Queries returning one exact-match verse | 114 |
| Queries returning multiple exact-match verses | 5 |

**Final runner exit code:** `0`  
**Final results timestamp:** `2026-12-23T09:24:27.179Z`

### Five multi-verse exact phrase results

| Phrase | Source point | Exact-match references |
|---|---:|---|
| `created all things` | 3 | Eph 3:9; Rev 4:11 |
| `promises of god` | 71 | 2Co 1:20; Gal 3:21 |
| `work of faith` | 188 | 1Th 1:3; 2Th 1:11 |
| `stand fast in the lord` | 198 | Phl 4:1; 1Th 3:8 |
| `follow after righteousness` | 227 | Isa 51:1; 1Ti 6:11 |

The other 114 queries each returned one exact phrase-match verse.

## 5. Uploaded raw evidence

The three final-run evidence files are uploaded to the evidence branch:

- [results.json](https://github.com/arunamalrajmca/blb-suite/blob/diagnostics/live-blb-criteria-comparison-results/artifacts/corrected-120-query-live-blb/results.json) — blob SHA `ec8b5593632990a2b65881b0a3b8acb0dac9c51c`
- [results.csv](https://github.com/arunamalrajmca/blb-suite/blob/diagnostics/live-blb-criteria-comparison-results/artifacts/corrected-120-query-live-blb/results.csv) — blob SHA `d4107fca9131908ef03f664ea3607cf7699e5f83`
- [checkpoint.json](https://github.com/arunamalrajmca/blb-suite/blob/diagnostics/live-blb-criteria-comparison-results/artifacts/corrected-120-query-live-blb/checkpoint.json) — blob SHA `9899519b52a665a88a7d209b2bca9542f9dfab9f`

The evidence records the initial failed extraction and its successful targeted retry in the final checkpoint/results state.

## 6. Conclusion

The corrected 119-query inventory passes the defined live BLB search and exact-phrase extraction checks. Every query returned a usable result page and at least one exact contiguous phrase match in extracted KJV verse-body text. The one transient extraction failure was resolved by retrying only that phrase; no phrase or source-point mapping change was needed.

This is a search-validation result, not a phrase-quality verdict. A phrase can match exact KJV text and still be a partial anchor, contextually weak, overly broad, or unsuitable for the intended source-point claim. The five multi-verse phrases especially require their full returned references to be considered when assessing whether they are sufficiently discriminating.

## 7. Scope and limitations

This validation establishes:
- successful live Criteria search navigation;
- extraction of KJV verse links;
- exact contiguous phrase occurrence in extracted KJV verse-body text;
- consistency of the 119-query input with the recorded approved source and inventory blob SHAs.

It does not independently establish:
- theological accuracy of every source-point statement;
- contextual or doctrinal suitability of each phrase as an anchor;
- whether a returned verse is the best reference for its source point;
- whether each phrase should be retained in a final quality-approved set;
- correctness of production selection routing.

Those remain separate editorial and functional review tasks. The 119 successful searches must not be interpreted as 119 approved anchors.

## 8. Change and approval boundaries

- Approved 250-point source: unchanged.
- Corrected 119-query inventory: unchanged by validation.
- Validation input: unchanged by validation.
- Production routing and extension code: unchanged.
- Package and release: unchanged.
- PR merges: none performed or authorized.

**Final disposition:** Fresh 119-query live BLB validation complete. Preserve the uploaded raw evidence and use this report as the validation record. No production implementation, merge, or release approval is implied.
