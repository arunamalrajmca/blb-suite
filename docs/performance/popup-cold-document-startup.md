# Popup cold-document startup profile

**Scope:** test-only popup startup measurement. No shipped extension source, manifest, permissions, storage schema, registration behavior, or release version is changed.

## Scenario

The dedicated browser profile opens 31 fresh `popup.html` documents in one persistent Chromium extension context. The extension service worker and browser profile remain running between samples. The master toggle is enabled, optional page features and redirects are disabled, and the Study data set is empty. Each sample closes its popup document before the next fresh document is opened.

The test verifies that the primary controls exist and the loading state has been removed. It records DOMContentLoaded, load-event, primary-UI-ready, and wall-clock-to-primary-UI-ready timings.

A companion phase profile injects instrumentation into a temporary copy of `popup.js` in the test extension directory. It attributes script evaluation, initial state retrieval, first render, Study initialization, selected-topic loading, and theme-storage work. The instrumentation is test-only and is not committed into the packaged extension.

## Run

The pull-request title prefix `[Performance] Popup startup profiling` enables the dedicated 31-sample job in `.github/workflows/browser-e2e-performance.yml`.

The profile commands are:

```sh
BLB_POPUP_STARTUP_SAMPLES=31 npx playwright test tests/browser/popup-startup-profile.spec.js --grep "profile popup cold-document startup and primary UI readiness" --workers=1
BLB_PROFILE_POPUP_STARTUP_PHASES=1 BLB_POPUP_PHASE_SAMPLES=31 npx playwright test tests/browser/popup-startup-profile.spec.js --grep "profile popup startup phases" --workers=1
```

The workflow uploads raw JSONL measurements and publishes median timings.

## Interpretation limits

- These are fresh popup documents, not cold browser launches or cold service-worker starts. The worker and browser context stay alive between samples.
- Chromium CI timings are comparative diagnostics, not a promise of identical timings on Chrome Stable, Brave, Windows, or older hardware.
- Primary UI readiness is the time when the popup's existing loading state is removed and its primary controls are present; it does not mean every asynchronous background task has completed.
- Phase timings are measured with temporary test instrumentation and should be interpreted as approximate elapsed-time attribution. Do not add overlapping phase durations.
- Study data-size and service-worker pause-read profiles are separate scenarios and must not be inferred from the empty-data baseline.

## Decision rule

This profile is diagnostic only. Do not change production popup initialization, defer work, or alter Study behavior based on a single median or a small phase delta. A production optimization requires a repeatable meaningful improvement, a clearly isolated cost, and behavior-equivalence coverage for popup rendering, Study state synchronization, topic selection, theme handling, and cross-tab refresh behavior. Any production follow-up must measure the exact proposed change against the matched baseline and include memory/retained-work checks where relevant.
