# Content-script bundle dependency audit

**Audit baseline:** `main` after PR #1192 (2026-12-10)  
**Scope:** static manifest/runtime wiring and existing feature boundaries. No production runtime changes.

## Findings

### 1. There are two declarations of the same 22-file isolated-world bundle

The manifest's declarative bundle is loaded at `document_start` on Blue Letter Bible pages and supported local PDF/HTML/HTM files. The service worker separately maintains `BLB_CONTENT_SCRIPT_FILES` for dynamically registered ordinary-site features. The two arrays currently contain the same 22 files in the same order.

The shared bundle is:

| Group | Files | Current responsibility indicated by source and direct integration coverage |
|---|---|---|
| Reference foundation | `regex-patterns.js`, `kjv-corpus-word-index.js`, `books.js`, `book-aliases.js`, `reference-core.js` | Shared reference parsing, book resolution, KJV word/phrase verification and reference data used by selection and navigation paths. |
| Source-site collectors | `source-page-collector-sites.js`, `kings-bible-collector.js`, `webster-collector.js`, `source-page-collector.js` | Host registry and source-page collection/lookup behavior. |
| Source and BLB navigation | `source-bible-redirect.js`, `blb-verse-link-navigation.js`, `blb-parse-popup.js`, `blb-passive-new-tab-targets.js` | Source Bible-link interpretation, BLB link routing, parse-popup click routing and passive verse-link targets. |
| Selection and action UI | `content.js`, `blb-page-selection-button.js`, `blb-draggable-button.js` | Shared selection/action coordinator plus the page-level Show on BLB button and its positioning behavior. |
| Study and MultiVerse | `study-reference-capture.js`, `multiverse-copy.js`, `multiverse-handoff.js`, `multiverse-tool-view.js` | Study passage capture, copy integration and MultiVerse handoff/view behavior. |
| Other page integrations | `criteria-search-navigation.js`, `blb-auto-hyperlinker.js` | Criteria Search navigation and clipboard HTML hyperlinking. |
| Link lifecycle | `blb-verse-link-navigation.js`, `blb-passive-new-tab-targets.js` | Included above because their navigation behavior is shared with the source/BLB path. |

The groups describe responsibilities, not independent loadable chunks. Several features share the reference foundation and the large `content.js` coordinator.

### 2. Ordinary-site feature activation currently selects the full bundle

`contentScriptFilesForTab()` returns the full 22-file bundle when a supported source collector is enabled, when a per-site page-button or Double-Click preference is enabled, or when Redirect is enabled on a configured redirect host. Thus enabling only one site feature can still register all 22 isolated-world files.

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

**Do not implement conditional loading from this audit alone.** The present architecture is not yet divided into independently initializable feature entry points. Removing files based on names or file size would risk missing shared globals, startup ordering, reinjection cleanup, and feature-toggle recovery on already-open tabs.

A defensible optimization needs a separate design step: define explicit feature entry points and shared prerequisites, then add feature-isolated browser scenarios that verify both behavior and retained renderer heap. Only after those tests exist should a runtime-loading change be proposed.

## Automated guard added with this audit

`scripts/audit-content-script-bundle.mjs` checks that:

1. The manifest and runtime-injected 22-file lists remain identical and ordered.
2. Neither list contains duplicates and all referenced scripts exist.
3. The two redirect-only scripts remain separately declared.
4. Sensitive-site exclusion and redirect-only routing remain present in the dynamic selector.
5. The conditional Christianity MAIN-world guard remains separately registered.

This is a consistency guard, not proof that the 22 files are an optimal or minimal dependency set.
