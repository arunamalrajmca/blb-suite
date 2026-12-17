# Guarded dynamic content-entry prototype

**Experimental only. The source extension and production background worker are unchanged. A builder creates a separate disposable unpacked copy that wires the guard into a test-only version of the real MV3 background worker.**

## Hypothesis

For dynamically registered site features, register only `regex-patterns.js` plus `guarded-content-entry.js` at `document_start`. The guard checks the complete document URL with the existing `BLBShared.isSensitiveSiteUrl()` policy. Sensitive documents return before requesting feature injection.

For eligible documents, the guard sends one extension runtime message. The background handler independently validates the extension sender, top frame, exact document ID, sender URL, host permission, master toggle, and current feature eligibility. It then injects the existing feature file list into that exact document. If required, the MAIN-world collector is injected separately after the same validation.

## Why this is only a prototype

- The guard plus shared URL policy still executes on restricted URLs; the feature bundle does not.
- The runtime message and background decision add asynchronous delay before feature listeners become available. This may be noticeable for selection and click features.
- The current registration system is persistent and host-wide. Migration must replace existing registrations and remove stale MAIN-world registrations safely.
- The static manifest-matched BLB/PDF/HTML bundle is not changed by this prototype.
- A document-ID-targeted injection avoids accidentally injecting into a later navigation in the same tab, but Chrome-version compatibility and navigation races still need browser-level verification.
- This prototype does not claim that a restricted page receives zero extension code. It tests the stronger, narrower claim that feature scripts and the MAIN-world collector are not injected there.

## Run the isolated logic tests

```sh
node scripts/test-guarded-content-entry-prototype.js
```

## Required next experiment

In an unpacked Chromium extension build, compare current injection against this prototype on:
1. An ordinary configured site.
2. A sensitive hostname such as `irctc.co.in`.
3. A normal host with `tamil` in path, query value, and fragment.
4. A supported collector host requiring the MAIN-world click guard.
5. Same-tab navigation from an ordinary URL to a sensitive URL and back.
6. Extension reload, browser restart, permission revoke/regrant, and master OFF/ON.

Measure from navigation commit to first working Show on BLB / Double-click action, plus guard-to-feature injection latency. Keep existing behavior if the delay is material or any navigation/registration race remains. Do not merge or enable this prototype without those browser checks and performance evidence.


## Download the Brave test build without running commands

The branch now includes a GitHub Actions workflow named **Guarded-entry Brave test build**. It runs automatically when relevant files change on this experiment branch and can also be started manually from the Actions tab using **Run workflow**.

After the workflow succeeds:

1. Open the repository's **Actions** tab.
2. Select **Guarded-entry Brave test build** and open the latest successful run for this branch.
3. Under **Artifacts**, download `guarded-entry-brave-test-build`.
4. Extract `guarded-entry-brave-test.zip`. It contains the `unpacked-build` folder.
5. In Brave, open `brave://extensions`, temporarily disable the normal KJV Scripture Tools extension, enable Developer mode, and choose **Load unpacked**.
6. Select the extracted `unpacked-build` folder.

The artifact is a test-only extension, not a store/release build. Keep it separate from the production extension. The workflow validates the builder and packages the output; it does not replace the required manual Brave behavior tests.

## Build a real unpacked test extension for Brave or Chrome

The previous lifecycle model uses mocked Chrome APIs. To move beyond that limitation without touching production files, use the disposable builder. It copies `extension/` to a separate output directory, adds the guard script, and patches only that copied background worker so the existing dynamic-registration and permission lifecycle call the guarded entry. The copied worker handles the guard message using the real `contentScriptFilesForTab`, `shouldInjectContentScriptForTab`, host-permission checks, and document-ID-targeted `chrome.scripting.executeScript`.

From the repository root, run:

```sh
node scripts/build-guarded-content-entry-experiment.js
```

The default output is:

```
experiments/guarded-content-entry-prototype/unpacked-build/
```

Then in Brave:

1. Open `brave://extensions`.
2. Turn off the normal production KJV Scripture Tools extension for the duration of this test.
3. Turn on Developer mode and choose **Load unpacked**.
4. Select the generated `unpacked-build` folder (not the repository root and not `extension/`).
5. Open the test extension's Details page and grant site access only to a harmless test host where you have enabled Show on BLB or Double-click.
6. Test that allowed host first. Confirm the expected feature works.
7. Test a normal host URL containing `tamil` or `tamizh` in its path, query, and fragment. The guard should stop before the background request. Also test `irctc.co.in` only if you have a safe page to visit; do not submit forms or personal information.
8. Return to the allowed host and confirm the feature still works.

The test build keeps the normal static BLB/PDF/HTML manifest content scripts unchanged. Dynamic host registrations are changed in the copied worker only. The guard and `regex-patterns.js` still execute on a matching sensitive URL; the intended assertion is that the full feature bundle and MAIN-world collector do not.

This is now a genuine unpacked MV3 integration path, but it is still not proof of production readiness. Brave testing must also cover same-tab navigation races, extension reload/restart, permission revoke/regrant, master OFF/ON, and a collector host that uses the MAIN-world click guard. Record failures and timings. Do not merge or copy the generated worker back into `extension/`.

Validate the builder itself with:

```sh
node scripts/test-guarded-content-entry-build.js
```

## Persistent-registration migration simulation

The test-only `registration-migration.cjs` models an idempotent migration for each existing host registration:

- Replace the existing isolated-world JS list in place with the shared URL policy and guarded entry, preserving the existing match scope and persistence.
- Only after the guarded entry is confirmed, remove the separate legacy MAIN-world registration.
- If isolated-world replacement fails, leave MAIN-world registration untouched and report migration pending.
- If MAIN-world cleanup fails, report pending and retry on the next worker start.
- Recover MAIN-only partial states by installing the isolated guard first, then removing MAIN.
- Re-running after a simulated worker restart must converge without duplicate registrations.

This is a mocked API migration simulation, not a production background-worker integration or a browser-restart test. It does not eliminate the non-atomic transition window while a legacy MAIN-world registration is being removed; it makes incomplete cleanup explicit and retryable. Production integration remains blocked until the transition's security implications and real-browser behavior are resolved.

## Lifecycle integration model

Added `scripts/test-guarded-content-entry-lifecycle-integration.js` to compose the existing experimental migration and background-handler modules in one lifecycle-oriented test harness. It covers:

- Startup-style migration of multiple persisted host registrations before guarded requests are handled.
- Sensitive path, query, and fragment rejection before isolated- or MAIN-world injection.
- Permission revoke/regrant and feature/master-toggle off/on authorization checks.
- Collector-specific isolated and MAIN-world injection into one exact document.
- A stale request remaining pinned to its original document ID across navigation.
- Re-inspection of persisted registrations through a fresh migration instance (simulated worker restart).

Run with:

```sh
node scripts/test-guarded-content-entry-lifecycle-integration.js
```

**Scope limitation:** this is a composed mock lifecycle test, not a live invocation of `background.js` event listeners, Chrome's real permission lifecycle, or a real extension/service-worker restart. It improves coverage between the two experimental modules but does not close the production integration gap. A real Chrome Stable/Brave unpacked-build test is still required before any production decision.

