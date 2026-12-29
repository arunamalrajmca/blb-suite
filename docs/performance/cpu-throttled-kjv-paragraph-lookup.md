# CPU-throttled KJV paragraph lookup profile

**Scope:** test-only diagnostic measurement of first and repeated KJV paragraph classification in a fresh Manifest V3 service worker. No production runtime, manifest, permissions, KJV data, cache policy, or release-version changes.

## Scenario

The browser test runs the same representative paragraph selection in a newly created extension service worker at unconstrained CPU, a 25% single-core cgroup quota (approximately 4× constrained), and a 12.5% single-core cgroup quota (approximately 8× constrained). Each rate uses 15 independent fresh-worker samples by default. Every worker starts with both the KJV verse corpus and word-to-verse index unloaded.

The workflow runs the test separately at each CPU limit. For the 4× and 8× cases, Linux systemd places the Playwright test process and its Chromium child processes in a CPU-limited cgroup. The first lookup runs after the browser worker starts, then is immediately repeated in the same worker. It records total classification elapsed time and the existing legacy qualification and generic-clause discovery phase timings. It verifies that both lookups return the same valid classification and exact Criteria query, and that the first lookup starts with cold KJV assets.

The raw JSON artifact contains every sample, per-rate medians and p90 values, and the first-to-repeated median ratio. The focused workflow uploads this artifact for review.

## Run

```sh
BLB_CPU_THROTTLING_RATE=1 BLB_CPU_THROTTLED_KJV_SAMPLES=15 npx playwright test tests/browser/cpu-throttled-kjv-paragraph-lookup.spec.js --workers=1 --reporter=line

# Constrained runs (Linux with systemd; the same command is used by CI)
sudo systemd-run --scope -p CPUQuota=25% -- env PATH="$PATH" BLB_CPU_THROTTLING_RATE=4 BLB_CPU_THROTTLED_KJV_SAMPLES=15 npx playwright test tests/browser/cpu-throttled-kjv-paragraph-lookup.spec.js --workers=1 --reporter=line
sudo systemd-run --scope -p CPUQuota=12.5% -- env PATH="$PATH" BLB_CPU_THROTTLING_RATE=8 BLB_CPU_THROTTLED_KJV_SAMPLES=15 npx playwright test tests/browser/cpu-throttled-kjv-paragraph-lookup.spec.js --workers=1 --reporter=line
```

The dedicated profiling PR workflow runs the same test on GitHub-hosted Chromium. Increase the sample count only when the observed variance makes the medians difficult to interpret.

## Interpretation and limits

- The 4× and 8× conditions use Linux cgroup CPUQuota limits on the browser/test process tree: 25% and 12.5% of one CPU respectively. This constrains the actual extension service worker rather than relying on Chromium's page-only CPU emulation.
- A 4× or 8× throttle is **not** a faithful simulation of a specific older PC or tablet. It does not reproduce that device's CPU architecture, memory bandwidth, storage latency, thermal behavior, power state, or memory pressure.
- The 1× result is the same runner/browser environment without a cgroup CPU cap; it is not a general desktop baseline. The quota ratios are approximate, since scheduling, process overhead, and asynchronous I/O do not scale linearly.
- Each sample uses a fresh worker and cold KJV assets. The repeated lookup is warm within that same worker. Do not compare it with a separate warm worker.
- Compare medians, p90 values, and per-sample distributions across rates. Do not infer an exact 4×/8× multiplier from wall-clock results; scheduling and asynchronous I/O do not scale linearly with CPU throttling.
- The test validates output equivalence, not user-perceived end-to-end page latency.
- Do not propose production changes unless the measurements show a repeatable, materially useful first-use bottleneck. Any optimization requires a separate PR and behavior/lifecycle qualification.

This benchmark is diagnostic evidence only.