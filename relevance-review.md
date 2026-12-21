# PR #1486 — Phrase relevance review

**Scope:** 136 experimental phrase candidates from PR #1486, checked against actual BLB KJV Criteria Search captures in `checkpoint.json` and the original 250-point source text. The four baseline-only phrases are excluded. No production files or routing were changed.

**Decision counts:** 70 KEEP · 62 IMPROVE · 4 REJECT.

**Method:** KEEP requires a focused result set with a source-cited passage present (or manual confirmation of an exact result). IMPROVE means the phrase is potentially useful but broad, paraphrased, or not demonstrably connected to the cited passage. REJECT means the current phrase is too generic to serve as a useful candidate for that source point. Result count alone is not a quality score. Source-point assignment can span adjacent statements; an uncited but relevant passage may still be valid.

**Manual parser resolutions:** `created all things` = two exact phrase results; `the father will resurrect us` = zero Primary results. Both were manually checked by the user and are accounted for.

## Phrase-by-phrase decisions

| # | Phrase | Source point | Decision | BLB verses | Cited source reference found | Suggested action |
|---:|---|---:|---|---:|---|---|
| 1 | `created all things` | 3 | **KEEP** | manual | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 2 | `his eternal power` | 3 | **KEEP** | 1 | Rom 1:20 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 3 | `joy in god` | 8 | **IMPROVE** | 12 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 4 | `love of god` | 8 | **IMPROVE** | 43 | Rom 5:5 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 5 | `into jesus christ` | 8 | **IMPROVE** | 7 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 6 | `eternal life` | 14 | **IMPROVE** | 30 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 7 | `newness of life` | 15 | **KEEP** | 1 | Rom 6:4 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 8 | `our old man` | 16 | **KEEP** | 2 | Rom 6:6 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 9 | `fruit unto holiness` | 18 | **KEEP** | 1 | Rom 6:22 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 10 | `sin and death` | 20 | **IMPROVE** | 10 | Rom 8:2 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 11 | `the law through love` | 21 | **IMPROVE** | 0 | — | righteousness of the law (Romans 8:4) |
| 12 | `the father's will` | 22 | **IMPROVE** | 14 | — | not a reliable phrase for the cited Romans 8:5 context; try mind of the Spirit (Romans 8:5–6) |
| 13 | `sons of god` | 28 | **IMPROVE** | 72 | Rom 8:14 | sons of God (Romans 8:14) — keep only if the intended result can be prioritised |
| 14 | `adoption because he will` | 29 | **IMPROVE** | 0 | — | Spirit of adoption (Romans 8:15) |
| 15 | `we cry abba father` | 29 | **KEEP** | 1 | Rom 8:15 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 16 | `children of god` | 30 | **IMPROVE** | 136 | Rom 8:16 | children of God (Romans 8:16) — keep only if the intended result can be prioritised |
| 17 | `the manifestation of the sons of god` | 31 | **KEEP** | 1 | Rom 8:19 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 18 | `until the redemption of our physical bodies` | 32 | **IMPROVE** | 0 | — | redemption of our body (Romans 8:23) |
| 19 | `by jesus christ` | 34 | **REJECT** | 57 | — | too general; use a distinctive phrase from the intended source verse |
| 20 | `christ through the spirit` | 35 | **IMPROVE** | 5 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 21 | `casting away of israel` | 39 | **IMPROVE** | 0 | — | casting away (Romans 11:15) |
| 22 | `the higher powers` | 43 | **KEEP** | 1 | Rom 13:1 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 23 | `able to put on the lord` | 44 | **IMPROVE** | 0 | — | put on the Lord Jesus Christ (Romans 13:14) |
| 24 | `lord jesus christ` | 44 | **IMPROVE** | 105 | Rom 13:14 | put on the Lord Jesus Christ (Romans 13:14) |
| 25 | `follow after the things` | 49 | **KEEP** | 2 | Rom 14:19 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 26 | `things wherewith one may edify another` | 49 | **KEEP** | 1 | Rom 14:19 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 27 | `joy and peace` | 52 | **KEEP** | 4 | Rom 15:13 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 28 | `spiritual things with spiritual` | 58 | **KEEP** | 1 | 1Co 2:13 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 29 | `the father will resurrect us` | 62 | **IMPROVE** | manual | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 30 | `joined unto the lord` | 63 | **KEEP** | 3 | 1Co 6:17 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 31 | `body of christ` | 66 | **IMPROVE** | 15 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 32 | `pray with the spirit` | 68 | **KEEP** | 4 | 1Co 14:15 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 33 | `sing with the spirit` | 69 | **KEEP** | 1 | 1Co 14:15 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 34 | `the god of all comfort` | 70 | **KEEP** | 3 | 2Co 1:3, 2Co 1:4 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 35 | `promises of god` | 71 | **KEEP** | 5 | 2Co 1:20 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 36 | `the father also anoints us` | 73 | **IMPROVE** | 0 | — | anointed us (2 Corinthians 1:21) |
| 37 | `triumph in christ` | 77 | **KEEP** | 1 | 2Co 2:14 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 38 | `the light of the knowledge of the glory of god` | 82 | **KEEP** | 1 | 2Co 4:6 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 39 | `day by day` | 84 | **IMPROVE** | 116 | 2Co 4:16 | the inward man (2 Corinthians 4:16) |
| 40 | `the inward man` | 84 | **KEEP** | 3 | 2Co 4:16 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 41 | `through the word` | 89 | **IMPROVE** | 4 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 42 | `cleanse ourselves from all filthiness of flesh` | 90 | **KEEP** | 1 | 2Co 7:1 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 43 | `fear of god` | 90 | **IMPROVE** | 68 | 2Co 7:1 | perfecting holiness in the fear of God (2 Corinthians 7:1) |
| 44 | `is able to make all grace abound toward us` | 92 | **IMPROVE** | 0 | — | make all grace abound (2 Corinthians 9:8) |
| 45 | `always having all sufficiency in all things` | 93 | **KEEP** | 1 | 2Co 9:8 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 46 | `may abound to every good work` | 94 | **KEEP** | 1 | 2Co 9:8 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 47 | `hearts crying abba father` | 101 | **KEEP** | 1 | Gal 4:6 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 48 | `children of promise` | 102 | **KEEP** | 2 | Gal 4:28 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 49 | `wait for the hope of righteousness` | 104 | **KEEP** | 1 | Gal 5:5 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 50 | `spiritual blessings in heavenly places that we have` | 110 | **IMPROVE** | 0 | — | spiritual blessings (Ephesians 1:3) |
| 51 | `through the holy spirit` | 110 | **IMPROVE** | 0 | — | sealed with that holy Spirit (Ephesians 1:13) |
| 52 | `wisdom and revelation` | 112 | **KEEP** | 1 | Eph 1:17 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 53 | `the working of his mighty power` | 116 | **IMPROVE** | 1 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 54 | `made us sit together in heavenly places in christ` | 117 | **KEEP** | 1 | Eph 2:6 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 55 | `the father through the spirit` | 117 | **REJECT** | 2 | — | made us sit together in heavenly places (Ephesians 2:6) |
| 56 | `all the saints` | 120 | **REJECT** | 29 | — | fellowcitizens with the saints (Ephesians 2:19) |
| 57 | `holy temple in the lord` | 120 | **KEEP** | 4 | Eph 2:21 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 58 | `his holy apostles` | 121 | **KEEP** | 1 | Eph 3:5 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 59 | `the manifold wisdom of god` | 124 | **IMPROVE** | 1 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 60 | `god because we are in christ` | 125 | **IMPROVE** | 0 | — | boldness and access (Ephesians 3:12) |
| 61 | `christ may dwell in our hearts` | 127 | **IMPROVE** | 0 | — | dwell in your hearts by faith (Ephesians 3:17) |
| 62 | `will of god` | 127 | **REJECT** | 300 | — | too broad alone; use the longer local wording from the intended passage |
| 63 | `rooted and grounded` | 128 | **KEEP** | 1 | Eph 3:17 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 64 | `the love of christ which passeth knowledge` | 129 | **IMPROVE** | 1 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 65 | `we may know the love of christ` | 129 | **IMPROVE** | 0 | — | love of Christ (Ephesians 3:19) |
| 66 | `may be filled with all the fullness of god` | 130 | **IMPROVE** | 0 | — | filled with all the fulness of God (Ephesians 3:19) |
| 67 | `do exceeding abundantly above` | 131 | **KEEP** | 1 | Eph 3:20 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 68 | `the spirit gave us the offices of apostles` | 133 | **IMPROVE** | 0 | — | gave some, apostles (Ephesians 4:11) |
| 69 | `itself in love` | 135 | **KEEP** | 1 | Eph 4:16 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 70 | `the old man` | 136 | **IMPROVE** | 40 | Eph 4:22, Col 3:9 | put off the old man (Ephesians 4:22) |
| 71 | `us put off the old man` | 136 | **IMPROVE** | 0 | — | put off concerning the former conversation the old man (Ephesians 4:22) |
| 72 | `in all goodness` | 139 | **KEEP** | 4 | Eph 5:9 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 73 | `thanksgiving to god` | 141 | **IMPROVE** | 4 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 74 | `strong in the lord` | 143 | **IMPROVE** | 25 | Eph 6:10 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 75 | `able to stand on the spiritual battlefield` | 145 | **IMPROVE** | 0 | — | stand therefore (Ephesians 6:14) |
| 76 | `until the day of jesus christ` | 148 | **KEEP** | 1 | Phl 1:6 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 77 | `abound yet more` | 149 | **KEEP** | 1 | Phl 1:9 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 78 | `approve things that are excellent` | 150 | **KEEP** | 1 | Phl 1:10 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 79 | `be sincere and without offence` | 151 | **KEEP** | 1 | Phl 1:10 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 80 | `becometh the gospel of christ` | 153 | **IMPROVE** | 1 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 81 | `mind of christ` | 156 | **IMPROVE** | 7 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 82 | `blameless and harmless` | 157 | **KEEP** | 1 | Phl 2:15 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 83 | `day of christ` | 158 | **IMPROVE** | 9 | Phl 2:16 | day of Christ (Philippians 2:16) — narrow by adding nearby distinctive wording |
| 84 | `christ and the power of his resurrection and the fellowship of his sufferings because he` | 160 | **IMPROVE** | 0 | — | power of his resurrection (Philippians 3:10) |
| 85 | `press toward the mark` | 162 | **KEEP** | 1 | Phl 3:14 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 86 | `fashioned like unto christ's glorious body` | 164 | **IMPROVE** | 0 | — | fashioned like unto his glorious body (Philippians 3:21) |
| 87 | `should rejoice in the lord` | 165 | **IMPROVE** | 0 | — | rejoice in the Lord alway (Philippians 4:4) |
| 88 | `one another in the spirit` | 167 | **IMPROVE** | 1 | — | love one another with a pure heart fervently (1 Peter 1:22) — verify this matches the intended claim |
| 89 | `be filled with the knowledge of his will` | 168 | **KEEP** | 1 | Col 1:9 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 90 | `walk worthy of the lord` | 169 | **KEEP** | 2 | Col 1:10 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 91 | `strengthened with all might` | 170 | **KEEP** | 2 | Col 1:11 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 92 | `delivered us from the power of darkness` | 171 | **KEEP** | 1 | Col 1:13 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 93 | `translated us into the kingdom of his dear son` | 172 | **KEEP** | 1 | Col 1:13 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 94 | `wills that all things consist by christ` | 174 | **IMPROVE** | 0 | — | by him all things consist (Colossians 1:17) |
| 95 | `holy and unblameable` | 175 | **KEEP** | 1 | Col 1:22 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 96 | `seek those things that are above` | 179 | **IMPROVE** | 0 | — | seek those things which are above (Colossians 3:1) |
| 97 | `do all things heartly` | 183 | **IMPROVE** | 0 | — | whatsoever ye do, do it heartily (Colossians 3:23) |
| 98 | `we shall receive the reward of the inheritance` | 184 | **IMPROVE** | 0 | — | reward of the inheritance (Colossians 3:24) |
| 99 | `the gospel even in the worst of circumstances` | 185 | **IMPROVE** | 0 | — | door of utterance (Colossians 4:3) |
| 100 | `walk in wisdom` | 186 | **KEEP** | 1 | Col 4:5 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 101 | `be with grace seasoned with salt truth` | 187 | **IMPROVE** | 0 | — | speech be alway with grace, seasoned with salt (Colossians 4:6) |
| 102 | `labor of love and patience of hope` | 188 | **IMPROVE** | 0 | — | work of faith, and labour of love, and patience of hope (1 Thessalonians 1:3) |
| 103 | `work of faith` | 188 | **KEEP** | 2 | 1Th 1:3 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 104 | `election of god` | 189 | **IMPROVE** | 2 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 105 | `life and immortality` | 190 | **IMPROVE** | 2 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 106 | `the spirit through the power of the gospel` | 191 | **IMPROVE** | 1 | — | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 107 | `good word and work` | 197 | **KEEP** | 1 | 2Th 2:17 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 108 | `stand fast in the lord` | 198 | **KEEP** | 2 | 1Th 3:8 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 109 | `abstain from all appearance of evil` | 203 | **KEEP** | 1 | 1Th 5:22 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 110 | `be preserved blameless` | 204 | **KEEP** | 1 | 1Th 5:23 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 111 | `the mystery of iniquity` | 207 | **KEEP** | 1 | 2Th 2:7 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 112 | `gospel to the obtaining of the glory of christ` | 208 | **KEEP** | 1 | 2Th 2:14 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 113 | `everlasting consolation and good hope` | 209 | **KEEP** | 1 | 2Th 2:16 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 114 | `father and christ` | 209 | **IMPROVE** | 37 | 2Th 2:16 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 115 | `hearts into the love of god` | 210 | **KEEP** | 1 | 2Th 3:5 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 116 | `charity out of a` | 211 | **KEEP** | 2 | 1Ti 1:5 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 117 | `nourished up in the words of faith` | 221 | **KEEP** | 1 | 1Ti 4:6 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 118 | `follow after righteousness` | 227 | **KEEP** | 2 | 1Ti 6:11 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 119 | `fight the good fight of faith` | 228 | **KEEP** | 1 | 1Ti 6:12 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 120 | `stirring up the gift` | 229 | **IMPROVE** | 0 | — | stir up the gift of God (2 Timothy 1:6) |
| 121 | `god hath not given us the spirit of fear` | 230 | **KEEP** | 1 | 2Ti 1:7 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 122 | `hold fast the form of sound words enabling` | 231 | **IMPROVE** | 0 | — | hold fast the form of sound words (2 Timothy 1:13) |
| 123 | `be strong in the grace that is in christ jesus` | 232 | **KEEP** | 1 | 2Ti 2:1 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 124 | `to faithful men` | 233 | **KEEP** | 3 | 2Ti 2:2 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 125 | `foundation of god` | 237 | **KEEP** | 4 | 2Ti 2:19 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 126 | `be gentle unto all men` | 238 | **KEEP** | 2 | 2Ti 2:24 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 127 | `in meekness instructing those that oppose themselves` | 238 | **KEEP** | 1 | 2Ti 2:25 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 128 | `the last days` | 239 | **IMPROVE** | 9 | 2Ti 3:1 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 129 | `the aged men` | 242 | **KEEP** | 5 | Tit 2:2 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 130 | `good works` | 243 | **IMPROVE** | 23 | Tit 2:7 | a pattern of good works (Titus 2:7) |
| 131 | `a pattern of good works` | 243 | **KEEP** | 1 | Tit 2:7 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 132 | `grace of god` | 244 | **IMPROVE** | 43 | Tit 2:11 | grace of God that bringeth salvation (Titus 2:11) |
| 133 | `the washing of regeneration` | 246 | **KEEP** | 1 | Tit 3:5 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |
| 134 | `affirm constantly that we should be careful to maintain good works` | 247 | **IMPROVE** | 0 | — | maintain good works (Titus 3:8) |
| 135 | `every good thing` | 248 | **IMPROVE** | 7 | — | every good thing which is in you in Christ Jesus (Philemon 1:6) |
| 136 | `discerner of the thoughts and intents of the heart` | 250 | **KEEP** | 1 | Heb 4:12 | Use the shortest distinctive KJV wording from the cited verse; avoid explanatory words not present in the verse. |

## Decision guidance

- **KEEP** means retain as a candidate for further testing, not automatically wire into production routing.
- **IMPROVE** means rewrite using the KJV's actual wording, then repeat the live BLB search. For broad results, prefer a distinctive clause over a generic theological topic.
- **REJECT** means remove the current phrase from the candidate set; the underlying source point may still be represented by a better phrase.
- The existing `referenceLabel` is included only as traceability metadata in the source fixture; it does not override this review.

## Limitations

The capture stores verse references and a bounded set of returned passages. It does not provide a complete semantic judgement of every verse in every result set. This review therefore distinguishes confirmed source-reference matches from broad or unconfirmed results; it does not claim that every other returned verse is irrelevant.
