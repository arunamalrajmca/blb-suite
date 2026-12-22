# KJV search-clause wording gate

**Status:** implemented in the PR's diagnostic test harness; focused CI verification pending.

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


## Corpus audit and code enforcement

The diagnostic harness now reads the project's canonical normalized KJV verse corpus from `extension/kjv-corpus-verses.js` and checks each active query for an exact contiguous match within a verse. The comparison normalizes case, Unicode combining marks, whitespace, and punctuation only. It does not permit word insertion, deletion, substitution, stemming, or reordering.

The validator is called before BLB navigation for the 24-point cases, supplementary reference cases, 136-candidate rechecks, pagination diagnostics, quoted candidate diagnostics, and source-specific quoted searches. A focused preflight test checks all configured literal query sets and audits the candidate register. Negative tests verify that “agent who raised Christ from the dead” and the non-contiguous “incorruptible seed by the word of God” are rejected.

The 136-row candidate register audit found **37 historical candidate queries that are not contiguous KJV wording**. Those candidate IDs are blocked from any future BLB re-search:

`11, 12, 14, 18, 20, 21, 23, 29, 36, 42, 44, 50, 51, 55, 60, 61, 65, 66, 68, 71, 75, 84, 86, 87, 88, 94, 96, 97, 98, 99, 101, 102, 106, 112, 120, 122, 134`.

The remaining 94 eligible candidate rechecks are required to pass the same corpus gate. Five rows already marked `Exact query match` are outside the candidate recheck subset. Historical BLB captures are preserved unchanged; this audit does not rewrite what was previously searched or imply those historical searches complied with the new rule.

The supplementary 1 Peter 1:23 query was corrected from the non-contiguous `incorruptible seed by the word of God` to the exact KJV fragment `of incorruptible by the word of God`.

**Verification boundary:** the implementation and focused preflight test are committed, but CI has not yet run on this head. Do not report the code gate as CI-verified until the focused browser workflow passes. No production extension behavior, doctrinal approval, or final-126 decision is included.


## CI correction from the first enforcement run

The first focused run exposed one omission in the expected blocked-ID list: candidate 12, query `the father's will`, is also not a contiguous KJV verse span. It has been added to the blocked set. The corrected audit is **37 blocked / 94 eligible** among the 131 candidate rechecks, with five previously exact-query rows outside that subset. The focused run also timed out while waiting for BLB result frames on the source-specific searches; frame body reads are now bounded to one second per poll so an unresponsive frame cannot consume the whole test timeout. The updated focused CI run is pending; neither correction is called CI-verified yet.


## Centralized Criteria URL enforcement and eligible rechecks

The follow-up implementation now centralizes diagnostic BLB Criteria URL construction in `buildKjvCriteriaSearchUrl(query, sourceLabel)`. The helper invokes the canonical KJV exact-span validator before it creates a URL. All active Criteria Search navigation paths in this pilot spec use that helper; the only literal BLB Criteria URL template is inside the helper itself. Candidate-register source URLs are parsed only to recover their query text; the historical URL is not navigated directly.

The focused preflight now explicitly includes every eligible candidate-register query as a dataset and asserts the expected inventory: 136 register rows, 131 non-exact candidate rechecks, 37 rejected non-KJV phrases, and **94 eligible candidate rechecks**. The focused References workflow selector now includes those 131 individual candidate tests: the 37 non-KJV entries are expected to skip before navigation, while the 94 eligible entries are submitted to live BLB Criteria Search and recorded independently. The same run continues to include the wording-gate tests and six source-specific quoted searches plus the separate 72-verse pagination control.

**Current verification:** the new 94-query live recheck and centralized URL-builder enforcement are pending CI on the updated PR head. The prior 9/9 run verified the wording gate, six source-specific searches, and pagination control, but did not run the 94 candidate tests. Do not count that earlier run as verification of this expanded audit.
