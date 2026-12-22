## Correction — 2026-12-22 no-`and` inventory

The earlier 126-query / 121-intent summary is superseded by the corrected inventory: **120 distinct query intents**. The correction applies the no-`and` rule to all 18 affected entries (9 original KEEP phrases and 9 refined replacements), preserves prior successful BLB evidence, and removes the three remaining semantic duplicate rows. See [the complete corrected 120-query inventory](final-126-corrected-120-query-inventory.md).

The current composition is 67 retained KEEP-lineage queries plus 53 refined-replacement queries. The 18 affected rows were resolved as follows: nine KEEP phrases received contextual exact KJV anchors; six replacement rows received distinct no-`and` queries; one replacement reuses the existing `work of faith` query; one replacement was excluded because `in the holy ghost` returned 31 verses; and the two point-209 entries were merged into one `good hope through grace` query.

The corrected distinct-intent count removes three semantic duplicates only:
- Point 29: keep the fuller Romans 8:15 Spirit-of-adoption phrase.
- Point 84: keep the fuller 2 Corinthians 4:16 inward-man renewal phrase.
- Point 243: keep the fuller Titus 2:7 pattern-of-good-works phrase.

The previous point-188 duplicate pair no longer applies because the triad containing `and` is excluded; `work of faith` remains as the existing KEEP anchor. The previous point-209 pair no longer applies because both old phrases were replaced by one shared query.

Point 143's no-`and` phrase `be strong in the lord` passed live BLB validation: 10 results, including Ephesians 6:10. It is a multi-result search, not a direct-open candidate.


---

# PR #1486 — Final phrase-candidate consolidation

**Status:** Research consolidation only. No production routing, feature code, or release files are changed by this document.

**Evidence basis:** the original 136-candidate relevance review; the 59 live BLB KJV Criteria Search records; and the three targeted follow-up searches plus the successful 2 Timothy 1:14 retry. Actual BLB search results—not corpus matching—are the basis for phrase validation.

## Executive disposition

| Stage | Count | Disposition |
|---|---:|---|
| Original experimental candidates | 136 | Initial review complete |
| Initial KEEP | 70 | Retain provisionally |
| Initial IMPROVE | 62 | Refined below |
| Initial REJECT | 4 | Exclude |
| IMPROVE candidates with proposed replacements | 59 | Live-checked |
| IMPROVE candidates dropped | 3 | Exclude |
| Replacements after three duplicate-query consolidations | 56 unique query strings | Consolidated working set |
| Original KEEP + unique replacements | 126 | Working phrase set before source-context edits |

The 126 figure is a phrase-query count after deduplication, not a claim that all 126 are production-approved. The 70 KEEP decisions were the earlier conservative triage outcome; they were not all re-audited semantically in this final pass.

## Final disposition rules

- **KEEP (provisional):** preserve the original phrase from the initial 70 KEEP group. The earlier BLB review found a focused cited result or manual confirmation. These remain subject to the source-context qualifications below.
- **REPLACE — live validated:** use the revised KJV wording, with the actual BLB verse result recorded.
- **PARTIAL / QUALIFY:** the phrase retrieves a relevant passage, but the associated source statement must be narrowed or the verse described as a partial anchor.
- **CROSS-REFERENCE ONLY:** useful supporting passage, not the primary anchor for the source point.
- **CONSOLIDATE:** duplicate query; retain only the preferred single query.
- **DROP / REJECT:** remove from the candidate set; do not substitute unrelated wording merely to preserve a candidate.

## A. Retain — original 70 KEEP candidates

These are carried forward unchanged from the initial review. “KEEP” is provisional phrase-search status, not blanket approval of every surrounding theological explanation.

| # | Phrase | Source point | Prior BLB result count | Cited reference found |
|---:|---|---:|---:|---|
| 1 | `created all things` | 3 | manual | — |
| 2 | `his eternal power` | 3 | 1 | Rom 1:20 |
| 7 | `newness of life` | 15 | 1 | Rom 6:4 |
| 8 | `our old man` | 16 | 2 | Rom 6:6 |
| 9 | `fruit unto holiness` | 18 | 1 | Rom 6:22 |
| 15 | `we cry abba father` | 29 | 1 | Rom 8:15 |
| 17 | `the manifestation of the sons of god` | 31 | 1 | Rom 8:19 |
| 22 | `the higher powers` | 43 | 1 | Rom 13:1 |
| 25 | `follow after the things` | 49 | 2 | Rom 14:19 |
| 26 | `things wherewith one may edify another` | 49 | 1 | Rom 14:19 |
| 27 | `joy and peace` | 52 | 4 | Rom 15:13 |
| 28 | `spiritual things with spiritual` | 58 | 1 | 1Co 2:13 |
| 30 | `joined unto the lord` | 63 | 3 | 1Co 6:17 |
| 32 | `pray with the spirit` | 68 | 4 | 1Co 14:15 |
| 33 | `sing with the spirit` | 69 | 1 | 1Co 14:15 |
| 34 | `the god of all comfort` | 70 | 3 | 2Co 1:3, 2Co 1:4 |
| 35 | `promises of god` | 71 | 5 | 2Co 1:20 |
| 37 | `triumph in christ` | 77 | 1 | 2Co 2:14 |
| 38 | `the light of the knowledge of the glory of god` | 82 | 1 | 2Co 4:6 |
| 40 | `the inward man` | 84 | 3 | 2Co 4:16 |
| 42 | `cleanse ourselves from all filthiness of flesh` | 90 | 1 | 2Co 7:1 |
| 45 | `always having all sufficiency in all things` | 93 | 1 | 2Co 9:8 |
| 46 | `may abound to every good work` | 94 | 1 | 2Co 9:8 |
| 47 | `hearts crying abba father` | 101 | 1 | Gal 4:6 |
| 48 | `children of promise` | 102 | 2 | Gal 4:28 |
| 49 | `wait for the hope of righteousness` | 104 | 1 | Gal 5:5 |
| 52 | `wisdom and revelation` | 112 | 1 | Eph 1:17 |
| 54 | `made us sit together in heavenly places in christ` | 117 | 1 | Eph 2:6 |
| 57 | `holy temple in the lord` | 120 | 4 | Eph 2:21 |
| 58 | `his holy apostles` | 121 | 1 | Eph 3:5 |
| 63 | `rooted and grounded` | 128 | 1 | Eph 3:17 |
| 67 | `do exceeding abundantly above` | 131 | 1 | Eph 3:20 |
| 69 | `itself in love` | 135 | 1 | Eph 4:16 |
| 72 | `in all goodness` | 139 | 4 | Eph 5:9 |
| 76 | `until the day of jesus christ` | 148 | 1 | Phl 1:6 |
| 77 | `abound yet more` | 149 | 1 | Phl 1:9 |
| 78 | `approve things that are excellent` | 150 | 1 | Phl 1:10 |
| 79 | `be sincere and without offence` | 151 | 1 | Phl 1:10 |
| 82 | `blameless and harmless` | 157 | 1 | Phl 2:15 |
| 85 | `press toward the mark` | 162 | 1 | Phl 3:14 |
| 89 | `be filled with the knowledge of his will` | 168 | 1 | Col 1:9 |
| 90 | `walk worthy of the lord` | 169 | 2 | Col 1:10 |
| 91 | `strengthened with all might` | 170 | 2 | Col 1:11 |
| 92 | `delivered us from the power of darkness` | 171 | 1 | Col 1:13 |
| 93 | `translated us into the kingdom of his dear son` | 172 | 1 | Col 1:13 |
| 95 | `holy and unblameable` | 175 | 1 | Col 1:22 |
| 100 | `walk in wisdom` | 186 | 1 | Col 4:5 |
| 103 | `work of faith` | 188 | 2 | 1Th 1:3 |
| 107 | `good word and work` | 197 | 1 | 2Th 2:17 |
| 108 | `stand fast in the lord` | 198 | 2 | 1Th 3:8 |
| 109 | `abstain from all appearance of evil` | 203 | 1 | 1Th 5:22 |
| 110 | `be preserved blameless` | 204 | 1 | 1Th 5:23 |
| 111 | `the mystery of iniquity` | 207 | 1 | 2Th 2:7 |
| 112 | `gospel to the obtaining of the glory of christ` | 208 | 1 | 2Th 2:14 |
| 113 | `everlasting consolation and good hope` | 209 | 1 | 2Th 2:16 |
| 115 | `hearts into the love of god` | 210 | 1 | 2Th 3:5 |
| 116 | `charity out of a` | 211 | 2 | 1Ti 1:5 |
| 117 | `nourished up in the words of faith` | 221 | 1 | 1Ti 4:6 |
| 118 | `follow after righteousness` | 227 | 2 | 1Ti 6:11 |
| 119 | `fight the good fight of faith` | 228 | 1 | 1Ti 6:12 |
| 121 | `god hath not given us the spirit of fear` | 230 | 1 | 2Ti 1:7 |
| 123 | `be strong in the grace that is in christ jesus` | 232 | 1 | 2Ti 2:1 |
| 124 | `to faithful men` | 233 | 3 | 2Ti 2:2 |
| 125 | `foundation of god` | 237 | 4 | 2Ti 2:19 |
| 126 | `be gentle unto all men` | 238 | 2 | 2Ti 2:24 |
| 127 | `in meekness instructing those that oppose themselves` | 238 | 1 | 2Ti 2:25 |
| 129 | `the aged men` | 242 | 5 | Tit 2:2 |
| 131 | `a pattern of good works` | 243 | 1 | Tit 2:7 |
| 133 | `the washing of regeneration` | 246 | 1 | Tit 3:5 |
| 136 | `discerner of the thoughts and intents of the heart` | 250 | 1 | Heb 4:12 |

## B. Refined 62 IMPROVE candidates

The table retains the original candidate numbering for traceability. Three duplicate pairs are consolidated, leaving 56 distinct replacement queries among the 59 replacement actions.

| # | Original phrase | Point | Final action | Final KJV search phrase | Reference / live result | Notes |
|---:|---|---:|---|---|---|---|
| 3 | `joy in god` | 8 | **DROP** | `—` | Romans 5:5 | The source statement is about God's love being shed abroad, not joy. Do not retain this phrase for this source point. |
| 4 | `love of god` | 8 | **REPLACE** | `the love of God is shed abroad in our hearts` | Romans 5:5 | Uses the distinctive KJV clause instead of a generic topic phrase. |
| 5 | `into jesus christ` | 8 | **DROP** | `—` | Romans 5:5 | This wording does not express the cited source claim in Romans 5:5. |
| 6 | `eternal life` | 14 | **REPLACE — LIVE VALIDATED** | `raised up Christ from the dead` | Romans 8:11; Romans 6:4 | 2 verses returned. Narrower than the original six-result query; Colossians 2:12 was not returned. Keep as a focused anchor, but it does not cover every cited passage. |
| 10 | `sin and death` | 20 | **REPLACE** | `the law of the Spirit of life in Christ Jesus` | Romans 8:2 | The full KJV clause is more distinctive than the shortened phrase. |
| 11 | `the law through love` | 21 | **REPLACE** | `the righteousness of the law might be fulfilled in us` | Romans 8:4 | Uses the actual KJV wording rather than the source author's paraphrase. |
| 12 | `the father's will` | 22 | **REPLACE** | `they that are after the Spirit` | Romans 8:5 | The source point's description of the Father's will is interpretive; this is the KJV wording in the cited verse. |
| 13 | `sons of god` | 28 | **REPLACE** | `led by the Spirit of God` | Romans 8:14 | More directly identifies the source claim about the Spirit's leading than the broad expression 'sons of God'. |
| 14 | `adoption because he will` | 29 | **REPLACE** | `the Spirit of adoption, whereby we cry, Abba, Father` | Romans 8:15 | Restores the exact KJV clause; removes explanatory wording absent from the verse. |
| 16 | `children of god` | 30 | **REPLACE** | `the Spirit itself beareth witness with our spirit` | Romans 8:16 | More distinctive and directly tied to the source statement about the Spirit's witness. |
| 18 | `until the redemption of our physical bodies` | 32 | **REPLACE** | `the redemption of our body` | Romans 8:23 | Uses the exact KJV expression, not the paraphrase 'physical bodies'. |
| 20 | `christ through the spirit` | 35 | **REPLACE** | `them he also glorified` | Romans 8:30 | Uses the KJV clause that directly expresses the source point's reference to future glory. |
| 21 | `casting away of israel` | 39 | **REPLACE** | `the casting away of them` | Romans 11:15 | Uses the KJV wording and removes interpretive expansion. |
| 23 | `able to put on the lord` | 44 | **CONSOLIDATE — duplicate of #24** | `put ye on the Lord Jesus Christ` | Romans 13:14 | Exact KJV imperative; concise and distinctive. |
| 24 | `lord jesus christ` | 44 | **REPLACE** | `put ye on the Lord Jesus Christ` | Romans 13:14 | The current phrase is far too common; add the distinctive verb from the verse. |
| 29 | `the father will resurrect us` | 62 | **REPLACE** | `shall raise up us also` | 2 Corinthians 4:14 | Your manual check found zero results for the paraphrase. This is a distinctive KJV clause from the cited resurrection statement; live-check it. |
| 31 | `body of christ` | 66 | **REPLACE** | `by one Spirit are we all baptized into one body` | 1 Corinthians 12:13 | The generic phrase is used in several contexts; the complete clause captures the source's baptism claim. |
| 36 | `the father also anoints us` | 73 | **REPLACE** | `hath anointed us` | 2 Corinthians 1:21 | Uses the KJV's actual wording instead of a paraphrase. |
| 39 | `day by day` | 84 | **REPLACE** | `the inward man is renewed day by day` | 2 Corinthians 4:16 | The current phrase is extremely broad; the full KJV clause identifies the intended renewal. |
| 41 | `through the word` | 89 | **DROP** | — | 2 Corinthians 5:7 | The proposed replacement described walking by faith, not receiving help through the inspired Word. The cited verse does not support the original claim; do not substitute an unrelated phrase merely to retain the candidate. |
| 43 | `fear of god` | 90 | **REPLACE** | `perfecting holiness in the fear of God` | 2 Corinthians 7:1 | Adds the distinctive surrounding KJV wording to narrow the generic phrase. |
| 44 | `is able to make all grace abound toward us` | 92 | **REPLACE** | `God is able to make all grace abound toward you` | 2 Corinthians 9:8 | Corrects the paraphrase's pronoun and restores the KJV wording. |
| 50 | `spiritual blessings in heavenly places that we have` | 110 | **REPLACE** | `blessed us with all spiritual blessings in heavenly places in Christ` | Ephesians 1:3 | Removes explanatory wording and restores the verse's exact sequence. |
| 51 | `through the holy spirit` | 110 | **CROSS-REFERENCE ONLY** | `sealed with that holy Spirit of promise` | Ephesians 1:13 | A distinct KJV phrase, but note that this is a related cross-reference, not Ephesians 1:3. Keep only if the source point is allowed to draw on that cross-reference. |
| 53 | `the working of his mighty power` | 116 | **REPLACE** | `the working of his mighty power` | Ephesians 1:19 | The phrase is already close to exact KJV wording; correct its source reference from Ephesians 1:18 to 1:19 and preserve it only if its one-verse result is confirmed. |
| 59 | `the manifold wisdom of god` | 124 | **REPLACE** | `the manifold wisdom of God` | Ephesians 3:10 | Exact KJV phrase. Correct the cited location: the phrase appears in verse 10, not verse 9. |
| 60 | `god because we are in christ` | 125 | **REPLACE** | `boldness and access with confidence` | Ephesians 3:12 | Uses the distinctive KJV phrase that expresses the source's access claim. |
| 61 | `christ may dwell in our hearts` | 127 | **REPLACE** | `that Christ may dwell in your hearts by faith` | Ephesians 3:17 | Restores the exact KJV clause. |
| 64 | `the love of christ which passeth knowledge` | 129 | **CONSOLIDATE — prefer #65** | `the love of Christ, which passeth knowledge` | Ephesians 3:19 | Already close to exact wording; use the actual verse phrase and check the citation (Ephesians 3:19, not 3:17). |
| 65 | `we may know the love of christ` | 129 | **REPLACE** | `to know the love of Christ, which passeth knowledge` | Ephesians 3:19 | Combines the distinctive KJV clause and removes the paraphrased opening. |
| 66 | `may be filled with all the fullness of god` | 130 | **REPLACE** | `filled with all the fulness of God` | Ephesians 3:19 | Uses the KJV spelling 'fulness' and removes explanatory words. |
| 68 | `the spirit gave us the offices of apostles` | 133 | **REPLACE** | `he gave some, apostles; and some, prophets` | Ephesians 4:11 | Uses the KJV wording. The verse says 'he gave'; attributing the offices directly to the Spirit is the source author's interpretation. |
| 70 | `the old man` | 136 | **CONSOLIDATE — duplicate of #71** | `put off concerning the former conversation the old man` | Ephesians 4:22 | Narrower than the generic phrase and matches the cited instruction. |
| 71 | `us put off the old man` | 136 | **REPLACE** | `put off concerning the former conversation the old man` | Ephesians 4:22 | Replaces the grammatical paraphrase with the exact KJV clause. |
| 73 | `thanksgiving to god` | 141 | **REPLACE** | `giving thanks always for all things unto God` | Ephesians 5:20 | Adds distinctive KJV wording to avoid unrelated thanksgiving references. |
| 74 | `strong in the lord` | 143 | **REPLACE** | `be strong in the Lord, and in the power of his might` | Ephesians 6:10 | Restores the full distinctive KJV clause. |
| 75 | `able to stand on the spiritual battlefield` | 145 | **REPLACE** | `having done all, to stand` | Ephesians 6:13 | Replaces the source author's metaphor 'spiritual battlefield' with the KJV's wording. |
| 80 | `becometh the gospel of christ` | 153 | **REPLACE** | `let your conversation be as it becometh the gospel of Christ` | Philippians 1:27 | The phrase is in verse 27, not verse 29; add its distinctive beginning. |
| 81 | `mind of christ` | 156 | **REPLACE** | `let this mind be in you, which was also in Christ Jesus` | Philippians 2:5 | The short phrase is ambiguous; the full KJV instruction is more precise. |
| 83 | `day of christ` | 158 | **REPLACE** | `holding forth the word of life; that I may rejoice in the day of Christ` | Philippians 2:16 | Adds the distinctive surrounding clause; 'day of Christ' alone has multiple contexts. |
| 84 | `christ and the power of his resurrection and the fellowship of his sufferings because he` | 160 | **REPLACE** | `that I may know him, and the power of his resurrection` | Philippians 3:10 | Removes the long explanatory tail and retains the exact KJV wording. |
| 86 | `fashioned like unto christ's glorious body` | 164 | **REPLACE** | `fashioned like unto his glorious body` | Philippians 3:21 | Corrects 'Christ's' to the KJV pronoun 'his'. |
| 87 | `should rejoice in the lord` | 165 | **REPLACE** | `Rejoice in the Lord alway` | Philippians 4:4 | Uses the actual KJV imperative and spelling. |
| 88 | `one another in the spirit` | 167 | **REPLACE** | `your love in the Spirit` | Colossians 1:8 | The source statement is about believers' love in the Spirit; the cited verse's actual phrase is shorter and more exact. |
| 94 | `wills that all things consist by christ` | 174 | **REPLACE** | `by him all things consist` | Colossians 1:17 | Restores the exact KJV wording and removes explanatory phrasing. |
| 96 | `seek those things that are above` | 179 | **REPLACE** | `seek those things which are above` | Colossians 3:1 | Corrects 'that' to the KJV's 'which'. |
| 97 | `do all things heartly` | 183 | **REPLACE** | `whatsoever ye do, do it heartily, as to the Lord` | Colossians 3:23 | Corrects the misspelling and restores the KJV clause. |
| 98 | `we shall receive the reward of the inheritance` | 184 | **REPLACE** | `of the Lord ye shall receive the reward of the inheritance` | Colossians 3:24 | Uses the exact verse wording, including its opening phrase. |
| 99 | `the gospel even in the worst of circumstances` | 185 | **REPLACE** | `that I may make it manifest, as I ought to speak` | Colossians 4:4 | Removes the source author's situational paraphrase and anchors the search to the KJV verse. |
| 101 | `be with grace seasoned with salt truth` | 187 | **REPLACE** | `speech be alway with grace, seasoned with salt` | Colossians 4:6 | Restores the KJV clause; 'truth' is not part of this verse's wording. |
| 102 | `labor of love and patience of hope` | 188 | **REPLACE** | `work of faith, and labour of love, and patience of hope` | 1 Thessalonians 1:3 | Adds the first element of the exact KJV triad. |
| 104 | `election of god` | 189 | **REPLACE** | `knowing, brethren beloved, your election of God` | 1 Thessalonians 1:4 | Adds the distinctive opening of the verse; correct the source citation from 1:3 to 1:4. |
| 105 | `life and immortality` | 190 | **REPLACE** | `brought life and immortality to light through the gospel` | 2 Timothy 1:10 | The source cites 1 Thessalonians 1:5 and 2 Timothy 1:10; the exact phrase is in 2 Timothy 1:10, not 1 Thessalonians. |
| 106 | `the spirit through the power of the gospel` | 191 | **REPLACE** | `our gospel came not unto you in word only, but also in power, and in the Holy Ghost` | 1 Thessalonians 1:5 | Uses the actual KJV clause rather than a compressed paraphrase. |
| 114 | `father and christ` | 209 | **REPLACE** | `everlasting consolation and good hope through grace` | 2 Thessalonians 2:16 | Removes the common names and retains the distinctive benefit named in the verse. |
| 120 | `stirring up the gift` | 229 | **REPLACE** | `stir up the gift of God, which is in thee` | 2 Timothy 1:6 | Corrects the gerund paraphrase to the KJV imperative. |
| 122 | `hold fast the form of sound words enabling` | 231 | **REPLACE — LIVE VALIDATED** | `the Holy Ghost which dwelleth in us` | 2 Timothy 1:14 | One usable BLB result, 2Ti 1:14. Directly captures the Holy Ghost's role in keeping the good thing committed. Retain the 2Ti 1:13 phrase separately only if the instruction to hold fast sound words is independently needed. |
| 128 | `the last days` | 239 | **REPLACE** | `in the last days perilous times shall come` | 2 Timothy 3:1 | The current phrase is broad; the complete KJV opening narrows it. |
| 130 | `good works` | 243 | **REPLACE** | `in all things shewing thyself a pattern of good works` | Titus 2:7 | Adds the distinctive KJV instruction rather than a common topic phrase. |
| 132 | `grace of god` | 244 | **REPLACE — LIVE VALIDATED** | `teaching us that, denying ungodliness and worldly lusts` | Titus 2:12 | One usable BLB result, Tit 2:12. Directly anchors the claim about what grace teaches; keep Titus 2:11 separately only if the salvation-appearing claim is also intended. |
| 134 | `affirm constantly that we should be careful to maintain good works` | 247 | **REPLACE** | `that they which have believed in God might be careful to maintain good works` | Titus 3:8 | Replaces the paraphrase with the verse's actual wording. |
| 135 | `every good thing` | 248 | **REPLACE** | `every good thing which is in you in Christ Jesus` | Philemon 1:6 | Restores the distinctive KJV clause. The source's 'Phil. 6' reference should be corrected to Philemon 1:6. |

### Duplicate handling

1. **#23/#24:** both query “put ye on the Lord Jesus Christ” and return Romans 13:14. Keep one query; do not count it twice.
2. **#70/#71:** both query “put off concerning the former conversation the old man” and return Ephesians 4:22. Keep one query.
3. **#64/#65:** both return Ephesians 3:19. Prefer the longer query “to know the love of Christ, which passeth knowledge”; discard the shorter duplicate.

### Three IMPROVE candidates dropped

| # | Original phrase | Point | Action | Proposed replacement | Reference | Reason |
|---:|---|---:|---|---|---|---|
| 3 | `joy in god` | 8 | **DROP** | `—` | Romans 5:5 | The source statement is about God's love being shed abroad, not joy. Do not retain this phrase for this source point. |
| 5 | `into jesus christ` | 8 | **DROP** | `—` | Romans 5:5 | This wording does not express the cited source claim in Romans 5:5. |
| 41 | `through the word` | 89 | **DROP** | — | 2 Corinthians 5:7 | The proposed replacement described walking by faith, not receiving help through the inspired Word. The cited verse does not support the original claim; do not substitute an unrelated phrase merely to retain the candidate. |

## C. Original four REJECT candidates

| # | Phrase | Source point | Prior BLB result count | Initial reason |
|---:|---|---:|---:|---|
| 19 | `by jesus christ` | 34 | 57 | too general; use a distinctive phrase from the intended source verse |
| 55 | `the father through the spirit` | 117 | 2 | made us sit together in heavenly places (Ephesians 2:6) |
| 56 | `all the saints` | 120 | 29 | fellowcitizens with the saints (Ephesians 2:19) |
| 62 | `will of god` | 127 | 300 | too broad alone; use the longer local wording from the intended passage |

## D. Source-context corrections required

These are substantive content corrections, not merely search-string adjustments. A matching phrase must not be used to imply that a verse explicitly says more than it does.

The following source claims should be rewritten or qualified, rather than treating a matching search result as proof of the whole statement:

- **Romans 8:5 (source point 22):** the verse contrasts minding the flesh with minding the Spirit; it does not explicitly say “the Father's will”.
- **Romans 8:30 (point 35):** the verse says the called are glorified; it does not state the full Father–Christ–Spirit agency described in the source.
- **2 Corinthians 1:21 (point 73):** God is said to establish and anoint believers in Christ; the verse does not explicitly name the Spirit as the agent.
- **Ephesians 1:3 (point 110):** the verse says God blessed believers in Christ; it does not by itself state the full trinitarian agency in the source point. Ephesians 1:13 is a separate cross-reference about sealing with the Holy Spirit.
- **Ephesians 4:11–12 (point 133):** the context identifies Christ as the giver of ministry gifts; do not attribute the giving directly to the Spirit on the basis of this passage.
- **Philippians 3:21 (point 164):** the Lord Jesus Christ is the one who will change our vile body; the cited verse does not identify the Spirit as the agent.
- **Colossians 1:17 (point 174):** the verse says all things consist by Christ; it does not say “the Father wills” this through the Spirit.
- **1 Thessalonians 1:5 (point 191):** the verse describes how the gospel came to the Thessalonians, not a direct instruction that believers approach others in the Spirit.
- **2 Thessalonians 2:16 (point 209):** the verse attributes consolation and hope to the Lord Jesus Christ and God the Father; it does not mention the Spirit as the means.
- **2 Timothy 1:6 (point 229):** correct “gift of grace” to “gift of God” and correct the reference to 2 Timothy 1:6. 1 Timothy 1:6 is not the stirring-up passage.
- **Philemon 1:6 (point 248):** the verse concerns communication of faith and acknowledging every good thing in Christ; it does not say the Spirit energizes other believers.

Other partial matches are noted row-by-row above. They may remain as useful search anchors if their source statements are narrowed to what the cited verses and immediate contexts actually say.

Additional corrections and qualifications confirmed during live review:

| Source point | Reference / phrase | Required correction or qualification |
|---:|---|---|
| 116 | “the working of his mighty power” | Correct the phrase reference to Ephesians 1:19; read through verse 20 for the resurrection-power context. |
| 124 | “the manifold wisdom of God” | Correct Ephesians 3:9 to Ephesians 3:10. |
| 129–130 | Love of Christ / fulness of God | Both are Ephesians 3:19, not 3:17. Consolidate duplicate love-of-Christ queries. |
| 153 | “becometh the gospel of Christ” | Correct Philippians 1:29 to Philippians 1:27. |
| 189 | “your election of God” | Correct 1 Thessalonians 1:3 to 1:4. |
| 190 | “life and immortality” | The exact wording is 2 Timothy 1:10; do not attribute it to 1 Thessalonians 1:5. |
| 229 | “stir up the gift” | Correct the description to “gift of God” and the reference to 2 Timothy 1:6, not 1 Timothy 1:6. |
| 244 | Grace teaching | Titus 2:11 is the salvation-appearing clause; Titus 2:12 is the direct “teaching us” clause. Retain the latter as the anchor for a teaching claim. |
| 248 | “every good thing which is in you in Christ Jesus” | Correct “Phil. 6” to Philemon 1:6. The verse concerns communication of faith and acknowledging every good thing in Christ, not a direct statement that the Spirit energizes others. |

## E. Live BLB validation summary

- Original refined batch: **59/59** completed successfully, HTTP 200, with usable verse links.
- Distinct query strings in that batch: 57; duplicate metadata mapping issues were documented and manually reconciled.
- “raised up Christ from the dead” → Romans 8:11 and Romans 6:4 (2 results). This is narrower than the earlier six-result search, but Colossians 2:12 was not returned.
- “keep by the Holy Ghost which dwelleth in us” initially produced an incomplete page shell; that response was treated as inconclusive.
- “teaching us that, denying ungodliness and worldly lusts” → Titus 2:12 (1 result).
- Final retry: “the Holy Ghost which dwelleth in us” → 2 Timothy 1:14 (1 result, HTTP 200, 8 occurrences, no navigation error). The captured Primary result includes the complete KJV sentence about keeping the good thing committed by the Holy Ghost.

All three targeted refinements are validated. The successful shorter 2 Timothy 1:14 query supersedes the inconclusive longer-query attempt.

## F. Implementation boundary and remaining work

1. This consolidation is a content-review artifact only. **No production changes are authorised or made.**
2. Keep PR #1486 and PR #1490 draft and unmerged.
3. Do not use kjv-corpus-verses.js as a substitute for the actual BLB Criteria Search evidence.
4. Do not introduce unconditional splitting on “and”. Preserve the unsplit baseline and compare retained/lost/new phrases if that separate experiment is revisited.
5. Before any production implementation is considered, review the 70 provisional KEEP entries against their exact source-point wording and apply the source-context corrections above. The 59 replacement queries have been checked for BLB retrieval, but a successful search alone does not certify the entire source claim.
6. No merge, release, version bump, or production-routing change is included.

## Source artifacts

- [Initial relevance review](relevance-review.md)
- [Refined KJV phrase candidates](refined-phrase-candidates.md)
- [Live refined phrase validation review](refined-phrase-validation-review.md)
- [Original 59-phrase BLB input](refined-phrase-validation-input.json)
- Targeted follow-up and retry evidence is retained in the diagnostics branch and local validation output folders.
