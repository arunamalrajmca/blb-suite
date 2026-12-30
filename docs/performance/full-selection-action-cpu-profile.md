# Full selection action CPU profile

## Purpose

This is a diagnostic-only measurement of the complete mixed-reference selection action, from a content-script message through the first BLB destination tabs being created. It complements the cold/warm classification and asset-loader profiles; it does not propose a production optimization.

## Scenario

The browser test sends the same selection through the extension's real `blbSuiteOpenSelectionText` message route:

`Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.`

The test uses a fresh Chromium extension context and service worker for every repetition. It verifies that the action succeeds, that the MultiVerse request contains at least the two explicit references, that a residual Criteria query is opened, and that the verse corpus and word index are loaded while the phrase index remains unloaded.

The test instruments existing service-worker functions without changing extension source. It records the total action duration and elapsed time/call counts for:
- selection dispatch and shared selection action;
- PDF-safe mixed-reference handling;
- KJV corpus and word-index loaders;
- residual Criteria query extraction and unique-match lookup;
- MultiVerse and Criteria destination creation.

New tabs are queried after the message completes to record the actual destinations created by the action.

## CPU conditions

The workflow takes 15 independent fresh-worker samples in each condition:
- Normal runner CPU.
- Approximately 4× constrained: Linux cgroup `CPUQuota=25%`.
- Approximately 8× constrained: Linux cgroup `CPUQuota=12.5%`.

These are approximate CPU quotas, not faithful emulations of a particular older computer. They do not reproduce CPU architecture, memory pressure, storage speed, thermal behavior, or browser differences.

## Interpretation

Use the end-to-end action median and p90 to understand user-visible latency. Use stage timings to identify where time is spent, but do not infer that a stage is a safe optimization target from timing alone. The instrumentation adds overhead, and concurrent tab creation, browser scheduling, network navigation, and CI host variance affect the measurements.

This test is diagnostic. It does not alter extension production code, change runtime behavior, or establish a performance acceptance threshold.
