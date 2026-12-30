# Post-#1594 full selection action profile

## Purpose

Re-measure the complete mixed-reference selection action on the production implementation after PR #1594 merged the shared KJV residual uniqueness scan. This is test and documentation only; it does not change extension production behavior.

## Scenario

The existing browser profile sends this same paragraph through the real `blbSuiteOpenSelectionText` message route:

`Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.`

Each repetition uses a fresh Chromium extension context and service worker. The profile verifies that the two explicit references are sent to MultiVerse, the residual Criteria destination is created, the verse corpus and word index load, and the phrase index remains unloaded.

The instrumentation records:
- complete selection-action duration;
- selection dispatch and mixed-reference handling;
- KJV corpus and word-index loading;
- residual Criteria extraction;
- the shared `findSingleKjvCriteriaQueryMatches` call and any single-query matcher calls;
- MultiVerse and Criteria destination creation;
- the number of candidate queries passed to the shared matcher.

## Measurement conditions

The existing dedicated GitHub Actions job takes 15 fresh-worker samples in each condition:
- normal runner CPU;
- approximately 4× constrained CPU (`CPUQuota=25%`);
- approximately 8× constrained CPU (`CPUQuota=12.5%`).

The job also runs the focused regression that verifies both residual candidates are passed to the shared matcher in one batch, with no independent single-query scans.

## Comparison and interpretation

Compare the new measurements with the pre-#1594 full-action baseline recorded in the historical profile:
- normal: 419.7 ms median;
- 4× constrained: 2,894.8 ms median;
- 8× constrained: 5,898.2 ms median.

These historical values were measured before #1594. The new profile measures the merged shared-scan implementation and should be interpreted independently; CI scheduling, instrumentation overhead, browser startup, and approximate CPU quotas limit direct hardware extrapolation.

Use stage timings to identify the largest remaining cost. Do not treat a large stage duration alone as proof that a production change is safe or worthwhile. Any optimization should receive separate differential/regression coverage and a separate production review.

## Scope

Test and documentation only. No production extension source, matching grammar, KJV matching semantics, candidate priority, routing, or user-visible behavior is changed.
