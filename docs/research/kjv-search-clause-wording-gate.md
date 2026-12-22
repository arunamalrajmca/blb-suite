# KJV search-clause wording gate

**Status:** required diagnostic policy; implementation and corpus-backed automated enforcement are pending.

## Requirement

Every clause or fragment submitted as a KJV Criteria Search query must be wording that actually occurs in the KJV text. A source statement, paraphrase, editorial summary, or explanatory note is not a valid search clause merely because it describes a biblical idea.

The gate applies to every query source, including:
- clauses extracted from the original 250-point statements;
- the 136-candidate phrase register;
- the 24-point Criteria Search refinement cases;
- supplementary reference checks;
- quoted source-specific clause searches; and
- any later manually added or automatically generated query.

## Validation rule

Before a query is submitted to BLB:

1. Resolve the intended KJV edition/text corpus used by the project.
2. Normalize only case, whitespace, and punctuation for comparison. Do not change, replace, stem, translate, or paraphrase words.
3. Require the complete proposed clause/fragment, in the same word order, to match a contiguous span of the KJV text.
4. If the phrase does not match, reject it before navigation and record `NON_KJV_WORDING_REJECTED`, including the query, source point/candidate, and mismatch reason.
5. Do not silently repair a failed query. A reviewer may propose a different clause only by copying the wording from a verified KJV passage and recording its exact reference.
6. Keep paraphrase/source wording in separate explanatory metadata. It must never be passed to the KJV search function.

A query that consists of KJV words in a rearranged order, or that inserts a non-KJV synonym, is not an acceptable clause. A query may be a shorter fragment of a verse, but its words must remain a contiguous KJV sequence.

## Candidate 6 example

The reconciliation register currently preserves the fragment:

> agent who raised Christ from the dead, which is the foundation of our eternal life

This is not approved as a KJV clause. The wording is an incomplete, paraphrased source fragment, and the accompanying citation is only `8:`. It must not be submitted as a KJV query or rewritten by guessing a reference. Candidate 6 remains **UNMAPPED — REASSIGN** until its original source statement and citation are recovered or a reviewer independently identifies and records a verified KJV clause and reference.

The shorter phrase `eternal life` does occur in the KJV, but that fact alone does not validate the surrounding paraphrase, identify the original source passage, or establish candidate 6's mapping.

## Scope and interpretation

- This is a wording-integrity gate, not a doctrinal-accuracy test.
- A valid KJV substring may still be too broad, occur in many passages, or fail to retrieve the intended reference.
- Search-result presence does not prove that a source statement is accurate.
- A zero-result or mismatched phrase must remain rejected/unresolved; do not loosen the rule to make the search return results.
- Existing historical captures remain immutable evidence of what was previously searched. They are not retroactively reclassified as compliant merely because they returned results.

## Implementation status

PR #1494 currently defines the 24-point, supplementary, and quoted-query cases as literal strings and submits them to BLB without a corpus-backed exact-span validation step. Therefore, the rule is **documented but not yet enforced by code**. Do not describe the gate as implemented or verified until a validator using the project's canonical KJV corpus rejects non-matching queries and focused tests prove that rejection occurs before any BLB navigation.

No production extension behavior, doctrinal approval, or final-126 decision is authorized by this policy.
