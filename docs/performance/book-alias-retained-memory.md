# Book-alias startup and retained-memory A/B profile

**Scope:** measurement-only evaluation of a scoped, pre-indexed alias lookup during fresh service-worker startup. No extension runtime, manifest, permissions, storage behavior, listeners, or release-version changes.

## Comparison

The profile compares two otherwise identical extension copies over 31 interleaved fresh-worker pairs:

- **Current:** each book scans the full explicit alias table during alias initialization.
- **Scoped pre-indexed map:** build one target-to-alias Map, pass it to each book's alias builder, and keep the Map inside an immediately invoked function so it is eligible for collection after initialization.

Both variants must produce identical alias signatures for all 66 Bible books and all 118 aliases.

## Measurements

After startup markers are complete, the profile forces service-worker garbage collection through Chrome DevTools Protocol and records:

- Alias-initialization duration.
- Full startup-to-script-end duration.
- Service-worker used and total heap.
- Service-worker embedder heap and backing storage.

Raw JSONL samples are uploaded. The workflow reports medians and paired deltas.

## Interpretation and decision rule

- Compare paired deltas and medians across all 31 repetitions.
- The scoped map is deliberately not kept in a top-level binding; the retained-heap result therefore tests the intended production implementation rather than an accidentally persistent temporary index.
- A startup win does not justify retaining a new data structure if post-GC worker heap materially increases.
- Heap values are direct service-worker measurements after explicit garbage collection. They do not include whole-Chromium process-tree PSS, which includes browser and shared-process overhead.
- Do not make a production change unless startup improvement is repeatable, retained memory is negligible, exact alias output remains identical, and the existing alias/reference regression suites pass.
