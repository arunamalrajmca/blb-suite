# 18 same-point candidate reconciliation — diagnostic review

**Branch:** `diagnostics/full-statement-selection-main-ci`  
**Inputs:** `holy-spirit-136-candidate-register.csv`, `holy-spirit-86-blb-evidence.csv`, and the revised 250-point source text.  
**Scope:** Compare the 18 candidate rows whose legacy `source_point` matches one or more of the 86 executed BLB cases. This is query-coverage triage only—not doctrinal approval, final-126 selection, or production authorization.

## Corrected count

- 136 experimental candidates.
- 5 exact phrase/query matches.
- 18 additional candidate rows sharing a source-point number with at least one tested query.
- 113 candidate rows without a same-point test.
- Total: 5 + 18 + 113 = 136.

The 18 are candidate rows, not 18 distinct source points. They cover 16 distinct source points because points 110 and 136 each have two candidate rows.

## Cross-point cited-reference check

I also compared each candidate's revised-source citation(s) with all references captured in the 86 BLB cases, without requiring the source-point numbers to match. This found two additional candidate rows whose cited passage was tested under a different source point:

| Candidate source point | Candidate phrase | Candidate's cited reference | Test that captured the same reference | Assessment |
|---:|---|---|---|---|
| 15 | newness of life | Rom 6:4 | Point 14: `walk in newness of life` → Rom 6:4 | **Direct passage overlap across points.** This candidate has relevant test evidence despite having no test labelled point 15. |
| 127 | christ may dwell in our hearts | Eph 3:16-17 | Point 128: `rooted and grounded in love` → Eph 3:17 | **Contextual verse overlap only.** The test returns verse 17, not the candidate's central wording in verse 17's preceding context at verse 16. It is not a direct query match. |
| 127 | will of god | Eph 3:16-17 | Point 128: `rooted and grounded in love` → Eph 3:17 | **Weak/contextual overlap only.** The shared passage range is not evidence that the candidate phrase “will of God” was retrieved. |
| 129 | the love of christ which passeth knowledge | Eph 3:16-19 | Point 128: `rooted and grounded in love` → Eph 3:17 | **Contextual overlap only.** The tested verse is part of the prayer's context but is not the candidate's distinctive wording in verse 19. |
| 129 | we may know the love of christ | Eph 3:16-19 | Point 128: `rooted and grounded in love` → Eph 3:17 | **Contextual overlap only.** Same limitation as the preceding candidate; Ephesians 3:19 needs its own query. |
| 130 | may be filled with all the fullness of god | Eph 3:16-19 | Point 128: `rooted and grounded in love` → Eph 3:17 | **Contextual overlap only.** Ephesians 3:17 is in the prayer's context, but the candidate's distinctive wording is in verse 19 and remains untested. |
| 145 | able to stand on the spiritual battlefield | Eph 6:11-17 | Point 250: `sword of the Spirit which is the word of God` → Eph 6:17 | **Partial passage overlap.** The tested verse is one component of the armour passage; the candidate's broad battlefield claim is not directly tested by the sword query. |
| 174 | wills that all things consist by christ | Col 1:17 | Point 173: `by him all things consist` → Col 1:17 | **Direct passage overlap across points.** The verse was retrieved under point 173; the candidate's added Father/Spirit agency wording is not supported by that phrase or verse. |

The candidate “our old man” at point 16 also overlaps Galatians 2:20, which was tested under point 10; it was already counted among the 18 same-point/different-phrase rows, so it is not an additional candidate.

The mutually exclusive inventory is therefore:

- 5 exact phrase matches.
- 18 same-point, different-phrase candidates.
- 8 further candidates with a cited-reference overlap under another point.
- 105 candidates with neither a same-point test nor a cited-reference overlap in the 86-case evidence.

There are 9 cross-point overlap rows in total when the point-16 “our old man”/Galatians 2:20 overlap is included. One is already in the 18 same-point rows, leaving 8 additional candidates. The 105 remaining candidates are **not proven untested**: a different query could still retrieve a relevant passage not listed as the candidate's primary citation.

This is a stronger reconciliation than comparing point numbers alone. The last 111 are **not yet proven untested**: a different query could still retrieve a relevant passage not listed as the candidate's primary citation.

## Candidate-by-candidate triage

| Source point | Candidate phrase | Executed query evidence | Preliminary coverage assessment |
|---:|---|---|---|
| 14 | eternal life | `raised up Jesus from the dead` → Rom 8:11; Rom 4:24. `walk in newness of life` → Rom 6:4. `risen with him through the faith` → Col 2:12. | **Related, not direct.** These tests cover resurrection/identification wording, not the candidate phrase “eternal life” itself. The current revised point 14 is about God's raising Christ, the Spirit's connection to quickening mortal bodies, and identification with Christ's resurrection. Do not count this as a tested “eternal life” query. |
| 16 | our old man | `old man is crucified` → Rom 6:6. `I am crucified with Christ` → Gal 2:20. | **Strong related coverage.** Romans 6:6 directly covers the old-man clause. Galatians 2:20 is a distinct identification statement. Neither result makes the Spirit the explicitly named agent in these verses. |
| 43 | the higher powers | `higher powers` → Rom 13:1; further queries → Rom 13:2, 13:4, 13:5, 13:7 and Tit 3:1. | **Direct phrase and substantial passage coverage.** The tested set covers much of the instruction in Romans 13:1–7, but not verses 3 and 6 in the captured references. The revised statement correctly presents these as instructions, not as explicit Spirit-agency statements. |
| 62 | the father will resurrect us | `raised up the Lord` → 1Co 6:14; 2Co 4:14; plus other results including Rom 4:24. | **Partial, broad-query coverage.** The returned references support God's raising Christ and believers. The query does not establish the candidate's full sequence “by His Son through the Spirit”; that wording needs separate textual support and must not be inferred from this search. |
| 110 | spiritual blessings in heavenly places that we have | `spiritual blessings` → Eph 1:3. `sealed with that holy Spirit of promise` → Eph 1:13. | **Direct coverage for the phrase's biblical core, with an important separation.** Ephesians 1:3 supports spiritual blessings in heavenly places in Christ. Ephesians 1:13 separately supports sealing with the Holy Spirit; it does not say the Spirit is the means of all the blessings in verse 3. |
| 110 | through the holy spirit | `spiritual blessings` → Eph 1:3. `sealed with that holy Spirit of promise` → Eph 1:13. | **Partial only.** Ephesians 1:13 supports sealing by the Holy Spirit, not the broader claim that the blessings of Ephesians 1:3 are “through” the Spirit. Keep the two clauses distinct as the revised source does. |
| 120 | all the saints | `holy temple in the Lord` → Eph 2:21 (plus unrelated results). `habitation of God through the Spirit` → Eph 2:22. | **Not directly covered.** The tested queries cover Ephesians 2:21–22, not the “fellowcitizens with the saints” wording in Ephesians 2:19. This candidate needs its own targeted query if it is to remain a separate search phrase. |
| 128 | rooted and grounded | `rooted and grounded in love` → Eph 3:17. `rooted and built up in him` → Col 2:7. | **Direct phrase coverage.** Ephesians 3:17 is the intended phrase; Colossians 2:7 is a separate but related image. The revised statement appropriately treats the prayer's connection with Spirit-strengthening as context, not as a separately stated action in every clause. |
| 131 | do exceeding abundantly above | `exceeding abundantly above` → Eph 3:20. | **Direct phrase coverage.** Ephesians 3:20 is returned. The verse attributes the ability to God according to the power working in believers; verse 20 does not separately name the Spirit as agent. |
| 135 | itself in love | `edifying of itself in love` → Eph 4:16. `unity of the Spirit in the bond of peace` → Eph 4:3. | **Direct phrase coverage.** Ephesians 4:16 supports the body's edifying itself in love. Ephesians 4:3 is related context but a distinct instruction concerning unity. The revised wording avoids attributing the body's operation explicitly to the Spirit in verse 16. |
| 136 | the old man | `put off the old man` → Col 3:9; Eph 4:22. Other tests: Eph 4:23; Col 3:8; Eph 4:24; Col 3:10. | **Direct phrase coverage.** The query returns both principal “put off” references. The supplementary cases cover renewal and putting on the new man. These passages state instructions/identity; they do not make the Spirit the explicit agent of putting off the old man. |
| 136 | us put off the old man | Same point-136 set: `put off the old man` → Col 3:9; Eph 4:22; plus the renewal/put-on queries above. | **Related wording, not an exact query.** The KJV phrase is “put off … the old man”; the extra “us” in the candidate wording is not needed for retrieval. Treat as a phrase variant of the previous row, not independent doctrinal evidence. |
| 156 | mind of christ | `mind be in you` → 1Co 1:10; 2Co 13:11. `esteem them very highly in love` → 1Th 5:13. | **Not adequately covered.** The “mind be in you” query did not return Philippians 2:5 in the captured references; the 1 Thessalonians query concerns esteem for leaders and is not evidence for “mind of Christ.” A targeted KJV query for Philippians 2:5 is still needed. |
| 185 | the gospel even in the worst of circumstances | `mystery of Christ` → Col 4:3 among several results. `from you sounded out the word of the Lord` → 1Th 1:8. | **Partial/contextually distinct.** Colossians 4:3–4 supports prayer for an open door to speak the mystery of Christ. First Thessalonians 1:8 reports the Thessalonians' proclamation; it does not establish Paul's courage “in the worst circumstances.” The two claims must remain separate. |
| 187 | be with grace seasoned with salt truth | `speech be alway with grace` → Col 4:6. `speaking the truth in love` → Eph 4:15. `speak evil of no man` → Tit 3:2 (plus Mar 9:39). | **Component coverage, but compound phrase should be split.** Each distinct instruction has a corresponding result. They are not one KJV phrase and none of these verses explicitly says the Spirit directly produces every listed quality. |
| 229 | stirring up the gift | `stir up the gift` → 2Ti 1:6. | **Direct KJV-equivalent coverage.** The query returns the intended verse. Second Timothy 1:6 tells Timothy to stir up the gift of God; it does not explicitly identify the Holy Spirit as the agent who stirs it up. |
| 239 | the last days | `perilous times shall come` → 2Ti 3:1. `preach the word` → 2Ti 4:2 among several results. | **Partial coverage of two distinct passages.** Second Timothy 3:1 supports perilous times; 2 Timothy 4:2 supports the charge to preach the Word. The broad candidate “last days” itself was not tested as a phrase, and the two passages should not be collapsed into one claim. |
| 250 | discerner of the thoughts and intents of the heart | `thoughts and intents of the heart` → Heb 4:12. The other 27 illustration queries include Jer 23:29, 2Co 3:18, Eph 5:26, Psa 119:11, Jhn 15:3, Luk 8:11, 1Pe 1:23, Isa 55:11, and others. | **Direct coverage for this one illustration only.** Hebrews 4:12 supports the discerner wording. The other queries are separate Word illustrations and must be reviewed independently. Two supplementary queries (`looketh into the perfect law of liberty` and `clean through the word`) have no captured references in the CSV; this is not proof of zero results because the extractor limitation remains. |

## Decisions from this triage

1. **Do not mark all 18 as tested successfully.** Same-point matching only identifies a review relationship.
2. **Potentially adequate query coverage:** points 16, 43, 110's first clause, 128, 131, 135, 136, 187's individual components, 229, and the Hebrews 4:12 illustration under point 250. These still require KJV-context/doctrinal review.
3. **Additional or corrected query needed:** point 120's “all the saints”; point 156's “mind of Christ”; and point 14's “eternal life” if that phrase remains a distinct candidate.
4. **Partial or distinct-claim coverage:** points 62, 110's “through the Holy Spirit” clause, 185, and 239.
5. **Point 250 remains a separate illustration-by-illustration review.** A result for Hebrews 4:12 does not approve the other images.

## Acceptance boundary

- Same-point triage completed: **18/18 candidate rows**.
- Search phrase/query approval: **not granted by this review**.
- Manual doctrinal approval: **0**.
- Final-126 membership decisions: **0**.
- Production changes found: **No**. This is a diagnostic research document only.
- PR #1494 remains draft and unmerged.
