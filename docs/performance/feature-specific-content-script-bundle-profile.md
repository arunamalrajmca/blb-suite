# Feature-specific content-script activation profile

**Purpose:** measure the actual dynamic content-script paths used on one ordinary web origin before considering any bundle split or conditional-loading change.

## Scenarios

The Playwright profile runs 31 repetitions of each scenario on the same origin (`https://example.com/`) in one persistent Chromium context and one tab. Scenario order rotates each repetition. The test keeps the tab open while settings and registrations change, verifies the registration transition, then reloads the document so the measured activation uses the new script set.

1. **No content scripts:** master enabled, no per-site feature, Redirect off.
2. **Redirect-only bundle:** master enabled, no per-site feature, Redirect on. The test origin is not in the configured redirect-host set, so the selector should register only `redirect-scripttagger.js` and `redirect-bibleref-ranges.js`.
3. **Full feature bundle:** Show on BLB page-selection button enabled for the test origin, Redirect off. The selector should register the current 22-file bundle.

Before each measured reload, the test verifies the actual dynamic registration returned by `chrome.scripting.getRegisteredContentScripts()`. After reload, it checks isolated-world markers to verify that the expected scripts really activated. Keeping one tab open exercises the production redirect-enable path and lets opt-out unregister complete before the next document starts.

## Measurements

Each activation records:

- V8 sampled extension CPU during navigation and a fixed 250 ms post-navigation window. The isolated-world readiness probe runs after profiling stops.
- Renderer `Runtime.getHeapUsage()` used and total heap, measured after an explicit V8 garbage collection.
- Navigation-to-measurement elapsed time.
- Exact registered script-file inventory.

Raw per-activation JSONL and a median summary are uploaded as a workflow artifact.

## Interpretation limits

- V8 CPU sampling is statistical and approximate. A zero-sample activation is retained. The two small redirect handlers can fall below the sampler's detection window, so their sample coverage is reported rather than used as a pass/fail threshold; the full feature bundle has a broad-coverage threshold.
- Renderer heap is process/document-level and includes page and isolated-world overhead. It is measured after forced garbage collection to reduce transient garbage, but it is **not** a direct measurement of memory owned exclusively by the extension.
- The isolated-world readiness probe runs after the CPU profile stops, so its measurement overhead is excluded from sampled CPU.
- The three paths are compared on the same origin and browser context, but they are not a per-feature heap attribution or proof that individual files can be removed safely.
- This profile measures activation costs only. It does not change production loading, manifest declarations, registration behavior, or feature dependencies.

## Decision rule

Do not split the shared bundle or change production content-script registration from these measurements alone. Any proposed optimization must show a repeatable, meaningful reduction in end-to-end cost and pass behavior-equivalence tests for the affected features, permission lifecycle, reinjection, and tab recovery.
