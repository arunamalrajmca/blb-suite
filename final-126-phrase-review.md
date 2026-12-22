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

# Final review — 126 retained KJV phrase candidates

**Status:** final diagnostic review; no production implementation or routing changes.

## Executive result

- **126 unique retained phrase queries** reviewed: 70 original KEEP phrases plus 56 unique refined replacements.
- **59 replacement searches** were live-checked; three duplicate/consolidation actions reduce them to 56 unique replacement queries.
- Three initial IMPROVE candidates and four original REJECT candidates remain excluded.
- Three targeted follow-ups are incorporated: Romans 8:11/Romans 6:4; 2 Timothy 1:14; Titus 2:12.
- Duplicate coverage has been removed at the query-set level: Romans 13:14 (#23/#24), Ephesians 3:19 (#64/#65), and Ephesians 4:22 (#70/#71).
- The review distinguishes exact phrase retrieval from whether the verse proves the complete source statement. A live BLB match is not theological certification.

## Final review rules

1. **Retain** a query when the returned KJV passage is a useful, distinctive anchor.
2. **Qualify** it when the passage supports only part of the source point, or when the source adds a mechanism/agent not explicit in the cited verse.
3. **Correct the source reference** wherever the phrase or claim is assigned to the wrong verse.
4. **Do not multiply coverage** by counting duplicate queries or multiple candidate labels for the same phrase/passage.
5. **Do not substitute a related passage for the source's primary claim** without labelling it as a cross-reference.

## A. Original 70 KEEP candidates — source-context final review

All 70 entries below were checked against their exact numbered source statement. These rows retain the phrase and identify whether the surrounding source claim needs qualification.

| Candidate # | Phrase | Source point | Reference | Context status | Audit finding |
|---:|---|---:|---|---|---|
| 1 | `created all things` | 3 | — | PARTIAL | Romans 1:19–20 affirms God's creation, eternal power and Godhead; the passage does not explicitly identify the Holy Spirit as the speaker/agent. |
| 2 | `his eternal power` | 3 | Rom 1:20 | PARTIAL | Romans 1:19–20 affirms God's creation, eternal power and Godhead; the passage does not explicitly identify the Holy Spirit as the speaker/agent. |
| 7 | `newness of life` | 15 | Rom 6:4 | SUPPORTED | Romans 6:4 directly speaks of walking in newness of life; Spirit's agency is not named in that verse. |
| 8 | `our old man` | 16 | Rom 6:6 | QUALIFY | Romans 6:6 says our old man is crucified with Christ. It does not explicitly say the Spirit crucifies it; Romans 6:3–6 is baptism into Christ's death. |
| 9 | `fruit unto holiness` | 18 | Rom 6:22 | SUPPORTED | Romans 6:22 directly contains fruit unto holiness; it follows the believer's being made free from sin and servant to God. |
| 15 | `we cry abba father` | 29 | Rom 8:15 | SUPPORTED | Romans 8:15 directly connects the Spirit of adoption with crying Abba, Father. The body-redemption claim belongs more directly to Romans 8:23. |
| 17 | `the manifestation of the sons of god` | 31 | Rom 8:19 | QUALIFY | Romans 8:19 says creation waits for the manifestation of the sons of God; it does not explicitly say the Spirit brings it about. |
| 22 | `the higher powers` | 43 | Rom 13:1 | SUPPORTED | Romans 13:1–7 directly commands submission to higher powers; Titus 3:1 also gives the instruction. Spirit's teaching agency is inferred, not stated. |
| 25 | `follow after the things` | 49 | Rom 14:19 | SUPPORTED | Romans 14:19 directly instructs believers to pursue peace and edification; Spirit's assistance is not explicitly named. |
| 26 | `things wherewith one may edify another` | 49 | Rom 14:19 | SUPPORTED | Romans 14:19 directly instructs believers to pursue peace and edification; Spirit's assistance is not explicitly named. |
| 27 | `joy and peace` | 52 | Rom 15:13 | SUPPORTED | Romans 15:13 explicitly links joy, peace, hope and the power of the Holy Ghost. This is a strong anchor. |
| 28 | `spiritual things with spiritual` | 58 | 1Co 2:13 | SUPPORTED | 1 Corinthians 2:13 directly says spiritual things are compared with spiritual; context explicitly concerns the Spirit's teaching. |
| 30 | `joined unto the lord` | 63 | 1Co 6:17 | SUPPORTED | 1 Corinthians 6:17 directly says he that is joined to the Lord is one spirit; the joining/union claim is textually anchored. |
| 32 | `pray with the spirit` | 68 | 1Co 14:15 | SUPPORTED | 1 Corinthians 14:15 directly mentions praying with the spirit; distinguish praying with the spirit from a broader claim that the Holy Spirit is the agent in every prayer. |
| 33 | `sing with the spirit` | 69 | 1Co 14:15 | SUPPORTED | 1 Corinthians 14:15 directly mentions singing with the spirit. |
| 34 | `the god of all comfort` | 70 | 2Co 1:3, 2Co 1:4 | PARTIAL | 2 Corinthians 1:3–4 calls God the God of all comfort and says He comforts us; the verse does not specify that comfort is delivered through the Word and Spirit. 2 Corinthians 7:6 adds comfort through Titus. |
| 35 | `promises of god` | 71 | 2Co 1:20 | PARTIAL | 2 Corinthians 1:18–20 affirms God's promises in Christ; it does not explicitly say the Spirit reveals them by the Word. |
| 37 | `triumph in christ` | 77 | 2Co 2:14 | PARTIAL | 2 Corinthians 2:14 says God leads us in triumph in Christ and makes manifest the savour of His knowledge; it does not explicitly attribute this action to the Spirit. |
| 38 | `the light of the knowledge of the glory of god` | 82 | 2Co 4:6 | PARTIAL | 2 Corinthians 4:6 says God commanded light to shine and gives the light of the knowledge of His glory in Christ; the verse does not explicitly name the Spirit or the Word as the agent. |
| 40 | `the inward man` | 84 | 2Co 4:16 | PARTIAL | 2 Corinthians 4:16 directly says the inward man is renewed day by day; it does not identify the Word or Spirit as the stated means. |
| 42 | `cleanse ourselves from all filthiness of flesh` | 90 | 2Co 7:1 | PARTIAL | 2 Corinthians 7:1 directly commands cleansing from filthiness and perfecting holiness in the fear of God; it does not say the Spirit performs the cleansing through the Word. |
| 45 | `always having all sufficiency in all things` | 93 | 2Co 9:8 | PARTIAL | 2 Corinthians 9:8 says God is able to make grace abound so believers have sufficiency; it does not explicitly attribute this to the Spirit. The source sentence is grammatically incomplete. |
| 46 | `may abound to every good work` | 94 | 2Co 9:8 | PARTIAL | 2 Corinthians 9:8 says God supplies sufficiency so believers may abound to every good work; Spirit's agency is not explicit. |
| 47 | `hearts crying abba father` | 101 | Gal 4:6 | SUPPORTED | Galatians 4:6 says the Spirit of His Son is sent into hearts, crying Abba, Father. Phrase is a direct anchor. |
| 48 | `children of promise` | 102 | Gal 4:28 | SUPPORTED | Galatians 4:28 directly calls believers children of promise; it does not itself say the Spirit makes them so. |
| 49 | `wait for the hope of righteousness` | 104 | Gal 5:5 | SUPPORTED | Galatians 5:5 directly says through the Spirit believers wait for the hope of righteousness by faith. |
| 52 | `wisdom and revelation` | 112 | Eph 1:17 | PARTIAL | Ephesians 1:17 asks that the Father give the spirit of wisdom and revelation; it does not say the Spirit causes study of the Word to achieve those characteristics. |
| 54 | `made us sit together in heavenly places in christ` | 117 | Eph 2:6 | QUALIFY | Ephesians 2:6 says God raised and seated believers together in Christ. Ephesians 2:18,22 mentions access/ habitation through the Spirit, but 2:6 does not identify the Spirit as the agent. |
| 57 | `holy temple in the lord` | 120 | Eph 2:21 | SUPPORTED | Ephesians 2:21–22 describes the building as a holy temple and habitation of God through the Spirit. The phrase anchors the temple image; fellow-citizens are specifically in 2:19. |
| 58 | `his holy apostles` | 121 | Eph 3:5 | SUPPORTED | Ephesians 3:5 says the mystery was revealed by the Spirit unto the holy apostles and prophets. 'Through His Word' is a broader explanatory addition, not the exact wording of this verse. |
| 63 | `rooted and grounded` | 128 | Eph 3:17 | SUPPORTED | Ephesians 3:16–17 places the prayer for strengthening by the Spirit immediately before Christ dwelling in hearts and being rooted and grounded in love; Spirit's role is contextual/inferential. |
| 67 | `do exceeding abundantly above` | 131 | Eph 3:20 | SUPPORTED | Ephesians 3:20 explicitly speaks of God's power working in us; the context is the prayer and strengthening of 3:16–19. Strong anchor for power at work, though 'by the Spirit' is contextual. |
| 69 | `itself in love` | 135 | Eph 4:16 | QUALIFY | Ephesians 4:16 says the body edifies itself in love; it does not explicitly say 'by the Spirit'. Ephesians 4:3 mentions unity of the Spirit, but the causal link is interpretive. |
| 72 | `in all goodness` | 139 | Eph 5:9 | SUPPORTED | Ephesians 5:9 directly identifies the fruit of the Spirit with goodness, righteousness and truth. |
| 76 | `until the day of jesus christ` | 148 | Phl 1:6 | PARTIAL | Philippians 1:6 says God will perform the good work He began until the day of Jesus Christ; it does not identify the Spirit and Word as the means. |
| 77 | `abound yet more` | 149 | Phl 1:9 | PARTIAL | Philippians 1:9 is Paul's prayer that love abound in knowledge and judgment; it does not identify the Spirit as the agent. |
| 78 | `approve things that are excellent` | 150 | Phl 1:10 | SUPPORTED | Philippians 1:10 directly says believers should approve things that are excellent; the Spirit's enabling is not explicit. |
| 79 | `be sincere and without offence` | 151 | Phl 1:10 | SUPPORTED | Philippians 1:10 directly describes being sincere and without offence; Spirit's agency is not explicit. |
| 82 | `blameless and harmless` | 157 | Phl 2:15 | SUPPORTED | Philippians 2:15 directly says blameless and harmless among a crooked generation; 'as sons of God' is in the verse, but Spirit's agency is not. |
| 85 | `press toward the mark` | 162 | Phl 3:14 | SUPPORTED | Philippians 3:14 directly states Paul's pressing toward the mark; the verse does not say the Spirit helps him. |
| 89 | `be filled with the knowledge of his will` | 168 | Col 1:9 | SUPPORTED | Colossians 1:9 directly asks believers be filled with knowledge of God's will; it is Paul's prayer, not an explicit statement of Spirit agency. |
| 90 | `walk worthy of the lord` | 169 | Col 1:10 | SUPPORTED | Colossians 1:10 directly describes walking worthy, fruitfulness and increasing in knowledge; the Spirit's enabling is not explicit in the verse. |
| 91 | `strengthened with all might` | 170 | Col 1:11 | SUPPORTED | Colossians 1:11 directly says strengthened with all might according to His glorious power; Spirit is not named in the verse. |
| 92 | `delivered us from the power of darkness` | 171 | Col 1:13 | SUPPORTED | Colossians 1:13 directly says the Father delivered us from darkness; no explicit Spirit agency. |
| 93 | `translated us into the kingdom of his dear son` | 172 | Col 1:13 | SUPPORTED | Colossians 1:13 directly says translated into the kingdom of His dear Son; no explicit Spirit agency. |
| 95 | `holy and unblameable` | 175 | Col 1:22 | QUALIFY | Colossians 1:22 says reconciled in the body of Christ's flesh through death, to present believers holy and unblameable. It does not say the Spirit made this happen at the moment of belief; compare the other cited verse separately. |
| 100 | `walk in wisdom` | 186 | Col 4:5 | SUPPORTED | Colossians 4:5 directly instructs believers to walk in wisdom toward outsiders; Spirit's enabling is not explicit. |
| 103 | `work of faith` | 188 | 1Th 1:3 | SUPPORTED | 1 Thessalonians 1:3 directly names work of faith, labour of love and patience of hope; the triad is Paul's remembrance of their work, not an explicit statement of Spirit agency. |
| 107 | `good word and work` | 197 | 2Th 2:17 | PARTIAL | 2 Thessalonians 2:17 says the Lord Jesus Christ and God our Father comfort and establish hearts in every good word and work; it does not explicitly attribute this to the Spirit or say 'through the Word'. |
| 108 | `stand fast in the lord` | 198 | 1Th 3:8 | SUPPORTED | 1 Thessalonians 3:8 says believers stand fast in the Lord; it does not identify the Spirit as the enabling agent. |
| 109 | `abstain from all appearance of evil` | 203 | 1Th 5:22 | SUPPORTED | 1 Thessalonians 5:22 directly commands abstaining from all appearance of evil; the Spirit's assistance is inferred, not stated. |
| 110 | `be preserved blameless` | 204 | 1Th 5:23 | SUPPORTED | 1 Thessalonians 5:23 asks the God of peace to sanctify and preserve believers blameless; Spirit's agency is not explicit in this verse. |
| 111 | `the mystery of iniquity` | 207 | 2Th 2:7 | QUALIFY | 2 Thessalonians 2:7 refers to the restraining one/thing ('he who now letteth') without naming the Holy Spirit in the verse. Identifying the restrainer as the Spirit is an interpretation and should be labelled as such. |
| 112 | `gospel to the obtaining of the glory of christ` | 208 | 2Th 2:14 | PARTIAL | 2 Thessalonians 2:14 says God called believers by the gospel to obtaining the glory of Christ; the verse does not explicitly say the Spirit is the agent. |
| 113 | `everlasting consolation and good hope` | 209 | 2Th 2:16 | QUALIFY | 2 Thessalonians 2:16 attributes everlasting consolation and good hope through grace to the Lord Jesus Christ and God the Father; it does not mention the Spirit. Do not say 'through the Spirit' as though the verse states it. |
| 115 | `hearts into the love of god` | 210 | 2Th 3:5 | PARTIAL | 2 Thessalonians 3:5 asks the Lord to direct hearts into God's love and Christ's patience; it does not explicitly name the Word or Spirit as the means. |
| 116 | `charity out of a` | 211 | 1Ti 1:5 | SUPPORTED | 1 Timothy 1:5 directly describes charity out of a pure heart, good conscience and faith unfeigned; it is the aim of the commandment, not an explicit Spirit-agency statement. |
| 117 | `nourished up in the words of faith` | 221 | 1Ti 4:6 | SUPPORTED | 1 Timothy 4:6 directly describes nourishment in words of faith and good doctrine; the verse describes Timothy's ministry, not explicitly the Spirit's direct action. |
| 118 | `follow after righteousness` | 227 | 1Ti 6:11 | SUPPORTED | 1 Timothy 6:11 directly commands pursuit of righteousness, godliness, faith, love, patience and meekness; Spirit's assistance is inferred. |
| 119 | `fight the good fight of faith` | 228 | 1Ti 6:12 | SUPPORTED | 1 Timothy 6:12 directly commands fighting the good fight of faith; Spirit's assistance is inferred. |
| 121 | `god hath not given us the spirit of fear` | 230 | 2Ti 1:7 | QUALIFY | 2 Timothy 1:7 says God has not given a spirit of fear, but of power, love and a sound mind. 'Spirit' may be understood as disposition or the Holy Spirit's gift in context; do not equate it unqualifiedly with the Holy Spirit without explaining the interpretation. |
| 123 | `be strong in the grace that is in christ jesus` | 232 | 2Ti 2:1 | SUPPORTED | 2 Timothy 2:1 directly commands Timothy to be strong in the grace that is in Christ Jesus; it does not explicitly name the Spirit as agent. |
| 124 | `to faithful men` | 233 | 2Ti 2:2 | SUPPORTED | 2 Timothy 2:2 directly commands committing what Timothy heard to faithful men; Spirit's enabling is inferred, not stated. |
| 125 | `foundation of god` | 237 | 2Ti 2:19 | PARTIAL | 2 Timothy 2:19 says the foundation of God stands sure; it does not explicitly say the Word and Spirit are the means by which it stands. |
| 126 | `be gentle unto all men` | 238 | 2Ti 2:24 | SUPPORTED | 2 Timothy 2:24–25 directly describes the Lord's servant as gentle, apt to teach, patient and instructing in meekness; Spirit's enabling is not explicitly stated. |
| 127 | `in meekness instructing those that oppose themselves` | 238 | 2Ti 2:25 | SUPPORTED | 2 Timothy 2:24–25 directly describes the Lord's servant as gentle, apt to teach, patient and instructing in meekness; Spirit's enabling is not explicitly stated. |
| 129 | `the aged men` | 242 | Tit 2:2 | PARTIAL | Titus 2:2–5 gives instructions for aged men and women; it does not say the Spirit gives them guidance. |
| 131 | `a pattern of good works` | 243 | Tit 2:7 | SUPPORTED | Titus 2:7–8 directly instructs Titus to show a pattern of good works, sound doctrine and speech; Spirit's enabling is not explicit. |
| 133 | `the washing of regeneration` | 246 | Tit 3:5 | SUPPORTED | Titus 3:5 explicitly says regeneration and renewing of the Holy Ghost; strong direct Spirit anchor. |
| 136 | `discerner of the thoughts and intents of the heart` | 250 | Heb 4:12 | SUPPORTED | Hebrews 4:12 directly calls the word of God quick, powerful and a discerner of thoughts and intents; strong direct Word anchor. This source point is a long list of metaphors; this phrase validates only its discerner element. |

## B. 56 unique replacement queries — final BLB and source-context review

These are the 59 replacement-search records after consolidating one duplicate at each of the three shared-query/shared-source clusters. The three final follow-up phrases replace the earlier preliminary wording at indexes 6, 122 and 132.

| Input index | Source point | Original candidate | Final live KJV query | BLB verses | Decision and source-context assessment |
|---:|---:|---|---|---|---|
| 4 | 8 | `love of god` | `the love of God is shed abroad in our hearts` | Rom 5:5 | **GOOD ANCHOR** — The KJV phrase is the exact Romans 5:5 wording and directly expresses God's love shed abroad in believers' hearts. |
| 6 | 14 | `eternal life` | `raised up Christ from the dead` | Rom 8:11; Rom 6:4 | **GOOD ANCHOR — FINAL QUERY** — The narrower live follow-up returned Romans 8:11 and Romans 6:4. The unrelated results were removed; Colossians 2:12 remains uncovered, so this is a partial anchor for the full three-reference source claim. |
| 10 | 20 | `sin and death` | `the law of the Spirit of life in Christ Jesus` | Rom 8:2 | **GOOD ANCHOR** — Romans 8:2 directly names the law of the Spirit of life in Christ Jesus; this is a close match to the source point. |
| 11 | 21 | `the law through love` | `the righteousness of the law might be fulfilled in us` | Rom 8:4 | **GOOD ANCHOR** — Romans 8:4 directly states that the righteousness of the law might be fulfilled in us. It supports the stated result, though not every detail of the source's explanatory attribution. |
| 12 | 22 | `the father's will` | `they that are after the Spirit` | Rom 8:5 | **PARTIAL / QUALIFY** — Romans 8:5 contrasts minding the things of the flesh with the things of the Spirit. It does not itself say the Spirit keeps believers focused on the Father's will; that is an interpretive application. |
| 13 | 28 | `sons of god` | `led by the Spirit of God` | Rom 8:14 | **GOOD ANCHOR** — Romans 8:14 directly says those led by the Spirit of God are the sons of God. Strong match. |
| 14 | 29 | `adoption because he will` | `the Spirit of adoption, whereby we cry, Abba, Father` | Rom 8:15 | **GOOD ANCHOR** — Romans 8:15 directly identifies the Spirit of adoption and the cry, Abba, Father. Strong match. |
| 16 | 30 | `children of god` | `the Spirit itself beareth witness with our spirit` | Rom 8:16 | **GOOD ANCHOR** — Romans 8:16 directly describes the Spirit bearing witness with our spirit. Strong match. |
| 18 | 32 | `until the redemption of our physical bodies` | `the redemption of our body` | Rom 8:23 | **GOOD ANCHOR** — Romans 8:23 directly names the redemption of our body. Exact KJV wording and focused result. |
| 20 | 35 | `christ through the spirit` | `them he also glorified` | Rom 8:30 | **PARTIAL / QUALIFY** — Romans 8:30 says “them he also glorified”, supporting glorification. It does not establish the source point's fuller claim that this future glory is from the Father, by Christ, through the Spirit. |
| 21 | 39 | `casting away of israel` | `the casting away of them` | Rom 11:15 | **GOOD ANCHOR** — Romans 11:15 directly uses “the casting away of them”; the wording is distinctive and relevant to the source point. |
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
| 65 | 129 | `we may know the love of christ` | `to know the love of Christ, which passeth knowledge` | Eph 3:19 | **CONSOLIDATE DUPLICATE PASSAGE** — Ephesians 3:19 is the correct reference. Prefer this longer clause, “to know the love of Christ, which passeth knowledge”, over the shorter duplicate at index 64. |
| 66 | 130 | `may be filled with all the fullness of god` | `filled with all the fulness of God` | Eph 3:19 | **PARTIAL / QUALIFY** — Ephesians 3:19 directly supports being filled with all the fulness of God. The verse does not explicitly name the Spirit as the agent, as the source point does. |
| 68 | 133 | `the spirit gave us the offices of apostles` | `he gave some, apostles; and some, prophets` | Eph 4:11 | **REVISE SOURCE ATTRIBUTION** — Ephesians 4:11 says “he gave some, apostles; and some, prophets”; its context (Ephesians 4:7–11) identifies the giver as the ascended Christ, not explicitly the Spirit. Verse 12 gives the purpose of these ministries. Correct the source claim's agent and cite Ephesians 4:11–12. |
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
| 122 | 231 | `hold fast the form of sound words enabling` | `the Holy Ghost which dwelleth in us` | 2Ti 1:14 | **GOOD ANCHOR — FINAL QUERY** — The shorter live retry returned one KJV verse, 2 Timothy 1:14, with the full sentence including the Holy Ghost's keeping role. This supersedes the inconclusive longer-query attempt and is the better anchor for that part of the source point. Keep 2 Timothy 1:13 as a separate query only if the instruction to hold fast sound words is independently required. |
| 128 | 239 | `the last days` | `in the last days perilous times shall come` | 2Ti 3:1 | **PARTIAL / QUALIFY** — 2 Timothy 3:1 directly introduces perilous times in the last days. It is a good topic anchor, but the source point covers conduct and characteristics across 2 Timothy 3:1–14 and 4:1–5; the phrase alone does not represent that full context or explicitly name the Spirit. |
| 130 | 243 | `good works` | `in all things shewing thyself a pattern of good works` | Tit 2:7 | **GOOD ANCHOR** — Titus 2:7 directly says to show a pattern of good works, with the surrounding verses describing sound conduct and doctrine. Strong match. |
| 132 | 244 | `grace of god` | `teaching us that, denying ungodliness and worldly lusts` | Tit 2:12 | **GOOD ANCHOR — FINAL QUERY** — The live follow-up returned Titus 2:12, whose teaching clause directly supports the source point's claim about what grace teaches. Titus 2:11 remains a separate supporting verse for grace's appearing, not a duplicate replacement. |
| 134 | 247 | `affirm constantly that we should be careful to maintain good works` | `that they which have believed in God might be careful to maintain good works` | Tit 3:8 | **GOOD ANCHOR** — Titus 3:8 directly says that believers in God should be careful to maintain good works. The phrase is a precise replacement for the paraphrase. |
| 135 | 248 | `every good thing` | `every good thing which is in you in Christ Jesus` | Phm 1:6 | **REVISE SOURCE CLAIM** — Philemon 1:6 concerns the communication of faith becoming effectual through acknowledging every good thing in believers in Christ Jesus. It does not say the Spirit energizes other believers. The KJV phrase is exact and relevant to the communication/acknowledgment clause, but the source point overstates what this verse says. |

## C. Duplicate and overlap control

| Cluster | One retained query | Treatment |
|---|---|---|
| #23 / #24 — Romans 13:14 | `put ye on the Lord Jesus Christ` | One search query; map it to the source point once. The two original candidate labels are not two distinct coverage items. |
| #64 / #65 — Ephesians 3:19 | `to know the love of Christ, which passeth knowledge` | Keep the longer KJV clause; remove the shorter alternative as duplicate source-point coverage. |
| #70 / #71 — Ephesians 4:22 | `put off concerning the former conversation the old man` | One search query. It covers putting off the old man, not the whole put-off/put-on sequence in Ephesians 4:22–24. |
| #88 — Colossians 1:8 | `your love in the Spirit` | Three returned passages, but one phrase query. Colossians 1:8 is the intended anchor; Romans 15:30 and 1 Peter 1:22 are related additional results, not extra queries. |
| #45 / #46 — 2 Corinthians 9:8 | Two distinct phrases | Same verse, but different source claims (sufficiency and abounding to good works). Keep both only as separate search intents, not separate verse coverage. |
| #64–#66 — Ephesians 3:19 | Two retained ideas after consolidation | Love of Christ and fulness of God are separate clauses/claims in the same verse. They may remain distinct queries where the source point treats them as separate ideas; avoid inflating unique passage count. |

## D. Source-reference and wording corrections that must carry forward

- Romans 8:5 is about minding the things of the Spirit versus the flesh; it does not explicitly say “the Father's will”.
- Romans 8:30 supports glorification, but not the full Father–Christ–Spirit agency asserted by the source.
- Romans 1:19–20 supports creation/general revelation and God's eternal power/Godhead; it does not name the Spirit. Keep the manually checked `created all things` and the BLB-validated `his eternal power` as separate phrase anchors for the two claims.
- Romans 6:6 says the old man is crucified with Christ; it does not explicitly say the Spirit crucifies him.
- Romans 8:19 describes creation waiting for the manifestation of the sons of God; the Spirit's causal role is an interpretation.
- 2 Corinthians 1:3–4 names God as the God of all comfort; 2 Corinthians 1:21 says God establishes/anoints in Christ; neither verse explicitly states the source's added Spirit mechanism.
- 2 Corinthians 2:14 attributes triumph to God in Christ; 2 Corinthians 4:6 attributes the shining light to God's command; 2 Corinthians 4:16 says the inward man is renewed without specifying the Word as the means.
- 2 Corinthians 9:8 attributes sufficiency and good works to God's grace/ability, not explicitly to the Spirit.
- Ephesians 1:3 says God blessed believers in Christ; Ephesians 1:13 is a separate sealing cross-reference. Do not merge the two into one verse claim.
- Ephesians 1:19 (not 1:18) contains “the working of his mighty power”; Ephesians 3:10 (not 3:9) contains “the manifold wisdom of God”.
- Ephesians 3:19 (not 3:17) contains the love-of-Christ/fulness wording. Ephesians 3:17 contains Christ dwelling in hearts by faith.
- Ephesians 4:11–12 identifies Christ as the giver of ministry gifts in context; do not attribute the giving directly to the Spirit on this citation.
- Philippians 1:27 (not 1:29) contains “becometh the gospel of Christ”; 1 Thessalonians 1:4 (not 1:3) contains “your election of God”.
- Philippians 3:21 identifies the Lord Jesus Christ as the one who changes and fashions our vile body, not the Spirit.
- Colossians 1:17 says all things consist by Christ; it does not state that the Father wills this through the Spirit.
- 1 Thessalonians 1:5 describes how the gospel came to the Thessalonians; it does not directly establish the claim that believers approach others in the Spirit through gospel power.
- 2 Thessalonians 2:16 attributes consolation and hope to the Lord Jesus Christ and God the Father, not explicitly through the Spirit.
- 2 Timothy 1:6 says “the gift of God”, not “the gift of grace”; correct the reference from 1 Timothy 1:6 to 2 Timothy 1:6.
- 2 Timothy 1:14 is the validated Spirit-keeping anchor; 2 Timothy 1:13 is the separate instruction to hold fast sound words.
- Titus 2:12 is the validated teaching clause; Titus 2:11 separately describes grace appearing to all men.
- Philemon 1:6 concerns communication of faith and acknowledging every good thing in Christ; it does not state that the Spirit energizes other believers.
- The original source point 248 says “Phil. 6”; correct it to Philemon 1:6.

## E. Final disposition

**The 126-query set is suitable as a reviewed research candidate set, not yet a production specification.**

Before any implementation proposal, the source-point text should be revised for the explicit corrections above and for the row-level qualifications in sections A and B. Some phrases are excellent KJV anchors while the source's causal/theological explanation needs narrowing. Others are partial anchors that should not be presented as complete coverage of all cited references.

Production boundary: no changes to production routing, phrase selection, or user-facing behavior are authorized by this review. Keep PR #1486 and PR #1490 draft and unmerged. Do not introduce unconditional splitting of conjunctions. A separate production proposal should be written only after the revised source statements and this 126-query candidate set receive review.