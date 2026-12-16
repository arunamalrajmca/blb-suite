# Study history startup phase attribution profile

**Scope:** test-only attribution of the popup startup cost measured by the empty-versus-populated Study history profile. The test instruments temporary copies of study-session-service.js and popup.js; shipped extension files are not modified.

## Scenario

The profile runs 31 paired popup starts with alternating order:

- Empty Study history.
- 20 topics and 100 sessions, with 500 references, 500 Strong's entries, 500 search terms, and 300 notes.

For each popup, the test records service-worker and popup phases:

- The popup's initial settings storage read and active-tab query, which determine when the loading state is removed.
- The selected-topic storage read performed immediately after the loading screen is removed; this is measured separately from the initial settings read.
- The Study auto-stop preference message, its service-worker storage read, and the complete popup startup IIFE duration.
- chrome.storage.local.get for the Study session/topic data.
- Study session/topic sanitization.
- Total getStudySessions duration.
- getStudyUiStateUnlocked aggregation excluding its separate pause-metadata storage read.
- Pause-metadata storage read.
- Total Study UI-state service function duration.
- Popup runtime-message round trip.
- Popup topic-list population.
- Total refreshStudyState duration.

Raw JSONL data includes all per-sample measurements and the paired populated-minus-empty median delta for each phase.

## Interpretation limits

- Instrumentation is inserted only into the Playwright test's temporary extension copy. It is not shipped.
- Timing phases are nested or overlapping. Do not sum them.
- The service worker and browser context remain running between popup documents.
- The profile uses a synthetic 100-session data set and cannot establish the behavior of every user's history.
- Chromium CI timings are comparative diagnostics, not a promise of identical timings on Chrome Stable, Brave, Windows, or older hardware.
- The first profile showed a repeatable overall readiness cost; this phase profile is intended to locate the dominant work, not prove a production optimization.

## Decision rule

Do not change production code based on phase timings alone. Any optimization must target a clearly dominant phase, demonstrate a meaningful reduction in a matched before/after profile, preserve Study data exactly, and pass Study popup, cross-tab, backup/restore, and concurrency regressions.
