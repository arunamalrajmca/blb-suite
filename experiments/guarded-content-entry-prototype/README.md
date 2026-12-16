# Guarded dynamic content-entry prototype

**Experimental only. Nothing in this directory is referenced by the extension manifest or production background worker.**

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
node --test experiments/guarded-content-entry-prototype/guarded-content-entry-prototype.test.cjs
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
