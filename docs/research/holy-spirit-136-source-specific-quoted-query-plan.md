# Source-specific KJV clause query plan — four quoted-query misses

**Status:** proposed diagnostic queries only. These searches have not yet been run or verified against live BLB results. They do not replace the original unquoted or quoted candidate captures.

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
