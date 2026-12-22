# BLB Criteria Search pagination capture — candidate 24

## Scope and identity

This is a supplementary pagination evidence record for the seven quoted search diagnostics associated with the 136-candidate reconciliation work. **Diagnostic candidate 24** is the query `"lord jesus christ"`. This diagnostic candidate number is not a revised source-point number and must not be mapped to source point 24 merely because the numbers match.

The capture supplements the existing candidate evidence; it does not overwrite the original 136-candidate search results, establish doctrinal relevance, or decide final-126 membership.

## Verified live BLB result

- Query: `"lord jesus christ"`
- BLB reported: 84 occurrences in 81 verses.
- Pagination indicator: Page 1 / 2.
- Page 1: 50 unique KJV references.
- Page 2: 31 unique KJV references.
- Combined: 81 unique references; zero overlap between pages.
- Reconciliation: 50 + 31 = 81, matching BLB's reported verse total.
- Page-2 displayed continuation range: `1Th 5:28–Rev 22:21`.
- Capture status: `ALL_CONTINUATION_PAGES_CAPTURED`; verified true.
- Test source: `tests/browser/holy-spirit-full-statement-selection-pilot.spec.js`.
- Workflow run: [50977765029](https://github.com/arunamalrajmca/blb-suite/actions/runs/50977765029).
- Captured artifact: workflow artifact `17512698560`, including `test-results/holy-spirit-136-pagination-captures.jsonl` and related pagination diagnostic JSONL files.
- Capturing commit: `589b120693e514a5638ab5115be25b699dfa7f47`.

## Page 2 — 31 verified references

| Book | References |
|---|---|
| 1 Thessalonians | 5:28 |
| 2 Thessalonians | 1:1, 1:2, 1:8, 1:12; 2:1, 2:14, 2:16; 3:6, 3:12, 3:18 |
| 1 Timothy | 1:1, 5:21, 6:3, 6:14 |
| 2 Timothy | 4:1, 4:22 |
| Titus | 1:4 |
| Philemon | 1:3, 1:25 |
| James | 1:1, 2:1 |
| 1 Peter | 1:3 |
| 2 Peter | 1:8, 1:14, 1:16 |
| 2 John | 1:3 |
| Jude | 1:4, 1:17, 1:21 |
| Revelation | 22:21 |


## Quoted-query diagnostics — separate from the 136-candidate pagination set

The six searches below were rerun with quotation marks to test whether exact-phrase searches reduce broad matches. They are **not equivalent to the original unquoted candidate searches** recorded in the 136-candidate first-pass reviews. Their totals and returned references must not replace the original candidate evidence.

| Diagnostic candidate | Quoted query | BLB verses in quoted run | Captured unique references | Result |
|---:|---|---:|---:|---|
| 13 | `"sons of god"` | 11 | 11 | Quoted variant reconciled |
| 16 | `"children of god"` | 9 | 9 | Quoted variant reconciled |
| 19 | `"by jesus christ"` | 11 | 11 | Quoted variant reconciled |
| 39 | `"day by day"` | 11 | 11 | Quoted variant reconciled |
| 43 | `"fear of god"` | 8 | 8 | Quoted variant reconciled |
| 62 | `"will of god"` | 23 | 23 | Quoted variant reconciled |

The quoted candidate-24 search (`"lord jesus christ"`) was separately captured as 81 references across two pages (50 + 31). These are valid results for that quoted query only.

**Important correction:** the original unquoted searches in the 136-candidate run have different live totals and pagination:
- Candidate 13, `sons of god`: 72 verses.
- Candidate 16, `children of god`: 136 verses.
- Candidate 19, `by jesus christ`: 57 verses.
- Candidate 24, `lord jesus christ`: 105 verses.
- Candidate 39, `day by day`: 116 verses.
- Candidate 43, `fear of god`: 68 verses.
- Candidate 62, `will of god`: 300 verses (six pages).

For these original unquoted searches, the first-pass review records 50 visible references on page one, and the later pages were not captured. The quoted-query checks therefore **do not close** the original seven pagination gaps and do not justify appending their references as if they were the complete original candidate results. Keep the two evidence sets distinct in the candidate register.

## Original unquoted 136-candidate searches — full pagination reconciled

The seven original search terms were rerun **without quotation marks**, preserving the query form used in the original 136-candidate search. This capture is separate from every quoted exact-phrase diagnostic above.

| Candidate | Original unquoted query | BLB occurrences | BLB verses | Pages | References by page | Candidate-level unique references | Within-candidate duplicates |
|---:|---|---:|---:|---:|---|---:|---:|
| 13 | `sons of god` | 356 | 72 | 2 | 50 + 22 | 72 | 0 |
| 16 | `children of god` | 647 | 136 | 3 | 50 + 50 + 36 | 136 | 0 |
| 19 | `by jesus christ` | 200 | 57 | 2 | 50 + 7 | 57 | 0 |
| 24 | `lord jesus christ` | 337 | 105 | 3 | 50 + 50 + 5 | 105 | 0 |
| 39 | `day by day` | 286 | 116 | 3 | 50 + 50 + 16 | 116 | 0 |
| 43 | `fear of god` | 295 | 68 | 2 | 50 + 18 | 68 | 0 |
| 62 | `will of god` | 1,347 | 300 | 6 | 50 + 50 + 50 + 50 + 50 + 50 | 300 | 0 |
| **Total** | | | **854** | **21** | | **854 candidate-reference entries** | **0 within each candidate** |


### Cross-query reference overlap index

The following 55 reference labels occur in more than one of the seven original unquoted searches. Candidate IDs identify the original search sets; these are query overlaps, not duplicate entries within an individual candidate.

| KJV reference | Candidate IDs |
|---|---|
| 1Ch 28:20 | 43, 62 |
| 1Co 15:31 | 19, 24 |
| 1Co 1:10 | 19, 24 |
| 1Co 1:9 | 19, 24 |
| 1Co 8:6 | 19, 24 |
| 1Ki 1:30 | 39, 62 |
| 1Pe 1:3 | 19, 24 |
| 1Sa 12:14 | 43, 62 |
| 1Sa 7:8 | 16, 62 |
| 1Th 5:9 | 19, 24 |
| 1Ti 1:1 | 19, 24 |
| 1Ti 5:21 | 19, 24 |
| 2Ch 30:6 | 16, 62 |
| 2Co 1:1 | 19, 62 |
| 2Th 2:1 | 19, 24 |
| 2Th 2:14 | 19, 24 |
| 2Th 3:12 | 19, 24 |
| 2Ti 1:1 | 19, 62 |
| Act 10:36 | 16, 19, 24 |
| Act 2:17 | 13, 62 |
| Col 1:1 | 19, 62 |
| Dan 5:21 | 13, 62 |
| Deu 31:12 | 16, 43 |
| Deu 31:6 | 43, 62 |
| Eph 1:1 | 19, 62 |
| Exo 13:19 | 16, 62 |
| Exo 29:45 | 16, 62 |
| Eze 20:31 | 13, 39, 62 |
| Eze 24:21 | 13, 62 |
| Eze 30:13 | 43, 62 |
| Eze 37:21 | 16, 62 |
| Eze 3:11 | 16, 62 |
| Eze 44:15 | 13, 16 |
| Gal 3:26 | 16, 19 |
| Gal 6:14 | 19, 24 |
| Gen 20:11 | 43, 62 |
| Gen 26:24 | 43, 62 |
| Gen 46:3 | 43, 62 |
| Gen 50:25 | 16, 62 |
| Gen 6:4 | 13, 16 |
| Hos 1:10 | 13, 16 |
| Hos 3:5 | 16, 43 |
| Hos 4:6 | 16, 62 |
| Isa 29:23 | 16, 43 |
| Isa 35:4 | 43, 62 |
| Isa 41:10 | 43, 62 |
| Jer 49:5 | 43, 62 |
| Joe 2:23 | 16, 62 |
| Jos 22:24 | 16, 43 |
| Neh 10:39 | 16, 62 |
| Rom 16:18 | 19, 24 |
| Rom 2:16 | 19, 39 |
| Rom 5:1 | 19, 24 |
| Rom 5:11 | 19, 24 |
| Rom 5:21 | 19, 24 |

These overlaps should be retained in each candidate's captured result set. They may be useful when comparing candidate coverage, but they do not independently establish that a passage supports either candidate's claim.

All seven records have status `ALL_ORIGINAL_RESULT_PAGES_RECONCILED`. Each page's live marker was observed, every page's KJV reference links were captured, and each candidate's combined distinct-reference count exactly matches BLB's reported verse total. No candidate had a capture error or within-candidate duplicate. Across the seven candidate result sets there are 854 candidate-reference entries and 797 distinct reference labels; 55 labels occur in more than one candidate search. Those cross-candidate overlaps are preserved because each query is a separate evidence set.

- Workflow run: [50981385120](https://github.com/arunamalrajmca/blb-suite/actions/runs/50981385120).
- Artifact: [17515241683](https://github.com/arunamalrajmca/blb-suite/actions/runs/50981385120/artifacts/17515241683).
- Artifact file: `test-results/holy-spirit-136-original-pagination-captures.jsonl`.
- Capturing test: `tests/browser/holy-spirit-full-statement-selection-pilot.spec.js`.
- Capturing commit: `2f7a02c9d9aaae52afbd40c676f518467db17ba9`; focused workflow selection correction: `a58f01155863a3b843403d82fcbba95642e4ccf4`.
- Focused Playwright result: 14 expected, 7 passed for first-page checks + 7 passed for complete pagination capture, 0 unexpected, 0 flaky, 7 skipped (the separate earlier quoted-diagnostic tests).

**Page-size finding:** across these seven live result sets, every non-final page contained 50 references; final pages contained 22, 36, 7, 5, 16, 18, and 50 references respectively. This is supported by seven original searches (six multi-page searches), but remains an observed BLB behavior rather than a universal rule for every query or future site change.

## Interpretation and limits

- The 31 references are verified as the second-page KJV references returned by the exact quoted query `\"lord jesus christ\"`; they are not the second page of the original unquoted candidate-24 search.
- This establishes pagination completeness for that quoted query only. The original unquoted candidate-24 search (105 verses) remains incomplete.
- The original seven unquoted candidate searches have now been fully captured and reconciled: 854 candidate-reference entries across 21 pages (797 distinct references across the union). Full non-final pages contained 50 references in all seven observed result sets; do not generalize this as an invariant for all BLB queries.
- Search-result presence is not a doctrinal pass. Each reference still requires relevance and immediate-context review against the relevant revised statement.
- Do not assign these references to a revised point based only on the diagnostic candidate number. The query is relevant to the candidate phrase “lord jesus christ” in the candidate register, whose legacy source point is 44; that source mapping remains governed by the reconciliation evidence, not this pagination test.

## Remaining work

Both the quoted-query diagnostics and the seven original unquoted pagination captures are complete. The broader 136-candidate evidence reconciliation, candidate-register update, immediate-context review, candidate 6 source reassignment, and doctrinal decision gates remain open. The broader 136-candidate evidence reconciliation, candidate-register review, immediate-context review, candidate 6 source reassignment, and doctrinal decision gates also remain open.
