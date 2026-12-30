# Production KJV residual candidate pruning

## Purpose

Reduce the cost of the shared mixed-reference residual uniqueness lookup by using the existing, integrity-verified KJV word→verse postings to narrow candidate verses before exact phrase verification.

## Production behavior

The mixed-reference selection route already calls `ensureKjvVerseCorpusLoaded()`, which loads both the normalized 31,102-verse corpus and the compact word→verse index. The shared residual matcher now:

1. Parses and validates candidate queries with the existing rules.
2. Deduplicates repeated words within each phrase.
3. Decodes the sorted postings for each distinct word.
4. Starts with the rarest posting list and checks candidate membership in the remaining lists.
5. Verifies the complete contiguous phrase against canonical normalized verse text.
6. Preserves the existing OR uniqueness rule: each term must match no more than one verse, and all uniquely matching terms must resolve to the same verse.

If a caller has loaded the verse corpus without loading the word→verse index, the original full-corpus shared scan remains as a compatibility fallback. No additional index load is forced by this change.

## Correctness safeguards

- The full-corpus word→verse index was independently audited across 31,102 verses, 12,843 distinct words, and 617,096 postings.
- The audit found exact equality with independently reconstructed postings, strictly ascending lists, and no missing, extra, duplicate, empty, or out-of-range entries.
- A production browser differential test compares the indexed shared matcher with the existing full-scan single-query matcher across corpus-derived phrases, OR combinations, common and absent words, and invalid AND/NOT cases.
- Existing #1596 research tests retain the broader adversarial matrix and benchmark evidence.

## Scope

This changes only the implementation used by the shared residual uniqueness matcher. It does not change query grammar, exact KJV phrase validation, candidate priority, MultiVerse routing, destination selection, or visible behavior.

## Performance evidence

The research prototype measured a candidate-pruning median of approximately 0.013–0.016 ms for the benchmark query shape, versus 73.267 ms for the shared full-corpus scan on normal CI CPU. Under 4× and 8× CPU constraints, the full-scan median rose to 333.350 ms and 653.500 ms while candidate-pruning medians remained approximately 0.013–0.016 ms. These are warm-cache Chromium CI comparisons, not guarantees for user devices. The production PR must pass its own CI and manual Brave smoke tests before merge.
