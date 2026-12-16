# Combined Study auto-stop startup A/B profile

**Scope:** test-only comparison of the current separate auto-stop preference request against a candidate that returns the preference in the existing Study UI-state response. All instrumentation and candidate changes are applied only to a temporary Playwright extension copy.

## Scenario

The profile runs 31 paired popup starts with alternating order and identical 100-session Study history (20 topics, 500 references, 500 Strong's entries, 500 search terms, and 300 notes).

- **Baseline:** the popup requests Study UI state, then sends a separate message for the auto-stop preference.
- **Candidate:** the existing Study history read also requests the auto-stop preference, returns it with Study UI state, and the popup skips the separate startup message.

The test verifies that the displayed auto-stop value remains 15 minutes in both variants. It records total popup startup IIFE time, Study-history storage read/sanitization, and the separate auto-stop message and storage timings.

## Interpretation limits

- The candidate is a test-only implementation sketch, not production code.
- The profile uses a synthetic 100-session history and a persistent browser context/service worker.
- Paired medians are comparative diagnostics; phases overlap and must not be summed.
- Chromium CI timings do not promise identical timings on Chrome Stable, Brave, Windows, or older hardware.

## Measured result

The 31-pair CI A/B completed successfully with the same 100-session history in both variants:

- Median startup IIFE: 65.4 ms baseline versus 39.3 ms combined.
- Paired median startup improvement: 27.9 ms.
- The separate auto-stop message and storage read were absent in the combined variant.
- The existing Study-history read increased by only 0.5 ms at the median; sanitization was effectively unchanged.
- The displayed 15-minute preference was verified in both variants.

The production follow-up requests the combined preference only on the initial popup Study-state refresh. Ordinary later Study-state refreshes do not read the preference again; the existing storage-change listener remains responsible for cross-popup preference updates.

## Decision rule

Only retain a production change if the candidate gives a repeatable meaningful startup improvement, preserves the displayed preference and all Study state, and passes popup, cross-tab, backup/restore, auto-stop alarm, and concurrency regressions. The follow-up is covered by a separate production PR and must not include a version bump or release.
