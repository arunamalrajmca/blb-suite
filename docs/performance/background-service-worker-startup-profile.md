# Background service-worker startup profile

**Scope:** measurement-only profiling of fresh Manifest V3 service-worker startup. No extension runtime, manifest, permissions, storage behavior, listener behavior, or release-version changes.

## Questions

1. How much of fresh-worker startup is spent loading the individual startup scripts?
2. How much additional synchronous top-level execution occurs after imports?
3. Which synchronous initializers and Chrome event-listener registrations account for measurable startup time?
4. Does the pre-indexed book-alias initialization produce a repeatable startup improvement while preserving exact alias output?

## Measurement plan

The dedicated background-startup profiling workflow runs four focused profiles against the exact pull-request candidate:

- **Import batching:** 31 paired fresh-worker repetitions compare the existing individual importScripts sequence with a test-only batched import path. Report total import duration, startup-to-first-evaluation, paired deltas, and per-script import medians.
- **Top-level execution:** 31 fresh-worker repetitions separately report startup imports, post-import synchronous top-level execution, and combined startup-to-script-end.
- **Initializer/listener attribution:** 31 fresh-worker repetitions instrument the startup import loop, selected synchronous initializer calls, and Chrome event-listener registrations. Report per-import, per-initializer, and per-event registration medians.
- **Book-alias A/B:** 31 paired fresh-worker repetitions compare current alias initialization with the existing test-only pre-indexed candidate. Verify exact output equivalence and report both alias-initialization and full-startup paired deltas.

Raw JSONL artifacts are retained for independent review. These are fresh-worker startup measurements; they do not represent steady-state event-dispatch latency or long-lived worker memory.

## Dedicated current-main baseline capture

The profiles are enabled by a pull request whose title begins with `[Performance] Background startup profiling`. A normal test-only PR does not run these jobs merely because it contains profiling tests. This dedicated capture uses the exact current-main commit as its PR base and keeps the candidate's shipped extension code unchanged, so the results describe the present baseline rather than claiming an optimization.

Review all four uploaded profile artifacts before proposing any production change. In particular, compare the import-batching A/B and book-alias A/B as paired measurements; the attribution-only profiles identify costs but do not establish that changing those costs is safe or worthwhile.

## Interpretation and decision rule

- Compare paired deltas and medians, not isolated fastest samples.
- Listener registration timing is synchronous registration cost, not the cost of handling future events.
- Do not sum nested or overlapping timing measurements as though they were independent.
- A statistically visible difference is not automatically meaningful to users. Consider absolute milliseconds, repeatability, and the actual frequency of worker restarts.
- Do not retain a production optimization unless it demonstrates a repeatable, materially useful improvement and passes behavior-equivalence and lifecycle tests.
- No production source change is included in this profiling change.