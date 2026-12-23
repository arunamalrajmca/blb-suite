# Controlling 114-Query Final Consistency Audit

**Date:** 2026-12-23  
**Branch:** `diagnostics/live-blb-criteria-comparison-results`  
**Status:** PASS — research consistency checks completed; four proposed inventory replacements remain unapplied.

## 1. Scope

This audit reconciles the approved 250-point Holy Spirit source, the controlling 114-entry KJV phrase inventory, archived live Blue Letter Bible (BLB) Criteria Search evidence, the consolidated 30-item owner review, and the reconciled 114-entry routing decisions.

This is a documentation and evidence-consistency audit. It does not implement production routing or change the approved source.

## 2. Structural results

| Check | Result |
|---|---:|
| Approved source top-level points | 250 unique IDs; complete range 1–250 |
| Controlling inventory entries | 114 / 114 |
| Distinct inventory phrases | 114 |
| Distinct mapped source points | 110 |
| Inventory source-point IDs valid | 114 / 114 |
| Inventory references covered by mapped source-point citations | 114 / 114 |
| Duplicate phrases | 0 |
| Standalone connector `and` in search phrases | 0 |
| Markdown inventory rows | 114 |

Appendix numbering was excluded from the source-point count. The approved source blob remains `6d6a184a12eb9d148f38a697e207a120ad06448f`.

## 3. Archived live BLB evidence reconciliation

The 114 controlling phrases are covered by 93 records from the earlier 119-query baseline and 21 records from the fresh revised-phrase run.

| Evidence set | Attempted | Completed | Successful | Failed |
|---|---:|---:|---:|---:|
| Baseline live BLB run | 119 | 119 | 119 | 0 |
| Fresh revised-phrase run | 21 | 21 | 21 | 0 |
| Current inventory phrase coverage | 114 | 114 matched | 114 | 0 |

For every one of the 114 current phrases, the archived raw result records show:
- exactly one matching phrase record across the two evidence sets;
- HTTP 200;
- one unique KJV verse link;
- one exact phrase-match verse;
- the phrase occurs contiguously in the returned KJV verse text;
- the returned exact-match reference is included in the inventory reference field; and
- every inventory reference is cited by its mapped approved source point.

The audit matched evidence by exact normalized phrase, then separately checked current source-point mapping. This matters because two mappings were corrected after the original baseline run:

1. **Entry 82 — `sealed with that holy Spirit of promise`:** the archived baseline record retains the earlier source-point value 110. The corrected inventory maps it to point 111, the Ephesians 1:13 sealing statement. Point 110 remains the Ephesians 1:3 blessing statement. This remap is documented in the accepted editorial inventory and acceptance review; the phrase itself did not change.
2. **Entry 102 — `whatsoever ye do, do it heartily, as to the Lord`:** the archived baseline record retains source point 183. The corrected inventory maps it to point 184, which contains Colossians 3:23–24. Point 183 concerns Colossians 3:17. This remap is documented in the final consistency audit; the phrase itself did not change.

These are known provenance differences, not missing validation records or phrase failures.

## 4. Consolidated routing reconciliation

The 30-item owner review covered all 29 entries previously marked CRITERIA in the main audit, plus point 14, which had already been moved to DIRECT after the owner clarified its reference-field convention.

| Reconciliation | Count |
|---|---:|
| Owner-review DIRECT recommendations | 26 |
| Owner-review REVISE recommendations | 4 |
| Owner-review CRITERIA recommendations | 0 |
| Point 14 already DIRECT in the main audit | 1 |
| Additional CRITERIA-to-DIRECT promotions | 25 |
| Remaining REVISE entries | 4 |
| Remaining CRITERIA entries | 0 |

The reconciled 114-entry routing totals are:

- **DIRECT: 110**
- **REVISE: 4**
- **CRITERIA: 0**
- **MULTIVERSE: 0**
- **EXCLUDE: 0**

All 114 routing JSON entries match the controlling inventory by entry index, phrase, source-point ID, and inventory reference. The Markdown decision table also contains 114 rows and agrees with the same 110/4 split.

## 5. Four REVISE proposals — validated, not accepted into inventory

Each proposed replacement passed a separate live BLB Criteria Search validation run: HTTP 200, one unique KJV verse link, and one exact contiguous phrase match.

| Entry | Source point | Current inventory phrase | Proposed replacement | Result |
|---:|---:|---|---|---|
| 6 | 49 | `follow after the things` | `follow after the things which make for peace` | Rom 14:19 — passed |
| 26 | 131 | `do exceeding abundantly above` | `do exceeding abundantly above all that we ask or think` | Eph 3:20 — passed |
| 33 | 157 | `in the midst of a crooked` | `among whom ye shine as lights in the world` | Phl 2:15 — passed |
| 51 | 211 | `charity out of a` | `charity out of a pure heart` | 1Ti 1:5 — passed |

The current controlling inventory phrases remain unchanged for these four entries. Validation establishes that the proposed phrases are searchable KJV anchors; it does not itself authorize replacing the controlling inventory entries. Keep these four as REVISE until the owner separately approves the inventory update.

## 6. Point 14 reference convention

Entry 64 / source point 14 records all related source references in its inventory field:

`Rom 8:11; Rom 6:4; Col 2:12`.

The exact phrase `raised up Christ from the dead` returns Romans 8:11 only. Romans 6:4 and Colossians 2:12 are retained as related source-context references, not additional exact phrase results. The inventory, routing decisions, owner review, and active validation input agree on this convention.

## 7. Provenance

| Artifact | Branch | Blob SHA |
|---|---|---|
| Approved 250-point source | `research/apply-approved-group-w-source-dispositions` | `6d6a184a12eb9d148f38a697e207a120ad06448f` |
| Controlling inventory Markdown | `diagnostics/live-blb-criteria-comparison-results` | `60b44efca06f9d52e73c389eebd50c6510cca424` |
| Controlling inventory JSON | `diagnostics/live-blb-criteria-comparison-results` | `ad9f035ad7754229072aa85c5f2dc522c29e7517` |
| Baseline 119 raw results | `diagnostics/live-blb-criteria-comparison-results` | `ec8b5593632990a2b65881b0a3b8acb0dac9c51c` |
| Fresh 21 raw results | `diagnostics/live-blb-criteria-comparison-results` | `b66ef04be91f7eef2aebdd8ae5248a01b3b212a4` |
| Four replacement validation results | `diagnostics/live-blb-criteria-comparison-results` | `aec2224f80e179bc7e5dd02635871411ed4495a1` |
| Owner-review decisions JSON | `diagnostics/live-blb-criteria-comparison-results` | `e2a155c231ba19c0c7217da292858eb2f6f1d8c7` |
| Routing decisions JSON | `diagnostics/live-blb-criteria-comparison-results` | `588d898390a1568f767bc6fbd0acd23cf8c01ece` |
| Active 114-query input | `tools/local-live-blb-criteria-comparison` | `a35260a94f9274d6e299f69baf517f2482505d70` |

## 8. Limitations and boundaries

- This audit rechecked archived raw live-BLB result artifacts; it did not initiate another BLB browser run. The recorded browser runs were performed in the user's local environment.
- Exact phrase occurrence and search-result uniqueness do not prove theological correctness or that a phrase is appropriate as a production direct-navigation trigger.
- DIRECT/REVISE remain research routing recommendations, not implemented extension behavior.
- The approved 250-point source was not modified.
- The four proposed replacement phrases were not applied to the controlling inventory.
- No production code, PR state, merge, package, or release was changed.

**Conclusion:** The 114-entry inventory, source mappings, archived live-search evidence, owner review, and routing decisions are consistent. Research routing is reconciled at 110 DIRECT and four REVISE, with no remaining CRITERIA entries. The only outstanding editorial action in this scope is the owner's separate decision whether to apply the four already-validated replacement phrases to the controlling inventory.
