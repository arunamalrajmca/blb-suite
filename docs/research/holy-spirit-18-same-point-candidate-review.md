# Correction: legacy candidate labels require context mapping

**Status: This document supersedes the earlier numeric same-point reconciliation. Do not use the previously reported 18 same-point, 8 cross-point, 105 residual, or 113 residual counts.**

## Why the numeric comparison was invalid

The `source_point` column in the 136-candidate CSV contains legacy source labels/context anchors. It is not a dependable index into the revised 250-point source. Comparing it directly with the `point` column in the 86-case test evidence produces false same-point matches.

A confirmed example is legacy label 8. Its candidate context contains several separate statements:

- `love of god` maps to revised point 8 (Romans 5:5).
- `joy in god` maps to revised point 9 (Romans 5:11).
- `into jesus christ` maps to revised point 10 (Romans 6:3).

The previous numeric comparison treated all three as point 8. That was wrong.

The existing Library workbook `holy-spirit-136-candidate-reconciliation.xlsx` contains context-based review records for the first 60 candidates in its Batch 1, Batch 2, and Batch 3 tabs. Those records explicitly map the three phrases above to revised points 8, 9, and 10, and also flag “eternal life” as not belonging to revised point 14. This prior review is the better mapping basis.

## Valid counts from the uploaded CSVs

- Experimental candidates: **136**.
- Original BLB run cases: **24**.
- Supplementary BLB run cases: **62**.
- Exact candidate/query phrase matches: **5**.
- Candidates without an exact tested-query phrase match: **131**.
- Structured passage links captured: **0**.
- Manual doctrinal approvals: **0**.
- Final-126 membership decisions: **0**.

The 131 figure means only “no exact phrase match.” It does not mean those candidates were untested, nor does it classify same-point or cross-point evidence.

## Correct next reconciliation method

1. Use the candidate phrase and its `source_context` to identify the actual statement or clause it belongs to.
2. Map that clause to the revised 250-point source, allowing one legacy context anchor to map to multiple revised points.
3. Reconcile the revised point's cited references with the 86 BLB cases, including cases tested under a different revised point number.
4. Record query coverage separately from KJV-context/doctrinal assessment.
5. Preserve the existing 60-candidate review records as prior work, then continue with candidates 61–136. Recheck any prior mapping where the revised source or context has changed.

## Acceptance boundary

- Numeric same-point reconciliation: **withdrawn**.
- Exact phrase comparison: **5 matches remains valid**.
- Context-based candidate-to-revised-point mapping: prior review tabs contain records for **56 unique candidates** (with overlap between batches); new context-mapping reports cover candidates **57–136**. Of the 136 candidates, **135** now have a revised-point or Appendix B mapping; candidate 6 (“eternal life”) remains flagged for reassignment because it does not belong to revised point 14.

## Coverage counts after context-based remapping

Using the revised-point mapping in `holy-spirit-136-context-mapping.csv` and the 86-case evidence:

- **23** candidate rows have at least one BLB test case under their mapped revised point.
- Of those, **5** are exact candidate/query phrase matches and **18** have different query wording.
- **15** candidate rows have a cited-reference overlap with a test under another point. Two of those also have same-point test cases, leaving **13 cross-point-only** candidates.
- **99** mapped candidates have neither a same-point test case nor a cross-point cited-reference overlap in the 86-case evidence.
- **1** candidate (“eternal life”) remains unmapped and requires reassignment or removal from this inventory.

These are coverage indicators, not approval decisions. A same-point test can return a different clause or an irrelevant verse; a cross-point reference overlap may be contextual rather than a direct query match. Each result still requires review of the captured KJV verse and its immediate context.
- Doctrinal approval: **0**.
- Final-126 membership decisions: **0**.
- Production changes found: **No**. This remains diagnostic research only.
- PR #1494 remains draft and unmerged.


## Candidate-level reconciliation against the prior 86 BLB cases

The following lists are derived from the context-mapped candidate register and `holy-spirit-86-blb-evidence.csv`. “Same-point” means a test case is labelled with the candidate's mapped revised point; it does not mean the returned reference validates the candidate wording. Cross-point rows record a cited-reference overlap with a test under another revised point.

### Same-point test coverage (23 candidates)

| Candidate | Phrase | Revised point | Prior test queries | Captured references |
|---:|---|---:|---|---|
| 5 | into jesus christ | 10 | baptized into Jesus Christ \| I am crucified with Christ | Rom 6:3 \| Gal 2:20 |
| 8 | our old man | 16 | old man is crucified \| I am crucified with Christ | Rom 6:6 \| Gal 2:20 |
| 22 | the higher powers | 43 | higher powers \| resisteth the ordinance of God \| minister of God to thee for good \| not only for wrath but also for conscience sake \| render therefore to all their dues \| be subject to principalities and powers | Rom 13:1 \| Rom 13:2 \| Rom 13:4 \| Rom 13:5 \| Rom 13:7 \| Tit 3:1 |
| 29 | the father will resurrect us | 62 | raised up the Lord | 1Co 6:14; 2Co 4:14; Jdg 2:16; Jdg 2:18; Jdg 3:9; Jdg 3:15; Ezr 1:5; Isa 45:13; Jer 25:32; Jer 29:15; Jer 51:11; Amo 2:11; Zec 2:13; Act 12:7; Rom 4:24 |
| 32 | pray with the spirit | 68 | pray with the spirit \| praying always with all prayer and supplication in the Spirit | 1Co 14:15; 1Sa 28:8; 2Ki 2:16; Rom 8:26 \| Eph 6:18 |
| 50 | spiritual blessings in heavenly places that we have | 110 | spiritual blessings \| sealed with that holy Spirit of promise | Eph 1:3 \| Eph 1:13 |
| 51 | through the holy spirit | 110 | spiritual blessings \| sealed with that holy Spirit of promise | Eph 1:3 \| Eph 1:13 |
| 56 | all the saints | 120 | holy temple in the Lord \| habitation of God through the Spirit | Eph 2:21; Psa 11:4; Jon 2:7; Hab 2:20 \| Eph 2:22 |
| 57 | holy temple in the lord | 120 | holy temple in the Lord \| habitation of God through the Spirit | Eph 2:21; Psa 11:4; Jon 2:7; Hab 2:20 \| Eph 2:22 |
| 63 | rooted and grounded | 128 | rooted and grounded in love \| rooted and built up in him | Eph 3:17 \| Col 2:7 |
| 67 | do exceeding abundantly above | 131 | exceeding abundantly above | Eph 3:20 |
| 69 | itself in love | 135 | edifying of itself in love \| unity of the Spirit in the bond of peace | Eph 4:16 \| Eph 4:3 |
| 70 | the old man | 136 | put off the old man \| renewed in the spirit of your mind \| put off all these \| put on the new man | Col 3:9; Eph 4:22 \| Eph 4:23 \| Col 3:8 \| Eph 4:24; Col 3:10 |
| 71 | us put off the old man | 136 | put off the old man \| renewed in the spirit of your mind \| put off all these \| put on the new man | Col 3:9; Eph 4:22 \| Eph 4:23 \| Col 3:8 \| Eph 4:24; Col 3:10 |
| 74 | strong in the lord | 143 | strong in the Lord \| through Christ which strengtheneth me | Eph 6:10; Exo 10:19; Exo 13:9; Num 28:7; Deu 31:7; 1Ki 19:11; 2Ch 16:9; Psa 24:8; Psa 31:21; Pro 14:26; Isa 8:11; Isa 27:1; Isa 31:1; Isa 31:9; Isa 60:22; Lam 2:2; Lam 2:5; Eze 3:14; Eze 22:14; Mic 4:7; Nah 1:7; Zec 8:9; Zec 8:22; Luk 1:15; Rev 18:8 \| (no refs captured) |
| 81 | mind of christ | 156 | mind be in you \| esteem them very highly in love | 1Co 1:10; 2Co 13:11 \| 1Th 5:13 |
| 95 | holy and unblameable | 175 | holy and unblameable \| unblameable in holiness before God | Col 1:22 \| 1Th 3:13 |
| 99 | the gospel even in the worst of circumstances | 185 | mystery of Christ \| from you sounded out the word of the Lord | Eph 3:4; Col 4:3; Rom 16:25; Eph 3:9; Col 1:27; Col 2:2 \| 1Th 1:8 |
| 101 | be with grace seasoned with salt truth | 187 | speech be alway with grace \| speaking the truth in love \| speak evil of no man | Col 4:6 \| Eph 4:15 \| Tit 3:2; Mar 9:39 |
| 105 | life and immortality | 190 | life and immortality \| our gospel came not unto you in word only | 2Ti 1:10; Rom 2:7 \| 1Th 1:5 |
| 120 | stirring up the gift | 229 | stir up the gift | 2Ti 1:6 |
| 128 | the last days | 239 | perilous times shall come \| preach the word | 2Ti 3:1 \| Act 16:6; 2Ti 4:2; Rom 10:8 |
| 136 | discerner of the thoughts and intents of the heart | 250 (Appendix B: Heb. 4:12) | thoughts and intents of the heart \| Is not my word like as a fire \| beholding as in a glass the glory of the Lord \| looketh into the perfect law of liberty \| washing of water by the word \| Thy word have I hid in mine heart \| clean through the word \| The seed is the word of God \| incorruptible seed by the word of God \| In them hath he set a tabernacle for the sun \| so shall my word be that goeth forth out of my mouth \| more than my necessary food \| I have fed you with milk \| need of milk \| man doth not live by bread only \| eat ye that which is good \| strong meat belongeth to them that are of full age \| sweeter also than honey \| more to be desired are they than gold \| better unto me than thousands of gold and silver \| Thy word is a lamp unto my feet \| the commandment is a lamp \| light of the knowledge of the glory of God \| a light that shineth in a dark place \| sword of the Spirit which is the word of God \| out of his mouth goeth a sharp sword \| his word was in mine heart as a burning fire \| while I was musing the fire burned | Heb 4:12 \| Jer 23:29 \| 2Co 3:18 \| (no refs captured) \| Eph 5:26 \| Psa 119:11 \| (no refs captured) \| Luk 8:11 \| 1Pe 1:23 \| Psa 19:4 \| Isa 55:11 \| Job 23:12 \| 1Co 3:2 \| Heb 5:12 \| Deu 8:3 \| Isa 55:2 \| Heb 5:14 \| Psa 19:10 \| Psa 19:10 \| Psa 119:72 \| Psa 119:105 \| Pro 6:23 \| 2Co 4:6 \| 2Pe 1:19 \| Eph 6:17 \| Rev 19:15 \| Jer 20:9 \| Psa 39:3 |

### Cross-point-only overlaps (13 candidates)

| Candidate | Phrase | Revised point | Other-point test | Overlapping reference |
|---:|---|---:|---|---|
| 7 | newness of life | 15 | P14: walk in newness of life | romans 6:4 (P14) |
| 33 | sing with the spirit | 69 | P68: pray with the spirit | 1 corinthians 14:15 (P68) |
| 38 | the light of the knowledge of the glory of god | 82 | P250: light of the knowledge of the glory of God | 2 corinthians 4:6 (P250) |
| 61 | christ may dwell in our hearts | 127 | P128: rooted and grounded in love | ephesians 3:17 (P128) |
| 62 | will of god | 127 | P128: rooted and grounded in love | ephesians 3:17 (P128) |
| 64 | the love of christ which passeth knowledge | 129 | P128: rooted and grounded in love | ephesians 3:17 (P128) |
| 65 | we may know the love of christ | 129 | P128: rooted and grounded in love | ephesians 3:17 (P128) |
| 66 | may be filled with all the fullness of god | 130 | P128: rooted and grounded in love | ephesians 3:17 (P128) |
| 75 | able to stand on the spiritual battlefield | 145 | P250: sword of the Spirit which is the word of God | ephesians 6:17 (P250) |
| 94 | wills that all things consist by christ | 174 | P173: by him all things consist | colossians 1:17 (P173) |
| 106 | the spirit through the power of the gospel | 191 | P190: our gospel came not unto you in word only | 1 thessalonians 1:5 (P190) |
| 107 | good word and work | 197 | P51: comfort your hearts | 2 thessalonians 2:17 (P51) |
| 115 | hearts into the love of god | 210 | P51: direct your hearts into the love of God | 2 thessalonians 3:5 (P51) |

### Interpretation cautions

- The 23 same-point rows include broad/mixed results and phrase mismatches. Examples include candidate 29 (“the father will resurrect us”), whose same-point query “raised up the Lord” returned a mixed set, and candidate 136 (Appendix B), whose 28 queries include many separate Word illustrations. These are not automatic confirmations.
- Candidate 74 is an exact phrase match, but its supplementary same-point query “through Christ which strengtheneth me” produced no captured reference list; the separate original-24 test did return Eph. 6:10. Preserve this distinction.
- Candidate 105 is an exact phrase match: 2 Tim. 1:10 is the intended context; Rom. 2:7 is a distinct context. Its additional 1 Thess. 1:5 test is not the same proposition.
- The 13 cross-point-only overlaps are not same-point validation. For example, candidate 61 overlaps Eph. 3:17 through candidate 62's P128 test; that does not establish the “Christ may dwell in your hearts” wording as a tested P127 query.
- Candidate 6 (“eternal life”) remains unmapped. Its legacy source-context snippet refers to Christ being raised and “the foundation of our eternal life,” while revised P14 is specifically “God raised Christ from the dead” (Rom. 8:11; Rom. 6:4; Col. 2:12) and the earlier workbook review explicitly says candidate 6 does not belong to revised P14. Revised P228 mentions laying hold on eternal life (1 Tim. 6:12), but that thematic phrase alone is not enough to reassign candidate 6 to P228. Source reassignment requires the original source statement/citation, not a keyword match.
- These tables describe historical search coverage only. Manual doctrinal approval remains zero and final-126 membership remains undecided.
