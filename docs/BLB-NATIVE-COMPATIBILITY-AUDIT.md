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
- [ ] Reconcile the current full browser matrix results with the exact test inventory and report any skipped groups separately.
- [ ] Decide whether Chrome Stable and Brave are explicit supported release targets; if so, add targeted runs for them. Until then, keep their platform status unverified rather than claiming failure or support.

### Verification revalidation — 2026-12-16

The clipboard regression source remains unchanged from the successful 2026-12-08 validation. The latest 2026-12-16 References run did not select this test because it was unrelated to that PR's production-file changes; this is consistent with the repository's test-only edit routing policy. Do not interpret that latest run as a fresh execution of the clipboard cases.

The full browser-matrix reconciliation remains open: the targeted clipboard batch is verified, but this record does not claim that every browser spec or every workflow group was executed in one full-suite run. Chrome Stable and Brave remain covered only by the separately reported manual workflows listed above, not by dedicated automated browser-brand jobs.

No production extension behavior, manifest permission, version, or release metadata is changed by this audit update.
