# Historical extraction union and contextual revision

Status: research review only. This is not a production phrase whitelist and does not alter selection routing.

## Purpose

The two historical execution outputs supplied by the user are reconciled as a union before revision. Their labels record reported execution provenance; they do not imply either PR contains a phrase inventory.

The source was checked against Joel Hayes's [“250 Things the Holy Spirit Does for Us”](https://www.supplyofgrace.com/p/250-things-the-holy-spirit-does-for-us), an accessible republication. The original Substack URL remains the named source: https://joelhayes.substack.com/p/250-things-the-holy-spirit-does-for

## Step 1 — Preserve both raw outputs

**PR #1485 execution**

- created all things
- his eternal power
- is the power
- joy in god
- love of god
- spirit the word
- to our works
- god gave

**PR #1476 execution**

- created all
- all things
- eternal power
- god gave
- through christ
- jesus christ
- eternal life
- old man

Exact normalized deduplication produces **15 distinct raw candidates**. The only exact overlap is `god gave`, with both provenance labels retained. Nested and semantically overlapping phrases are not removed at this stage.

## Step 2 — Contextual review

| Raw candidate(s) | Source point | Proposed review | Reason |
|---|---:|---|---|
| `created all things`, `created all`, `all things` | 3 | REVISE; test `from the creation of the world` and `all things were created` separately | Point 3 cites Romans 1:19–20, whose KJV wording includes “from the creation of the world” and “things that are made”; Colossians 1:16 has the separate wording “all things were created”. Do not merge these into one phrase or assume they identify the same verse. |
| `his eternal power`, `eternal power` | 3 | KEEP `his eternal power` | Exact KJV wording in Romans 1:20; the shorter candidate is contained within it. |
| `is the power` | 1 | REVISE → `the power of God unto salvation` | Point 1 cites Romans 1:16; this restores the distinctive KJV clause instead of the incomplete fragment. |
| `joy in god`, `through christ` | 9 | REVISE → `joy in God through our Lord Jesus Christ` | Both fragments belong to the same thought and form a continuous KJV phrase in Romans 5:11. |
| `love of god` | 8 | KEEP as a candidate; check exact BLB result scope | Romans 5:5 contains the exact phrase, but it also occurs in other passages; the query may return more than the intended verse. |
| `spirit the word` | Not established | HOLD — no revision yet | The historical outputs supplied here do not retain the point-level context for this candidate. The earlier suggested mapping to 2 Timothy 1:7 was speculative and is withdrawn. Recover its original source excerpt/provenance before revising it. |
| `to our works` | 5 | REVISE → `according to his deeds` | This is the KJV wording in Romans 2:6, which point 5 cites. |
| `god gave` | 4 | REVISE → `God also gave them up` | Restores the KJV wording in Romans 1:24, matching the cited passage. Both historical runs found the raw candidate. |
| `jesus christ` | 10 | REVISE → `baptized into Jesus Christ` | Exact KJV phrase in Romans 6:3, which point 10 cites. |
| `eternal life` | 14 | HOLD / REVISE after source-context review | The phrase is common in the KJV, but point 14 cites Romans 6:4, 8:11 and Colossians 2:12, whose relevant wording does not itself include the phrase “eternal life”. Do not treat a broad phrase match as proof of point relevance. |
| `old man` | 16 | REVISE → `our old man is crucified` | Restores the distinctive KJV wording in Romans 6:6, cited by point 16. |

## Step 3 — Scripture-text evidence found on BLB

BLB's indexed KJV chapter/verse pages confirm the following textual matches:

- Romans 1:16: `the power of God unto salvation`.
- Romans 1:20: `from the creation of the world` and `his eternal power`.
- Romans 2:6: `according to his deeds`.
- Romans 5:5: `the love of God`.
- Romans 5:11: `joy in God through our Lord Jesus Christ`.
- Romans 6:3: `baptized into Jesus Christ`.
- Romans 6:6: `our old man is crucified`.
- 2 Timothy 1:7: `God hath not given us the spirit of fear`.
- Romans 1:24: `God also gave them up`.

This confirms that these strings occur in the BLB-indexed KJV text. It does **not** establish the exact result count or ranking produced by BLB's live quoted Criteria Search. Attempts to open the eleven direct Criteria Search URLs through the available retrieval channel were blocked by BLB, so no live Criteria result set is claimed.

## Provisional revised set

The contextual review currently supports these **nine** candidate queries for live Criteria Search testing:

1. `from the creation of the world`
2. `his eternal power`
3. `the power of God unto salvation`
4. `joy in God through our Lord Jesus Christ`
5. `love of God`
6. `according to his deeds`
7. `God also gave them up`
8. `baptized into Jesus Christ`
9. `our old man is crucified`

Two items remain held rather than guessed: `spirit the word` (missing source provenance) and `eternal life` (its source references do not establish a relevant phrase match). The three creation-related raw candidates are represented by two distinct test queries because Romans 1:20 and Colossians 1:16 are different textual matches.

## Next validation step

Open each of the nine provisional phrases in BLB Criteria Search and record the actual returned references, result count, and whether those results support the source point. Then classify each KEEP, REVISE, or REJECT. The held candidates must not be silently included in the accepted set.

No phrase in this report is to be wired into production as a special case.
