# Historical extraction union and contextual revision

Status: research review only. This is not a production phrase whitelist and does not alter selection routing.

## Purpose

The two historical execution outputs supplied for review must be reconciled as a union before any revision. The first list is attributed to the PR #1485 execution and the second to the PR #1476 execution. These labels record the user's reported execution provenance; they do not imply that either PR itself contains a phrase inventory.

Source context was checked against Joel Hayes, [“250 Things the Holy Spirit Does for Us”](https://www.supplyofgrace.com/p/250-things-the-holy-spirit-does-for-us), an accessible republication of the article. The original Substack URL remains the named source: https://joelhayes.substack.com/p/250-things-the-holy-spirit-does-for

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

Exact normalized deduplication produces **15 distinct raw candidates**. The only exact overlap is `god gave`, which retains both provenance labels. No nested or semantically overlapping phrases are removed at this stage.

## Step 2 — Contextual review of the union

The table below records a proposed editorial revision against the numbered source context. It is not a claim that the revised query has already been tested against live BLB Criteria Search.

| Raw candidate(s) | Source context | Proposed review | Reason |
|---|---|---|---|
| `created all things`, `created all`, `all things` | Point 3; creation of the world | REVISE → `from the creation of the world` | The three fragments overlap. The revised wording follows the cited Romans 1:19–20 context more closely than the author's paraphrase. |
| `his eternal power`, `eternal power` | Point 3; Romans 1:20 | KEEP `his eternal power` | The longer phrase preserves the KJV wording; the shorter candidate is contained within it. |
| `is the power` | Point 1; Romans 1:16 | REVISE → `the power of God` | The raw fragment is incomplete; the revised phrase preserves the identifiable KJV wording. |
| `joy in god`, `through christ` | Point 9; Romans 5:11 | REVISE → `joy in God through our Lord Jesus Christ` | Both candidates come from the same thought and overlap in the cited verse. Combine them into the complete searchable clause. |
| `love of god` | Point 8; Romans 5:5 | KEEP | A meaningful contiguous KJV phrase in the cited context. |
| `spirit the word` | Likely point 230; 2 Timothy 1:7 | REVISE → `God hath not given us the spirit of fear` | The extracted fragment appears to have lost the conjunction and surrounding clause. Restore the complete KJV wording; confirm the original candidate's point-level provenance before treating this mapping as final. |
| `to our works` | Point 5; Romans 2:5–6, 9 | REVISE → `according to his deeds` | The raw wording is the article's paraphrase; the revised phrase follows the cited KJV wording. |
| `god gave` | Point 4; Romans 1:21–32 | REVISE → `God also gave them up` | The raw two-word fragment is too broad; the longer phrase preserves the relevant KJV clause. Both historical executions produced the raw candidate. |
| `jesus christ` | Point 10; Romans 6:3 | REVISE → `baptized into Jesus Christ` | The expanded phrase restores the distinctive wording in the cited verse. |
| `eternal life` | Point 14; Romans 6:4, 8:11; Colossians 2:12 | KEEP PENDING BLB CHECK | The phrase is meaningful, but the article's listed references do not themselves establish that this is the best Criteria query. Check its actual BLB results before final acceptance. |
| `old man` | Point 16; Romans 6:6 | REVISE → `our old man is crucified` | Restore the distinctive wording of the cited KJV verse rather than retain a very short fragment. |

## Provisional revised set

These are contextual review proposals, not yet approved final search terms:

1. `from the creation of the world`
2. `his eternal power`
3. `the power of God`
4. `joy in God through our Lord Jesus Christ`
5. `love of God`
6. `God hath not given us the spirit of fear`
7. `according to his deeds`
8. `God also gave them up`
9. `baptized into Jesus Christ`
10. `eternal life` — pending live BLB result review
11. `our old man is crucified`

## Validation still required

- Run each provisional phrase through the actual BLB Criteria Search, recording the returned verse references and whether the result is relevant to its source point.
- For `spirit the word`, recover the exact source-point/context provenance from the historical run before locking its proposed repair.
- Mark each result KEEP, REVISE, or REJECT based on the actual search results, not on candidate count.
- Retain the raw 15-candidate union and provenance alongside the reviewed outcome so the review is reproducible.

No live BLB search result is claimed in this document. No phrase in this report is to be wired into production as a special case.
