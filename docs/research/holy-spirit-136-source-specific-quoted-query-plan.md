# Source-specific KJV clause query plan — four quoted-query misses

**Status:** executed and fully reconciled against live BLB KJV Criteria Search results in run [50994998830](https://github.com/arunamalrajmca/blb-suite/actions/runs/50994998830), artifact [17521210001](https://github.com/arunamalrajmca/blb-suite/actions/runs/50994998830/artifacts/17521210001). All six target matches are confirmed; each query returned exactly one verse and one occurrence. They do not replace the original unquoted or quoted candidate captures.

## Why this follow-up is needed

The 14 broad candidate queries now have separate original and quoted result sets. Four mapped target passages are absent from their quoted candidate-phrase results:

- Candidate 19: Romans 8:28 is absent from quoted “by Jesus Christ”.
- Candidate 56: Ephesians 2:19 is absent from quoted “all the saints”.
- Candidate 62: Ephesians 3:16–17 is absent from quoted “will of God”.
- Candidate 114: 2 Thessalonians 2:16 is absent from quoted “father and Christ”.

The misses are understandable because these candidate labels are broad or paraphrased and do not reproduce the distinctive contiguous wording of the source passage. The next diagnostic should test the source's actual KJV clauses, not try more variants of the generic labels.

## Proposed exact-clause searches

| Candidate | Target passage | Quoted KJV query | Reason |
|---:|---|---|---|
| 19 | Romans 8:28 | `"work together for good"` | Distinctive clause in the target verse. |
| 19 | Romans 8:28 | `"called according to his purpose"` | Separate clause in the same target verse; preserve as a separate query. |
| 56 | Ephesians 2:19 | `"fellowcitizens with the saints"` | Uses the actual KJV wording; avoids the unsupported expansion “all the saints”. |
| 62 | Ephesians 3:16 | `"strengthened with might by his Spirit"` | Targets the Spirit-strengthening clause, separately from verse 17. |
| 62 | Ephesians 3:17 | `"Christ may dwell in your hearts by faith"` | Targets the distinct Christ-dwelling clause. |
| 114 | 2 Thessalonians 2:16 | `"everlasting consolation"` | Distinctive wording in the intended verse; avoids joining “Father” and “Christ” as though they formed a contiguous phrase. |

## Verified live results

All six independent quoted searches ran successfully. Each reported `occurs 1 time in 1 verse`, returned exactly one reference on one page, captured one unique reference, had zero duplicates, and reconciled exactly with BLB's reported verse total. All six intended target references were present:

| Candidate | Quoted query | BLB summary | Captured reference | Target | Result |
|---:|---|---|---|---|---|
| 19 | `"work together for good"` | 1 occurrence / 1 verse / 1 page | Romans 8:28 | Romans 8:28 | PASS |
| 19 | `"called according to his purpose"` | 1 occurrence / 1 verse / 1 page | Romans 8:28 | Romans 8:28 | PASS |
| 56 | `"fellowcitizens with the saints"` | 1 occurrence / 1 verse / 1 page | Ephesians 2:19 | Ephesians 2:19 | PASS |
| 62 | `"strengthened with might by his Spirit"` | 1 occurrence / 1 verse / 1 page | Ephesians 3:16 | Ephesians 3:16 | PASS |
| 62 | `"Christ may dwell in your hearts by faith"` | 1 occurrence / 1 verse / 1 page | Ephesians 3:17 | Ephesians 3:17 | PASS |
| 114 | `"everlasting consolation"` | 1 occurrence / 1 verse / 1 page | 2 Thessalonians 2:16 | 2 Thessalonians 2:16 | PASS |

Aggregate reconciliation: **6/6 searches; 6/6 intended targets found; 6/6 reported verses captured; 6/6 unique references; 0 duplicates; 6/6 one-page captures; 0 count mismatches.** The artifact's `holy-spirit-136-source-specific-quoted-searches.jsonl` contains all six complete per-query records.

The first CI attempt did not select these tests and produced an empty JSONL file. The test-title prefix was then added to the focused workflow selector; the successful run above confirms all six source-specific test titles executed and passed. Playwright reported 27 expected, 7 skipped, 0 unexpected, 0 flaky. The seven skips were older pagination diagnostic cases, not these six source-specific searches.

## Capture requirements

1. Run each quoted phrase as an independent BLB KJV Criteria Search.
2. Capture the occurrence summary and every returned KJV reference.
3. Reconcile the unique captured-reference count with BLB's reported verse total.
4. Record whether the intended target verse appears.
5. Preserve zero-result, navigation-error, and count-mismatch outcomes separately.
6. Do not combine the two Romans 8:28 clauses or the two Ephesians 3 clauses into one result set.
7. Keep these source-specific searches separate from the original broad and quoted candidate-phrase datasets.

## Interpretation boundary

A returned target reference establishes retrieval only. It does not establish that the full candidate statement is accurate, that all clauses have the same grammatical subject or agency, or that a candidate should be retained in the final 126. The source statement and full KJV context still require review.

Candidate 6 (“eternal life”) is deliberately excluded: its original source mapping remains unresolved, and no source-specific target passage should be guessed from the phrase alone.

**No doctrinal approvals, final-126 decisions, or production changes are made by this plan.**


## Pagination policy clarification

- **Zero verses:** record the confirmed zero-result outcome; pagination is not required.
- **Exactly one verse:** capture and reconcile the single reference on the first result page; pagination is not required, even if page-navigation controls are present.
- **More than one verse:** capture every reported result page and reconcile the complete unique-reference set against BLB's reported verse total.
- **Unresolved result total or incomplete capture:** do not infer completion or report a successful reconciliation.

The source-specific diagnostic now records `paginationRequired` and `paginationStatus` explicitly. It enters the continuation-control loop only when BLB reports more than one verse. The six verified source-specific searches are all single-verse cases and therefore require only their first-page reference capture. The updated implementation still requires a focused CI rerun before this code change is considered verified.


## Multi-page pagination control — verified against the historical 72-verse result

- Added an independent live BLB control using the exact original unquoted query `sons of god`. This is deliberately unquoted because the historical 72-verse baseline belongs to that exact query; the quoted phrase is a different search and is not used as a substitute.
- Focused References & Double-click run [50999706180](https://github.com/arunamalrajmca/blb-suite/actions/runs/50999706180) completed the focused behavior job successfully. Playwright reported **7 expected, 0 skipped, 0 unexpected, 0 flaky**: the six quoted single-verse source-specific searches and this unquoted multi-page control.
- Artifact [17522491116](https://github.com/arunamalrajmca/blb-suite/actions/runs/50999706180/artifacts/17522491116), file `test-results/holy-spirit-136-source-specific-quoted-searches.jsonl`, contains the complete live result record for the control.
- BLB reported **356 occurrences in 72 verses across 2 pages**. The updated pagination branch was entered (`paginationRequired: true`, `paginationStatus: REQUIRED_MULTI_VERSE`).
- Page 1 captured **50 references** (Gen 6:2 through Neh 13:25). Page 2 captured **22 references** (Job 1:5 through Gal 4:6; reported page range `Job 1:5–Gal 4:6`). Combined: **72 captured references, 72 unique, zero duplicates**, exactly matching BLB's reported 72 verses.
- The intended target Genesis 6:2 was present. The result status is `ALL_PAGES_RECONCILED`; there was no capture error or count mismatch.
- This reproduces and verifies the historical 72-verse / 2-page result with the current conditional pagination code. The six single-verse searches also passed and correctly report `NOT_REQUIRED_SINGLE_VERSE`, without entering pagination.
- An earlier test draft mistakenly quoted the control phrase and was cancelled; it is excluded from this evidence. The final test uses the exact unquoted historical query, and the focused CI selector explicitly includes both the six quoted cases and the unquoted control.
- No production extension behavior changed. This is live BLB diagnostic evidence only; it does not establish doctrinal relevance, approve candidate wording, or make final-126 decisions. PR #1494 remains draft and unmerged.
