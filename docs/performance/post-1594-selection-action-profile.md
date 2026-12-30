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

## Results

All 45 actions completed successfully with the expected two explicit references, the same residual Criteria query, one shared matcher call with two candidates, and no phrase-index load.

Complete action duration (15 fresh-worker samples per condition):

| Condition | #1595 median | #1595 p90 | Historical #1591 median |
|---|---:|---:|---:|
| Normal | 251.9 ms | 272.4 ms | 419.7 ms |
| 4× constrained | 1,899.7 ms | 2,198.1 ms | 2,894.8 ms |
| 8× constrained | 4,199.4 ms | 4,498.8 ms | 5,898.2 ms |

The latest medians are 40.0%, 34.4%, and 28.8% lower than the #1591 historical baseline, respectively. This is a cumulative comparison across subsequent changes, including #1592 and #1594; it does not isolate the effect of #1594.

Median inclusive stage timings:

| Stage | Normal | 4× constrained | 8× constrained |
|---|---:|---:|---:|
| Shared KJV residual matcher | 93.4 ms | 501.2 ms | 1,092.3 ms |
| KJV word-index load | 52.5 ms | 199.5 ms | 492.6 ms |
| KJV verse-corpus load | 53.1 ms | 294.9 ms | 600.9 ms |
| Residual Criteria extraction | 16.8 ms | 104.1 ms | 208.6 ms |
| MultiVerse handoff | 36.4 ms | 394.0 ms | 1,098.4 ms |
| Complete `openSelectedPdfBibleRefs` | 217.5 ms | 1,498.5 ms | 3,397.7 ms |

The stage timings are nested/inclusive and must not be added together. In particular, `openSelectedPdfBibleRefs` contains the matcher, loading, extraction, and destination work.

## Interpretation and next research target

The shared matcher and MultiVerse handoff are the two largest individually measured costs under the 8× constrained condition. First-use KJV corpus and word-index loading are also material. The matcher currently traverses the 31,102-verse corpus once for the two residual candidates.

The next useful experiment is a semantics-preserving candidate-pruning prototype for the shared matcher: use the existing word-to-verse postings to identify candidate verses from the rarest term in each quoted phrase, then verify exact phrase matches against the canonical verse text. It must retain exact phrase boundaries, OR behavior, ambiguity detection, all current validation rules, and the current result priority. Compare it against the full-scan implementation with differential coverage across common, rare, absent, ambiguous, and multi-phrase queries. Do not replace the production matcher unless the experiment demonstrates a repeatable end-to-end improvement without changing results.

MultiVerse handoff timing should be investigated separately if it remains dominant after the matcher experiment. CI timings are not direct hardware benchmarks; scheduling, instrumentation overhead, browser startup, and approximate CPU quotas limit extrapolation.

## Scope

Test and documentation only. No production extension source, matching grammar, KJV matching semantics, candidate priority, routing, or user-visible behavior is changed.
