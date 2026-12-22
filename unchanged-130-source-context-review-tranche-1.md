# Source-context review of the 130 unchanged points — tranche 1

**Date:** 2026-12-22  
**Controlling source:** `docs/research/revised-holy-spirit-250-point-source.md` at `403e4845c1ac7f762ed4b37185874c02bedfdaa8`  
**Source blob:** `0824475cba133621ab09c574cb2b9aa1c0df3b9f`  
**Alignment baseline:** `final-query-to-revised-source-alignment.md` at `fe256eb857402ef6f06b89e22876562d0a46f2d4`  
**Scope:** First tranche of the 130 points left unchanged by the 120-point editorial pass. This is source-context review only; no production code, phrase inventory, BLB results, or source text was changed.

## 1. Baseline reconciliation — correction required

The earlier attempt to derive the 130 unchanged points from the query-alignment table was invalid: query alignment identifies candidate coverage, not which source statements were edited. That derived 130-point list must not be used.

I compared the 250 numbered statements in the pinned revised source against the original selection fixture at `tests/fixtures/holy-spirit-250-point-selection.txt` on branch `validation/holy-spirit-250-point-live` (blob `58946bb5c24b18dd2e5ecbdcdfee1cb6d3345551`). The direct text comparison finds **116 changed statements and 134 text-identical statements**.

The revised source's own change log says **120 revised points**, leaving **130 points** outside that editorial review. There is therefore a four-point discrepancy between the source change-log count and the direct fixture comparison. The fixture may already contain four earlier corrections, or the source change-log count may need reconciliation. The exact 130-point set is not yet proven. Until that is resolved, this review must not label the 134 text-identical points as the exact 130 unchanged set.

The 29 findings in tranche 1 below are individually grounded against the KJV corpus and remain useful as a preliminary review. The next work is to resolve the four-point baseline discrepancy and add the four text-identical points 8, 20, 28, and 30 that were omitted from the first tranche. No further tranche should be represented as complete coverage of the 130 until the baseline set is reconciled.

## 2. Tranche 1 — unchanged points 1–50

The cited KJV wording was checked against the repository's original-case KJV corpus. The classifications below distinguish a verse's direct wording from a doctrinal inference about the Holy Spirit's agency.

| Point | Finding | Source-context assessment |
|---:|---|---|
| 1 | **Unsupported attribution** | Romans 1:16 calls the gospel the power of God unto salvation. The verse does not say that the gospel is revealed through the Spirit. The wider opening context identifies Christ and the gospel, but this citation alone does not establish the stated Spirit agency. |
| 2 | **Partial / inference** | Romans 1:17 says God's righteousness is revealed in the gospel and quotes “The just shall live by faith.” It supports the faith principle, but does not identify the Holy Spirit as the inspirer of the Word in this verse. |
| 4 | **Unsupported attribution** | Romans 1:21–32 describes human rejection of God and repeatedly says God gave people up. It does not say the Spirit helps readers understand why this happened. That may be a teaching application, not the direct claim of the passage. |
| 5 | **Unsupported attribution** | Romans 2:5–6, 9 describes God's righteous judgment, wrath, and rendering according to works. It does not identify the Spirit as the one revealing these matters to believers. |
| 6 | **Partial / inference** | Romans 3:4 affirms that God is true and every man a liar, quoting Scripture. It does not say that the Spirit-inspired Word “ensures” this truth; the doctrinal statement about inspiration needs a separate support reference. |
| 7 | **Direct support, wording refinement** | Romans 5:5, 8:9, and 8:11; 1 Corinthians 3:16 and 6:19; and 1 Thessalonians 4:8 support the Spirit being given and indwelling believers. The claim is sound, though the multiple references should be retained accurately and not compressed into a single verse claim. |
| 9 | **Partial / attribution qualification** | Romans 5:11 says believers joy in God through the Lord Jesus Christ. It does not say “by the Spirit.” Romans 5:5 mentions the Holy Ghost in the nearby context, but that does not make the Spirit an explicit agent in verse 11. |
| 11 | **Unsupported agent; overlaps point 10** | Romans 6:3 says believers were baptized into Jesus Christ and His death; it does not name the Holy Spirit as the baptizer. This now conflicts with revised point 10, which explicitly says neither Romans 6:3 nor Galatians 2:20 identifies the Spirit as baptizing agent. |
| 12 | **Unsupported agent** | Romans 6:4 says believers were buried with Christ by baptism into death and connects this with Christ's resurrection by the glory of the Father. It does not identify the Spirit as the agent of the burial. |
| 13 | **Unsupported agent / mixed references** | Romans 6:4 describes Christ being raised by the glory of the Father; Colossians 2:12 says believers are risen with Christ through faith in God's operation; Ephesians 2:6 says God raised and seated believers with Christ. These references support identification with Christ's resurrection, but do not establish that the Spirit is the agent in each passage. |
| 17 | **Unsupported attribution** | Romans 6:2, 6–7, 9–11, 14, 18, and 22 describe believers as dead to sin, freed from sin, and servants of righteousness/God. The passage does not explicitly attribute this freeing to the Holy Spirit. The source's “He” therefore overstates the cited agency. |
| 19 | **Partial / application** | Romans 8:1 and Galatians 5:25 connect the believer's walk with the Spirit. They support walking in the Spirit, but the wording “helps us to be free from sinful behavior” is an explanatory inference rather than the direct wording of those verses. |
| 23 | **Mixed attribution** | Romans 8:6 says spiritual mindedness is life and peace; Philippians 4:7 and Colossians 3:15 identify the peace of God; 2 Thessalonians 3:16 names the Lord of peace. The references support peace, but do not consistently identify the Holy Spirit as the giver. |
| 24 | **Insufficient citation** | Romans 8:9 says believers are not in the flesh but in the Spirit if the Spirit of God dwells in them. It does not itself say that the Spirit frees believers from bondage to the flesh. Romans 8:2 is the more direct reference for being made free from the law of sin and death. |
| 26 | **Direct support with timing distinction** | Romans 8:11 explicitly says God will quicken believers' mortal bodies by His indwelling Spirit. Ephesians 2:1, 5 describes believers as already quickened from trespasses and sins. The source should distinguish future quickening of mortal bodies from the past quickening described in Ephesians. |
| 27 | **Direct support, one contextual companion** | Romans 8:13 explicitly says believers through the Spirit mortify the deeds of the body. Colossians 3:5 commands believers to mortify earthly members but does not name the Spirit. The main claim is directly supported by Romans 8:13. |
| 33 | **Needs rewrite / question not resolved by cited wording** | Romans 8:26–27 says the Spirit helps our infirmities and makes intercession for the saints according to God's will. It does not explicitly identify the direction as “to the Father” or “on behalf of the Father to us.” The emphatic “YES” does not answer the stated either/or from the verse's wording. |
| 34 | **Incorrect reference for the claim** | Romans 8:28 says all things work together for good to those called according to God's purpose. It does not state a calling “from the Father, by Jesus Christ, through the Spirit.” That triadic formula is not established by this citation. |
| 36 | **Incorrect scope** | Romans 9:1 says Paul's conscience bears witness in the Holy Ghost. The following context concerns Paul's great heaviness and continual sorrow for his kinsmen according to the flesh (Romans 9:2–3), not the authenticity of his apostleship or unique message. |
| 37 | **Partial / inference** | Romans 10:17 says faith comes by hearing and hearing by the word of God. It supports the Word as the basis of faith, but does not identify the Spirit as the inspirer in that verse. |
| 38 | **Unsupported attribution** | Romans 11:6 states that grace is no more of works. It supports the doctrine that grace and works are mutually exclusive grounds, but does not say the Spirit helps us understand it. |
| 40 | **Mixed direct and contextual support; citation punctuation error** | Romans 12:2 commands transformation by renewing the mind; Ephesians 4:23 speaks of being renewed in the spirit of the mind; Titus 3:5 explicitly names the renewing of the Holy Ghost. The combined claim is plausible, but the source citation is missing a comma between Ephesians 4:23 and Titus 3:5 and should not imply that all three verses say the same thing. |
| 41 | **Unsupported attribution** | Romans 12:2 and 1 Thessalonians 5:21 instruct believers to prove/discern what is good. Neither verse explicitly says the Spirit helps believers become “living proof” of God's will. |
| 42 | **Unsupported attribution / broad application** | Romans 12:9–21 gives direct instructions about love, conduct, service, patience, hospitality, and treatment of persecutors. It does not identify the Spirit as the agent who helps believers understand these instructions. |
| 45 | **Unsupported attribution / broad application** | Romans 14:1–12 instructs believers to receive and not judge the weaker brother, with God as the one who receives and upholds His servant. It does not explicitly identify the Spirit as the helper in this ministry. |
| 46 | **Partial / theological formulation** | Romans 14:17 says the kingdom of God is righteousness, peace, and joy in the Holy Ghost. This supports the association of righteousness with the Spirit's sphere/work, but does not use the explicit wording “the Spirit gives us righteousness.” |
| 47 | **Partial / attribution qualification** | Romans 14:17 associates peace with the Holy Ghost; Romans 15:13 identifies the God of hope as the one who fills believers with joy and peace through the power of the Holy Ghost. The wording should preserve God's stated role rather than make the Spirit the unqualified subject of “gives.” |
| 48 | **Partial / attribution qualification** | Same distinction as point 47: Romans 14:17 locates joy in the Holy Ghost, while Romans 15:13 names the God of hope as the one who fills believers with joy through the Spirit's power. |
| 50 | **Partial / inference** | Romans 15:4 says the things written aforetime were written for our learning, producing patience, comfort of the Scriptures, and hope. It does not identify the Holy Spirit as the inspirer in this verse. Inspiration is a separate doctrinal claim requiring its own support. |

## 3. Highest-priority inconsistencies found in this tranche

1. **Points 10–13:** revised point 10 now correctly says Romans 6:3 does not identify the Spirit as baptizer, while unchanged points 11–13 continue to attribute baptism, burial, and resurrection to the Spirit without explicit support from their cited verses.
2. **Point 34:** Romans 8:28 does not support the stated Father–Christ–Spirit sequence.
3. **Point 36:** Romans 9:1 concerns Paul's conscience in the context of sorrow for Israel, not authentication of his apostleship.
4. **Point 24:** Romans 8:9 is not the direct freedom-from-sin reference; Romans 8:2 is.
5. **Point 33:** Romans 8:26–27 supports intercession for saints but does not settle the proposed direction of intercession.
6. **Point 40:** correct the missing comma in the citation and distinguish the three different statements.
7. **Points 46–48:** preserve the difference between righteousness/peace/joy “in the Holy Ghost” and the explicit statement that God fills believers through the Spirit's power.

## 4. Progress and preservation

- **130-point target:** not yet fully reconciled; direct fixture comparison yields 134 text-identical points.
- **Tranche 1:** 29 source points reviewed; four text-identical points in the 1–50 range remain to be reviewed.
- **Remaining review:** paused at the baseline-reconciliation issue; do not count the earlier alignment-derived list as authoritative.
- **Previously successful BLB Criteria results:** untouched; no reruns.
- **120-query inventory:** untouched.
- **Source document:** untouched.
- **Production changes / merges / release changes:** none.

The next tranche is the remaining unchanged points from 53 through 166, followed by the final block 176 through 249. This review is not complete until all 130 unchanged points have a disposition.
