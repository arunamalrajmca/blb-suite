# Guarded content-entry v2: architecture baseline and design constraints

**Status:** Read-only architecture review completed; no production code changed.
**Baseline branch:** `main`
**Baseline commit:** `9c0f3ce74a1a378faf0d8fed0ef036e13827ea89`
**Working branch:** `feature/guarded-content-entry-v2`

## Purpose

Reassess whether a smaller guarded-entry implementation provides a real advantage over the current production architecture. PR #1449 is reference material only and is not a source branch or merge candidate.

## Current production loading paths

### Manifest-matched pages

`extension/manifest.json` declaratively loads the 22-file isolated-world bundle at `document_start` on:

- `www.blueletterbible.org` and `blueletterbible.org`
- Local PDF, HTML, and HTM files

This path is independent of the dynamic ordinary-site registration path.

### Ordinary HTTP(S) pages

`extension/background.js` owns dynamic registration:

- `shouldInjectContentScriptForTab()` checks URL eligibility, sensitive-site policy, first-party BLB handling, supported source-collector hosts, per-site feature preferences, and Redirect/host-access eligibility.
- `contentScriptFilesForTab()` selects the full 22-file bundle for full-feature/collector hosts, or the two-file redirect-only bundle when only global redirect handling is needed.
- Sensitive URLs return no scripts.
- Registration is persistent and reconciled after settings, permission, startup, and extension-update changes.
- The final registration path re-reads settings and requires `masterEnabled !== false`, current host permission, and current tab eligibility before retaining a registration. The extension-update reconciliation also exits without activating tabs when the master switch is OFF.
- Current-tab injection and refresh handshakes provide recovery when persistent registration or an existing content context is unavailable.

### Content bundle lifecycle

The 22 files are classic scripts sharing globals and initialization order. `content.js` is the coordinator and initializes multiple modules, subscribes to storage changes, handles refresh handshakes, and owns cleanup/reinjection behavior. Feature modules have their own guards, but the bundle is not yet a verified graph of independently loadable feature chunks.

## Existing safeguards and coverage

The existing code and browser tests already cover important risks that a new implementation must not regress:

- Sensitive-site exclusion and site-feature defaults.
- Optional host permission grant/revocation and restoration.
- Persistent registration reconciliation and race handling.
- Current-tab injection fallback when registration fails.
- Master-switch and per-site feature independence.
- Existing-tab activation, extension-update recovery, and reinjection cleanup.
- Delayed settings callbacks, listener duplication, and stale callbacks after cleanup.
- Source collectors, BLB navigation, selection actions, Study Sessions, and MultiVerse workflows.

Relevant test files include:

- `tests/browser/extension-lifecycle.spec.js`
- `tests/browser/optional-host-permission-lifecycle.spec.js`
- `tests/browser/site-feature-defaults.spec.js`
- `tests/browser/site-registration-opt-out-race.spec.js`
- `tests/browser/content-feature-refresh-races.spec.js`
- `tests/browser/feature-lifecycle-regressions.spec.js`

## Key architectural conclusion

A broad guarded-entry replacement is not justified merely to avoid loading scripts on unrelated or sensitive ordinary websites: the current dynamic-registration path already avoids registering scripts for ineligible/sensitive pages.

The main remaining unconditional loading path is the manifest bundle on BLB and local PDF/HTML/HTM pages. A guard could potentially avoid initializing that bundle when the global master switch is OFF, but it would need a reliable activation path when the switch is turned ON without reloading the page. That benefit is narrower than the original broad framing and must be measured before production changes.

## Non-negotiable invariants

1. Do not weaken or duplicate the sensitive-site policy.
2. Do not change optional host-permission semantics or persisted registration reconciliation without a demonstrated need.
3. Preserve the current 22-file execution order until an explicit dependency graph proves a smaller safe bundle.
4. Preserve BLB first-party behavior, local PDF/HTML/HTM support, source collectors, and redirect-only routing.
5. Preserve master/per-site feature independence, including the distinction between Show on BLB and Double-click.
6. Preserve settings refresh, already-open-tab activation, extension-update recovery, and idempotent reinjection cleanup.
7. Never inject into a destination that became ineligible or changed origin while an asynchronous permission/settings check was pending.
8. Do not copy PR #1449 wholesale or merge it. Reuse only independently verified ideas.

## Profiling execution order

The BLB manifest master-switch profile is placed before the Study Sessions active/idle profile. A failure in the separate Study fixture must not prevent collection of the primary BLB measurements. The Study fixture remains independently reported and must not be silently skipped or classified as a production regression.

## Next decision gate

Before touching production code:

1. Run the new 31-pair BLB-origin profile comparing the statically matched 22-file bundle with the global master switch ON and OFF.
2. Review CPU attribution and renderer-heap deltas alongside the existing ordinary-site and Study active/idle profiles.
3. Treat the profile as a desktop Chromium diagnostic, not proof of savings on low-resource devices; only proceed if it shows a material avoidable cost.
4. If justified, design the smallest guard/activation protocol and add initial-load, master OFF-to-ON/ON-to-OFF, reload, extension-update, file-access, and existing BLB-navigation tests before production implementation.

If the measured opportunity is negligible, stop rather than add a more complex loading architecture without a user-visible advantage.

## Change classification

This branch contains architecture documentation and test-only profiling code. No extension runtime files, manifest entries, permissions, settings, or production behavior have been changed.
