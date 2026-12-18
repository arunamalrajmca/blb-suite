# Guarded dynamic content-entry prototype

**Experimental only; do not merge or roll out.** The guarded-entry runtime, bridge, migration logic, instrumentation, and test fixtures are disposable experiment code, but this PR does include six production-file changes that must be reviewed independently:

- `extension/background.js`: loads the sensitive-URL MAIN-world policy bootstrap before the click-guard script for persistent registration and current-tab recovery injection.
- `extension/redirect-christianity-main-world.js`: fails closed unless that policy bootstrap is present and the live URL is eligible; rechecks the URL on every click so same-document SPA navigation into a sensitive route cannot leave the guard active.
- `extension/content.js`: the isolated source-passage listener independently rechecks the live URL, so page scripts cannot bypass the MAIN-world sensitive-route guard by dispatching its custom event after a same-document SPA transition. Delayed Double-click replay also falls back to the selection snapshot captured at the physical gesture when the native Range has been cleared, protecting against social-feed comments that mutate in place before replay.
- `extension/source-page-collector.js`: the MultiVerse collection action rechecks the live URL before collecting, and the button is removed when a sensitive route is detected during Navigation API, DOM, history, or page-restore events. An already-active collector therefore cannot collect from the sensitive route even if its control has not yet been removed.
- `extension/sensitive-site-url-main-world.js`: adds the self-contained MAIN-world sensitive-URL policy bootstrap.
- `extension/popup.js`: improves non-English page detection so explicit English declarations are authoritative and different writing systems are not incorrectly combined into one score.

The production manifest is unchanged. The guarded-entry worker/bridge and deferred activation flow are applied only to a disposable copy by the test builder; they are not production-ready. The popup change is covered by focused tests and was manually checked in Brave. The MAIN-world/background, source-passage listener, and source-page collector changes require continued lifecycle, URL-policy parity, and real-browser migration review before any production decision.

## Hypothesis

For dynamically registered site features, register only `regex-patterns.js` plus `guarded-content-entry.js` at `document_start`. The guard checks the complete document URL with the existing `BLBShared.isSensitiveSiteUrl()` policy. Sensitive documents return before requesting feature injection.

For eligible documents, the guard sends one extension runtime message. The background handler independently validates the extension sender, top frame, exact document ID, sender URL, host permission, master toggle, and current feature eligibility. After asynchronous checks it re-reads the live document URL (including same-document SPA changes), rejects sensitive or cross-origin transitions, and re-reads the latest master/per-site settings immediately before injection. Core isolated-world feature files are injected separately from optional ScriptTagger/BibleRef redirect handlers, so an optional redirect failure cannot prevent the core bundle from loading. If required, the MAIN-world collector is injected separately after the same validation.

## Current validation

Manual Brave testing of the **corrected disposable MV3 build** has now passed:
- Browser restart with the configured Christianity.com tab restored, followed by a successful Bible-link redirect.
- Extension reload recovery on an already-open configured tab.
- Same-tab navigation into a sensitive URL and back to an eligible Christianity.com page.
- Background service-worker wake-up after at least 60 seconds idle.
- Host-permission revoke and regrant.
- Master toggle OFF/ON.
- Bible-link click behavior on all configured MAIN-world collector sites tested, including Christianity.com, BibleRef, Crossway, GotQuestions, Enduring Word, OpenBible.info, Church of Jesus Christ, Mercy House Ministry, Rediscover Bible, Sarata, SagacityWeb, and Crosswalk.
- Ordinary-page popup readiness on example.com, with no checking message observed.
- First-use Christianity.com MAIN-world click behavior, with no noticeable delay reported.
- Sensitive URL checks for path, query, and fragment indicators.
- Popup language classification on English and multilingual pages.

These are user-observed Brave smoke-test results, not automated Chrome Stable claims or instrumented timing measurements.

**Important test-build correction:** a focused review found that the earlier disposable builder routed persistent registrations through the guard but left the production current-tab recovery/direct-injection path on the original feature bundle. That meant an already-open eligible tab could bypass the guard during startup or extension-update recovery. The builder has now been corrected so all dynamic-host activation paths use the guard; the trusted background bridge retains the original feature-file resolver and injects the real bundle only after validation. Static BLB manifest coverage remains unchanged. The corrected artifact has now passed the manual recovery and site tests listed above.

The automated Chromium timing experiment recorded five guard-to-feature samples: **4.2–40.2 ms**, with a **13.1 ms median**. These samples measure guard-to-feature injection, not navigation-to-first-working-action. The recent Brave checks found no noticeable delay, but they were qualitative rather than timed measurements.

**Automated manual-runner UI:** the disposable build includes `guarded-entry-benchmark.html`. Open it from the extension's Extensions details page (or use the extension URL `chrome-extension://<extension-id>/guarded-entry-benchmark.html`). It lists open HTTP/HTTPS tabs; select only tabs safe to reload, optionally tick **Expect MAIN-world marker**, choose 10 samples, and start. It reloads selected tabs sequentially, waits for readiness markers, and exports `guarded-entry-timing.csv`. A timeout is recorded as a missing sample, not silently discarded. This tool uses the existing `tabs` permission and adds no production permission or behavior.\n\n**New disposable timing instrumentation:** the test builder now appends a marker after the isolated feature bundle and, where applicable, after the MAIN-world collector. Each marker records `performance.now()` (milliseconds from that document's navigation time origin) in the document root:
- `document.documentElement.dataset.blbGuardedIsolatedReadyMs`
- `document.documentElement.dataset.blbGuardedMainReadyMs`

These markers are test-build-only and do not modify production files. In Brave DevTools on a freshly navigated configured page, read the available value with:
```js
({
  navigationStart: performance.timeOrigin,
  isolatedReadyMs: document.documentElement?.dataset.blbGuardedIsolatedReadyMs ?? null,
  mainWorldReadyMs: document.documentElement?.dataset.blbGuardedMainReadyMs ?? null
})
```
The values are elapsed milliseconds from navigation start, not a stopwatch estimate. On an ordinary configured site, expect the isolated value; on a configured MAIN-world collector site, expect both. Repeat each case at least 10 times using fresh navigations and report all values, including missing values. Do not compare runs made before the page's marker appears; wait for the marker after each navigation.

## Navigation-to-first-working-action benchmark

The focused Playwright benchmark `tests/browser/guarded-entry-first-action-benchmark.spec.js` performs 20 fresh navigations for each of two first actions (the recorded results below are from the earlier 10-sample run):

- On an ordinary configured site, it dispatches the first Double-click gesture immediately after `DOMContentLoaded`, without waiting for the feature-ready marker, and measures until the John 3:16 destination is opened.
- On Christianity.com, it clicks a Bible passage link immediately after `DOMContentLoaded` and measures the registered MAIN-world click guard plus isolated-world/background handoff until the John 3:16 destination is opened.

Both paths report every sample, failures/timeouts, median, and p95. The current benchmark uses 20 samples per action per build to improve the stability of the comparison. The **Guarded-entry Brave test build** workflow runs the same tests against the instrumented legacy baseline and guarded build in the same Chromium runner, and uploads the raw sample JSON as an artifact. This is a user-action measurement, unlike the guard-to-feature and isolated/MAIN readiness timings above. The tests are intentionally test-only and do not modify shipped extension code.

The existing `guarded-entry-benchmark.html` remains available for 10-sample isolated-ready and MAIN-world-ready timing on selected live tabs. Those readiness measurements are supporting diagnostics; they must not be described as first-action timings.

## Why this is still only a prototype

- The guard plus shared URL policy still executes on restricted URLs; the full feature bundle does not.
- The runtime message and background decision add asynchronous delay before feature listeners become available.
- The live-URL probes substantially narrow same-document SPA races, but `history.pushState` and `chrome.scripting.executeScript` are not atomic. A very small post-probe transition window remains; the action-level sensitive URL checks are defense in depth, not proof of a zero-injection guarantee.
- The current registration system is persistent and host-wide. Migration must replace existing registrations and remove stale MAIN-world registrations safely.
- Isolated-world and MAIN-world registrations cannot be changed atomically. The migration simulation reports and retries incomplete cleanup, but cannot eliminate the transition window.
- The static manifest-matched BLB/PDF/HTML bundle is not changed by the guarded-entry prototype.
- The persistent-registration and lifecycle integration tests use mocked Chrome APIs. They are not a real browser/service-worker restart test.

## Latest first-action results — 2026-12-18

A 20-sample follow-up comparison was completed in workflow [#50347723533](https://github.com/arunamalrajmca/blb-suite/actions/runs/50347723533). Both benchmark steps succeeded and uploaded the raw JSON artifact `guarded-entry-first-action-benchmark-results`: 20/20 successful actions for each build and scenario, with no failures or timeouts.

| First action | Legacy baseline median / p95 | Guarded build median / p95 | Median change |
|---|---:|---:|---:|
| Ordinary-site first Double-click | 136.6 / 177.8 ms | 186.0 / 205.6 ms | +49.4 ms |
| Christianity.com MAIN-world Bible-link click | 122.4 / 142.6 ms | 140.8 / 164.1 ms | +18.4 ms |

The p95 changes were +27.8 ms for ordinary-site Double-click and +21.5 ms for the Christianity.com click. This indicates measurable first-action overhead in the guarded build, particularly on the ordinary-site path. These are same-run Chromium CI measurements, not latency promises for user hardware.

For context, the earlier 10-sample run [#50343328798](https://github.com/arunamalrajmca/blb-suite/actions/runs/50343328798) reported smaller median differences (+8.3 ms ordinary-site and +17.5 ms Christianity.com). The variation between runs means the result should not yet be treated as a stable performance estimate. The current 20-sample workflow has completed its benchmark steps; the remaining Chrome Stable checks are still running. Repeat the same 20-sample job once it finishes to check cross-run consistency before making a performance decision.

The initial 10-sample run's overall workflow failed in a separate Chrome Stable migration-test setup because it attempted to create a MAIN-world registration ID that could already exist. That test-only race was corrected; the corrected full guarded-build workflow [#50344535943](https://github.com/arunamalrajmca/blb-suite/actions/runs/50344535943) completed successfully, including Chrome Stable guarded-build, first-interaction/fresh-toggle, and extension-update recovery checks. Its baseline comparison was intentionally skipped because that commit changed only the migration test.

The manually verified candidate is preserved at commit `b57aa9004c010fc718a515eebd2aad7505062b92` on branch `snapshot/pr-1449-brave-chrome-7of7-2026-12-18`. PR #1449 has been restored to that commit. The 20 benchmark/test-harness follow-up commits remain on `experiment/guarded-entry-first-action-benchmark`; no production extension files changed after the snapshot.

## Remaining production blockers

1. Establish a stable performance estimate from a second 20-sample baseline/guarded run. The current 20-sample comparison shows +49.4 ms median / +27.8 ms p95 for ordinary-site Double-click and +18.4 ms median / +21.5 ms p95 for Christianity.com. The earlier 10-sample run showed a smaller ordinary-site delta, so do not treat the result as settled until the repeated run is reviewed. The existing isolated-ready and MAIN-world-ready markers remain supporting diagnostics only; do not treat readiness timings as first-action timings.

## Disposable Brave test build

The GitHub Actions workflow **Guarded-entry Brave test build** packages a test-only extension. After a successful run, download the `guarded-entry-brave-test-build` artifact, extract `guarded-entry-brave-test.zip`, and load its `unpacked-build` folder from `brave://extensions`. Keep the test build separate from the production extension.

The builder can also be run from the repository root:

```sh
node scripts/build-guarded-content-entry-experiment.js
```

Its default output is:

```
experiments/guarded-content-entry-prototype/unpacked-build/
```

The builder refuses output paths inside `extension/`. It copies the production extension, routes dynamic-host registration and current-tab recovery through the lightweight guard, and patches only the copied worker. The background message handler uses the original feature resolver and existing eligibility, permission, and document-ID-targeted injection helpers.

## Validation commands

```sh
node scripts/test-guarded-content-entry-prototype.js
node scripts/test-guarded-content-entry-migration.js
node scripts/test-guarded-content-entry-lifecycle-integration.js
node scripts/test-guarded-content-entry-build.js
```

The migration model covers existing isolated- and MAIN-world registrations, failure states, retries, and idempotent recovery. The lifecycle model composes migration and request handling across simulated restarts, permission changes, toggles, and document navigation. Handler tests also cover a sensitive SPA transition while permission checks are pending, a master-toggle OFF transition during activation, and an optional redirect-script failure that must not block core activation; the disposable Chromium browser suite exercises the SPA and toggle races against the generated background bridge. These are test-build validations, not live production Chrome API migration tests.

**Do not merge this PR or copy the generated worker into production.** Keep it draft until the production blockers above are closed and the performance evidence is sufficient.
