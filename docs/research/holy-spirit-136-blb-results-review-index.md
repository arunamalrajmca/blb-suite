# Holy Spirit 136-candidate BLB result review — index and status

## Search evidence

- New individual candidate run: [GitHub Actions run 50821373565](https://github.com/arunamalrajmca/blb-suite/actions/runs/50821373565)
- Artifact ID: `17448983937`; artifact name: `blb-suite-holy-spirit-supplementary-criteria-diagnostics`.
- The run completed all 131 non-exact candidate queries: 101 returned KJV result text, 30 returned zero results, and there were no navigation or test errors.
- The captured page text yielded 813 visible KJV reference labels and 1,317 total reported verse matches in the 131-query run. The seven original multi-page candidate searches were subsequently fully captured in run [50981385120](https://github.com/arunamalrajmca/blb-suite/actions/runs/50981385120): 21/21 pages, 854 candidate-reference entries (797 distinct reference labels across the union), each candidate total matching BLB's reported verse count, with zero within-candidate duplicates. See [pagination capture record](holy-spirit-136-pagination-capture.md) and artifact [17515241683](https://github.com/arunamalrajmca/blb-suite/actions/runs/50981385120/artifacts/17515241683).
- The structured passage-link arrays remained empty. The actual search-result page text nevertheless contains references and verse text.
- Five exact-phrase candidates were excluded from this new run because their exact queries were already in the prior 86-case evidence. Together, the prior exact queries and the new 131 queries provide a BLB search attempt for all 136 candidate phrases. This is search coverage, not doctrinal approval.

## Candidate-by-candidate first-pass reviews

- [Batch 1 — candidates 1–20](holy-spirit-136-blb-results-review-batch-1.md)
- [Batch 2 — candidates 21–41](holy-spirit-136-blb-results-review-batch-2.md)
- [Batch 3 — candidates 42–64](holy-spirit-136-blb-results-review-batch-3.md)
- [Batch 4 — candidates 65–88](holy-spirit-136-blb-results-review-batch-4.md)
- [Batch 5 — candidates 89–113](holy-spirit-136-blb-results-review-batch-5.md)
- [Batch 6 — candidates 114–136](holy-spirit-136-blb-results-review-batch-6.md)

These reviews identify direct matches, unrelated lexical matches, broad multi-verse searches, zero-result paraphrases, and mapping/query concerns. They are first-pass relevance notes, not a completed review of every returned passage's immediate context.

## Register updates

- `holy-spirit-136-context-mapping.csv` now records the per-candidate status for the new run, prior-86 evidence coverage for the five exact-phrase candidates, the run ID, review batch, and pending context/doctrinal review status.
- `holy-spirit-136-candidate-register.csv` now points each candidate to the corresponding review batch or prior-86 evidence and records the search status.
- `holy-spirit-136-summary.csv` records the completed run metrics and explicitly keeps immediate-context review, doctrinal approval, and final-126 decisions pending.
- Candidate 6 (“eternal life”) remains unmapped and requires source reassignment.
- No final-126 membership decisions have been made. No production implementation has begun. PR #1494 remains draft and unmerged.

## Immediate KJV context-window work

- Selected point-relevant citations for candidates 1–5 and 7–20 now have preceding/result/following KJV windows in `holy-spirit-136-passage-context-windows-batch-1-continuation.md`. Candidate 6 remains separately documented with all 30 returned references context-window checked.
- Source-specific windows for candidates 56, 60, 62, 130, and 132 are recorded in `holy-spirit-136-passage-context-windows-source-resolution.md`; the review recovered source-relevant passages without treating broad lexical results as validation. Candidate 6 remains the only unresolved source mapping.

- Candidate 6 (“eternal life”) has preceding/result/following KJV windows for all 30 returned verses in `holy-spirit-136-passage-context-review-batch-1.md`. This is a complete returned-reference window check for that candidate, but it does not resolve its source mapping.
- Selected point-relevant citations for candidates 21–41 now have preceding/result/following KJV windows in `holy-spirit-136-passage-context-windows-batch-2.md`. This is a targeted context pass, not an exhaustive review of every lexical hit returned by each broad BLB search.
- Selected point-relevant citations for candidates 42–64 now have preceding/result/following KJV windows in `holy-spirit-136-passage-context-windows-batch-3.md`. Candidates 56 (“all the saints”), 60 (access/boldness paraphrase), 62 (“will of God”), 130 (“good works”), and 132 (“grace of God”) now have source-specific windows recovered from the source-context wording; their broad search results remain non-specific.
- Selected point-relevant citations for candidates 65–88 now have preceding/result/following KJV windows in `holy-spirit-136-passage-context-windows-batch-4.md`. This batch records the agency mismatch in candidate 68, the separate contexts for candidate 73 and 83, the phrase/source mismatch in candidate 81, and the syntax distinction in candidate 88.
- Selected point-relevant citations for candidates 89–113 now have preceding/result/following KJV windows in `holy-spirit-136-passage-context-windows-batch-5.md`. The batch keeps distinct passages and clauses separate, including candidates 90, 91, 103–106, and 108; candidate 101's three-source composite; and the different contexts for candidate 105's 2 Timothy and Romans references.
- Selected point-relevant citations for candidates 114–136 now have preceding/result/following KJV windows in `holy-spirit-136-passage-context-windows-batch-6.md`. Candidates 130 (“good works”) and 132 (“grace of God”) remain without guessed context windows because their broad searches do not isolate a source-specific passage.
- The new windows preserve distinctions between direct textual support, related passages, separate clauses, and unrelated lexical matches. In particular, the two resurrection passages for candidate 29, the two joy-and-peace passages for candidate 27, and the two inward-man passages for candidate 40 remain separate rather than being combined into one proposition.
- Candidate 32 remains tied to the prior-86 evidence and is not counted as a new query in this batch.

## Remaining work

1. Continue exhaustive immediate-context review for the remaining broad result sets, especially the seven fully paginated searches; pagination completion is not the same as context completion. Candidate 6 remains source-mapping unresolved.
2. Keep all-result context windows distinct from selected-citation windows. Seven candidates (6, 4, 56, 70, 114, 130, 132) now have every returned reference checked with a preceding/result/following KJV window.
3. Reconcile candidate-level query results against the prior 24 + 62 case evidence, including shared references and cases where a search result appears under a different revised point. Pagination for the seven multi-page searches is complete.
4. Resolve candidate 6's source attribution.
5. Only after those steps, revisit final-126 membership. Production implementation remains out of scope until then.


## Exhaustive context windows for broad, single-page result sets

The following six additional candidates now have preceding/result/following KJV windows for **every** reference returned by the original unquoted BLB search. This is separate from the selected-point context windows above and from doctrinal assessment:

- Candidate 4, “love of God”: 43/43 references — [all-result context windows](holy-spirit-136-candidate-4-love-of-god-all-results-context.md).
- Candidate 56, “all the saints”: 29/29 references — [all-result context windows](holy-spirit-136-candidate-56-all-the-saints-all-results-context.md).
- Candidate 70, “the old man”: 40/40 references — [all-result context windows](holy-spirit-136-candidate-70-the-old-man-all-results-context.md).
- Candidate 114, “father and Christ”: 37/37 references — [all-result context windows](holy-spirit-136-candidate-114-father-and-christ-all-results-context.md).
- Candidate 130, “good works”: 23/23 references — [all-result context windows](holy-spirit-136-candidate-130-good-works-all-results-context.md).
- Candidate 132, “grace of God”: 43/43 references — [all-result context windows](holy-spirit-136-candidate-132-grace-of-god-all-results-context.md).

Together with candidate 6's 30/30 complete reference windows, **7 candidates and 245 returned-reference entries** now have exhaustive immediate-context windows. The 50+ reference multi-page result sets (candidates 13, 16, 19, 24, 39, 43, and 62) are not included in this count; their pagination is complete, but exhaustive three-verse context windows for every hit remain separate work.


### Additional exhaustive context windows for paginated searches

Three of the original multi-page broad searches now also have preceding/result/following KJV windows for every reference across all captured pages:

- Candidate 13, “sons of God”: 72/72 references — [all-result context windows](holy-spirit-136-candidate-13-sons-of-god-all-results-context.md).
- Candidate 19, “by Jesus Christ”: 57/57 references — [all-result context windows](holy-spirit-136-candidate-19-by-jesus-christ-all-results-context.md).
- Candidate 43, “fear of God”: 68/68 references — [all-result context windows](holy-spirit-136-candidate-43-fear-of-god-all-results-context.md).

This raises the exhaustive immediate-context total to **10 candidates / 442 returned-reference entries**. The remaining original paginated searches are candidates 16, 24, 39, and 62.


### Two more fully paginated searches now context-windowed

- Candidate 24, “lord Jesus Christ”: 105/105 references — [all-result context windows](holy-spirit-136-candidate-24-lord-jesus-christ-all-results-context.md).
- Candidate 39, “day by day”: 116/116 references — [all-result context windows](holy-spirit-136-candidate-39-day-by-day-all-results-context.md).

The cumulative exhaustive context-window record now covers **12 candidates / 663 returned-reference entries**. Only candidates 16 (136 refs) and 62 (300 refs) remain from the seven original multi-page searches.


### Final two paginated searches now context-windowed

- Candidate 16, “children of God”: 136/136 references — [all-result context windows](holy-spirit-136-candidate-16-children-of-god-all-results-context.md).
- Candidate 62, “will of God”: 300/300 references, split into six page-aligned documents:
  - [Page 1](holy-spirit-136-candidate-62-will-of-god-all-results-context-page-1.md)
  - [Page 2](holy-spirit-136-candidate-62-will-of-god-all-results-context-page-2.md)
  - [Page 3](holy-spirit-136-candidate-62-will-of-god-all-results-context-page-3.md)
  - [Page 4](holy-spirit-136-candidate-62-will-of-god-all-results-context-page-4.md)
  - [Page 5](holy-spirit-136-candidate-62-will-of-god-all-results-context-page-5.md)
  - [Page 6](holy-spirit-136-candidate-62-will-of-god-all-results-context-page-6.md)

All seven original multi-page searches now have exhaustive preceding/result/following KJV context windows for every returned reference. Across all 14 exhaustively checked candidates, the record now covers **1,099 returned-reference entries**. This is still a context aid, not doctrinal approval.


## Context-window boundary correction

A quality pass corrected the generated all-result windows so the preceding verse at a chapter's first verse and the following verse at a chapter's last verse are included from the adjacent chapter of the same book. The target references and all 1,099-reference totals are unchanged. Candidate 6's earlier 30 windows already contained cross-chapter neighbors. The 18 all-result context documents (12 single-file candidate documents plus six page-aligned candidate-62 documents) were regenerated from the verified repository KJV corpus with boundary-aware adjacency.


## Broad-query target-reference reconciliation

Added [the target-reference reconciliation](holy-spirit-136-broad-query-target-reference-reconciliation.md) for the 14 exhaustive broad-result candidates. Ten mapped queries include their source-specific target passage; three mapped queries do not (candidates 19, 56, 62); candidate 6 remains unmapped. This checks retrieval only, not doctrinal support.

The same report compares the seven previously tested quoted queries with the original unquoted totals. Quotation reduced the result count in all seven cases, from 22.9% to 93.4%, but did not always identify the source-specific passage. Keep both evidence sets separate.


## Quoted exact-phrase results for all 14 broad candidates

The original seven paginated candidates already had separate quoted-query captures. A new focused run now covers the other seven broad single-page candidates; all seven quoted searches captured and reconciled every returned reference. See [quoted single-page results CSV](holy-spirit-136-quoted-single-page-results.csv), [broad-query target reconciliation](holy-spirit-136-broad-query-target-reference-reconciliation.md), run [50992698843](https://github.com/arunamalrajmca/blb-suite/actions/runs/50992698843), artifact [17520285173](https://github.com/arunamalrajmca/blb-suite/actions/runs/50992698843/artifacts/17520285173).

Across the 14 quoted variants, nine mapped target passages are returned, four are absent (candidates 19, 56, 62, 114), and candidate 6 remains unmapped. Quotation reduces result totals but is not a guarantee of source-specific retrieval.


## Source-specific quoted KJV clause follow-up

The quoted candidate-phrase comparison found four mapped target misses (candidates 19, 56, 62, and 114). A separate, not-yet-run plan now lists six exact KJV clause queries tied directly to Romans 8:28, Ephesians 2:19, Ephesians 3:16–17, and 2 Thessalonians 2:16: [source-specific quoted query plan](holy-spirit-136-source-specific-quoted-query-plan.md). These must remain separate searches and separate evidence from the original candidate phrases. Candidate 6 is excluded because its source mapping remains unresolved. No results or doctrinal conclusions are claimed until the live BLB searches are captured and reconciled.


## Six source-specific quoted KJV clause searches — complete

- Six separate live BLB KJV Criteria searches were executed in References & Double-click run [50994998830](https://github.com/arunamalrajmca/blb-suite/actions/runs/50994998830); artifact [17521210001](https://github.com/arunamalrajmca/blb-suite/actions/runs/50994998830/artifacts/17521210001), file `test-results/holy-spirit-136-source-specific-quoted-searches.jsonl`.
- All six intended targets were returned: both Romans 8:28 clauses, Ephesians 2:19, Ephesians 3:16, Ephesians 3:17, and 2 Thessalonians 2:16.
- Each search reported one occurrence in one verse on one page; each captured exactly one unique reference, zero duplicates, and an exact match to BLB's reported verse total. Aggregate: 6/6 target matches, 6/6 reconciled captures, zero mismatches.
- The initial run did not select the new tests; the focused workflow selector was corrected to include their title prefix. The successful run confirms all six source-specific test titles executed. Playwright summary: 27 expected, 7 skipped, 0 unexpected, 0 flaky; the seven skips were older pagination diagnostic tests.
- This resolves the source-specific retrieval misses for these six clauses. It does not approve candidate wording or final-126 membership. Candidate 6 remains unmapped. No production behavior changes; PR #1494 remains draft and unmerged.


## Source-specific clause context review — candidates 19, 56, 62, and 114

The six independently verified quoted KJV clauses have now been reviewed against their immediate passage context and the revised 250-point source statements: [source-specific clause context review](holy-spirit-136-source-specific-clause-context-review.md).

Key distinctions preserved:
- Candidate 19: Romans 8:28 supports God's working and calling according to His purpose, not the legacy Father–Christ–Spirit sequence.
- Candidate 56: Ephesians 2:19 supports fellowcitizenship; the Spirit-habitation statement is separately in Ephesians 2:22.
- Candidate 62: Ephesians 3:16 explicitly names Spirit-strengthening; verse 17 separately states Christ dwelling by faith. “By the will of God” is not stated in these verses.
- Candidate 114: 2 Thessalonians 2:16–17 names Christ and the Father in the comfort context; the passage does not explicitly attribute this work to the Spirit.

These are contextual/source-wording findings, not doctrinal approvals or final-126 decisions. Candidate 6 remains unmapped. No production behavior changed.


## Candidate 6 original-source recovery status

A targeted Library search and review of the surviving reconciliation workbook and 250-point destination audit did not recover the original complete point statement or citation. The candidate register preserves only a truncated clause ending in an incomplete `8:` citation. The workbook's Batch 1 review already marks it REMOVE / REASSIGN from revised point 14. See [candidate 6 original-source recovery status](holy-spirit-136-candidate-6-original-source-recovery.md). Keep it UNMAPPED — REASSIGN and final-126 membership UNDECIDED until the original source is recovered; do not infer a citation from lexical overlap. No production changes.


### Candidate 6 — expanded recovery audit

The recovery report now records an inventory of all 19 accessible Library files, inspection of all three reconciliation workbook copies, and inspection of the diagnostic ZIP. None contains the original complete point statement or citation. The earliest workbook's Batch 1 review explicitly says REMOVE / REASSIGN from revised point 14; later generic `retained` status fields do not supersede that explicit source-mismatch decision. See [expanded candidate 6 source recovery](holy-spirit-136-candidate-6-original-source-recovery.md). External recovery of the original source remains the only unresolved dependency.


Final recovery pass also searched the prior conversation for the user's original 2026-12-20 selected point 14 and searched the public web using the distinctive fragment. The prior record confirms that original point 14 contained “eternal life” but does not preserve its complete wording or citation; public results cannot be reliably tied to that source. Candidate 6 therefore remains unresolved, not reassigned. See the final recovery-pass section in the candidate 6 report.


## KJV search-clause wording gate

A strict KJV wording requirement is now documented in [KJV search-clause wording gate](kjv-search-clause-wording-gate.md). Every clause/fragment submitted to BLB must be a contiguous wording match from the project's canonical KJV text; paraphrases and editorial substitutions are rejected before search. The rule is now enforced in the diagnostic harness with a pre-navigation exact-span check against `extension/kjv-corpus-verses.js`; focused CI verification is pending. The corpus audit blocked 37 non-KJV candidate queries (IDs 11, 12, 14, 18, 20, 21, 23, 29, 36, 42, 44, 50, 51, 55, 60, 61, 65, 66, 68, 71, 75, 84, 86, 87, 88, 94, 96, 97, 98, 99, 101, 102, 106, 112, 120, 122, 134) from future BLB searches; the first focused CI run exposed candidate 12 as an omitted expected rejection. Candidate 6's preserved “agent who raised Christ from the dead…” fragment is not an approved KJV query; its incomplete `8:` citation remains unresolved. Do not infer a reference or silently repair the wording.


The first wording-gate CI run found and corrected the omission of candidate 12 (`the father's will`) from the blocked-query expectation. The corrected audit is 37 blocked and 94 eligible rechecks. The same run timed out during source-specific BLB frame polling; each frame body read is now bounded to one second, and focused CI verification remains pending.
