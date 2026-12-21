# Refined KJV phrase validation — source-context review

**Branch:** `diagnostics/live-blb-criteria-comparison-results`  
**Evidence:** `refined-phrase-validation-input.json` and the 59 live BLB KJV Criteria Search records in `results.json`.  
**Scope:** Diagnostic review only. No production routing changes.

## Executive result

- All **59 attempted searches succeeded**: HTTP 200, 59/59 usable records, zero failed searches.
- There are **57 distinct query strings** because two pairs repeat identical phrases.
- Result distribution: **57 records returned one verse, one returned three verses, and one returned six verses**.
- The live search confirms that the proposed KJV clauses generally locate their intended passages. That alone does **not** prove the original source statement is fully supported.
- This review therefore judges each phrase against the original numbered source-point claim, not merely the number of results.
- The runner's `exactPhraseVerseCount` field is not reliable (it is zero throughout despite visible BLB matches); it is deliberately not used as a quality measure.

## Decisions

- **GOOD ANCHOR** — the returned passage directly supports the main idea in the source point.
- **PARTIAL / QUALIFY** — the phrase finds a relevant verse, but the source point adds a mechanism, agent, application or wider claim not explicit in that verse.
- **REVISE SOURCE CLAIM** — the phrase is a valid search for the verse, but the source point's wording materially attributes something the cited passage does not say.
- **REFINE / CONSOLIDATE** — search results are noisy or the candidate duplicates another query; retain one better phrase or test a narrower one.
- **CROSS-REFERENCE ONLY** — useful related passage, but not the primary anchor for the source point.

## Candidate-by-candidate review

| Input index | Source point | Original candidate | Live KJV query | BLB verses | Decision and source-context assessment |
|---:|---:|---|---|---|---|
| 4 | 8 | `love of god` | `the love of God is shed abroad in our hearts` | Rom 5:5 | **GOOD ANCHOR** — The KJV phrase is the exact Romans 5:5 wording and directly expresses God's love shed abroad in believers' hearts. |
| 6 | 14 | `eternal life` | `raised up from the dead` | Rom 6:4, Isa 14:9, Act 13:34, Rom 4:24, Rom 8:11, 1Pe 1:21 | **REFINE QUERY** — Six passages returned, including unrelated Isaiah 14:9, Acts 13:34, Romans 4:24 and 1 Peter 1:21. Romans 6:4 and 8:11 are relevant, but Colossians 2:12 is missing. Try one narrower query, “raised up Christ from the dead”, before accepting. |
| 10 | 20 | `sin and death` | `the law of the Spirit of life in Christ Jesus` | Rom 8:2 | **GOOD ANCHOR** — Romans 8:2 directly names the law of the Spirit of life in Christ Jesus; this is a close match to the source point. |
| 11 | 21 | `the law through love` | `the righteousness of the law might be fulfilled in us` | Rom 8:4 | **GOOD ANCHOR** — Romans 8:4 directly states that the righteousness of the law might be fulfilled in us. It supports the stated result, though not every detail of the source's explanatory attribution. |
| 12 | 22 | `the father's will` | `they that are after the Spirit` | Rom 8:5 | **PARTIAL / QUALIFY** — Romans 8:5 contrasts minding the things of the flesh with the things of the Spirit. It does not itself say the Spirit keeps believers focused on the Father's will; that is an interpretive application. |
| 13 | 28 | `sons of god` | `led by the Spirit of God` | Rom 8:14 | **GOOD ANCHOR** — Romans 8:14 directly says those led by the Spirit of God are the sons of God. Strong match. |
| 14 | 29 | `adoption because he will` | `the Spirit of adoption, whereby we cry, Abba, Father` | Rom 8:15 | **GOOD ANCHOR** — Romans 8:15 directly identifies the Spirit of adoption and the cry, Abba, Father. Strong match. |
| 16 | 30 | `children of god` | `the Spirit itself beareth witness with our spirit` | Rom 8:16 | **GOOD ANCHOR** — Romans 8:16 directly describes the Spirit bearing witness with our spirit. Strong match. |
| 18 | 32 | `until the redemption of our physical bodies` | `the redemption of our body` | Rom 8:23 | **GOOD ANCHOR** — Romans 8:23 directly names the redemption of our body. Exact KJV wording and focused result. |
| 20 | 35 | `christ through the spirit` | `them he also glorified` | Rom 8:30 | **PARTIAL / QUALIFY** — Romans 8:30 says “them he also glorified”, supporting glorification. It does not establish the source point's fuller claim that this future glory is from the Father, by Christ, through the Spirit. |
| 21 | 39 | `casting away of israel` | `the casting away of them` | Rom 11:15 | **GOOD ANCHOR** — Romans 11:15 directly uses “the casting away of them”; the wording is distinctive and relevant to the source point. |
| 23 | 44 | `able to put on the lord` | `put ye on the Lord Jesus Christ` | Rom 13:14 | **CONSOLIDATE DUPLICATE** — Same query and result as index 24. Keep one search phrase, “put ye on the Lord Jesus Christ” (Romans 13:14), and map it to both source candidates if both source contexts genuinely need representation. |
| 24 | 44 | `lord jesus christ` | `put ye on the Lord Jesus Christ` | Rom 13:14 | **CONSOLIDATE DUPLICATE** — Same query and result as index 23. Keep one search phrase, “put ye on the Lord Jesus Christ” (Romans 13:14), rather than duplicate it. |
| 29 | 62 | `the father will resurrect us` | `shall raise up us also` | 2Co 4:14 | **GOOD ANCHOR** — 2 Corinthians 4:14 directly says God will raise believers with Jesus. The KJV clause is focused and directly relevant. |
| 31 | 66 | `body of christ` | `by one Spirit are we all baptized into one body` | 1Co 12:13 | **GOOD ANCHOR** — 1 Corinthians 12:13 directly says believers are baptized by one Spirit into one body. Strong support for the source point. |
| 36 | 73 | `the father also anoints us` | `hath anointed us` | 2Co 1:21 | **PARTIAL / QUALIFY** — 2 Corinthians 1:21 says God establishes and anoints believers in Christ. It does not explicitly identify the Spirit as the agent, as the source point does. |
| 39 | 84 | `day by day` | `the inward man is renewed day by day` | 2Co 4:16 | **PARTIAL / QUALIFY** — 2 Corinthians 4:16 directly says the inward man is renewed day by day. The source adds “through His Word”; that mechanism is not stated in this verse itself. |
| 43 | 90 | `fear of god` | `perfecting holiness in the fear of God` | 2Co 7:1 | **PARTIAL / QUALIFY** — 2 Corinthians 7:1 directly connects cleansing and perfecting holiness with the fear of God. The verse calls believers to cleanse themselves; it does not explicitly say the Spirit or the Word performs this action. |
| 44 | 92 | `is able to make all grace abound toward us` | `God is able to make all grace abound toward you` | 2Co 9:8 | **PARTIAL / QUALIFY** — 2 Corinthians 9:8 directly supports God's ability to make grace abound. The verse does not say this happens “through the Spirit”; that is an additional source interpretation. |
| 50 | 110 | `spiritual blessings in heavenly places that we have` | `blessed us with all spiritual blessings in heavenly places in Christ` | Eph 1:3 | **PARTIAL / QUALIFY** — Ephesians 1:3 directly says God blessed believers with all spiritual blessings in heavenly places in Christ. It does not explicitly state the full Father–Christ–Holy Spirit agency described in the source point. |
| 51 | 110 | `through the holy spirit` | `sealed with that holy Spirit of promise` | Eph 1:13 | **CROSS-REFERENCE ONLY** — Ephesians 1:13 is a valid phrase and a useful cross-reference about being sealed with the Holy Spirit of promise. It is not the anchor verse for the source point's primary claim about spiritual blessings in Ephesians 1:3; do not treat it as a direct replacement for that point. |
| 53 | 116 | `the working of his mighty power` | `the working of his mighty power` | Eph 1:19 | **GOOD ANCHOR — CONTEXT REQUIRED** — The phrase is in Ephesians 1:19, not 1:18. Verses 19–20 connect God's mighty power toward believers with the power wrought in Christ when He was raised. Retain the corrected reference and read through verse 20. |
| 59 | 124 | `the manifold wisdom of god` | `the manifold wisdom of God` | Eph 3:10 | **GOOD ANCHOR** — “The manifold wisdom of God” is in Ephesians 3:10, not 3:9. The surrounding verse directly connects the church's witness with God's manifold wisdom. |
| 60 | 125 | `god because we are in christ` | `boldness and access with confidence` | Eph 3:12 | **PARTIAL / QUALIFY** — Ephesians 3:12 directly supports boldness and access with confidence through faith in Christ. It does not explicitly identify the Spirit as the source of that confidence. |
| 61 | 127 | `christ may dwell in our hearts` | `that Christ may dwell in your hearts by faith` | Eph 3:17 | **PARTIAL / QUALIFY** — Ephesians 3:17 directly says Christ may dwell in believers' hearts by faith. The verse does not explicitly state the source point's added “will of God and operation of the Spirit” mechanism. |
| 64 | 129 | `the love of christ which passeth knowledge` | `the love of Christ, which passeth knowledge` | Eph 3:19 | **CONSOLIDATE DUPLICATE PASSAGE** — Ephesians 3:19 is the correct reference. This and index 65 both return the same verse. Prefer the longer KJV clause at index 65 and retain only one query for this source point. |
| 65 | 129 | `we may know the love of christ` | `to know the love of Christ, which passeth knowledge` | Eph 3:19 | **CONSOLIDATE DUPLICATE PASSAGE** — Ephesians 3:19 is the correct reference. Prefer this longer clause, “to know the love of Christ, which passeth knowledge”, over the shorter duplicate at index 64. |
| 66 | 130 | `may be filled with all the fullness of god` | `filled with all the fulness of God` | Eph 3:19 | **PARTIAL / QUALIFY** — Ephesians 3:19 directly supports being filled with all the fulness of God. The verse does not explicitly name the Spirit as the agent, as the source point does. |
| 68 | 133 | `the spirit gave us the offices of apostles` | `he gave some, apostles; and some, prophets` | Eph 4:11 | **REVISE SOURCE ATTRIBUTION** — Ephesians 4:11 says “he gave some, apostles; and some, prophets”; its context (Ephesians 4:7–11) identifies the giver as the ascended Christ, not explicitly the Spirit. Verse 12 gives the purpose of these ministries. Correct the source claim's agent and cite Ephesians 4:11–12. |
| 70 | 136 | `the old man` | `put off concerning the former conversation the old man` | Eph 4:22 | **CONSOLIDATE DUPLICATE** — Same query and result as index 71. The phrase is a focused match for the “put off the old man” portion of Ephesians 4:22–24, but it does not cover the source point's additional “put on the new man” instruction. |
| 71 | 136 | `us put off the old man` | `put off concerning the former conversation the old man` | Eph 4:22 | **CONSOLIDATE DUPLICATE** — Same query and result as index 70. Keep one query. If the source point needs both sides of the instruction, consider a separate phrase for putting on the new man. |
| 73 | 141 | `thanksgiving to god` | `giving thanks always for all things unto God` | Eph 5:20 | **PARTIAL / QUALIFY** — Ephesians 5:20 directly commands giving thanks always for all things unto God. It supports thanksgiving, but does not itself say the Spirit's ministry produces it. |
| 74 | 143 | `strong in the lord` | `be strong in the Lord, and in the power of his might` | Eph 6:10 | **GOOD ANCHOR** — Ephesians 6:10 directly says to be strong in the Lord and in the power of His might. Strong, exact match. |
| 75 | 145 | `able to stand on the spiritual battlefield` | `having done all, to stand` | Eph 6:13 | **GOOD ANCHOR** — Ephesians 6:13 directly says “having done all, to stand”. This is a focused phrase for the source point's standing firm in the armour passage. |
| 80 | 153 | `becometh the gospel of christ` | `let your conversation be as it becometh the gospel of Christ` | Phl 1:27 | **GOOD ANCHOR — CORRECT REFERENCE** — The KJV wording occurs in Philippians 1:27, not 1:29. It directly supports the source point about conduct becoming the gospel of Christ. |
| 81 | 156 | `mind of christ` | `let this mind be in you, which was also in Christ Jesus` | Phl 2:5 | **GOOD ANCHOR** — Philippians 2:5 directly instructs believers to have the mind that was also in Christ Jesus. Strong match. |
| 83 | 158 | `day of christ` | `holding forth the word of life; that I may rejoice in the day of Christ` | Phl 2:16 | **GOOD ANCHOR — CONTEXT REQUIRED** — The phrase is in Philippians 2:16 and directly links holding forth the word of life with rejoicing in the day of Christ. Strong match to the source point. |
| 84 | 160 | `christ and the power of his resurrection and the fellowship of his sufferings because he` | `that I may know him, and the power of his resurrection` | Phl 3:10 | **PARTIAL / QUALIFY** — Philippians 3:10 directly mentions knowing Christ and the power of His resurrection, but the source point also includes fellowship in His sufferings and conformity to His death (verses 10–11). The search phrase is a useful anchor, not the whole source claim. |
| 86 | 164 | `fashioned like unto christ's glorious body` | `fashioned like unto his glorious body` | Phl 3:21 | **REVISE SOURCE ATTRIBUTION** — Philippians 3:21 says the Lord Jesus Christ will change our vile body and fashion it like His glorious body (read with verse 20). The verse does not identify the Spirit as the agent. The source point's attribution to the Spirit is not established by this citation. |
| 87 | 165 | `should rejoice in the lord` | `Rejoice in the Lord alway` | Phl 4:4 | **GOOD ANCHOR** — Philippians 4:4 directly commands, “Rejoice in the Lord alway”. It is a precise match for the stated instruction. |
| 88 | 167 | `one another in the spirit` | `your love in the Spirit` | Col 1:8, Rom 15:30, 1Pe 1:22 | **GOOD ANCHOR — THREE RELATED RESULTS** — Colossians 1:8 is the intended exact result. Romans 15:30 and 1 Peter 1:22 also appear; they concern love in/through the Spirit or sincere love, so they are related rather than obviously irrelevant noise. Keep, while noting the three-result set. |
| 94 | 174 | `wills that all things consist by christ` | `by him all things consist` | Col 1:17 | **REVISE SOURCE CLAIM** — Colossians 1:17 directly says all things consist by Christ. It does not say that the Father wills this through the Spirit. The search phrase is exact, but the source point's added Father/Spirit agency is not stated in this verse. |
| 96 | 179 | `seek those things that are above` | `seek those things which are above` | Col 3:1 | **GOOD ANCHOR** — Colossians 3:1 directly says to seek those things which are above. Exact KJV wording and focused result. |
| 97 | 183 | `do all things heartly` | `whatsoever ye do, do it heartily, as to the Lord` | Col 3:23 | **GOOD ANCHOR** — Colossians 3:23 directly says, “whatsoever ye do, do it heartily, as to the Lord”. Corrects the source's misspelling and matches its instruction. |
| 98 | 184 | `we shall receive the reward of the inheritance` | `of the Lord ye shall receive the reward of the inheritance` | Col 3:24 | **GOOD ANCHOR** — Colossians 3:24 directly says the reward of the inheritance will be received from the Lord. Exact, focused match. |
| 99 | 185 | `the gospel even in the worst of circumstances` | `that I may make it manifest, as I ought to speak` | Col 4:4 | **GOOD ANCHOR — READ CONTEXT** — Colossians 4:4 directly asks that Paul make the mystery manifest as he ought to speak. Read verses 3–4: Paul is in bonds and asks for an open door to speak. That context supports the source point about proclaiming the gospel in difficult circumstances. |
| 101 | 187 | `be with grace seasoned with salt truth` | `speech be alway with grace, seasoned with salt` | Col 4:6 | **PARTIAL / QUALIFY** — Colossians 4:6 directly supports gracious, seasoned speech. The source point also adds truth, sincere love and giving no offence from other references; this phrase anchors only the Colossians 4:6 portion. |
| 102 | 188 | `labor of love and patience of hope` | `work of faith, and labour of love, and patience of hope` | 1Th 1:3 | **GOOD ANCHOR** — 1 Thessalonians 1:3 contains the complete KJV triad: work of faith, labour of love, and patience of hope. Strong match. |
| 104 | 189 | `election of god` | `knowing, brethren beloved, your election of God` | 1Th 1:4 | **GOOD ANCHOR — CORRECT REFERENCE** — “Your election of God” is in 1 Thessalonians 1:4, not 1:3. The longer phrase is distinctive and directly relevant. |
| 105 | 190 | `life and immortality` | `brought life and immortality to light through the gospel` | 2Ti 1:10 | **PARTIAL / QUALIFY** — 2 Timothy 1:10 directly says Christ brought life and immortality to light through the gospel. It does not say the Spirit convicts hearers. 1 Thessalonians 1:5 is a separate supporting context about the gospel coming in power and the Holy Ghost. |
| 106 | 191 | `the spirit through the power of the gospel` | `our gospel came not unto you in word only, but also in power, and in the Holy Ghost` | 1Th 1:5 | **REVISE SOURCE CLAIM** — 1 Thessalonians 1:5 describes how the gospel came to the Thessalonians—in word, power, the Holy Ghost and much assurance. It does not directly say that believers approach other people in the Spirit through gospel power. The proposed phrase finds the verse but does not substantiate the source point as worded. |
| 114 | 209 | `father and christ` | `everlasting consolation and good hope through grace` | 2Th 2:16 | **REVISE SOURCE ATTRIBUTION** — 2 Thessalonians 2:16 attributes everlasting consolation and good hope to the Lord Jesus Christ and God the Father. The verse does not mention the Spirit as the means. The phrase is a strong search anchor for the consolation/hope part, but the source point's Spirit mediation is not established here. |
| 120 | 229 | `stirring up the gift` | `stir up the gift of God, which is in thee` | 2Ti 1:6 | **CORRECT SOURCE WORDING AND REFERENCE** — 2 Timothy 1:6 says “stir up the gift of God, which is in thee”; it does not call it “the gift of grace”. 1 Timothy 1:6 is not the cited stirring-up passage. Correct the source point to the gift of God and 2 Timothy 1:6. The verse itself does not explicitly identify the Spirit as the agent. |
| 122 | 231 | `hold fast the form of sound words enabling` | `hold fast the form of sound words` | 2Ti 1:13 | **PARTIAL — ADD THE SPIRIT'S KEEPING ROLE** — 2 Timothy 1:13 directly says to hold fast the form of sound words. The source point also cites verse 14, which explicitly says to keep the good thing committed “by the Holy Ghost which dwelleth in us”. If the target claim is the Spirit's help in keeping sound doctrine, verse 14 is the more direct anchor; consider a separate live query for that KJV clause. |
| 128 | 239 | `the last days` | `in the last days perilous times shall come` | 2Ti 3:1 | **PARTIAL / QUALIFY** — 2 Timothy 3:1 directly introduces perilous times in the last days. It is a good topic anchor, but the source point covers conduct and characteristics across 2 Timothy 3:1–14 and 4:1–5; the phrase alone does not represent that full context or explicitly name the Spirit. |
| 130 | 243 | `good works` | `in all things shewing thyself a pattern of good works` | Tit 2:7 | **GOOD ANCHOR** — Titus 2:7 directly says to show a pattern of good works, with the surrounding verses describing sound conduct and doctrine. Strong match. |
| 132 | 244 | `grace of god` | `the grace of God that bringeth salvation hath appeared to all men` | Tit 2:11 | **PARTIAL — INCLUDE THE TEACHING CLAUSE IF NEEDED** — Titus 2:11 says the grace of God that brings salvation has appeared to all men. The source point says the Spirit teaches what grace teaches; verse 12 contains the direct “teaching us” clause. The current query is a valid anchor but verse 12 is more directly aligned with the stated teaching claim. |
| 134 | 247 | `affirm constantly that we should be careful to maintain good works` | `that they which have believed in God might be careful to maintain good works` | Tit 3:8 | **GOOD ANCHOR** — Titus 3:8 directly says that believers in God should be careful to maintain good works. The phrase is a precise replacement for the paraphrase. |
| 135 | 248 | `every good thing` | `every good thing which is in you in Christ Jesus` | Phm 1:6 | **REVISE SOURCE CLAIM** — Philemon 1:6 concerns the communication of faith becoming effectual through acknowledging every good thing in believers in Christ Jesus. It does not say the Spirit energizes other believers. The KJV phrase is exact and relevant to the communication/acknowledgment clause, but the source point overstates what this verse says. |

## Duplicate and metadata corrections

The input fixture has two duplicate-query pairs:

1. Indexes **23 and 24** both search `put ye on the Lord Jesus Christ` and return Romans 13:14. The raw results file contains two records labelled index 24; the second record should map to index 23's original candidate, `able to put on the lord`.
2. Indexes **70 and 71** both search `put off concerning the former conversation the old man` and return Ephesians 4:22. The raw results file contains two records labelled index 71; the second record should map to index 70's original candidate, `the old man`.

This is a result-metadata mapping defect, not a failed BLB search. The query and returned passage are identical, so no rerun is needed. The report maps each repeated query back to both input candidates; the raw evidence files are left unchanged.

Indexes **64 and 65** are not metadata duplicates: they are two different query strings that both return Ephesians 3:19. They represent the same source-point idea, so retain only the longer and more complete KJV wording at index 65:
`to know the love of Christ, which passeth knowledge`.

## Specific follow-up refinements

1. **Index 6 — resurrection phrase:** test only `raised up Christ from the dead` in BLB. The current six-result set includes unrelated passages and misses Colossians 2:12. Do not rerun the other 58 distinct phrases.
2. **Index 122 — Spirit's role in keeping sound words:** if the source point is intended to emphasize the Spirit's agency, test the KJV wording from 2 Timothy 1:14: `keep by the Holy Ghost which dwelleth in us`. The current query at 2 Timothy 1:13 is a valid phrase but not the clearest wording for the Spirit's keeping role.
3. **Index 132 — grace teaching:** if the intended claim is what grace teaches, test a phrase from Titus 2:12, where the text says grace is `teaching us`. The current Titus 2:11 query is still a valid anchor for salvation appearing to all men.
4. Consolidate duplicate queries at **23/24**, **70/71**, and **64/65**. Do not count duplicate searches as additional phrase coverage.

## Source-context corrections required before calling the set complete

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

## Overall assessment

The 59-search batch is technically complete. The KJV phrase replacements are substantially more focused than the paraphrase candidates they replace. However, the set is **not yet ready to be called semantically complete**:

- consolidate the three duplicate-query groups;
- test the one noisy resurrection phrase with a narrower KJV clause;
- optionally test the two more direct clauses for 2 Timothy 1:14 and Titus 2:12;
- revise the source claims where the cited verse does not establish the stated Spirit/Father/Christ agency.

This is a content-quality review, not approval to connect the experimental phrase set to production. PR #1486 remains draft/unmerged, and PR #1490 remains draft/unmerged.

## Follow-up live validation — 3 targeted searches

**Evidence:** `targeted-blb-followup-input.json`, `results.json`, `results.csv`, and `checkpoint.json` from the follow-up run dated 2026-12-21. These are separate from the original 59-search batch.

The follow-up runner attempted all three searches. Two returned usable KJV verse links; the second returned HTTP 200 but an empty results shell with no Primary count, no verse links, and no explicit “no results” message. That second response is **inconclusive**, not evidence that the KJV phrase is absent.

| Follow-up | Live query | Observed BLB result | Assessment |
|---|---|---|---|
| Index 6 / source point 14 | `raised up Christ from the dead` | Rom 8:11 and Rom 6:4 (2 verses) | **Improved and focused.** It removes the unrelated Isaiah 14:9, Acts 13:34, Romans 4:24 and 1 Peter 1:21 results from the earlier six-result query. It still does not return Colossians 2:12. The returned Romans passages are directly relevant to resurrection with Christ, but do not cover every reference listed in the source point. |
| Index 122 / source point 231 | `keep by the Holy Ghost which dwelleth in us` | HTTP 200; no Primary count; no verse links; no explicit no-results message | **INCONCLUSIVE — RETRY REQUIRED.** The captured body contains only the page shell and empty result tabs. The run log's “failed” status is appropriate. Do not classify this as a zero-result search or reject the phrase. 2 Timothy 1:14 is the intended KJV passage, but the live search evidence did not validate it. |
| Index 132 / source point 244 | `teaching us that, denying ungodliness and worldly lusts` | Tit 2:12 (1 verse) | **GOOD ANCHOR.** The returned verse contains the exact teaching clause and directly supports the source point's claim about what grace teaches. Retain as the focused replacement for that teaching claim. |

### Follow-up conclusion

The follow-up batch is **2 usable searches out of 3**, not a fully successful validation batch. The narrower resurrection phrase is a better search than the original six-result phrase. The Titus 2:12 phrase is validated. The 2 Timothy 1:14 query needs a clean retry because the captured page did not produce a completed Primary-results section.

For the 2 Timothy 1:14 retry, use a fresh run and a shorter KJV clause such as `the Holy Ghost which dwelleth in us` or `keep by the Holy Ghost`. Inspect the page's Primary-results section before deciding whether the phrase is useful. Do not infer “no match” from the empty page shell.

The source-context cautions in the main review remain in force. In particular, the live result for Titus 2:12 validates the teaching clause, but does not automatically validate any broader theological attribution beyond what Titus 2:11–12 says.

## Final targeted retry — 2 Timothy 1:14

**Evidence:** `targeted-2timothy-1-14-retry-input.json`, plus the single-query `results.json`, `results.csv`, and `checkpoint.json` uploaded on 2026-12-21.

The shorter query `the Holy Ghost which dwelleth in us` completed successfully:

- HTTP status: **200**
- BLB occurrence count: **8**
- KJV verse count: **1**
- Unique KJV verse links: **1**
- Navigation errors: **none**
- Returned verse: **2 Timothy 1:14**

BLB's captured Primary-results text includes the complete KJV sentence: “That good thing which was committed unto thee keep by the Holy Ghost which dwelleth in us.”

**Decision: GOOD ANCHOR — VALIDATED.** The shorter query successfully retrieves the intended verse and directly includes the Holy Ghost's role in keeping the good thing committed. This resolves the earlier inconclusive run; the longer phrase's empty response should be treated as a transient or query-specific incomplete response, not as evidence of no match.

The three targeted follow-ups are now all validated:
- `raised up Christ from the dead` → Romans 8:11 and Romans 6:4.
- `the Holy Ghost which dwelleth in us` → 2 Timothy 1:14.
- `teaching us that, denying ungodliness and worldly lusts` → Titus 2:12.

The 2 Timothy 1:14 phrase should replace the less direct 2 Timothy 1:13 phrase when the source point specifically intends to express the Spirit's keeping role. Keep the original 2 Timothy 1:13 phrase only if the source point separately intends to retain the instruction to hold fast the form of sound words.

**Scope remains diagnostic only.** No production routing was changed. PR #1486 and PR #1490 remain draft and unmerged.
