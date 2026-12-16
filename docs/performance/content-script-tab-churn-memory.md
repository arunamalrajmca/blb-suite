# Content-script tab-churn retained-memory profile

**Purpose:** measure whether repeated opening and closing of ordinary content-script tabs leaves memory retained by the extension/browser process after document teardown and garbage collection.

## Measurement design

The existing retained-memory A/B profile is extended without changing shipped extension code:

- Seven interleaved fresh-context repetitions for the baseline extension, candidate extension, and browser-only control.
- Each extension variant uses the real per-site content-script registration and activation path on `example.com`; the control opens the same pages without the extension.
- The initial 1/5/10-tab measurements remain unchanged.
- After the ten-tab stage, nine tabs close and one active anchor tab remains.
- Five churn cycles each open five new content-script tabs, verify the isolated-world bundle marker, close all five tabs, and verify that only the anchor remains.
- After each cycle, Chromium garbage collection runs on the anchor renderer and the extension service-worker heap is collected before recording memory.
- Each cycle records service-worker used heap (extension variants), whole-Chromium process-tree RSS/PSS, and process count.

## Interpretation

The candidate-minus-control PSS values estimate the extension-associated process-tree footprint after each churn cycle. They are not direct extension-only heap measurements: Chromium process sharing, allocator retention, renderer reuse, and browser caches can affect the result. The service-worker heap is a direct V8 metric for the worker; renderer heap remains page-plus-isolated-world.

A rising trend across cycles is a signal for further isolation, not proof of a leak. A stable plateau after GC does not justify a production change. No production optimization should be proposed unless the effect is repeatable, materially large, and attributable to extension-owned objects rather than Chromium process retention.

## Scope

Test, workflow reporting, and documentation only. No extension runtime, manifest, permissions, storage, listeners, timers, or release files are changed. No manual browser smoke test is required for this profiling-only change.
