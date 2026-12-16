# BLB Native Compatibility Audit

## Current source revalidation — 2026-12-08

This section supersedes the earlier source descriptions below where they conflict with the current implementation. The review is limited to the extension's native-page interception points and their current browser regression coverage. It is not a claim that every BLB site behavior or browser brand has been tested.

### Clipboard behavior

- Current implementation: `extension/multiverse-copy.js`.
- The module activates only on the BLB MultiVerse page.
- A capture-phase click listener arms a one-task flag only when BLB's own `#copyButton` or `#copyByVerseButton` is clicked.
- The capture-phase `copy` listener returns without intervention unless that flag is armed. It also returns when the Suite is disabled or `clipboardData` is unavailable.
- For an armed native-button copy, it preserves BLB's `data-clipboard-text` as `text/plain`, adds `text/html` with recognized verse references linked to their existing BLB verse URLs, and then calls `preventDefault()` to supply the enriched clipboard payload.
- The current module does **not** replace or wrap `navigator.clipboard.writeText`. The earlier claim that a global `writeText` wrapper is the primary compatibility risk is obsolete.

Regression coverage:
- `tests/browser/multiverse-clipboard-reference-pattern.spec.js` checks compact numbered-book recognition.
- The same spec now dispatches real Chromium `ClipboardEvent` instances and checks that an ordinary copy remains unprevented and that HTML enrichment occurs only after BLB's native Copy button is clicked.
- `tests/browser/extension-lifecycle.spec.js` checks cleanup of the copy module's listeners on bundle reinjection.

### Click interception

- `extension/blb-parse-popup.js` intercepts only unmodified clicks on links inside `.parse-popup`, while the Suite is enabled.
- `extension/blb-verse-link-navigation.js` intercepts unmodified clicks on BLB `a.nowrap` verse links, with a Criteria Search exception. Its observer processes newly inserted links and manages new-tab targets.
- `extension/content.js` contains a separate source-specific redirect handler for The King's Bible Dictionary/Concordance pages; it is not a general BLB click interceptor.
- `extension/blb-page-selection-button.js` prevents default/propagation on the Suite's own floating button to preserve the page selection. Its document-level selection handlers observe mouse and keyboard events; the button's own interaction should not be described as page-wide click suppression.

These handlers are intentionally narrow, but any change to their selectors, capture phase, or event cancellation requires a native-control regression.

### MultiVerse visibility handoff

- Current implementation: `extension/multiverse-handoff.js`.
- It applies only to BLB search/MultiVerse paths carrying the Suite-owned `blbSuiteMultiVerse=1` query parameter.
- It temporarily sets `document.documentElement.style.visibility = 'hidden'` while the requested references are retrieved, then reveals the page when the expected result links appear.
- The current failsafe is **10 seconds**, not 12 seconds.
- `tests/browser/multiverse-handoff.spec.js` covers hidden/reveal behavior and several no-pending/error/cleanup paths.

### Mutation observers and lifecycle

- `extension/blb-parse-popup.js` observes inserted DOM nodes to bind only parse-popup links and exposes cleanup that disconnects the observer and aborts listeners.
- `extension/blb-verse-link-navigation.js` observes inserted nodes and schedules link processing; it has a cleanup lifecycle.
- `extension/blb-page-selection-button.js` arms its selection-DOM observer only while the floating button needs to remain visible, rather than continuously for the entire enabled lifetime.
- `tests/browser/extension-lifecycle.spec.js` includes reinjection cleanup coverage for the BLB navigation and MultiVerse copy modules.

### Browser/platform scope

- `playwright.config.js` currently defines one project: `extension-chromium`, using Playwright's Chromium channel.
- The browser regression suite therefore verifies the Chromium extension harness. It does not establish separate Google Chrome Stable or Brave-specific behavior, even though Brave is Chromium-based.
- No Firefox/WebKit extension support is claimed by this configuration.
- If Chrome Stable or Brave compatibility becomes a required release contract, add a separately provisioned, targeted smoke run for that browser rather than treating the current Chromium run as equivalent evidence.

## User-reported native browser verification — status reviewed 2026-12-13

The project owner has separately reported successful manual verification in **Google Chrome Stable** and **Brave** for the following native-browser workflows:

- PDF text selection and the native BLB Suite context-menu action.
- Opening the correct Bible passage from the native context menu.
- Optional-host permission prompt acceptance, revocation disabling the feature, and re-grant restoring it.
- Prerendered navigation through both `_self` and `_blank` targets.
- `Alt+B` after service-worker termination.

These are user-reported manual browser results, not Playwright Chromium results. Keep the two evidence sources separate in audit summaries. The reports cover the listed workflows only; they do not establish every feature, every browser version, Firefox/WebKit support, or a complete cross-browser matrix.

## Compatibility contract

1. Intercept native page events only for the exact Suite feature/control that requires it.
2. Preserve ordinary copy, selection, keyboard input, native links, and navigation unless the user activates the relevant Suite feature.
3. Clipboard enhancement must retain BLB's plain-text payload and add HTML only for BLB's own MultiVerse Copy action.
4. Hide or alter page initialization only for Suite-owned navigation state, with a bounded failsafe.
5. Every capture-phase cancellation, global API wrapper, DOM observer, or page-visibility change requires a focused regression and cleanup path.
6. Report browser brands and engines actually exercised; do not infer Chrome Stable or Brave validation from a Chromium-only run.

## Remaining targeted verification

- [x] Recheck the clipboard implementation and remove the obsolete `navigator.clipboard.writeText` description.
- [x] Recheck the MultiVerse handoff condition and current failsafe duration.
- [x] Add browser-level copy-event regressions for ordinary copy preservation and native-button-only HTML enrichment.
- [x] Validate the copy-event regressions against the current unchanged test source. The four cases in `multiverse-clipboard-reference-pattern.spec.js` were included in References workflow run [#48030395774](https://github.com/arunamalrajmca/blb-suite/actions/runs/48030395774); the selection-parser batch completed 30/30 tests with 0 failures and 0 skips. The test file has not changed since the validated commit.
- [x] Reconcile the browser-test inventory, execution owners, and recent run results; list the intentionally skipped groups and do not represent change-scoped CI as a full-matrix pass.
- [x] Decide the browser-brand validation contract: retain Chromium as the full Playwright E2E project, keep the existing Chrome-for-Testing/Brave popup-rendering comparison and user-reported Chrome Stable/Brave manual checks, and do not add separate full E2E browser-brand jobs unless those become an explicit release requirement.

### Verification revalidation — 2026-12-16

The clipboard regression source remains unchanged from the successful 2026-12-08 validation. The latest 2026-12-16 References run did not select this test because it was unrelated to that PR's production-file changes; this is consistent with the repository's test-only edit routing policy. Do not interpret that latest run as a fresh execution of the clipboard cases.

The full browser-matrix reconciliation remains open: the targeted clipboard batch is verified, but this record does not claim that every browser spec or every workflow group was executed in one full-suite run. Chrome Stable and Brave remain covered only by the separately reported manual workflows listed above, not by dedicated automated browser-brand jobs.

No production extension behavior, manifest permission, version, or release metadata is changed by this audit update.


## Browser matrix reconciliation — 2026-12-16

### Inventory and full-audit design

- The current repository tree contains **77** files matching `tests/browser/*.spec.js`.
- `playwright.config.js` defines exactly one Playwright project: `extension-chromium`. The regular Playwright harness is therefore Chromium-only; it is not a Chrome Stable + Brave full-E2E matrix.
- `.github/workflows/manual-full-test-audit.yml` is the owner of the full browser inventory. It runs `npx playwright test --list`, checks that every one of the 77 spec files is represented, then runs the complete remaining test list in **eight resumable shards**. This expensive audit is separate from ordinary change-scoped PR checks.
- The full-audit preparation explicitly removes seven native/performance test cases from those eight headless shards. Their dedicated owners are:
  1. Physical Alt+B service-worker recovery — X11 native-browser workflow.
  2. Native `_self` prerender activation — X11 native-browser workflow.
  3. Native `_blank` prerender activation — X11 native-browser workflow.
  4. Native PDF-viewer context-menu action — X11 native-browser workflow.
  5. Native optional-host permission prompt — X11 native-browser workflow.
  6. Show on BLB performance benchmark — dedicated performance workflow.
  7. Interleaved baseline/candidate performance batch — dedicated performance workflow.
- `kjv-corpus-memory.spec.js` contains a default unconditional skip explaining that its real memory measurement belongs to the dedicated matched-memory workflow. That skipped test entry is not one of the seven cases removed by the full-audit filter.
- The inventory also assigns the feature-specific content-script bundle profile to the performance workflow. The full-audit filter does not remove that exact test title, so it remains in the full-audit Playwright list as well. Treat this as intentional dual coverage, not as one of the seven filtered cases; the dedicated performance job may separately profile it when its qualification conditions apply.

### Recent run evidence and skips

| Workflow/run | What it covered | Result and limits |
|---|---|---|
| [References & Double-click #49771501383](https://github.com/arunamalrajmca/blb-suite/actions/runs/49771501383) | Post-merge, change-scoped browser suites for the PR #1441 production change | 30 jobs: 28 successful, 2 skipped, 0 failed. The skipped jobs were the changed-spec shard and the test-only focused-behavior suite. The selected feature, reference, clipboard/link, Study, and lifecycle groups passed. This was **not** the full 77-spec audit. |
| [Native Browser Regressions #49771501243](https://github.com/arunamalrajmca/blb-suite/actions/runs/49771501243) | Dedicated X11 native-browser regression job | Passed. This is Chromium under X11, not Chrome Stable or Brave full E2E. |
| [Performance #49771501337](https://github.com/arunamalrajmca/blb-suite/actions/runs/49771501337) | Dedicated post-merge performance qualification | The retained-memory A/B job passed. Thirteen other profiling/qualification jobs were skipped because they were not applicable to that change; those skips are not failures and do not imply those profiles ran. |
| [Popup Chrome-Brave Rendering #49770131444](https://github.com/arunamalrajmca/blb-suite/actions/runs/49770131444) | Popup style/text-metric comparison using Chrome for Testing's Stable channel and Brave | Passed. This is a focused popup comparison, not a full extension E2E suite in both browsers. |
| [References & Double-click #49773978316](https://github.com/arunamalrajmca/blb-suite/actions/runs/49773978316) | PR #1442 documentation-only change | Gate passed; browser test groups were intentionally skipped because no production behavior changed. This run is not new browser-test execution evidence. |

The current `main` revision after PR #1442 changes only this audit documentation; the production source tested by the post-merge run above is unchanged. No recent run reviewed here executes all 77 browser spec files in the eight-shard full-audit workflow, so **a full 77-spec pass is not claimed for current main**. The full-audit workflow remains available for an explicitly requested full repository audit.

### Browser-brand decision

- **Automated full E2E:** Chromium only, through the `extension-chromium` project.
- **Automated browser-brand comparison:** Chrome for Testing Stable channel and Brave for the focused popup rendering/metrics workflow only.
- **Native browser UI:** headed Chromium under X11 in the dedicated native workflow.
- **Chrome Stable and Brave:** retain the separately reported manual verification for the listed PDF/context-menu, permission, prerender, and shortcut workflows. These reports are not promoted into a claim of full automated cross-browser coverage.
- **Firefox and WebKit:** not configured or claimed as supported by this audit.

No additional browser installation, browser-brand CI job, production behavior, permission, version, or release metadata is introduced by this documentation reconciliation.
