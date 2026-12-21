# Correction: legacy candidate labels require context mapping

**Status: This document supersedes the earlier numeric same-point reconciliation. Do not use the previously reported 18 same-point, 8 cross-point, 105 residual, or 113 residual counts.**

## Why the numeric comparison was invalid

The `source_point` column in the 136-candidate CSV contains legacy source labels/context anchors. It is not a dependable index into the revised 250-point source. Comparing it directly with the `point` column in the 86-case test evidence produces false same-point matches.

A confirmed example is legacy label 8. Its candidate context contains several separate statements:

- `love of god` maps to revised point 8 (Romans 5:5).
- `joy in god` maps to revised point 9 (Romans 5:11).
- `into jesus christ` maps to revised point 10 (Romans 6:3).

The previous numeric comparison treated all three as point 8. That was wrong.

The existing Library workbook `holy-spirit-136-candidate-reconciliation.xlsx` contains context-based review records for the first 60 candidates in its Batch 1, Batch 2, and Batch 3 tabs. Those records explicitly map the three phrases above to revised points 8, 9, and 10, and also flag “eternal life” as not belonging to revised point 14. This prior review is the better mapping basis.

## Valid counts from the uploaded CSVs

- Experimental candidates: **136**.
- Original BLB run cases: **24**.
- Supplementary BLB run cases: **62**.
- Exact candidate/query phrase matches: **5**.
- Candidates without an exact tested-query phrase match: **131**.
- Structured passage links captured: **0**.
- Manual doctrinal approvals: **0**.
- Final-126 membership decisions: **0**.

The 131 figure means only “no exact phrase match.” It does not mean those candidates were untested, nor does it classify same-point or cross-point evidence.

## Correct next reconciliation method

1. Use the candidate phrase and its `source_context` to identify the actual statement or clause it belongs to.
2. Map that clause to the revised 250-point source, allowing one legacy context anchor to map to multiple revised points.
3. Reconcile the revised point's cited references with the 86 BLB cases, including cases tested under a different revised point number.
4. Record query coverage separately from KJV-context/doctrinal assessment.
5. Preserve the existing 60-candidate review records as prior work, then continue with candidates 61–136. Recheck any prior mapping where the revised source or context has changed.

## Acceptance boundary

- Numeric same-point reconciliation: **withdrawn**.
- Exact phrase comparison: **5 matches remains valid**.
- Context-based candidate-to-revised-point mapping: prior review tabs contain records for **56 unique candidates** (with overlap between batches); new context-mapping reports cover candidates **57–136**. Of the 136 candidates, **135** now have a revised-point or Appendix B mapping; candidate 6 (“eternal life”) remains flagged for reassignment because it does not belong to revised point 14.

## Coverage counts after context-based remapping

Using the revised-point mapping in `holy-spirit-136-context-mapping.csv` and the 86-case evidence:

- **23** candidate rows have at least one BLB test case under their mapped revised point.
- Of those, **5** are exact candidate/query phrase matches and **18** have different query wording.
- **15** candidate rows have a cited-reference overlap with a test under another point. Two of those also have same-point test cases, leaving **13 cross-point-only** candidates.
- **99** mapped candidates have neither a same-point test case nor a cross-point cited-reference overlap in the 86-case evidence.
- **1** candidate (“eternal life”) remains unmapped and requires reassignment or removal from this inventory.

These are coverage indicators, not approval decisions. A same-point test can return a different clause or an irrelevant verse; a cross-point reference overlap may be contextual rather than a direct query match. Each result still requires review of the captured KJV verse and its immediate context.
- Doctrinal approval: **0**.
- Final-126 membership decisions: **0**.
- Production changes found: **No**. This remains diagnostic research only.
- PR #1494 remains draft and unmerged.
