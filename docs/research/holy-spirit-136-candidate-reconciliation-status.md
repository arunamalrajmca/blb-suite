# Holy Spirit 136-candidate reconciliation — consolidated status

## Scope and decision boundary

This register consolidates the 136 experimental phrases in `live-criteria-search-review.csv` against the legacy source-context labels, the revised 250-point source, and the original 86 BLB Criteria Search checks (24 original cases plus 62 supplementary cases), with the later 131-query run for non-exact candidate phrases.

This is an evidence reconciliation, not approval of the 136 phrases and not a decision about the final 126. A search result is not a doctrinal pass. Returned passages still require individual review against the full KJV wording and immediate context. PR #1494 remains draft and unmerged; no production implementation is authorized by this document.

## Search coverage

- Experimental candidate phrases: 136.
- Prior 86-case evidence: 24 original cases plus 62 supplementary cases.
- Five candidate phrases had exact candidate/query phrase matches in the prior 86-case evidence.
- The remaining 131 non-exact phrases were each given an individual BLB Criteria Search attempt in run [50821373565](https://github.com/arunamalrajmca/blb-suite/actions/runs/50821373565).
- Those 131 attempts produced KJV result text for 101 candidates and confirmed zero KJV results for 30; there were no navigation errors or test errors.
- The rendered page text contained 813 visible KJV reference labels and 1,317 total reported verse matches.
- Structured passage-link extraction returned zero links. References were read from captured rendered result text, not from a successful structured-link extractor.
- Seven original searches reported multiple result pages. All 21 pages are now captured: 854 candidate-reference entries (797 distinct references across the union) across the seven original unquoted queries, matching each BLB verse total exactly with zero within-candidate duplicates. Fifty-five reference labels occur in more than one candidate search and remain assigned to each relevant query. Full page-by-page evidence is recorded in `holy-spirit-136-pagination-capture.md` and artifact `17515241683` from run `50981385120`.

## Candidate-to-source reconciliation

The CSV's `source_point` field is a legacy/context anchor, not a reliable revised-point number. Mapping was therefore done from the source-context wording and the prior/new context-review records, not by matching the numeric labels.

- 135 of 136 candidates are mapped to a revised point or Appendix B.
- Candidate 6, “eternal life”, remains unmapped and requires source reassignment. Its new BLB query returned 64 occurrences in 30 KJV verses; the references and source-mapping caution are recorded in the candidate register and Batch 1 review.
- 23 mapped candidates have at least one BLB test case under the mapped revised point: five exact phrase/query matches and 18 non-exact phrase/query matches.
- 13 additional candidates have only a cited-reference overlap with a test under a different revised point. These are cross-point coverage indicators, not same-point query validation.
- 99 mapped candidates have neither a same-point test nor a cross-point cited-reference overlap in the 86-case evidence.
- These coverage groups account for the 135 mapped candidates: 23 same-point, 13 cross-point-only, and 99 with neither. Candidate 6 is the one unmapped row.

## Exact phrase/query matches in the prior 86-case evidence

1. “pray with the spirit” — 1 Corinthians 14:15 among the returned references; other returned references are not automatically relevant.
2. “holy temple in the Lord” — Ephesians 2:21; distinguish the temple statement in verse 21 from the habitation-through-the-Spirit statement in verse 22.
3. “strong in the Lord” — Ephesians 6:10 among numerous results; broad query results need context review.
4. “holy and unblameable” — Colossians 1:22.
5. “life and immortality” — 2 Timothy 1:10; Romans 2:7 is a distinct context.

All five exact cases were included in the prior evidence and excluded from the later 131-query run to avoid redundant testing.

## Cross-check findings already identified

- Point 10: Romans 6:3 says believers are baptized into Jesus Christ and His death; Galatians 2:20 separately says Paul is crucified with Christ. Neither passage explicitly identifies the Holy Spirit as the baptizing agent.
- Point 25: Romans 8:10, 2 Corinthians 3:6, and Galatians 6:8 make distinct statements and should not be collapsed into one formula.
- Point 43: queries for Romans 13:3–4 and 13:5–6 returned only part of the intended ranges; separate clause checks are needed.
- Point 51: the 2 Thessalonians 2:17 search returned the target among other results; this is not a complete-range or exclusive match.
- Point 136 / Appendix B: Hebrews 4:12 is a distinct Word illustration, not a numbered main point.
- Point 250: its 20 retained Word illustrations remain separate illustrations, not automatic additions to the final 126. The Psalm 19:1–6 query returned Psalm 19:4, which does not establish the proposed “sun for seed sown” claim.
- Candidate 120: the new phrase “stirring up the gift” returned zero, while the earlier 86-case query “stir up the gift” returned 2 Timothy 1:6; use the exact KJV wording.
- Candidate 128: “the last days” is broad; the earlier “perilous times shall come” query targets 2 Timothy 3:1.
- Candidate 6 remains unmapped; do not infer its source point from its phrase alone.

## Review documents and registers

- Candidate search review index: `holy-spirit-136-blb-results-review-index.md`.
- First-pass candidate result/context reviews: batches 1–6, covering candidates 1–136.
- Selected immediate KJV context windows for candidates 1–20 (except candidate 6, separately complete): `holy-spirit-136-passage-context-windows-batch-1-continuation.md`.
- Selected immediate KJV context windows for candidates 21–41: `holy-spirit-136-passage-context-windows-batch-2.md`.
- Selected immediate KJV context windows for candidates 42–64: `holy-spirit-136-passage-context-windows-batch-3.md`.
- Selected immediate KJV context windows for candidates 65–88: `holy-spirit-136-passage-context-windows-batch-4.md`.
- Selected immediate KJV context windows for candidates 89–113: `holy-spirit-136-passage-context-windows-batch-5.md`.
- Selected immediate KJV context windows for candidates 114–136: `holy-spirit-136-passage-context-windows-batch-6.md`.
- Source-specific context resolutions for candidates 56, 60, 62, 130, and 132: `holy-spirit-136-passage-context-windows-source-resolution.md`.
- Candidate 6 complete returned-reference context windows: `holy-spirit-136-passage-context-review-batch-1.md`.
- Context mapping: `holy-spirit-136-context-mapping.csv`.
- Candidate search register: `holy-spirit-136-candidate-register.csv`.
- Metrics: `holy-spirit-136-summary.csv`.
- Prior-86 coverage correction: `holy-spirit-18-same-point-candidate-review.md`.

## Remaining reconciliation gates

1. **Complete:** reconcile all seven quoted pagination diagnostics and all seven original unquoted multi-page searches. The original searches now have 21/21 pages and 854/854 candidate-reference entries reconciled to BLB totals (797 distinct references across the union).
2. **Complete for the seven paginated candidates:** the candidate register now records each original query's returned verse total, page-by-page reference counts, capture run, URL, and `ALL_ORIGINAL_RESULT_PAGES_RECONCILED` status. The artifact retains the full reference list. Remaining 129 candidate rows still require any additional evidence updates supported by their own capture records.
3. **Partially reconciled:** context-based mappings are compared with the prior 86-case evidence. The 23 same-point and 13 cross-point-only candidate IDs, their queries and returned references are now listed in `holy-spirit-18-same-point-candidate-review.md`. This is coverage bookkeeping, not passage validation. Candidate 6 remains unresolved; review every candidate's mapped source statement and relevant prior/new tests before closing this gate.
4. **Partially complete:** candidate 6 has preceding/result/following KJV context windows for all 30 returned verses. Selected point-relevant references for candidates 1–5 and 7–136 now have immediate three-verse windows in context-windows batches 1-continuation and 2–6; candidate 6 has a complete all-returned-reference window check in the original Batch 1 context review. Candidate 56, 60, and 62 were subsequently resolved from their source-context wording in `holy-spirit-136-passage-context-windows-source-resolution.md`; candidates 130 and 132 were similarly resolved from their source statements. These are not exhaustive reviews of every returned hit; the remaining work is to review broad-query extras and resolve source-mapping uncertainties.
5. Record retain, revise, separate, or omit recommendations with reasons. Keep doctrinal approval and final-126 membership undecided until this review is complete.

## Current status

- First-pass review notes exist for all 136 candidate rows.
- All 136 phrases have a BLB search attempt across the combined evidence.
- The seven original paginated candidate rows (13, 16, 19, 24, 39, 43, 62) are now updated in `holy-spirit-136-candidate-register.csv` with exact BLB verse totals, per-page reference counts, test run `50981385120`, query URLs, and full-pagination capture status. The complete individual reference lists remain in artifact `17515241683`.
- Pagination diagnostics are complete: six quoted searches are single-page reconciliations (11, 9, 11, 11, 8, and 23 unique references, each matching BLB's reported verse total); diagnostic candidate 24 (`"lord jesus christ"`) has both pages captured and reconciled (50 + 31 = 81 unique references, matching BLB's reported 81 verses).
- The seven quoted-query diagnostics include one two-page result; separately, all seven original unquoted searches are now fully captured, with six multi-page searches. Each full non-final page in those original result sets contained 50 references. This is a verified observation across these seven searches, not a universal page-size rule.
- Immediate-context review of every returned reference across all 136 candidate searches is not complete. Fourteen candidates (4, 6, 13, 16, 19, 24, 39, 43, 56, 62, 70, 114, 130, 132) now have exhaustive preceding/result/following windows for all 1,099 returned-reference entries. Other candidate documents contain selected point-relevant windows only. All seven original multi-page searches now also have exhaustive context windows for every returned reference. Candidate 6 remains source-mapping unresolved.
- Manual doctrinal approvals: 0.
- Final-126 membership decisions: 0.
- Production changes found: No; this remains diagnostic and editorial research only.


## Exhaustive all-result immediate-context progress

Six further broad, single-page BLB result sets have now been windowed for every returned reference: candidate 4 (43), 56 (29), 70 (40), 114 (37), 130 (23), and 132 (43). Each entry includes the preceding, target, and following KJV verses from the repository's original-case corpus. Combined with candidate 6 (30), this is **7 candidates / 245 returned-reference entries** with exhaustive immediate-context windows.

The seven fully paginated broad searches (candidates 13, 16, 19, 24, 39, 43, 62) remain pagination-complete but are not included in the exhaustive context-window count. Their 854 candidate-reference entries still require a separate context-review decision. None of these windows is a doctrinal approval or final-126 decision.


### Additional paginated all-result context windows

Candidates 13 (72 refs), 19 (57 refs), and 43 (68 refs) now have preceding/result/following KJV windows for every reference in their fully captured original result sets. The cumulative exhaustive context-window coverage is now **10 candidates / 442 returned-reference entries**. The remaining original paginated result sets awaiting exhaustive context windows are candidates 16 (136 refs), 24 (105 refs), 39 (116 refs), and 62 (300 refs). Their pagination remains complete; their context-window status is separate.


### Candidate 24 and 39 exhaustive context completed

Candidate 24 (105 references) and candidate 39 (116 references) now have preceding/result/following KJV windows for every captured result. Cumulative exhaustive coverage is **12 candidates / 663 returned-reference entries**. Of the original seven paginated searches, only candidate 16 (136 references) and candidate 62 (300 references) remain without exhaustive all-result context windows.


### All seven original paginated searches now have exhaustive context windows

Candidate 16 has all 136 returned references windowed. Candidate 62 has all 300 returned references windowed across six page-aligned documents. Together with the earlier completed candidates, all seven original multi-page searches (13, 16, 19, 24, 39, 43, 62) are now both pagination-complete and exhaustive immediate-context-window complete.

The cumulative all-result context record covers **14 candidates / 1,099 returned-reference entries**. Candidate 6 remains source-mapping unresolved. No doctrinal approvals or final-126 decisions have been made.


### Boundary-aware context-window correction

The all-result context documents were regenerated to include adjacent verses across chapter boundaries within the same book. The earlier generator had omitted those neighbors at chapter starts/ends; this was corrected before treating the windows as complete. Candidate 6's separate 30-reference document already included cross-chapter neighbors. The set remains 14 candidates / 1,099 target references; counts and result identities did not change.


## Broad-query target-reference and quote comparison

The report `holy-spirit-136-broad-query-target-reference-reconciliation.md` now checks source-specific target retrieval across the 14 exhaustive context candidates: 10 mapped target references appear in their original broad result set, three mapped targets are absent (candidates 19, 56, 62), and candidate 6 remains unmapped. This is retrieval evidence, not doctrinal approval.

The seven quoted exact-phrase diagnostics reduce the original unquoted result totals by 22.9%–93.4%. The reduction helps limit AND-term noise but does not guarantee a source-specific match; quoted and unquoted captures remain separate.


## Quoted exact-phrase diagnostics now cover all 14 broad candidates

The seven previously tested quoted variants for the original paginated candidates are now complemented by seven new single-page quoted captures (candidates 4, 6, 56, 70, 114, 130, 132). Focused run 50992698843 passed, and artifact 17520285173 records all seven. The new captures reconciled 95 returned-reference entries across seven searches.

Combined with the prior seven quoted variants, quoted diagnostics now cover all 14 broad candidates. Nine mapped target passages are present, four mapped target passages are absent (19, 56, 62, 114), and candidate 6 remains unmapped. This is search-precision evidence, not doctrinal approval.
