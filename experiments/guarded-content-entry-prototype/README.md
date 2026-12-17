# Guarded dynamic content-entry prototype

**Experimental only.** The guarded-entry work is isolated from the production background worker and manifest. One related production change is included in this branch: `extension/popup.js` now avoids false non-English warnings on multilingual English pages and skips page-language inspection for Christian-related URLs. That popup change is covered by focused tests and was manually checked in Brave. The disposable builder copies the extension and wires the guarded entry into a test-only version of the MV3 background worker.

## Hypothesis

For dynamically registered site features, register only `regex-patterns.js` plus `guarded-content-entry.js` at `document_start`. The guard checks the complete document URL with the existing `BLBShared.isSensitiveSiteUrl()` policy. Sensitive documents return before requesting feature injection.

For eligible documents, the guard sends one extension runtime message. The background handler independently validates the extension sender, top frame, exact document ID, sender URL, host permission, master toggle, and current feature eligibility. It then injects the existing feature file list into that exact document. If required, the MAIN-world collector is injected separately after the same validation.

## Current validation

Manual Brave testing of the disposable MV3 build has passed for:
- Ordinary pages, including example.com, Wikipedia, and Python.org.
- Sensitive URL indicators in the path, query, and fragment.
- Same-tab navigation into and back out of a sensitive URL.
- Extension reload, full Brave restart, master toggle OFF/ON, and host-permission revoke/regrant.
- All 11 configured MAIN-world click-guard sites, including the BibleRef test after granting that site's host permission.
- Popup language classification on English and multilingual pages.

The automated Chromium timing experiment previously recorded five guard-to-feature samples: **4.2–40.2 ms**, with a **13.1 ms median**. These samples measure guard-to-feature injection, not navigation-to-first-working-action. The user's Brave observation was that popup readiness felt like only a few milliseconds; it was not a timed measurement.

## Why this is still only a prototype

- The guard plus shared URL policy still executes on restricted URLs; the full feature bundle does not.
- The runtime message and background decision add asynchronous delay before feature listeners become available.
- The current registration system is persistent and host-wide. Migration must replace existing registrations and remove stale MAIN-world registrations safely.
- Isolated-world and MAIN-world registrations cannot be changed atomically. The migration simulation reports and retries incomplete cleanup, but cannot eliminate the transition window.
- The static manifest-matched BLB/PDF/HTML bundle is not changed by the guarded-entry prototype.
- The persistent-registration and lifecycle integration tests use mocked Chrome APIs. They are not a real browser/service-worker restart test.
- The disposable builder patches only a copied background worker. It does not make the production background worker use the guard.

## Remaining production blockers

1. Prove safe migration and recovery with real Chrome/Brave persistent registrations, including partial failure and worker/browser restart.
2. Resolve and explicitly accept the non-atomic MAIN-world cleanup transition before any production rollout.
3. Verify real-browser navigation races and permission lifecycle behavior against the latest disposable build.
4. Obtain repeatable navigation-to-first-working-action measurements on a normal configured site and a MAIN-world collector site. Do not retain a production optimization unless measured results justify it.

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

The builder refuses output paths inside `extension/`. It copies the production extension, adds the guard, and patches only the copied worker to use existing eligibility, permission, feature-selection, and document-ID-targeted injection helpers.

## Validation commands

```sh
node scripts/test-guarded-content-entry-prototype.js
node scripts/test-guarded-content-entry-migration.js
node scripts/test-guarded-content-entry-lifecycle-integration.js
node scripts/test-guarded-content-entry-build.js
```

The migration model covers existing isolated- and MAIN-world registrations, failure states, retries, and idempotent recovery. The lifecycle model composes migration and request handling across simulated restarts, permission changes, toggles, and document navigation. Both are test harnesses, not live Chrome API integration tests.

**Do not merge this PR or copy the generated worker into production.** Keep it draft until the production blockers above are closed and the performance evidence is sufficient.
