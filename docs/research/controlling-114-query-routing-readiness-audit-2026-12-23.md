# 114-Entry Live BLB Validation and Routing-Readiness Audit

**Date:** 2026-12-23  
**Status:** Complete — research audit only; owner review required before any further source/inventory changes or production implementation.

## 1. Executive result

- Current controlling inventory: 114 entries; blob SHA `29b5059cef8763ab842341643530744f66386009`.
- Approved 250-point source: blob SHA `6d6a184a12eb9d148f38a697e207a120ad06448f`.
- Live BLB baseline evidence: 119/119 successful searches, raw results SHA `ec8b5593632990a2b65881b0a3b8acb0dac9c51c`.
- Fresh revised-phrase evidence: 21/21 successful searches, raw results SHA `b66ef04be91f7eef2aebdd8ae5248a01b3b212a4`.
- Current 114 phrases reconcile to **93 baseline-evidence phrases + 21 fresh-evidence phrases**.
- All 114 have traceable result records, HTTP 200, one unique KJV verse link, and one exact contiguous KJV phrase match.
- All 114 exact-match result references are singular. **No current entry qualifies for MULTIVERSE.**
- Routing recommendations: **DIRECT ${direct}; CRITERIA ${criteria}; MULTIVERSE 0; REVISE 0; EXCLUDE 0.**

## 2. Validation reconciliation

| Check | Result |
|---|---:|
| Controlling inventory entries | 114 |
| Distinct source points | 110 |
| Top-level source points parsed | 250 |
| Invalid source-point IDs | 0 |
| Missing live evidence records | 0 |
| Fresh revised-phrase records | 21 |
| Retained baseline records | 93 |
| HTTP 200 responses | 114/114 |
| Unique KJV verse links | 1 per query (114/114) |
| Exact contiguous phrase matches | 1 verse per query (114/114) |
| Multiple exact-match verses in current set | 0 |
| Duplicate phrases | 0 |
| Standalone connector `and` | 0 |

The earlier 119-query run had five multi-verse searches. The `created all things` anchor was removed; the other four were replaced with more discriminating phrases. Those four revised phrases are included in the 21-query fresh validation set and each now returns one exact-match verse.

## 3. Routing decision standard

- **DIRECT:** one exact phrase-match verse, unique KJV link, reference agrees, and no unresolved contextual/editorial qualification that makes the phrase a poor standalone trigger.
- **CRITERIA:** the search is technically single-verse, but the phrase is partial, context-dependent, needs qualification/consolidation, or has reference metadata that should be clarified. Keep the Criteria results rather than automatically opening a verse.
- **MULTIVERSE:** reserved for a phrase with multiple distinct exact-match verse results that are all intended. None remain in this 114-entry set.
- **REVISE:** reserved for a phrase/source mapping that does not adequately support its mapped point. No new REVISE decision was necessary in this pass; the earlier source-context corrections are already represented in the promoted inventory/source.
- **EXCLUDE:** reserved for an anchor that should not be used at all. None of the 114 retained entries require a new exclusion in this audit.

## 4. Consolidated decision table

| # | Source point | KJV Criteria phrase | Inventory ref | Exact result ref | Evidence | Decision |
|---:|---:|---|---|---|---|---|
| 1 | 3 | his eternal power | Rom 1:20 | Rom 1:20 | Baseline 119 | **CRITERIA** |
| 2 | 15 | newness of life | Rom 6:4 | Rom 6:4 | Baseline 119 | **DIRECT** |
| 3 | 16 | our old man is crucified with him | Rom 6:6 | Rom 6:6 | Fresh 21 | **DIRECT** |
| 4 | 18 | fruit unto holiness | Rom 6:22 | Rom 6:22 | Baseline 119 | **DIRECT** |
| 5 | 31 | the manifestation of the sons of god | Rom 8:19 | Rom 8:19 | Baseline 119 | **CRITERIA** |
| 6 | 49 | follow after the things | Rom 14:19 | Rom 14:19 | Baseline 119 | **CRITERIA** |
| 7 | 49 | things wherewith one may edify another | Rom 14:19 | Rom 14:19 | Baseline 119 | **DIRECT** |
| 8 | 52 | peace in believing | Rom 15:13 | Rom 15:13 | Baseline 119 | **DIRECT** |
| 9 | 58 | spiritual things with spiritual | 1Co 2:13 | 1Co 2:13 | Baseline 119 | **DIRECT** |
| 10 | 63 | joined unto the lord | 1Co 6:17 | 1Co 6:17 | Baseline 119 | **DIRECT** |
| 11 | 68 | pray with the spirit | 1Co 14:15 | 1Co 14:15 | Baseline 119 | **DIRECT** |
| 12 | 69 | sing with the spirit | 1Co 14:15 | 1Co 14:15 | Baseline 119 | **DIRECT** |
| 13 | 70 | comforteth us in all our tribulation | 2Co 1:4 | 2Co 1:4 | Fresh 21 | **DIRECT** |
| 14 | 71 | all the promises of God in him | 2Co 1:20 | 2Co 1:20 | Fresh 21 | **DIRECT** |
| 15 | 77 | causeth us to triumph in Christ | 2Co 2:14 | 2Co 2:14 | Fresh 21 | **DIRECT** |
| 16 | 82 | the light of the knowledge of the glory of god | 2Co 4:6 | 2Co 4:6 | Baseline 119 | **CRITERIA** |
| 17 | 90 | cleanse ourselves from all filthiness of the flesh | 2Co 7:1 | 2Co 7:1 | Baseline 119 | **CRITERIA** |
| 18 | 101 | hearts crying abba father | Gal 4:6 | Gal 4:6 | Baseline 119 | **DIRECT** |
| 19 | 102 | children of promise | Gal 4:28 | Gal 4:28 | Baseline 119 | **DIRECT** |
| 20 | 104 | wait for the hope of righteousness | Gal 5:5 | Gal 5:5 | Baseline 119 | **DIRECT** |
| 21 | 112 | revelation in the knowledge of him | Eph 1:17 | Eph 1:17 | Baseline 119 | **DIRECT** |
| 22 | 117 | made us sit together in heavenly places in Christ Jesus | Eph 2:6 | Eph 2:6 | Fresh 21 | **DIRECT** |
| 23 | 120 | holy temple in the lord | Eph 2:21 | Eph 2:21 | Baseline 119 | **DIRECT** |
| 24 | 121 | his holy apostles | Eph 3:5 | Eph 3:5 | Baseline 119 | **DIRECT** |
| 25 | 128 | grounded in love | Eph 3:17 | Eph 3:17 | Baseline 119 | **DIRECT** |
| 26 | 131 | do exceeding abundantly above | Eph 3:20 | Eph 3:20 | Baseline 119 | **CRITERIA** |
| 27 | 135 | unto the edifying of itself in love | Eph 4:16 | Eph 4:16 | Fresh 21 | **DIRECT** |
| 28 | 139 | in all goodness | Eph 5:9 | Eph 5:9 | Baseline 119 | **DIRECT** |
| 29 | 148 | he which hath begun a good work in you | Phl 1:6 | Phl 1:6 | Fresh 21 | **DIRECT** |
| 30 | 149 | that your love may abound yet more | Phl 1:9 | Phl 1:9 | Fresh 21 | **DIRECT** |
| 31 | 150 | approve things that are excellent | Phl 1:10 | Phl 1:10 | Baseline 119 | **DIRECT** |
| 32 | 151 | without offence till the day of christ | Phl 1:10 | Phl 1:10 | Baseline 119 | **DIRECT** |
| 33 | 157 | in the midst of a crooked | Phl 2:15 | Phl 2:15 | Baseline 119 | **CRITERIA** |
| 34 | 161 | press toward the mark | Phl 3:14 | Phl 3:14 | Baseline 119 | **DIRECT** |
| 35 | 168 | be filled with the knowledge of his will | Col 1:9 | Col 1:9 | Baseline 119 | **DIRECT** |
| 36 | 169 | walk worthy of the lord | Col 1:10 | Col 1:10 | Baseline 119 | **DIRECT** |
| 37 | 170 | strengthened with all might | Col 1:11 | Col 1:11 | Baseline 119 | **DIRECT** |
| 38 | 171 | delivered us from the power of darkness | Col 1:13 | Col 1:13 | Baseline 119 | **DIRECT** |
| 39 | 172 | translated us into the kingdom of his dear son | Col 1:13 | Col 1:13 | Baseline 119 | **DIRECT** |
| 40 | 175 | unreproveable in his sight | Col 1:22 | Col 1:22 | Baseline 119 | **DIRECT** |
| 41 | 186 | walk in wisdom | Col 4:5 | Col 4:5 | Baseline 119 | **DIRECT** |
| 42 | 188 | your work of faith | 1Th 1:3 | 1Th 1:3 | Fresh 21 | **DIRECT** |
| 43 | 197 | in every good word | 2Th 2:17 | 2Th 2:17 | Baseline 119 | **CRITERIA** |
| 44 | 198 | if ye stand fast in the Lord | 1Th 3:8 | 1Th 3:8 | Fresh 21 | **DIRECT** |
| 45 | 203 | abstain from all appearance of evil | 1Th 5:22 | 1Th 5:22 | Baseline 119 | **DIRECT** |
| 46 | 204 | be preserved blameless | 1Th 5:23 | 1Th 5:23 | Baseline 119 | **DIRECT** |
| 47 | 207 | he who now letteth will let | 2Th 2:7 | 2Th 2:7 | Fresh 21 | **DIRECT** |
| 48 | 208 | to the obtaining of the glory of our Lord Jesus Christ | 2Th 2:14 | 2Th 2:14 | Baseline 119 | **CRITERIA** |
| 49 | 209 | good hope through grace | 2Th 2:16 | 2Th 2:16 | Baseline 119 | **DIRECT** |
| 50 | 210 | direct your hearts into the love of God | 2Th 3:5 | 2Th 3:5 | Fresh 21 | **DIRECT** |
| 51 | 211 | charity out of a | 1Ti 1:5 | 1Ti 1:5 | Baseline 119 | **CRITERIA** |
| 52 | 221 | nourished up in the words of faith | 1Ti 4:6 | 1Ti 4:6 | Baseline 119 | **DIRECT** |
| 53 | 227 | follow after righteousness, godliness | 1Ti 6:11 | 1Ti 6:11 | Fresh 21 | **DIRECT** |
| 54 | 228 | fight the good fight of faith | 1Ti 6:12 | 1Ti 6:12 | Baseline 119 | **DIRECT** |
| 55 | 230 | god hath not given us the spirit of fear | 2Ti 1:7 | 2Ti 1:7 | Baseline 119 | **CRITERIA** |
| 56 | 232 | be strong in the grace that is in christ jesus | 2Ti 2:1 | 2Ti 2:1 | Baseline 119 | **DIRECT** |
| 57 | 233 | to faithful men | 2Ti 2:2 | 2Ti 2:2 | Baseline 119 | **CRITERIA** |
| 58 | 237 | the foundation of God standeth sure | 2Ti 2:19 | 2Ti 2:19 | Fresh 21 | **DIRECT** |
| 59 | 238 | be gentle unto all men | 2Ti 2:24 | 2Ti 2:24 | Baseline 119 | **DIRECT** |
| 60 | 238 | in meekness instructing those that oppose themselves | 2Ti 2:25 | 2Ti 2:25 | Baseline 119 | **DIRECT** |
| 61 | 242 | that the aged men be sober, grave, temperate | Tit 2:2 | Tit 2:2 | Fresh 21 | **DIRECT** |
| 62 | 246 | the washing of regeneration | Tit 3:5 | Tit 3:5 | Baseline 119 | **DIRECT** |
| 63 | 8 | the love of God is shed abroad in our hearts | Rom 5:5 | Rom 5:5 | Baseline 119 | **DIRECT** |
| 64 | 14 | raised up Christ from the dead | Rom 8:11; Rom 6:4 | Rom 8:11 | Baseline 119 | **CRITERIA** |
| 65 | 20 | the law of the Spirit of life in Christ Jesus | Rom 8:2 | Rom 8:2 | Baseline 119 | **DIRECT** |
| 66 | 21 | the righteousness of the law might be fulfilled in us | Rom 8:4 | Rom 8:4 | Baseline 119 | **DIRECT** |
| 67 | 22 | they that are after the Spirit the things of the Spirit | Rom 8:5 | Rom 8:5 | Fresh 21 | **DIRECT** |
| 68 | 28 | led by the Spirit of God | Rom 8:14 | Rom 8:14 | Baseline 119 | **DIRECT** |
| 69 | 29 | the Spirit of adoption, whereby we cry, Abba, Father | Rom 8:15 | Rom 8:15 | Baseline 119 | **DIRECT** |
| 70 | 30 | the Spirit itself beareth witness with our spirit | Rom 8:16 | Rom 8:16 | Baseline 119 | **DIRECT** |
| 71 | 32 | the redemption of our body | Rom 8:23 | Rom 8:23 | Baseline 119 | **DIRECT** |
| 72 | 35 | whom he justified, them he also glorified | Rom 8:30 | Rom 8:30 | Fresh 21 | **DIRECT** |
| 73 | 39 | the casting away of them | Rom 11:15 | Rom 11:15 | Baseline 119 | **CRITERIA** |
| 74 | 44 | put ye on the Lord Jesus Christ | Rom 13:14 | Rom 13:14 | Baseline 119 | **CRITERIA** |
| 75 | 62 | shall raise up us also | 2Co 4:14 | 2Co 4:14 | Baseline 119 | **DIRECT** |
| 76 | 66 | by one Spirit are we all baptized into one body | 1Co 12:13 | 1Co 12:13 | Baseline 119 | **DIRECT** |
| 77 | 73 | hath anointed us | 2Co 1:21 | 2Co 1:21 | Baseline 119 | **CRITERIA** |
| 78 | 84 | the inward man is renewed day by day | 2Co 4:16 | 2Co 4:16 | Baseline 119 | **CRITERIA** |
| 79 | 90 | perfecting holiness in the fear of God | 2Co 7:1 | 2Co 7:1 | Baseline 119 | **CRITERIA** |
| 80 | 92 | God is able to make all grace abound toward you | 2Co 9:8 | 2Co 9:8 | Baseline 119 | **CRITERIA** |
| 81 | 110 | who hath blessed us with all spiritual blessings in heavenly places in Christ | Eph 1:3 | Eph 1:3 | Fresh 21 | **DIRECT** |
| 82 | 111 | sealed with that holy Spirit of promise | Eph 1:13 | Eph 1:13 | Baseline 119 | **DIRECT** |
| 83 | 116 | the working of his mighty power | Eph 1:19 | Eph 1:19 | Baseline 119 | **CRITERIA** |
| 84 | 124 | the manifold wisdom of God | Eph 3:10 | Eph 3:10 | Baseline 119 | **DIRECT** |
| 85 | 125 | access with confidence | Eph 3:12 | Eph 3:12 | Baseline 119 | **CRITERIA** |
| 86 | 129 | may be able to comprehend with all saints | Eph 3:18 | Eph 3:18 | Fresh 21 | **DIRECT** |
| 87 | 130 | filled with all the fulness of God | Eph 3:19 | Eph 3:19 | Baseline 119 | **CRITERIA** |
| 88 | 133 | he gave some apostles | Eph 4:11 | Eph 4:11 | Baseline 119 | **DIRECT** |
| 89 | 136 | put off concerning the former conversation the old man | Eph 4:22 | Eph 4:22 | Baseline 119 | **CRITERIA** |
| 90 | 141 | giving thanks always for all things unto God | Eph 5:20 | Eph 5:20 | Baseline 119 | **CRITERIA** |
| 91 | 144 | be strong in the lord | Eph 6:10 | Eph 6:10 | Baseline 119 | **DIRECT** |
| 92 | 145 | having done all, to stand | Eph 6:13 | Eph 6:13 | Baseline 119 | **DIRECT** |
| 93 | 153 | let your conversation be as it becometh the gospel of Christ | Phl 1:27 | Phl 1:27 | Baseline 119 | **DIRECT** |
| 94 | 156 | let this mind be in you, which was also in Christ Jesus | Phl 2:5 | Phl 2:5 | Baseline 119 | **DIRECT** |
| 95 | 158 | holding forth the word of life; that I may rejoice in the day of Christ | Phl 2:16 | Phl 2:16 | Baseline 119 | **CRITERIA** |
| 96 | 160 | the power of his resurrection | Phl 3:10 | Phl 3:10 | Baseline 119 | **CRITERIA** |
| 97 | 164 | shall change our vile body | Phl 3:21 | Phl 3:21 | Fresh 21 | **DIRECT** |
| 98 | 165 | Rejoice in the Lord alway | Phl 4:4 | Phl 4:4 | Baseline 119 | **DIRECT** |
| 99 | 167 | your love in the Spirit | Col 1:8 | Col 1:8 | Baseline 119 | **DIRECT** |
| 100 | 174 | by him all things consist | Col 1:17 | Col 1:17 | Baseline 119 | **CRITERIA** |
| 101 | 179 | seek those things which are above | Col 3:1 | Col 3:1 | Baseline 119 | **DIRECT** |
| 102 | 184 | whatsoever ye do, do it heartily, as to the Lord | Col 3:23 | Col 3:23 | Baseline 119 | **DIRECT** |
| 103 | 184 | of the Lord ye shall receive the reward of the inheritance | Col 3:24 | Col 3:24 | Baseline 119 | **DIRECT** |
| 104 | 185 | that I may make it manifest, as I ought to speak | Col 4:4 | Col 4:4 | Baseline 119 | **CRITERIA** |
| 105 | 187 | speech be alway with grace, seasoned with salt | Col 4:6 | Col 4:6 | Baseline 119 | **CRITERIA** |
| 106 | 189 | knowing, brethren beloved, your election of God | 1Th 1:4 | 1Th 1:4 | Baseline 119 | **DIRECT** |
| 107 | 190 | immortality to light through the gospel | 2Ti 1:10 | 2Ti 1:10 | Baseline 119 | **DIRECT** |
| 108 | 229 | stir up the gift of God, which is in thee | 2Ti 1:6 | 2Ti 1:6 | Baseline 119 | **DIRECT** |
| 109 | 231 | the Holy Ghost which dwelleth in us | 2Ti 1:14 | 2Ti 1:14 | Baseline 119 | **DIRECT** |
| 110 | 239 | in the last days perilous times shall come | 2Ti 3:1 | 2Ti 3:1 | Baseline 119 | **CRITERIA** |
| 111 | 243 | in all things shewing thyself a pattern of good works | Tit 2:7 | Tit 2:7 | Baseline 119 | **DIRECT** |
| 112 | 244 | teaching us that denying ungodliness | Tit 2:12 | Tit 2:12 | Baseline 119 | **DIRECT** |
| 113 | 247 | that they which have believed in God might be careful to maintain good works | Tit 3:8 | Tit 3:8 | Baseline 119 | **DIRECT** |
| 114 | 248 | communication of thy faith may become effectual | Phm 1:6 | Phm 1:6 | Fresh 21 | **DIRECT** |

## 5. CRITERIA items and why they should not auto-open yet

- **#1, point 3 — `his eternal power` (Rom 1:20):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#5, point 31 — `the manifestation of the sons of god` (Rom 8:19):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#6, point 49 — `follow after the things` (Rom 14:19):** The query is a clause fragment; its object and purpose follow in the verse.
- **#16, point 82 — `the light of the knowledge of the glory of god` (2Co 4:6):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#17, point 90 — `cleanse ourselves from all filthiness of the flesh` (2Co 7:1):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#26, point 131 — `do exceeding abundantly above` (Eph 3:20):** The query is an incomplete clause; the object of 'above' follows.
- **#33, point 157 — `in the midst of a crooked` (Phl 2:15):** The query ends mid-clause; the rest of the verse is needed to complete the statement.
- **#43, point 197 — `in every good word` (2Th 2:17):** The query is a partial coordinated phrase; the source point includes the adjoining 'work' clause.
- **#48, point 208 — `to the obtaining of the glory of our Lord Jesus Christ` (2Th 2:14):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#51, point 211 — `charity out of a` (1Ti 1:5):** The query ends mid-phrase; surrounding KJV wording is needed to identify the complete statement.
- **#55, point 230 — `god hath not given us the spirit of fear` (2Ti 1:7):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#57, point 233 — `to faithful men` (2Ti 2:2):** The query is a short prepositional fragment; surrounding context identifies what is committed to faithful men.
- **#64, point 14 — `raised up Christ from the dead` (Rom 8:11; Rom 6:4):** The inventory reference lists Romans 8:11 and Romans 6:4, but this exact phrase search resolves only to Romans 8:11. Keep Criteria results until the reference metadata is narrowed or clarified.
- **#73, point 39 — `the casting away of them` (Rom 11:15):** The pronoun 'them' requires its antecedent in the surrounding context.
- **#74, point 44 — `put ye on the Lord Jesus Christ` (Rom 13:14):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#77, point 73 — `hath anointed us` (2Co 1:21):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#78, point 84 — `the inward man is renewed day by day` (2Co 4:16):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#79, point 90 — `perfecting holiness in the fear of God` (2Co 7:1):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#80, point 92 — `God is able to make all grace abound toward you` (2Co 9:8):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#83, point 116 — `the working of his mighty power` (Eph 1:19):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#85, point 125 — `access with confidence` (Eph 3:12):** The query is a partial phrase; the surrounding wording identifies its basis in Christ and faith.
- **#87, point 130 — `filled with all the fulness of God` (Eph 3:19):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#89, point 136 — `put off concerning the former conversation the old man` (Eph 4:22):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#90, point 141 — `giving thanks always for all things unto God` (Eph 5:20):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#95, point 158 — `holding forth the word of life; that I may rejoice in the day of Christ` (Phl 2:16):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#96, point 160 — `the power of his resurrection` (Phl 3:10):** The phrase is a clause fragment within Paul's wider stated desire; retain surrounding context.
- **#100, point 174 — `by him all things consist` (Col 1:17):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#104, point 185 — `that I may make it manifest, as I ought to speak` (Col 4:4):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#105, point 187 — `speech be alway with grace, seasoned with salt` (Col 4:6):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.
- **#110, point 239 — `in the last days perilous times shall come` (2Ti 3:1):** One exact single-verse result, but the existing editorial disposition flags partial scope, qualification, consolidation, source-claim context, or a need to read the surrounding passage. Keep the Criteria results for contextual review.

## 6. Reference metadata exception

Entry #64 / source point 14 uses `raised up Christ from the dead` and lists `Rom 8:11; Rom 6:4` in the inventory. The exact phrase result is Romans 8:11 only. The approved source point also cites Colossians 2:12, which is not listed in this inventory reference field. This is not a multiple-result query; it is a source-to-inventory reference-coverage discrepancy. Keep CRITERIA until the owner decides whether the inventory should list all source references or only the verse directly matched by this phrase.

## 7. Stale 119-entry references

- The controlling Markdown inventory now states 114 entries and replaces the former 119-query inventory.
- The active validation input `corrected-120-query-live-blb-input.json` now declares `expectedCount: 114` and points to the current inventory blob SHA `29b5059cef8763ab842341643530744f66386009`.
- The approved source SHA in the active validation input still matches the approved 250-point source.
- Earlier 119-query reports and raw artifacts remain in the repository as historical evidence and must not be treated as current controlling inputs.
- Repository code search did not return matching indexed hits for the checked active-input query; this is not a complete branch-wide scan. The directly fetched controlling inventory and active validation input were verified.

## 8. Provenance and limitations

| Artifact | Branch | Blob SHA |
|---|---|---|
| Controlling inventory Markdown | `diagnostics/live-blb-criteria-comparison-results` | `29b5059cef8763ab842341643530744f66386009` |
| Promoted inventory JSON | `diagnostics/live-blb-criteria-comparison-results` | `441bda56807325ad7a6b8adec8c881fd4579dd73` |
| Approved 250-point source | `research/apply-approved-group-w-source-dispositions` | `6d6a184a12eb9d148f38a697e207a120ad06448f` |
| Baseline 119 raw BLB results | `diagnostics/live-blb-criteria-comparison-results` | `ec8b5593632990a2b65881b0a3b8acb0dac9c51c` |
| Fresh 21 raw BLB results | `diagnostics/live-blb-criteria-comparison-results` | `b66ef04be91f7eef2aebdd8ae5248a01b3b212a4` |
| Active 114-query validation input | `tools/local-live-blb-criteria-comparison` | `82ec1be48d6dac09804c16d43b70faf2616960de` |

Live BLB validation proves search completion, verse-link extraction, and exact phrase occurrence in the returned KJV verse text. It does not prove theological correctness, doctrinal sufficiency, or that every phrase should be a direct-navigation trigger. The DIRECT/CRITERIA labels are conservative routing recommendations based on the inventory's recorded editorial review and the evidence above; they are not production behavior tests.

## 9. Change boundaries

- No change to the approved 250-point source.
- No further change to the controlling 114-entry inventory or its active input in this audit.
- No production code or routing changes.
- No PR created, merged, or closed.
- No package or release created.

**Disposition:** Research audit complete. Present the consolidated table and CRITERIA list for owner review before any proposed inventory changes or production-routing work.