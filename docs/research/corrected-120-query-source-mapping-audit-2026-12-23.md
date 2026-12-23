# Corrected 120-Query Source-Mapping Audit — 2026-12-23

**Project:** KJV Scripture Tools  
**Branch:** `tools/local-live-blb-criteria-comparison`  
**Status:** Structural audit complete; five source-mapping dispositions require owner decision.  
**Scope:** Documentation-only audit. No source or inventory changes are made by this report.

## Controlling inputs

| Item | Branch | Blob SHA |
|---|---|---|
| Approved 250-point source | `research/apply-approved-group-w-source-dispositions` | `6d6a184a12eb9d148f38a697e207a120ad06448f` |
| Corrected 120-query inventory | `diagnostics/live-blb-criteria-comparison-results` | `e5e66dd82153e58fc3bafe01310fa14f284823f0` |
| Live-validation input | `tools/local-live-blb-criteria-comparison` | `cba2b71df5e12c07dc1c5509dc2783a9144bfec8` |
| Live-validation report | This branch | `c4f34972bd5157a948b5642b947870cfaf009164` |

The validation input's recorded source and inventory SHAs match the fetched controlling files. Its 120 phrases and source-point mappings match the inventory in the same order.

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
| 7 | 43 | `the higher powers` | Point 43 is removed from the numbered Holy Spirit action list. | Do not leave this mapped to point 43. Exclude the row unless the owner identifies a surviving source statement that legitimately owns this Scripture anchor. No replacement is inferred. |
| 20 | 93 | `always having all sufficiency in all things` | Point 93 is consolidated with point 92. | If retained as a partial retrieval anchor, remap to point 92 and label it as a related clause, not a separate source claim. |
| 21 | 94 | `may abound to every good work` | Point 94 is consolidated with point 92. | If retained as a partial retrieval anchor, remap to point 92 and label it as a related clause, not a separate source claim. |
| 38 | 162 | `press toward the mark` | Point 162 is consolidated with point 161. | Remap to point 161; the phrase is in the retained Phil. 3:13–14 statement. |
| 97 | 143 | `be strong in the lord` | Point 143 is consolidated with point 144. | Remap to point 144; the retained point contains the Eph. 6:10 command. |

The inventory already has another row mapped to point 92 (row 85). The two proposed remaps from rows 20 and 21 would therefore make point 92 own three distinct phrase anchors from 2 Corinthians 9:8. That is not necessarily wrong, but should remain explicitly partial/contextual.

Row 7 is different: the current source explicitly removes point 43, and this audit found no surviving numbered point that clearly owns Romans 13:1 as a Holy Spirit action. Replacing it merely to preserve a count of 120 would be unjustified.

## Interpretation and limits

The five findings are source-mapping/editorial issues, not failures of the live BLB search. The validation report records 120 usable live searches and 120 exact phrase matches. Exact phrase occurrence establishes that a phrase can retrieve verse text; it does not establish that the mapped source point is retained, that the phrase is a suitable contextual anchor, or that the statement is a Holy Spirit action.

The three raw local evidence files (`results.json`, `results.csv`, and `checkpoint.json`) were not available in this session and are not uploaded by this report. The 120/120 run outcome is therefore documented from the committed validation report and user-run summary, not independently recomputed from those raw files here.

## Change-control boundary

- No edits to the approved 250-point source.
- No edits to the corrected 120-query inventory.
- No production code or routing changes.
- No PR creation, merge, or release.
- The five mapping recommendations are recorded for owner review only.
