# Content-script bundle dependency audit and conditional registration

**Audit baseline:** `main` after PR #1192 (2026-12-10)  
**Scope:** historical bundle dependency analysis plus the conditional-registration candidate in PR #1458. The candidate changes when the complete bundle is loaded; it does not split the bundle into feature-specific chunks.

## Current conditional-registration candidate (PR #1458)

The candidate removes the unconditional 22-file `manifest.content_scripts` entry and uses `BLB_CONTENT_SCRIPT_FILES` as the single ordered bundle declaration in the service worker.

- Both BLB HTTPS origins are registered dynamically at `document_start` with `persistAcrossSessions: true`, only while the master switch is ON.
- Local PDFs are registered dynamically only while the master switch is ON and `chrome.extension.isAllowedFileSchemeAccess()` reports that the user has enabled file-URL access.
- Existing BLB and local-PDF tabs use a bounded refresh/injection handshake when the master switch is turned ON or registrations are recovered at startup/extension update.
- Master OFF removes the BLB and local-PDF registrations. The existing ordinary HTTP(S) site registration and redirect-only paths remain separate.
- The manifest declares `file:///*` host access for the dynamic local-PDF registration; the browser's separate **Allow access to file URLs** toggle remains user-controlled.

A production-background Chromium integration test in PR #1458 currently covers the 11-phase lifecycle, including existing-tab activation, document-start injection on new BLB/local-PDF navigations, sensitive-site exclusion, ordinary-site behavior, OFF cleanup, and browser-restart recovery. Real Brave and Chrome Stable permission/update verification is still required before merge.


## Findings

### 1. Historical baseline: two declarations of the same 22-file isolated-world bundle

Before the PR #1458 candidate, the manifest's declarative bundle loaded at `document_start` on Blue Letter Bible pages and also matched local document URLs. That broad match did not make local HTML/HTM a supported configurable feature: the popup's local-document preference is intentionally PDF-only. The service worker separately maintained `BLB_CONTENT_SCRIPT_FILES` for dynamically registered ordinary-site features. Those two arrays contained the same 22 files in the same order. The candidate removes the static declaration and keeps the service-worker array as the single source of truth, with local runtime registration explicitly restricted to PDFs.

The shared bundle is:

| Group | Files | Current responsibility indicated by source and direct integration coverage |
|---|---|---|
| Reference foundation | `regex-patterns.js`, `kjv-corpus-word-index.js`, `books.js`, `book-aliases.js`, `reference-core.js` | Shared reference parsing, book resolution, KJV word/phrase verification and reference data used by selection and navigation paths. |
| Source-site collectors | `source-page-collector-sites.js`, `kings-bible-collector.js`, `webster-collector.js`, `source-page-collector.js` | Host registry and source-page collection/lookup behavior. |
| Source and BLB navigation | `source-bible-redirect.js`, `blb-parse-popup.js` | Source Bible-link interpretation and BLB parse-popup click routing. |
| Selection and action UI | `content.js`, `blb-page-selection-button.js`, `blb-draggable-button.js` | Shared selection/action coordinator plus the page-level Show on BLB button and its positioning behavior. |
| Study and MultiVerse | `study-reference-capture.js`, `multiverse-copy.js`, `multiverse-handoff.js`, `multiverse-tool-view.js` | Study passage capture, copy integration and MultiVerse handoff/view behavior. |
| Other page integrations | `criteria-search-navigation.js`, `blb-auto-hyperlinker.js` | Criteria Search navigation and clipboard HTML hyperlinking. |
| Link lifecycle | `blb-verse-link-navigation.js`, `blb-passive-new-tab-targets.js` | Included above because their navigation behavior is shared with the source/BLB path. |

The groups describe responsibilities, not independent loadable chunks. Several features share the reference foundation and the large `content.js` coordinator.

### 2. Ordinary-site feature activation currently selects the full bundle

`contentScriptFilesForTab()` returns the full 22-file bundle for hosts present in the source-page collector registry, when a per-site page-button or Double-Click preference is enabled, or when Redirect is enabled on a configured redirect host. Thus enabling only one site feature can still register all 22 isolated-world files.

When global Redirect is enabled on a host that needs only the generic handlers, the selector returns the two redirect-only scripts instead:

- `redirect-scripttagger.js`
- `redirect-bibleref-ranges.js`

These are already separate from the 22-file bundle. The Christianity MAIN-world click guard, `redirect-christianity-main-world.js`, is registered separately and only for collector configurations that request it.

Sensitive destinations are explicitly excluded before script selection. Any future split must preserve that boundary, optional host-permission checks, persistent registration reconciliation, and the existing MAIN-world registration lifecycle.

### 3. Feature-to-file mapping is not yet a safe dependency graph

The current tests establish direct integration coverage for important modules, but they do not prove that each named feature can execute with only its similarly named file. In particular:

- Show on BLB, Alt+B and Double-Click share the `content.js` coordinator, reference parsing and background message paths.
- Study capture has a dedicated `study-reference-capture.js` module, but still participates in the shared resident content-script lifecycle.
- Source-site collection and source Bible-link redirects depend on the shared host registry and reference/navigation helpers.
- Criteria Search and Bible-reference navigation reuse shared parsing and KJV verification behavior.
- MultiVerse, clipboard and passive-link behavior cross module boundaries.

The existing retained-memory benchmark measures the complete activated bundle. Its one-tab renderer heap value is not a per-feature measurement. No independent per-feature heap figures are claimed in this audit.

### 4. Decision

**Do not split the 22-file bundle into feature-specific chunks from this audit.** The present architecture is not divided into independently initializable feature entry points. Removing files based on names or file size would risk missing shared globals, startup ordering, reinjection cleanup, and feature-toggle recovery on already-open tabs.

The conditional-registration candidate is deliberately narrower: it gates the complete ordered bundle on the master switch and page eligibility without claiming that individual feature files can be removed safely. Keep the 22-file dependency order intact unless a separate feature-isolation design proves otherwise.

## Automated guard added with this audit

`scripts/audit-content-script-bundle.mjs` now checks that:

1. The manifest has no unconditional static content-script bundle.
2. The runtime 22-file list matches the approved dependency order, has no duplicates, and references existing files.
3. Runtime registrations retain `document_start` and cross-session persistence.
4. Local-file registration is gated by the browser's file-URL access setting.
5. The two redirect-only scripts remain separately declared.
6. Sensitive-site exclusion, redirect-only routing, and the conditional Christianity MAIN-world guard remain intact.

This is a consistency guard, not proof that the 22 files are an optimal or minimal dependency set.
