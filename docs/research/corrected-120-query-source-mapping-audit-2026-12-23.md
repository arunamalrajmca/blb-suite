# Corrected 120-Query Source-Mapping Audit — 2026-12-23

**Project:** KJV Scripture Tools  
**Branch:** `tools/local-live-blb-criteria-comparison`  
**Status:** Structural audit complete; all five source-mapping dispositions approved and applied by the owner.  
**Scope:** Documentation-only audit. No source or inventory changes are made by this report.

## Controlling inputs

| Item | Branch | Blob SHA |
|---|---|---|
| Approved 250-point source | `research/apply-approved-group-w-source-dispositions` | `6d6a184a12eb9d148f38a697e207a120ad06448f` |
| Corrected 120-query inventory | `diagnostics/live-blb-criteria-comparison-results` | `d789c52e8b6a513d2a398ee67046ae5042244b77` |
| Live-validation input | `tools/local-live-blb-criteria-comparison` | `415706087f8c9cdcaf78b20cca80372e4cc7dd44` |
| Live-validation report | This branch | `c4f34972bd5157a948b5642b947870cfaf009164` |

The updated validation input's recorded source and inventory SHAs match the fetched controlling files. Its 119 phrases and source-point mappings match the updated inventory in the same order.

## Structural checks

- The source contains exactly 250 top-level numbered points, IDs 1–250 once each.
- The inventory contains 120 rows and 120 distinct phrases.
- The inventory maps to 115 distinct source-point IDs.
- Every mapped ID exists in the approved source.
- No inventory phrase contains the standalone token `and`.
- The validation input contains 120 distinct phrases and matches the inventory row-for-row.

## Mapping exceptions requiring disposition

The source retains removed or consolidated point IDs for editorial traceability. Their continued existence does not make them active source statements. Five inventory rows still map directly to such IDs:

| Inventory row | Current point | Phrase | Source disposition | Recommended treatment |
|---:|---:|---|---|---|
| 7 | 43 | `the higher powers` | Point 43 is removed from the numbered Holy Spirit action list. | **Approved and applied:** remove the row; no replacement inferred. |
| 20 | 93 → 92 | `always having all sufficiency in all things` | Point 93 is consolidated with point 92. | **Approved and applied:** remap to point 92; retain as a partial retrieval anchor. |
| 21 | 94 → 92 | `may abound to every good work` | Point 94 is consolidated with point 92. | **Approved and applied:** remap to point 92; retain as a partial retrieval anchor. |
| 38 | 162 → 161 | `press toward the mark` | Point 162 is consolidated with point 161. | **Approved and applied:** remap to point 161. |
| 97 | 143 → 144 | `be strong in the lord` | Point 143 is consolidated with point 144. | **Approved and applied:** remap to point 144. |

The inventory already has another row mapped to point 92 (row 85). The two proposed remaps from rows 20 and 21 would therefore make point 92 own three distinct phrase anchors from 2 Corinthians 9:8. That is not necessarily wrong, but should remain explicitly partial/contextual.

Row 7 is different: the current source explicitly removes point 43, and this audit found no surviving numbered point that clearly owns Romans 13:1 as a Holy Spirit action. Replacing it merely to preserve a count of 120 would be unjustified.

## Interpretation and limits

The five findings were source-mapping/editorial issues, not failures of the live BLB search. The owner approved all five dispositions. The inventory now contains 119 rows: row 7 was removed, and rows 20, 21, 38, and 97 were remapped to points 92, 92, 161, and 144 respectively. At the time this mapping audit was prepared, no new live search run had yet been performed against the updated 119-row inventory. A subsequent fresh validation is recorded in `corrected-119-query-live-blb-validation-report-2026-12-23.md`: it used the updated 119-query input (blob SHA `415706087f8c9cdcaf78b20cca80372e4cc7dd44`) and the same approved inventory/source blob SHAs, and reports 119/119 successful actual BLB Criteria searches with exact phrase matches. The earlier 120/120 report remains historical evidence against the previous 120-row inventory snapshot. This later search validation still does not establish that a phrase is a suitable contextual anchor, that the mapped source point is retained, or that the statement is a Holy Spirit action.

The three raw local evidence files (`results.json`, `results.csv`, and `checkpoint.json`) were not available in this session and are not uploaded by this report. The 120/120 run outcome is therefore documented from the committed validation report and user-run summary, not independently recomputed from those raw files here.

## Change-control boundary

- No edits to the approved 250-point source.
- The corrected inventory was updated to 119 rows by the five owner-approved dispositions; the approved 250-point source was not edited.
- No production code or routing changes.
- The corresponding live-validation input was updated to 119 entries and its inventory SHA was refreshed. Historical 120-query results remain historical evidence only.
- No PR creation, merge, or release.
- The five mapping recommendations are recorded for owner review only.
