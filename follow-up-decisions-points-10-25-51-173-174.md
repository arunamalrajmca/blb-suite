# Follow-up decisions — points 10, 25, 51, 173 and 174

**Date:** 2026-12-22  
**Branch:** `diagnostics/live-blb-criteria-comparison-results`  
**Controlling source:** `docs/research/revised-holy-spirit-250-point-source.md` at `403e4845c1ac7f762ed4b37185874c02bedfdaa8`  
**Current query inventory:** 120 distinct intents  
**Scope:** source/editorial and diagnostic decisions only.

## 1. Points 10, 25 and 51 — retain the source points and add their validated queries

These three statements are already narrowed in the controlling revised source. They should not be treated as unsupported or discarded merely because the corrected 120-query inventory omitted them. Each has an exact KJV phrase and a manually verified BLB result from the user's prior review:

| Source point | Exact KJV Criteria query | Verified result | Treatment |
|---:|---|---|---|
| 10 | `baptized into Jesus Christ` | Romans 6:3 | Add as a direct anchor for the baptism wording. Keep the source qualification that Galatians 2:20 separately describes crucifixion with Christ and neither passage explicitly identifies the Holy Spirit as the baptizing agent. |
| 25 | `spiritually minded is life and peace` | Romans 8:6 | Add as a direct anchor. Keep Romans 8:10, 2 Corinthians 3:6 and Galatians 6:8 as separate Appendix A statements, not one merged claim. |
| 51 | `comfort of the scriptures` | Romans 15:4 | Add as a direct anchor. Keep the source qualification that other references formerly grouped here concern distinct subjects. |

These phrases are absent from the corrected 120-query inventory and are distinct from its existing query strings. Adding them would produce **123 distinct query intents**, not 120. This is an additive editorial correction; do not silently rewrite the historical 120 count. Preserve the existing 120 inventory as the frozen baseline and record the three as a proposed validated addendum until the inventory's owner explicitly adopts the 123-query version.

## 2. Points 173 and 174 — retain 173, remove the duplicate 174 statement

The controlling source currently says:

- **173:** All things were created by Jesus Christ and for Him, and by Him all things consist (Colossians 1:16–17).
- **174:** By Christ all things consist (Colossians 1:17).

Point 174 repeats the second clause of point 173 without adding a distinct scriptural claim. The clean editorial resolution is:

1. Retain point 173 as the combined creation-and-continuance statement, with the references and qualification already present.
2. Remove point 174 as a duplicate numbered claim, or replace it with a genuinely distinct, independently supported statement only if the source author identifies one. Do not preserve it as a second point merely to maintain the numbering.
3. Keep the existing validated query `by him all things consist` mapped to Colossians 1:17 as an anchor for the second clause of point 173.
4. Add a separate creation-clause candidate `by him were all things created` from Colossians 1:16 only after live BLB validation. Do not join the two clauses with a search-query `and`.
5. Do not infer from Colossians 1:16–17 the separate Appendix A formula involving the Father, Christ, and the Spirit. The source already correctly separates those statements.

This means point 173 may legitimately have two independent phrase anchors, while point 174 should not count as a separate source intent. The existing 120-query inventory contains the point-174 continuance query; its mapping should be reassigned to point 173 if the editorial correction is adopted. The creation query is a new candidate pending live validation.

## 3. Count implications

| Stage | Distinct intents | Status |
|---|---:|---|
| Corrected inventory baseline | 120 | Existing, verified inventory |
| Add points 10, 25 and 51 | 123 | Three previously manually validated queries; proposed addendum |
| Reassign point-174 query to point 173 | No count change | Mapping correction |
| Add point-173 creation clause | 124 | Pending live BLB validation; not yet counted as accepted |

The source-point count should be recalculated separately if point 174 is removed. Query-intent count and numbered-source-point count are different measures.

## 4. What remains to do

- Adopt or reject the three-query addendum and publish a clearly versioned 123-intent inventory if accepted.
- Run one live BLB validation for `by him were all things created`; retain the current successful evidence for `by him all things consist`.
- Apply the point-173/174 editorial correction to the source document only after the source owner accepts the proposed deletion/reassignment.
- Continue the separate review of the 130 unchanged source points. The present audit does not claim those 130 are fully reviewed.

**Production boundary:** no extension code or routing behavior changed. No PR was merged and no merge is authorized.
