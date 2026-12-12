# Content-script startup CPU profile

**Scope:** test-only renderer CPU profiling. No extension runtime, manifest, permissions, registration behavior, or release-version changes.

## Scenario

The comprehensive profiling workflow runs 101 fresh-tab activations of the ordinary-site Show on BLB page-selection button path on the exact PR base and candidate revisions. Only this ordinary-site feature preference is enabled; Double-click and redirects remain disabled. Each page is served deterministic local HTML while retaining the real `https://example.com/` origin, exercising the production dynamic content-script registration path without depending on external page availability.

A Chromium DevTools Protocol CPU profile starts before navigation and stops after the content-script initialization marker is observed and a short 250 ms initialization window elapses. Profile sample deltas are attributed to extension script URLs and aggregated by file and function. V8 `positionTicks` are also captured once per profile node to identify hot source lines inside large functions such as the content-script async initializer.

The same workflow separately captures 31-sample per-file synchronous evaluation and content-module initializer timings. Those direct timing measurements are reported independently from sampled CPU estimates; do not add the two metrics together.

## Run

For a quick local diagnostic:

```sh
BLB_CONTENT_STARTUP_PROFILE_SAMPLES=11 npx playwright test tests/browser/content-script-startup-profile.spec.js --workers=1
```

The comprehensive GitHub Actions profiling job uses 101 samples for the baseline and candidate CPU profiles and 101 interleaved enabled/disabled pairs for the Show on BLB page-button comparison, then runs the dedicated per-file evaluation and module-initializer profiles. It uploads raw JSONL artifacts for review. The larger sample count narrows uncertainty in low-volume CPU comparisons; it does not make individual source-line estimates exact.

The CPU test writes raw per-activation JSONL to `test-results/content-script-startup-profile.jsonl` and prints a median summary plus per-file, per-function, and per-source-line sampled CPU attribution.

## Interpretation and limits

- The profiler uses a 1 ms sampling interval. Reported per-file/function values are sampled CPU-time estimates, not exact instruction-level timings.
- V8 `positionTicks` provide source-line tick counts for each function node. Each node is counted once; the resulting line attribution is approximate and may not sum exactly to the per-file sample deltas. V8 may omit position data for some functions, so missing line entries are not evidence of zero cost.
- The CPU profile also groups `content.js` source-line ticks into four stable regions: top-level helpers/redirect setup (lines 1–780), reference/context resolver definitions (781–3416), Double-click resolver/listener setup (3417–4174), and page-selection-button/settings lifecycle (4175–4365). These are source-range attribution buckets, not independently timed phases; compare them as approximate diagnostic evidence and re-check the ranges if `content.js` is reorganized.
- Only renderer execution with a `chrome-extension://<extension-id>/` script URL is included. Service-worker CPU is outside this measurement.
- The 250 ms post-marker window captures asynchronous initialization immediately following the content script's top-level load marker; it is not a measurement of all future page activity.
- The page-selection button preference is the sole enabled ordinary-site feature. This measures the current full-bundle activation path, not a hypothetical isolated feature bundle.
- Compare medians and per-file rankings across repeated runs on the same runner/browser version. Do not infer that a large source file is expensive unless its sampled CPU profile supports that conclusion.
- Sampling noise and low CPU activity can produce zero samples for an individual file or line. The benchmark requires a nonzero total extension sample count, not nonzero time for every file or line.
- Per-file evaluation and initializer durations are direct elapsed-time measurements, whereas DevTools CPU samples are sampled execution estimates. Treat them as complementary views, not interchangeable or additive values.

This profile is diagnostic evidence only. Any future conditional-loading or initialization optimization needs a separate dependency design and behavior/heap qualification.
## Merge-safe collection

Keep the profiling pull request open until the comprehensive profiling workflow has completed and its JSONL artifacts have been reviewed. Merging the pull request cancels an in-progress `pull_request` workflow, which can leave the higher-sample CPU comparison uncollected. The job profiles the exact PR base and candidate revisions, so rerun it from a new profiling PR when a prior run was cancelled by merge; do not substitute the release tag or current main for the recorded PR base.
