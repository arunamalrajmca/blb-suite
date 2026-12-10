# Content-script startup CPU profile

**Scope:** test-only renderer CPU profiling. No extension runtime, manifest, permissions, registration behavior, or release-version changes.

## Scenario

The benchmark enables only the ordinary-site Show on BLB page-selection button preference for `example.com`, then opens 11 fresh tabs in the same instrumented Chromium extension context. Each page is served a deterministic local HTML response while retaining the real `https://example.com/` origin, so the production dynamic content-script registration path is exercised without depending on external page availability.

A Chromium DevTools Protocol CPU profile starts before navigation and stops after the content-script initialization marker is observed and a short 250 ms initialization window elapses. Profile sample deltas are attributed to extension script URLs and aggregated by file and function. V8 `positionTicks` are also captured once per profile node to identify hot source lines inside large functions such as the content-script async initializer.

## Run

```sh
BLB_CONTENT_STARTUP_PROFILE_SAMPLES=11 npx playwright test tests/browser/content-script-startup-profile.spec.js --workers=1
```

The test writes raw per-activation JSONL to `test-results/content-script-startup-profile.jsonl` and prints a median summary plus per-file, per-function, and per-source-line sampled CPU attribution.

## Interpretation and limits

- The profiler uses a 1 ms sampling interval. Reported per-file/function values are sampled CPU-time estimates, not exact instruction-level timings.
- V8 `positionTicks` provide source-line tick counts for each function node. Each node is counted once; the resulting line attribution is approximate and may not sum exactly to the per-file sample deltas. V8 may omit position data for some functions, so missing line entries are not evidence of zero cost.
- Only renderer execution with a `chrome-extension://<extension-id>/` script URL is included. Service-worker CPU is outside this measurement.
- The 250 ms post-marker window captures asynchronous initialization immediately following the content script's top-level load marker; it is not a measurement of all future page activity.
- The page-selection button preference is the sole enabled ordinary-site feature. This measures the current full-bundle activation path, not a hypothetical isolated feature bundle.
- Compare medians and per-file rankings across repeated runs on the same runner/browser version. Do not infer that a large source file is expensive unless its sampled CPU profile supports that conclusion.
- Sampling noise and low CPU activity can produce zero samples for an individual file or line. The benchmark requires a nonzero total extension sample count, not nonzero time for every file or line.

This profile is diagnostic evidence only. Any future conditional-loading or initialization optimization needs a separate dependency design and behavior/heap qualification.
