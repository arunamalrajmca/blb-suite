# Corrected 119-query editorial inventory — final consistency audit

**Date:** 2026-12-23  
**Scope:** Compare the accepted 115-entry proposed research inventory against the approved revised 250-point source. This is a documentation-only audit. No inventory or source file was modified.

## Overall result

The structural checks pass, but the proposed 115-entry copy is **not yet ready to replace the controlling inventory**. Three source-to-inventory discrepancies were identified.

### Structural checks passed

- The source contains all 250 original numbered points, parsed in their original 1–250 sequence (not appendix numbering).
- The proposed inventory contains 115 rows, matching its declared expected count.
- All 115 phrases are unique.
- The 115 rows map to 112 distinct point IDs.
- Every mapped point ID is within 1–250 and resolves to a numbered source point.
- No search phrase contains standalone `and`.
- The Markdown representation contains 115 inventory rows.
- The accepted 21 changed phrases remain covered by the completed 21/21 live BLB validation report. The 94 unchanged entries retain their earlier baseline validation evidence.

These checks establish structural integrity, not full editorial correctness.

## Findings requiring correction

### 1. Proposed inventory row 63 — point 250 must be removed

- **Current entry:** `discerner of the thoughts`
- **Reference:** Hebrews 4:12
- **Source point 250:** “Do not retain as a numbered Holy Spirit action. Keep the former combined illustration material classified separately in Appendix B as an editorial review aid only; it does not authorize expansion of the final 126-query set.”
- **Finding:** The inventory retains a numbered query that the approved source explicitly excludes from the numbered Holy Spirit action list.
- **Recommendation:** Remove this inventory row. Do not replace it with another phrase. If retained for historical traceability, record it only in a clearly non-operative audit note, not in the searchable inventory.
- **Impact:** Proposed inventory would decrease from 115 to 114 entries.

### 2. Proposed inventory row 103 — point 183/184 mapping is incorrect

- **Current entry:** `whatsoever ye do, do it heartily, as to the Lord`
- **Current source point:** 183
- **Inventory reference:** Colossians 3:23
- **Approved source point 183:** Colossians 3:17 — “Whatsoever ye do in word or deed, do all in the name of the Lord Jesus.”
- **Approved source point 184:** Colossians 3:23–24 — “Whatsoever ye do, do it heartily, as to the Lord … knowing that of the Lord ye shall receive the reward of the inheritance.”
- **Finding:** The phrase and reference belong to source point 184, not point 183.
- **Recommendation:** Remap this row from point 183 to point 184. This does not require changing the phrase or its reference, and point 184 may legitimately have more than one inventory anchor.

### 3. Proposed inventory row 100 — point 167 has unsupported extra references

- **Current entry:** `your love in the Spirit`
- **Source point:** 167
- **Current inventory references:** Colossians 1:8; Romans 15:30; 1 Peter 1:22
- **Approved source point 167:** “Your love in the Spirit (Col. 1:8). Preserve this explicit description without adding a separate mechanism.”
- **Finding:** Colossians 1:8 is the source point's cited anchor. Romans 15:30 and 1 Peter 1:22 are not included in the approved wording of point 167 and do not express the same exact phrase.
- **Recommendation:** Keep the phrase and retain Colossians 1:8 as its reference. Remove Romans 15:30 and 1 Peter 1:22 from this inventory row's reference metadata unless a separate, explicitly approved source revision is later made. The approved 250-point source is not changed by this audit.

## Recommended corrected research copy

Apply only these three narrow dispositions to a new proposed revision:

1. Remove row 63 / point 250; no replacement.
2. Remap row 103 from point 183 to point 184.
3. Keep row 100 / point 167, but narrow its reference field to Colossians 1:8.

Expected result: **114 entries**, with the same 112 distinct source points unless the removal causes that count to decrease (point 250 was represented only by the removed row, so the expected distinct-point count becomes 111). The phrase count and point count should be recomputed after the changes rather than assumed.

## What this audit does not do

- It does not modify the accepted 115-entry proposed inventory.
- It does not modify the controlling 119-query baseline.
- It does not modify the approved 250-point source.
- It does not initiate production implementation, alter routing, change PR state, merge a PR, or create a release.
- The three recommendations are limited to the separate research-review inventory.

## Provenance

- Accepted proposed inventory JSON blob: `010bd196bfc29013579a2481af8c683b51cdb3f2`
- Accepted proposed inventory Markdown blob: `cb7b5262d863aa5acb837859f4a6163af6c6f035`
- Approved source blob: `6d6a184a12eb9d148f38a697e207a120ad06448f`
- Detailed editorial quality review: `docs/research/corrected-119-query-editorial-quality-review-2026-12-23.md`
- Acceptance record: `docs/research/corrected-119-query-editorial-acceptance-review-2026-12-23.md`

## Audit conclusion

The 115-entry proposed inventory is structurally sound but has three source-alignment defects. It should not be promoted as the final corrected research inventory until these three recommendations are applied and the resulting 114-entry copy is rechecked. No production work should begin on the basis of the uncorrected 115-entry copy.
