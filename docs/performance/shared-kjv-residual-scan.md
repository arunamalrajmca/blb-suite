# Shared KJV residual uniqueness scan

## Problem

The mixed-reference selection route has two distinct residual candidates:

1. The literal residual wording, which has priority.
2. The extracted BLB Criteria query, used only when the literal residual does not resolve uniquely.

When both candidates exist, independently calling `findSingleKjvCriteriaQueryMatch` traverses the 31,102-verse corpus twice. PR #1592 already removed the separate third lookup during Criteria destination creation.

## Change

`findSingleKjvCriteriaQueryMatches` prepares both queries with the same validation and term extraction as the existing single-query matcher, then scans the corpus once. It normalizes each verse once and maintains independent per-query match counts and verse identities. Identical normalized term sets share one state.

The route preserves candidate priority: it chooses the literal residual result first, then the Criteria result. If only one candidate exists, it continues using the original single-query matcher. The original single-query function remains unchanged for other entry points.

## Validation and performance evidence

Research PR #1593 compared the test-only shared traversal against the production matcher across unique, ambiguous, unmatched, overlapping, OR, AND/NOT, and corpus-derived query cases. It also measured two actual mixed-reference selection examples with 15 alternating paired samples each:

- Both candidates unmatched: 129.8 ms independent vs 103.8 ms shared (20.0% lower median action time).
- Literal residual unmatched and Criteria query uniquely resolving to Romans 5:8: 200.7 ms independent vs 118.4 ms shared (41.0% lower median action time).

These are Chromium CI measurements with destination navigation stubbed (and study writes stubbed in the unique-result case), not production-device benchmarks.

The production PR adds direct differential coverage for at least 40 corpus-derived phrases plus OR combinations and invalid/ambiguous/no-match query classes. It also tests the actual route for both the no-match and unique-Romans-5:8 cases.

## Scope

This changes only the mixed-reference residual matching implementation. It does not change Criteria grammar, KJV phrase matching rules, candidate priority, MultiVerse routing, or user-visible behavior.


## Candidate-pruning research prototype

A separate test-only experiment compares the production shared full-corpus scan with a
candidate-pruned matcher. For each exact phrase, the prototype reads the existing
sorted word→verse postings, iterates the rarest word's posting list, checks that each
candidate verse appears in the other word postings, and verifies the complete
contiguous phrase against normalized canonical KJV verse text. OR terms retain the
production uniqueness rule: every term may match at most one verse, and all unique
term matches must identify the same verse.

The browser test includes corpus-derived phrases, OR combinations, common and rare
terms, absent terms, repeated tokens, first/last corpus verses, capitalization and
punctuation normalization, invalid AND/NOT forms, duplicate queries, and the actual
two-candidate mixed-reference residual shape. It performs the full differential
comparison against the production matcher on normal CPU, then records nine
alternating warm-cache paired timing samples per CPU condition and candidate-work
counts. The 4× and 8× runs omit the expensive full differential matrix but compare
each benchmark result against the production matcher. The experiment does not alter
production routing or matcher behavior. Measurements are CI Chromium results and
should be treated as comparative research, not device guarantees.

### Word-to-verse index integrity

The source index was independently decoded and compared against a fresh index
rebuilt from every normalized KJV verse. The comparison covered all 31,102 verses,
12,843 distinct words, and 617,096 word→verse postings. There were no missing or
extra words or postings, duplicate keys, empty posting lists, out-of-order indexes,
or out-of-range verse indexes.

A permanent browser regression test now repeats this audit against the index loaded
through the extension's runtime loader. It independently rebuilds the expected
postings from canonical verse text and requires exact equality, sorted order, and
valid verse-index bounds. The focused browser suite passed this test (40 passed,
7 skipped, 0 failed).
