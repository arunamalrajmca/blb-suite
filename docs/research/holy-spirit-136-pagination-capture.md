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

## Interpretation and limits

- The 31 references are verified as the second-page KJV references returned by the exact quoted query `\"lord jesus christ\"`; they are not the second page of the original unquoted candidate-24 search.
- This establishes pagination completeness for that quoted query only. The original unquoted candidate-24 search (105 verses) remains incomplete.
- The original seven candidate searches each showed 50 visible first-page references; candidate 62 reports six pages. **50 per page remains a provisional hypothesis** until the original unquoted result sets are fully captured and reconciled.
- Search-result presence is not a doctrinal pass. Each reference still requires relevance and immediate-context review against the relevant revised statement.
- Do not assign these references to a revised point based only on the diagnostic candidate number. The query is relevant to the candidate phrase “lord jesus christ” in the candidate register, whose legacy source point is 44; that source mapping remains governed by the reconciliation evidence, not this pagination test.

## Remaining work

The quoted-query diagnostic gate is complete, but it does not close pagination for the original seven unquoted 136-candidate searches. Those seven original result sets still need continuation capture. The broader 136-candidate evidence reconciliation, candidate-register review, immediate-context review, candidate 6 source reassignment, and doctrinal decision gates also remain open.
