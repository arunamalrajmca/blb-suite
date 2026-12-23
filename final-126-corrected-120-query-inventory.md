# Corrected final KJV phrase-query inventory — 119 distinct intents

**Controlling status:** This inventory supersedes the earlier 126-query / 121-intent working summary. It applies the user's no-`and` Criteria rule and the source-context decisions recorded on 2026-12-22. It is a diagnostic research inventory only; it does not implement production routing or authorize a merge.

## Recalculation

| Step | Count | Explanation |
|---|---:|---|
| Historical working set | 126 | 70 original KEEP queries + 56 unique replacement queries |
| Affected by `and` rule | 18 | 9 original KEEP phrases + 9 refined replacement phrases |
| Corrected set before semantic consolidation | 123 | Replace all 9 KEEP phrases with contextually selected no-`and` anchors; add 6 distinct replacement queries; reuse the existing `work of faith` query; merge the two point-209 entries into one `good hope through grace` query; exclude the overly broad point-191 candidate |
| Remaining semantic duplicate rows removed | 3 | Points 29, 84 and 243 |
| Removed after approved source-mapping review | 1 | Former row 7 / point 43 (`the higher powers`); point 43 is removed from the numbered Holy Spirit action list |
| **Corrected distinct query intents** | **119** | 66 KEEP-lineage rows + 53 refined-replacement rows |

The earlier five-pair consolidation is superseded. The point-188 triad is now excluded because it contains `and`; the existing KEEP phrase `work of faith` remains. The point-209 entries resolve to one query, `good hope through grace`. Only three cross-row semantic duplicate pairs remain.

## Three remaining semantic consolidations

| Source point | Remove | Keep | Reason |
|---:|---|---|---|
| 29 | Original KEEP 15: `we cry abba father` | Refined replacement 14: `the Spirit of adoption, whereby we cry, Abba, Father` | Same Romans 8:15 adoption/Abba clause; keep the fuller KJV wording. |
| 84 | Original KEEP 40: `the inward man` | Refined replacement 39: `the inward man is renewed day by day` | Same 2 Corinthians 4:16 renewal clause; keep the fuller phrase. |
| 243 | Original KEEP 131: `a pattern of good works` | Refined replacement 130: `in all things shewing thyself a pattern of good works` | Same Titus 2:7 clause; keep the fuller KJV phrase. |

## Dispositions for the 18 affected entries

### Original KEEP phrases — nine contextual replacements

| KEEP row | Source point | Prior phrase | Corrected query | Live BLB evidence |
|---:|---:|---|---|---|
| 27 | 52 | `joy and peace` | `peace in believing` | 1 verse: Rom 15:13 |
| 52 | 112 | `wisdom and revelation` | `revelation in the knowledge of him` | 1 verse: Eph 1:17 |
| 63 | 128 | `rooted and grounded` | `grounded in love` | 1 verse: Eph 3:17 |
| 79 | 151 | `be sincere and without offence` | `without offence till the day of christ` | 1 verse: Phl 1:10 |
| 82 | 157 | `blameless and harmless` | `in the midst of a crooked` | 1 verse: Phl 2:15 |
| 95 | 175 | `holy and unblameable` | `unreproveable in his sight` | 1 verse: Col 1:22 |
| 107 | 197 | `good word and work` | `in every good word` | 1 verse: 2Th 2:17 |
| 113 | 209 | `everlasting consolation and good hope` | `good hope through grace` | 1 verse: 2Th 2:16 |
| 136 | 250 / Appendix B | `discerner of the thoughts and intents of the heart` | `discerner of the thoughts` | 1 verse: Heb 4:12 |

These are partial anchors where indicated by the source context. For example, `peace in believing` does not independently search the separate abounding-in-hope clause; `in every good word` does not search the separate work clause; and Hebrews 4:12's discerner phrase validates only that illustration in Appendix B.

### Refined replacements — six new queries, one reuse, one exclusion, one merge

| Replacement row | Source point | Prior phrase | Corrected disposition | Live BLB evidence |
|---:|---:|---|---|---|
| 60 | 125 | `boldness and access with confidence` | `access with confidence` | 1 verse: Eph 3:12 |
| 68 | 133 | `he gave some, apostles; and some, prophets` | `he gave some apostles` | 1 verse: Eph 4:11; source attribution is to the ascended Christ |
| 74 | 143 | `be strong in the Lord, and in the power of his might` | `be strong in the lord` | 10 verses; Eph 6:10 found. Usable, but not a single-result search. |
| 84 | 160 | `that I may know him, and the power of his resurrection` | `the power of his resurrection` | 1 verse: Phl 3:10; partial anchor only |
| 102 | 188 | `work of faith, and labour of love, and patience of hope` | Reuse the existing KEEP query `work of faith`; do not add the triad. | Existing KEEP live evidence preserved: 1Th 1:3 found |
| 105 | 190 | `brought life and immortality to light through the gospel` | `immortality to light through the gospel` | 1 verse: 2Ti 1:10; partial anchor only |
| 106 | 191 | `our gospel came not unto you in word only, but also in power, and in the Holy Ghost` | Exclude; `in the holy ghost` returned 31 verses and is too broad. | 1Th 1:5 was among the results, but the query is not retained. |
| 114 | 209 | `everlasting consolation and good hope through grace` | Merge with the KEEP-row correction `good hope through grace`; count once. | 1 verse: 2Th 2:16 |
| 132 | 244 | `teaching us that, denying ungodliness and worldly lusts` | `teaching us that denying ungodliness` | 1 verse: Tit 2:12; partial anchor only |

## Validation evidence

- 28-query contextual no-`and` diagnostic: [GitHub Actions run 51055142981](https://github.com/arunamalrajmca/blb-suite/actions/runs/51055142981). Its 28 independently tracked searches completed successfully.
- Four-query follow-up: [run 51057522253](https://github.com/arunamalrajmca/blb-suite/actions/runs/51057522253), successful.
- Three-query follow-up: [run 51058476951](https://github.com/arunamalrajmca/blb-suite/actions/runs/51058476951), successful.
- Ephesians 6:10 casing-corrected follow-up: [run 51065677491](https://github.com/arunamalrajmca/blb-suite/actions/runs/51065677491), successful. It also rechecked three already-passed phrases; their prior evidence remains preserved.
- The uppercase-only Ephesians 6:10 test attempt failed at the case-sensitive corpus assertion before live BLB navigation; the query was normalized to lowercase and passed in run 51065677491. Do not count the earlier failed attempt as a BLB failure.

## Complete corrected inventory

| # | Lineage | Source point | Prior query | Corrected query | Expected / confirmed reference | Search evidence | Disposition |
|---:|---|---:|---|---|---|---|---|
| 1 | Original KEEP 1 | 3 | — | `created all things` | — | Previously validated; prior evidence preserved | PARTIAL |
| 2 | Original KEEP 2 | 3 | — | `his eternal power` | Rom 1:20 | Previously validated; prior evidence preserved | PARTIAL |
| 3 | Original KEEP 7 | 15 | — | `newness of life` | Rom 6:4 | Previously validated; prior evidence preserved | SUPPORTED |
| 4 | Original KEEP 8 | 16 | — | `our old man` | Rom 6:6 | Previously validated; prior evidence preserved | QUALIFY |
| 5 | Original KEEP 9 | 18 | — | `fruit unto holiness` | Rom 6:22 | Previously validated; prior evidence preserved | SUPPORTED |
| 6 | Original KEEP 17 | 31 | — | `the manifestation of the sons of god` | Rom 8:19 | Previously validated; prior evidence preserved | QUALIFY |
| 7 | Original KEEP 25 | 49 | — | `follow after the things` | Rom 14:19 | Previously validated; prior evidence preserved | SUPPORTED |
| 8 | Original KEEP 26 | 49 | — | `things wherewith one may edify another` | Rom 14:19 | Previously validated; prior evidence preserved | SUPPORTED |
| 9 | Original KEEP 27 | 52 | `joy and peace` | `peace in believing` | Rom 15:13 | 1 verse | REPLACED — contextual no-and anchor |
| 10 | Original KEEP 28 | 58 | — | `spiritual things with spiritual` | 1Co 2:13 | Previously validated; prior evidence preserved | SUPPORTED |
| 11 | Original KEEP 30 | 63 | — | `joined unto the lord` | 1Co 6:17 | Previously validated; prior evidence preserved | SUPPORTED |
| 12 | Original KEEP 32 | 68 | — | `pray with the spirit` | 1Co 14:15 | Previously validated; prior evidence preserved | SUPPORTED |
| 13 | Original KEEP 33 | 69 | — | `sing with the spirit` | 1Co 14:15 | Previously validated; prior evidence preserved | SUPPORTED |
| 14 | Original KEEP 34 | 70 | — | `the god of all comfort` | 2Co 1:3, 2Co 1:4 | Previously validated; prior evidence preserved | PARTIAL |
| 15 | Original KEEP 35 | 71 | — | `promises of god` | 2Co 1:20 | Previously validated; prior evidence preserved | PARTIAL |
| 16 | Original KEEP 37 | 77 | — | `triumph in christ` | 2Co 2:14 | Previously validated; prior evidence preserved | PARTIAL |
| 17 | Original KEEP 38 | 82 | — | `the light of the knowledge of the glory of god` | 2Co 4:6 | Previously validated; prior evidence preserved | PARTIAL |
| 18 | Original KEEP 42 | 90 | — | `cleanse ourselves from all filthiness of the flesh` | 2Co 7:1 | Previously validated; prior evidence preserved | PARTIAL |
| 19 | Original KEEP 45 | 92 | — | `always having all sufficiency in all things` | 2Co 9:8 | Previously validated; prior evidence preserved | PARTIAL |
| 20 | Original KEEP 46 | 92 | — | `may abound to every good work` | 2Co 9:8 | Previously validated; prior evidence preserved | PARTIAL |
| 21 | Original KEEP 47 | 101 | — | `hearts crying abba father` | Gal 4:6 | Previously validated; prior evidence preserved | SUPPORTED |
| 22 | Original KEEP 48 | 102 | — | `children of promise` | Gal 4:28 | Previously validated; prior evidence preserved | SUPPORTED |
| 23 | Original KEEP 49 | 104 | — | `wait for the hope of righteousness` | Gal 5:5 | Previously validated; prior evidence preserved | SUPPORTED |
| 24 | Original KEEP 52 | 112 | `wisdom and revelation` | `revelation in the knowledge of him` | Eph 1:17 | 1 verse | REPLACED — contextual no-and anchor |
| 25 | Original KEEP 54 | 117 | — | `made us sit together in heavenly places in christ` | Eph 2:6 | Previously validated; prior evidence preserved | QUALIFY |
| 26 | Original KEEP 57 | 120 | — | `holy temple in the lord` | Eph 2:21 | Previously validated; prior evidence preserved | SUPPORTED |
| 27 | Original KEEP 58 | 121 | — | `his holy apostles` | Eph 3:5 | Previously validated; prior evidence preserved | SUPPORTED |
| 28 | Original KEEP 63 | 128 | `rooted and grounded` | `grounded in love` | Eph 3:17 | 1 verse | REPLACED — contextual no-and anchor |
| 29 | Original KEEP 67 | 131 | — | `do exceeding abundantly above` | Eph 3:20 | Previously validated; prior evidence preserved | SUPPORTED |
| 30 | Original KEEP 69 | 135 | — | `itself in love` | Eph 4:16 | Previously validated; prior evidence preserved | QUALIFY |
| 31 | Original KEEP 72 | 139 | — | `in all goodness` | Eph 5:9 | Previously validated; prior evidence preserved | SUPPORTED |
| 32 | Original KEEP 76 | 148 | — | `until the day of jesus christ` | Phl 1:6 | Previously validated; prior evidence preserved | PARTIAL |
| 33 | Original KEEP 77 | 149 | — | `abound yet more` | Phl 1:9 | Previously validated; prior evidence preserved | PARTIAL |
| 34 | Original KEEP 78 | 150 | — | `approve things that are excellent` | Phl 1:10 | Previously validated; prior evidence preserved | SUPPORTED |
| 35 | Original KEEP 79 | 151 | `be sincere and without offence` | `without offence till the day of christ` | Phl 1:10 | 1 verse | REPLACED — contextual no-and anchor |
| 36 | Original KEEP 82 | 157 | `blameless and harmless` | `in the midst of a crooked` | Phl 2:15 | 1 verse | REPLACED — contextual no-and anchor |
| 37 | Original KEEP 85 | 161 | — | `press toward the mark` | Phl 3:14 | Previously validated; prior evidence preserved | SUPPORTED |
| 38 | Original KEEP 89 | 168 | — | `be filled with the knowledge of his will` | Col 1:9 | Previously validated; prior evidence preserved | SUPPORTED |
| 39 | Original KEEP 90 | 169 | — | `walk worthy of the lord` | Col 1:10 | Previously validated; prior evidence preserved | SUPPORTED |
| 40 | Original KEEP 91 | 170 | — | `strengthened with all might` | Col 1:11 | Previously validated; prior evidence preserved | SUPPORTED |
| 41 | Original KEEP 92 | 171 | — | `delivered us from the power of darkness` | Col 1:13 | Previously validated; prior evidence preserved | SUPPORTED |
| 42 | Original KEEP 93 | 172 | — | `translated us into the kingdom of his dear son` | Col 1:13 | Previously validated; prior evidence preserved | SUPPORTED |
| 43 | Original KEEP 95 | 175 | `holy and unblameable` | `unreproveable in his sight` | Col 1:22 | 1 verse | REPLACED — contextual no-and anchor |
| 44 | Original KEEP 100 | 186 | — | `walk in wisdom` | Col 4:5 | Previously validated; prior evidence preserved | SUPPORTED |
| 45 | Original KEEP 103 | 188 | — | `work of faith` | 1Th 1:3 | Previously validated; prior evidence preserved | SUPPORTED |
| 46 | Original KEEP 107 | 197 | `good word and work` | `in every good word` | 2Th 2:17 | 1 verse | REPLACED — contextual no-and anchor |
| 47 | Original KEEP 108 | 198 | — | `stand fast in the lord` | 1Th 3:8 | Previously validated; prior evidence preserved | SUPPORTED |
| 48 | Original KEEP 109 | 203 | — | `abstain from all appearance of evil` | 1Th 5:22 | Previously validated; prior evidence preserved | SUPPORTED |
| 49 | Original KEEP 110 | 204 | — | `be preserved blameless` | 1Th 5:23 | Previously validated; prior evidence preserved | SUPPORTED |
| 50 | Original KEEP 111 | 207 | — | `the mystery of iniquity` | 2Th 2:7 | Previously validated; prior evidence preserved | QUALIFY |
| 51 | Original KEEP 112 | 208 | — | `to the obtaining of the glory of our Lord Jesus Christ` | 2Th 2:14 | Previously validated; prior evidence preserved | PARTIAL |
| 52 | Original KEEP 113 | 209 | `everlasting consolation and good hope` | `good hope through grace` | 2Th 2:16 | 1 verse | REPLACED — contextual no-and anchor |
| 53 | Original KEEP 115 | 210 | — | `hearts into the love of god` | 2Th 3:5 | Previously validated; prior evidence preserved | PARTIAL |
| 54 | Original KEEP 116 | 211 | — | `charity out of a` | 1Ti 1:5 | Previously validated; prior evidence preserved | SUPPORTED |
| 55 | Original KEEP 117 | 221 | — | `nourished up in the words of faith` | 1Ti 4:6 | Previously validated; prior evidence preserved | SUPPORTED |
| 56 | Original KEEP 118 | 227 | — | `follow after righteousness` | 1Ti 6:11 | Previously validated; prior evidence preserved | SUPPORTED |
| 57 | Original KEEP 119 | 228 | — | `fight the good fight of faith` | 1Ti 6:12 | Previously validated; prior evidence preserved | SUPPORTED |
| 58 | Original KEEP 121 | 230 | — | `god hath not given us the spirit of fear` | 2Ti 1:7 | Previously validated; prior evidence preserved | QUALIFY |
| 59 | Original KEEP 123 | 232 | — | `be strong in the grace that is in christ jesus` | 2Ti 2:1 | Previously validated; prior evidence preserved | SUPPORTED |
| 60 | Original KEEP 124 | 233 | — | `to faithful men` | 2Ti 2:2 | Previously validated; prior evidence preserved | SUPPORTED |
| 61 | Original KEEP 125 | 237 | — | `foundation of god` | 2Ti 2:19 | Previously validated; prior evidence preserved | PARTIAL |
| 62 | Original KEEP 126 | 238 | — | `be gentle unto all men` | 2Ti 2:24 | Previously validated; prior evidence preserved | SUPPORTED |
| 63 | Original KEEP 127 | 238 | — | `in meekness instructing those that oppose themselves` | 2Ti 2:25 | Previously validated; prior evidence preserved | SUPPORTED |
| 64 | Original KEEP 129 | 242 | — | `the aged men` | Tit 2:2 | Previously validated; prior evidence preserved | PARTIAL |
| 65 | Original KEEP 133 | 246 | — | `the washing of regeneration` | Tit 3:5 | Previously validated; prior evidence preserved | SUPPORTED |
| 66 | Original KEEP 136 | 250 | `discerner of the thoughts and intents of the heart` | `discerner of the thoughts` | Heb 4:12 | 1 verse | REPLACED — contextual no-and anchor |
| 67 | Refined replacement 4 | 8 | — | `the love of God is shed abroad in our hearts` | Rom 5:5 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 68 | Refined replacement 6 | 14 | — | `raised up Christ from the dead` | Rom 8:11; Rom 6:4 | Previously live-validated; prior evidence preserved | GOOD ANCHOR — FINAL QUERY |
| 69 | Refined replacement 10 | 20 | — | `the law of the Spirit of life in Christ Jesus` | Rom 8:2 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 70 | Refined replacement 11 | 21 | — | `the righteousness of the law might be fulfilled in us` | Rom 8:4 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 71 | Refined replacement 12 | 22 | — | `they that are after the Spirit` | Rom 8:5 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 72 | Refined replacement 13 | 28 | — | `led by the Spirit of God` | Rom 8:14 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 73 | Refined replacement 14 | 29 | — | `the Spirit of adoption, whereby we cry, Abba, Father` | Rom 8:15 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 74 | Refined replacement 16 | 30 | — | `the Spirit itself beareth witness with our spirit` | Rom 8:16 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 75 | Refined replacement 18 | 32 | — | `the redemption of our body` | Rom 8:23 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 76 | Refined replacement 20 | 35 | — | `them he also glorified` | Rom 8:30 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 77 | Refined replacement 21 | 39 | — | `the casting away of them` | Rom 11:15 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 78 | Refined replacement 24 | 44 | — | `put ye on the Lord Jesus Christ` | Rom 13:14 | Previously live-validated; prior evidence preserved | CONSOLIDATE DUPLICATE |
| 79 | Refined replacement 29 | 62 | — | `shall raise up us also` | 2Co 4:14 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 80 | Refined replacement 31 | 66 | — | `by one Spirit are we all baptized into one body` | 1Co 12:13 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 81 | Refined replacement 36 | 73 | — | `hath anointed us` | 2Co 1:21 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 82 | Refined replacement 39 | 84 | — | `the inward man is renewed day by day` | 2Co 4:16 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 83 | Refined replacement 43 | 90 | — | `perfecting holiness in the fear of God` | 2Co 7:1 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 84 | Refined replacement 44 | 92 | — | `God is able to make all grace abound toward you` | 2Co 9:8 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 85 | Refined replacement 50 | 110 | — | `blessed us with all spiritual blessings in heavenly places in Christ` | Eph 1:3 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 86 | Refined replacement 51 | 110 | — | `sealed with that holy Spirit of promise` | Eph 1:13 | Previously live-validated; prior evidence preserved | CROSS-REFERENCE ONLY |
| 87 | Refined replacement 53 | 116 | — | `the working of his mighty power` | Eph 1:19 | Previously live-validated; prior evidence preserved | GOOD ANCHOR — CONTEXT REQUIRED |
| 88 | Refined replacement 59 | 124 | — | `the manifold wisdom of God` | Eph 3:10 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 89 | Refined replacement 60 | 125 | `boldness and access with confidence` | `access with confidence` | Eph 3:12 | 1 verse | REPLACED — contextual no-and anchor |
| 90 | Refined replacement 61 | 127 | — | `that Christ may dwell in your hearts by faith` | Eph 3:17 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 91 | Refined replacement 65 | 129 | — | `to know the love of Christ, which passeth knowledge` | Eph 3:19 | Previously live-validated; prior evidence preserved | CONSOLIDATE DUPLICATE PASSAGE |
| 92 | Refined replacement 66 | 130 | — | `filled with all the fulness of God` | Eph 3:19 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 93 | Refined replacement 68 | 133 | `he gave some, apostles; and some, prophets` | `he gave some apostles` | Eph 4:11 | 1 verse | REPLACED — contextual no-and anchor |
| 94 | Refined replacement 71 | 136 | — | `put off concerning the former conversation the old man` | Eph 4:22 | Previously live-validated; prior evidence preserved | CONSOLIDATE DUPLICATE |
| 95 | Refined replacement 73 | 141 | — | `giving thanks always for all things unto God` | Eph 5:20 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 96 | Refined replacement 74 | 144 | `be strong in the Lord, and in the power of his might` | `be strong in the lord` | Eph 6:10 | 10 verses; Eph 6:10 found | REPLACED — contextual no-and anchor |
| 97 | Refined replacement 75 | 145 | — | `having done all, to stand` | Eph 6:13 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 98 | Refined replacement 80 | 153 | — | `let your conversation be as it becometh the gospel of Christ` | Phl 1:27 | Previously live-validated; prior evidence preserved | GOOD ANCHOR — CORRECT REFERENCE |
| 99 | Refined replacement 81 | 156 | — | `let this mind be in you, which was also in Christ Jesus` | Phl 2:5 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 100 | Refined replacement 83 | 158 | — | `holding forth the word of life; that I may rejoice in the day of Christ` | Phl 2:16 | Previously live-validated; prior evidence preserved | GOOD ANCHOR — CONTEXT REQUIRED |
| 101 | Refined replacement 84 | 160 | `that I may know him, and the power of his resurrection` | `the power of his resurrection` | Phl 3:10 | 1 verse | REPLACED — contextual no-and anchor |
| 102 | Refined replacement 86 | 164 | — | `fashioned like unto his glorious body` | Phl 3:21 | Previously live-validated; prior evidence preserved | REVISE SOURCE ATTRIBUTION |
| 103 | Refined replacement 87 | 165 | — | `Rejoice in the Lord alway` | Phl 4:4 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 104 | Refined replacement 88 | 167 | — | `your love in the Spirit` | Col 1:8, Rom 15:30, 1Pe 1:22 | Previously live-validated; prior evidence preserved | GOOD ANCHOR — THREE RELATED RESULTS |
| 105 | Refined replacement 94 | 174 | — | `by him all things consist` | Col 1:17 | Previously live-validated; prior evidence preserved | REVISE SOURCE CLAIM |
| 106 | Refined replacement 96 | 179 | — | `seek those things which are above` | Col 3:1 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 107 | Refined replacement 97 | 183 | — | `whatsoever ye do, do it heartily, as to the Lord` | Col 3:23 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 108 | Refined replacement 98 | 184 | — | `of the Lord ye shall receive the reward of the inheritance` | Col 3:24 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 109 | Refined replacement 99 | 185 | — | `that I may make it manifest, as I ought to speak` | Col 4:4 | Previously live-validated; prior evidence preserved | GOOD ANCHOR — READ CONTEXT |
| 110 | Refined replacement 101 | 187 | — | `speech be alway with grace, seasoned with salt` | Col 4:6 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 111 | Refined replacement 104 | 189 | — | `knowing, brethren beloved, your election of God` | 1Th 1:4 | Previously live-validated; prior evidence preserved | GOOD ANCHOR — CORRECT REFERENCE |
| 112 | Refined replacement 105 | 190 | `brought life and immortality to light through the gospel` | `immortality to light through the gospel` | 2Ti 1:10 | 1 verse | REPLACED — contextual no-and anchor |
| 113 | Refined replacement 120 | 229 | — | `stir up the gift of God, which is in thee` | 2Ti 1:6 | Previously live-validated; prior evidence preserved | CORRECT SOURCE WORDING AND REFERENCE |
| 114 | Refined replacement 122 | 231 | — | `the Holy Ghost which dwelleth in us` | 2Ti 1:14 | Previously live-validated; prior evidence preserved | GOOD ANCHOR — FINAL QUERY |
| 115 | Refined replacement 128 | 239 | — | `in the last days perilous times shall come` | 2Ti 3:1 | Previously live-validated; prior evidence preserved | PARTIAL / QUALIFY |
| 116 | Refined replacement 130 | 243 | — | `in all things shewing thyself a pattern of good works` | Tit 2:7 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 117 | Refined replacement 132 | 244 | `teaching us that, denying ungodliness and worldly lusts` | `teaching us that denying ungodliness` | Tit 2:12 | 1 verse | REPLACED — contextual no-and anchor |
| 118 | Refined replacement 134 | 247 | — | `that they which have believed in God might be careful to maintain good works` | Tit 3:8 | Previously live-validated; prior evidence preserved | GOOD ANCHOR |
| 119 | Refined replacement 135 | 248 | — | `every good thing which is in you in Christ Jesus` | Phm 1:6 | Previously live-validated; prior evidence preserved | REVISE SOURCE CLAIM |

## Scope and safety

- All 119 retained query phrases are free of the standalone token `and`.
- All 18 affected source entries have explicit dispositions; no automatic splitting was applied.
- Previously successful BLB evidence is retained. Only the Ephesians 6:10 phrase and three previously successful follow-up phrases were run in the final four-query check.
- This inventory is research-only. No extension production code, routing behavior, release files, or version numbers changed.
- PR #1486 and PR #1490 remain draft and unmerged. No merge is authorized.
