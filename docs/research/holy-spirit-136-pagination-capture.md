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


## Remaining six quoted diagnostics — complete single-page reconciliations

The six remaining diagnostics were each re-run with their exact quoted query. Each returned an implicit single-page result (no continuation control), and the unique KJV reference count exactly matched BLB's live verse total.

| Diagnostic candidate | Exact query | BLB occurrences | BLB verses | Captured unique references | Result |
|---:|---|---:|---:|---:|---|
| 13 | `"sons of god"` | 11 | 11 | 11 | Single page reconciled |
| 16 | `"children of god"` | 9 | 9 | 9 | Single page reconciled |
| 19 | `"by jesus christ"` | 11 | 11 | 11 | Single page reconciled |
| 39 | `"day by day"` | 11 | 11 | 11 | Single page reconciled |
| 43 | `"fear of god"` | 8 | 8 | 8 | Single page reconciled |
| 62 | `"will of god"` | 23 | 23 | 23 | Single page reconciled |

### Captured references

- Candidate 13 — `"sons of god"`: Gen 6:2; Gen 6:4; Job 1:6; Job 2:1; Job 38:7; Jhn 1:12; Rom 8:14; Rom 8:19; Phl 2:15; 1Jo 3:1; 1Jo 3:2.
- Candidate 16 — `"children of god"`: Mat 5:9; Luk 20:36; Jhn 11:52; Rom 8:16; Rom 8:21; Rom 9:8; Gal 3:26; 1Jo 3:10; 1Jo 5:2.
- Candidate 19 — `"by jesus christ"`: Jhn 1:17; Act 10:36; Rom 2:16; Rom 5:21; 1Co 1:4; 2Co 5:18; Gal 1:1; Eph 1:5; Eph 3:9; Phl 1:11; 1Pe 2:5.
- Candidate 39 — `"day by day"`: Gen 39:10; Exo 29:38; Num 28:3; 1Ch 12:22; 2Ch 21:15; 2Ch 24:11; 2Ch 30:21; Ezr 6:9; Neh 8:18; Luk 11:3; 2Co 4:16.
- Candidate 43 — `"fear of god"`: Gen 20:11; 2Sa 23:3; 2Ch 20:29; Neh 5:15; Psa 36:1; Rom 3:18; 2Co 7:1; Eph 5:21.
- Candidate 62 — `"will of god"`: Mar 3:35; Act 13:36; Rom 1:10; Rom 8:27; Rom 12:2; Rom 15:32; 1Co 1:1; 2Co 1:1; 2Co 8:5; Gal 1:4; Eph 1:1; Eph 6:6; Col 1:1; Col 4:12; 1Th 4:3; 1Th 5:18; 2Ti 1:1; Heb 10:36; 1Pe 2:15; 1Pe 3:17; 1Pe 4:2; 1Pe 4:19; 1Jo 2:17.

## Combined pagination status

- All seven quoted diagnostics are now reconciled: six single-page result sets and one two-page result set (candidate 24).
- Across the six newly reconciled single-page searches: 73 unique references, with every count matching BLB's reported verse total.
- Candidate 24 remains 81 unique references across two pages (50 + 31), with no cross-page overlap.
- The complete diagnostic set therefore contains 154 captured unique references across the seven queries. This is a sum across separate searches, not a deduplicated cross-query corpus.
- Focused CI: [run 50979439329](https://github.com/arunamalrajmca/blb-suite/actions/runs/50979439329); 13 passed, 0 failed, 8 skipped. The six new single-page reconciliation tests passed; candidate 24's already-completed continuation capture and the superseded DOM diagnostics were skipped.
- Artifact: [17514531899](https://github.com/arunamalrajmca/blb-suite/actions/runs/50979439329/artifacts/17514531899).
- Capturing commit: `4fa9844b4e8ee75c24106699bd0d8962a1b82d2d`.


## Interpretation and limits

- The 31 references are verified as the second-page KJV references returned by this exact quoted BLB query.
- This establishes pagination completeness for this one query only.
- The observed 50-reference first page is consistent with a 50-per-page behavior, but **50 per page remains a provisional hypothesis**, not a universal rule. More than one multi-page query must be captured before generalizing.
- Search-result presence is not a doctrinal pass. Each reference still requires relevance and immediate-context review against the relevant revised statement.
- Do not assign these references to a revised point based only on the diagnostic candidate number. The query is relevant to the candidate phrase “lord jesus christ” in the candidate register, whose legacy source point is 44; that source mapping remains governed by the reconciliation evidence, not this pagination test.

## Remaining work

The seven-query pagination diagnostic gate is complete. The separate 136-candidate evidence reconciliation, candidate-register review, immediate-context review, candidate 6 source reassignment, and doctrinal decision gates remain open.
