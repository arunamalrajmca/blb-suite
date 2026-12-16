# Popup startup with Study history profile

**Scope:** test-only comparison of popup startup with empty versus populated Study history. No shipped extension source, manifest, permissions, storage schema, or release behavior changes.

## Scenario

The dedicated performance job performs 31 paired repetitions. Each pair opens two fresh popup documents in one persistent Chromium extension context and service worker. The order alternates between empty and populated history to reduce order bias.

- **Empty:** zero Study topics and zero sessions.
- **Populated:** 20 topics and 100 sessions, with 500 passage references, 500 Strong's entries, 500 search terms, and 300 notes.

The profile records DOMContentLoaded, load-event, Study-controls-ready, and wall-clock-to-Study-controls-ready timings. The popup must remove its loading state and expose an enabled Study topic control. The raw JSONL measurements are uploaded as a workflow artifact.

## Interpretation limits

- The profile measures fresh popup documents while the browser context and service worker remain running. It is not a cold browser launch or cold service-worker start.
- It compares a synthetic but structured 100-session history. It does not represent every user's data distribution or establish a maximum supported data size.
- Timings include Chromium scheduling and popup UI work; they do not isolate storage read, JSON parsing, rendering, or background service-worker costs.
- The populated data may be normalized by production startup behavior. The test records the input dataset size but does not infer a per-record cost from a single median.
- CI Chromium medians are comparative diagnostics, not a promise of identical timings on Chrome Stable, Brave, Windows, or older hardware.

## Decision rule

This profile is diagnostic only. Do not change Study storage, popup initialization, or data loading based on a small difference. A production optimization requires a repeatable, meaningful increase attributable to history size, an exact matched A/B test of the proposed change, data-integrity equivalence, and Study popup/cross-tab regression coverage. No production optimization is included.
