# Reusing mixed-reference KJV uniqueness results

## Baseline evidence

The full-selection profile in PR #1591 exercised this fixed selection:

`Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.`

Across 15 fresh-worker samples per CPU condition, the route called `findSingleKjvCriteriaQueryMatch` three times per action. Its combined median was:

| CPU condition | Three lookups, combined median |
|---|---:|
| Normal | 203.3 ms |
| Approximately 4× constrained | 1,120.8 ms |
| Approximately 8× constrained | 2,110.3 ms |

The three calls had distinct roles only for the first two checks:
1. Check the normalized residual prose for a unique verse.
2. Check the extracted Criteria query for a unique verse.
3. When the second check returned no unique verse, the Criteria destination repeated that same query check before opening the Criteria page.

The third check duplicated a completed decision over the same query and corpus.

## Change under evaluation

The mixed-reference route now passes its already-computed result to `openKjvCriteriaQueryDestination`. An explicit `null` means the query was checked and did not uniquely identify a verse; an omitted third argument preserves the original behavior for all other callers.

The optimization does not alter phrase extraction, KJV corpus matching, uniqueness rules, reference parsing, MultiVerse composition, or Criteria URL construction.

## Validation

The regression test asserts that the raw residual and extracted Criteria query are checked once each, and that Criteria destination creation does not trigger a third uniqueness lookup.

The follow-up full-action profile repeats 15 fresh-worker samples under normal, approximately 4× constrained, and approximately 8× constrained CPU conditions. It asserts exactly two uniqueness lookups and records each query and duration. Compare those results with the baseline above; the constrained CPU quotas are approximate runner conditions, not emulations of a particular PC.
