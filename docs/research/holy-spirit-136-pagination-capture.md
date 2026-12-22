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

## Interpretation and limits

- The 31 references are verified as the second-page KJV references returned by this exact quoted BLB query.
- This establishes pagination completeness for this one query only.
- The observed 50-reference first page is consistent with a 50-per-page behavior, but **50 per page remains a provisional hypothesis**, not a universal rule. More than one multi-page query must be captured before generalizing.
- Search-result presence is not a doctrinal pass. Each reference still requires relevance and immediate-context review against the relevant revised statement.
- Do not assign these references to a revised point based only on the diagnostic candidate number. The query is relevant to the candidate phrase “lord jesus christ” in the candidate register, whose legacy source point is 44; that source mapping remains governed by the reconciliation evidence, not this pagination test.

## Remaining work

The other six quoted pagination candidates still need full continuation capture (or verified single-page reconciliation). The 136-candidate pagination gate therefore remains open.
