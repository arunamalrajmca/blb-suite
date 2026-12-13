# Feature-specific content-script activation profile

**Purpose:** measure the actual dynamic content-script paths used on one ordinary web origin before considering any bundle split or conditional-loading change.

## Scenarios

The Playwright profile runs 31 repetitions of each scenario on the same origin (`https://example.com/`) in one persistent Chromium context and one tab. Scenario order rotates each repetition. The test keeps the tab open while settings and registrations change, verifies the registration transition, then reloads the document so the measured activation uses the new script set.

1. **No content scripts:** master enabled, no per-site feature, Redirect off.
2. **Redirect-only bundle:** master enabled, no per-site feature, Redirect on. The test origin is not in the configured redirect-host set, so the selector should register only `redirect-scripttagger.js` and `redirect-bibleref-ranges.js`.
3. **Full feature bundle:** Show on BLB page-selection button enabled for the test origin, Redirect off. The production selector should register the current 22-file bundle.
4. **Reduced selection-core candidate (test-only):** use the same enabled preference, first verify that production registers the full bundle, then replace that registration for the profile reload with a 10-file candidate: `regex-patterns.js`, `kjv-corpus-word-index.js`, `books.js`, `book-aliases.js`, `reference-core.js`, `kings-bible-collector.js`, `source-bible-redirect.js`, `blb-draggable-button.js`, `blb-page-selection-button.js`, and `content.js`. This is a controlled experiment only; it does not change the production selector or manifest.

Before each measured reload, the test verifies the actual dynamic registration returned by `chrome.scripting.getRegisteredContentScripts()`. After reload, it checks isolated-world markers for the content script, selection module, and its directly required dependencies. For both full and reduced bundles, it selects a real `John 3:16` fixture reference and requires the Show on BLB button to become visible. Keeping one tab open exercises the production registration transition and avoids stale-registration races.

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
- The four paths are compared on the same origin and browser context, but they are not a per-feature heap attribution or proof that individual files can be removed safely.
- The reduced candidate verifies only the Show on BLB selection path and its directly required initialization dependencies. It does not qualify Webster, source-page collectors, Study capture, BLB navigation helpers, MultiVerse helpers, or the optional clipboard and new-tab features.
- The reduced candidate is registered only inside the test after production registration is verified. It does not change production loading, manifest declarations, registration behavior, or feature dependencies.

## Decision rule

Do not split the shared bundle or change production content-script registration from these measurements alone. Any proposed optimization must show a repeatable, meaningful reduction in end-to-end cost and pass behavior-equivalence tests for every affected feature, permission lifecycle, reinjection, and tab recovery. A passing selection-core candidate is not permission to remove the other modules from production.


## Source-page collector dependency-isolation experiment

The same profile spec also runs 31 paired activations on a GotQuestions article fixture. The production registration for this registry host contains the 22 shared feature files plus the two redirect handlers (24 isolated-world files). A test-only candidate contains 12 files:

- Shared initialization: `regex-patterns.js`, `kjv-corpus-word-index.js`, `books.js`, `book-aliases.js`, and `reference-core.js`.
- Collector dependencies: `source-page-collector-sites.js`, `kings-bible-collector.js`, and `source-page-collector.js`.
- Direct content coordinator dependencies: `source-bible-redirect.js`, `blb-draggable-button.js`, `blb-page-selection-button.js`, and `content.js`.

The test verifies the production 24-file registration before the comparison. It updates only the isolated-world registration in the test context; the separate GotQuestions MAIN-world click guard remains registered and identical in both variants. After each reload, the test checks the source-collector module and site registry, then clicks the collector button and requires the same deduplicated John 3:16 and Romans 8:1 references from both variants.

This qualifies only the GotQuestions source-page collection path. It does not qualify other registered source hosts, Webster's specialized collector, BLB-only navigation modules, Study capture, clipboard formatting, or MultiVerse helpers. The reduced list is a test-only candidate; production registration remains unchanged unless a broader feature-equivalence audit and repeatable measured benefit justify a future change.


## Webster's 1828 collector dependency-isolation experiment

The same profile spec also runs 31 paired activations on a Webster dictionary-entry fixture. The production registration contains the 22 shared feature files plus the two redirect handlers (24 isolated-world files). The test-only 12-file candidate substitutes `webster-collector.js` for `source-page-collector.js`, while retaining the shared initialization, source-site registry, required content coordinator modules, and page-button drag helper.

The test verifies the production registration before the comparison. After each reload, it checks the Webster collector module and the `collectorModule: "webster"` registry entry. It then clicks the Webster-specific button and requires the same deduplicated John 3:16 and Romans 8:1 references from both variants.

This qualifies only the Webster 1828 dictionary-entry collector path. It does not qualify other source hosts or other optional features. The reduced list is registered only in the test context; production loading remains unchanged unless broader feature-equivalence checks and repeatable, meaningful measurements justify a future change.


## The King's Bible dictionary collector dependency-isolation experiment

The profile spec also runs 31 paired activations on a The King's Bible dictionary-entry fixture. The production registration contains the 22 shared feature files plus the two redirect handlers (24 isolated-world files). The test-only 11-file candidate retains the shared initialization, source-site registry, Kings Bible collector, source redirect initializer, draggable helper, page-selection module, and content coordinator; it omits unrelated optional collector and navigation modules.

The test verifies the production registration before the comparison. After each reload, it checks the Kings Bible collector module and the `collectorModule: "kings-bible"` registry entry. It clicks the dictionary collector button and requires the same deduplicated Genesis 1:1 and Exodus 2:3 references from both variants.

This qualifies only the dictionary-entry collector path. The Concordance multi-page pagination path and other source hosts are not qualified by this experiment. The reduced list is test-only; production registration remains unchanged unless broader equivalence checks and repeatable, meaningful measurements justify a future change.


## The King's Bible dictionary collector dependency-isolation experiment

The profile spec also runs 31 paired activations on a The King's Bible dictionary-entry fixture. The production registration contains the 22 shared feature files plus the two redirect handlers (24 isolated-world files). The test-only 11-file candidate retains the shared initialization, source-site registry, Kings Bible collector, source redirect initializer, draggable helper, page-selection module, and content coordinator; it omits unrelated optional collector and navigation modules.

The test verifies the production registration before the comparison. After each reload, it checks the Kings Bible collector module and the `collectorModule: "kings-bible"` registry entry. It clicks the dictionary collector button and requires the same deduplicated Genesis 1:1 and Exodus 2:3 references from both variants.

This qualifies only the dictionary-entry collector path. The Concordance multi-page pagination path and other source hosts are not qualified by this experiment. The reduced list is test-only; production registration remains unchanged unless broader equivalence checks and repeatable, meaningful measurements justify a future change.


## DailyVerses source-page collector dependency-isolation experiment

The profile spec also runs 31 paired activations on a DailyVerses topic page. The production registration contains the 22 shared feature files plus the two redirect handlers (24 isolated-world files). The test-only 12-file candidate retains the shared initialization, source-site registry, generic source-page collector, required content coordinator modules, and page-button drag helper.

The test verifies the production registration before the comparison. After each reload, it checks the source-page collector module and the `dailyverses` registry entry. It clicks the DailyVerses collector button and requires the same three KJV references—Mark 11:24, Ephesians 3:16–17, and Hebrews 11:6—from both variants.

This qualifies only the DailyVerses topic-page path. Other source hosts remain unqualified. The reduced list is test-only; production registration remains unchanged unless broader equivalence checks and repeatable, meaningful measurements justify a future change.


## The King's Bible Concordance pagination dependency-isolation experiment

The profile spec runs 31 paired activations on a synthetic three-page Concordance entry. Each page contains structured `/Bible/<book>/<chapter>?verse=<n>` links; one reference is duplicated across pages so the collector must deduplicate while traversing the pagination routes. The fixture deliberately omits the numbered pagination block, exercising the production fallback that probes up to ten numbered Concordance routes; pages beyond the three available fixture pages return 404 and must be skipped cleanly.

The test verifies the production 24-file registration before changing only the test context's isolated-world registration to the 11-file candidate. It checks the Kings Bible collector module and registry entry, clicks the collector button, and requires the same four unique KJV references from all three pages for both variants.

This qualifies the Concordance multi-page pagination path only. The reduced list is test-only; production registration remains unchanged unless repeatable, meaningful measurements and broader behavior-equivalence coverage justify a future change.


## Specialized source-page parser dependency-isolation experiment

The profile spec adds 31 paired activation and behavior-equivalence repetitions for each source host with a dedicated URL/DOM parser branch:

- **Enduring Word:** only the “Related Commentary” and “Referenced By” chip sections qualify; unrelated sections and body links are rejected.
- **Church of Jesus Christ:** structured `id=p16-p17` chapter URLs are parsed.
- **Sarata:** chapter/verse ranges are decoded from the URL path and fragment.
- **Mercy House:** book, chapter, and verse ranges are decoded from the `b`, `c`, and `v` query parameters.
- **Sagacity:** BLB `Criteria` dotted citations provide a fallback when the visible caption is empty.

Each host compares the production 24-file bundle with a 12-file test-only generic collector candidate. The test checks two unique KJV references per host, duplicate removal, the MultiVerse handoff, and the exact isolated-world registration. Any separate MAIN-world click guard is verified unchanged.

This qualifies only these five source-page parser branches. It does not justify a production bundle split by itself; production loading remains unchanged unless repeatable, meaningful end-to-end savings and broader behavior coverage support a future optimization.


## BLB Study capture active/idle profiling

The BLB manifest content-script declaration injects the same production 22-file bundle on both active and inactive BLB pages. Runtime registration cannot isolate the Study capture file on this host without changing the manifest, so this experiment does not pretend to compare a reduced bundle.

Instead, it performs 31 paired same-origin activations on a KJV verse page, alternating between:

- An active Study topic, which captures the page's KJV reference.
- An inactive `Uncategorized` topic, which performs the active-state checks but must not capture anything.

The behavior checks additionally verify search-term capture, Strong's G26 capture, rejection of the MultiVerse bootstrap search term, and no capture while the topic is inactive. V8 CPU is renderer-side content-script work; background service-worker CPU is not included. Renderer heap remains page/document-level.

This measures the incremental work of the active Study capture path. It does not propose a production bundle change or justify conditional script registration by itself.
