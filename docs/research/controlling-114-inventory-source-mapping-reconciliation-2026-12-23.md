# Controlling 114-Entry Inventory ↔ Approved Source Reconciliation

**Date:** 2026-12-23  
**Inventory branch:** `diagnostics/live-blb-criteria-comparison-results`  
**Source branch:** `research/apply-approved-group-w-source-dispositions`  
**Status:** PASS — all 114 inventory entries reconcile to valid source-point IDs and their cited KJV references.

## 1. Scope

This independent reconciliation checks the current 114-entry Markdown inventory against the approved 250-point source. It verifies:

1. every inventory row maps to an existing numbered source point;
2. every reference recorded in an inventory row is supported by the mapped source point's cited references; and
3. every inventory phrase occurs contiguously in the KJV corpus verse text at at least one reference listed for that inventory row.

This is a source/inventory consistency check. It does not determine whether a source point is doctrinally correct, whether the phrase is the best summary of the point, or whether every recommendation should become production behavior.

## 2. Structural reconciliation

| Check | Result |
|---|---:|
| Numbered source points | 250 / 250 |
| Source point IDs | 1–250, unique |
| Inventory rows | 114 / 114 |
| Distinct mapped source points | 110 |
| Inventory source-point IDs present in approved source | 114 / 114 |
| Duplicate inventory phrases | 0 |
| Standalone `and` in proposed phrases | 0 |

The inventory contains repeated source-point mappings where a single source point supports more than one distinct phrase. This is expected and does not create duplicate inventory phrases.

## 3. Source-point reference reconciliation

Each inventory row's reference field was compared with the citations in its mapped source point. Citation ranges were expanded to individual verse keys, and abbreviated book names were normalized before comparison.

- **113/114** rows were matched automatically against the source point's parenthetical or inline citation text.
- **Entry 47 / source point 207** is the one formatting exception: the source writes the citation in prose as “Second Thessalonians 2:7 refers to …” rather than in parentheses. The inventory's `2Th 2:7` reference matches that explicit prose citation.
- After accounting for that documented citation style, **114/114 inventory rows have reference fields supported by their mapped source points**.
- No invalid source-point IDs or unsupported inventory references were found.

The reference-field convention is preserved: a row may list all related references cited by its source point, while the phrase itself may occur in only one of those references. Entry 64 / point 14 is the known example: the inventory lists Romans 8:11, Romans 6:4, and Colossians 2:12 as related source references; the phrase `raised up Christ from the dead` occurs in Romans 8:11.

## 4. Phrase-to-KJV corpus check

All 114 inventory phrases were normalized for case and punctuation only; word order and adjacency were preserved. Each normalized phrase was searched as a contiguous substring in the normalized KJV verse text at the inventory's listed reference(s), using the repository corpus:

`extension/kjv-corpus-verses.js`  
Blob: `df0076109ae900cebc847d5457ba0ce0496d382a`

| Check | Result |
|---|---:|
| Inventory phrases checked | 114 |
| Phrases found contiguously at one or more listed references | 114 |
| Phrases not found | 0 |

This corpus check is independent of the archived live BLB evidence. It confirms the phrase text is present in the local KJV corpus at a listed reference; it does not replace the separately archived live BLB HTTP 200 / unique-link / exact-match evidence.

## 5. Findings and boundaries

- No source wording or inventory entry needs correction as a result of this reconciliation.
- No inventory row was added, removed, or edited.
- The approved 250-point source was not changed.
- The 114-entry inventory remains the controlling research inventory.
- The 114 DIRECT classifications remain research/test recommendations, not production runtime rules.
- This pass does not establish theological suitability or independently re-audit the full context of all 250 points.

**Conclusion:** The current 114-entry inventory maps to 110 valid points in the approved 250-point source. All inventory references are supported by their mapped source points, including the one prose-form citation at point 207, and all 114 phrases occur contiguously in the KJV corpus at one or more listed references. No correction is indicated by this reconciliation.
