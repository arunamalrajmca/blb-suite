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

## Measured result and production follow-up

The 31-pair profile recorded:

| Measurement | Current per-book scan | Scoped pre-indexed map | Paired median delta |
|---|---:|---:|---:|
| Alias initialization | 6.70 ms | 0.20 ms | -6.50 ms |
| Full worker startup | 85.90 ms | 78.50 ms | -11.50 ms |
| Worker used heap after GC | 1.226 MiB | 1.207 MiB | -0.018 MiB |
| Worker embedder heap after GC | 0.031 MiB | 0.031 MiB | 0.000 MiB |

Alias initialization improved in 31/31 pairs; full startup improved in 23/31 pairs. Exact alias output equivalence passed for all 66 books and 118 aliases.

This evidence supports using the scoped pre-indexed map in production. The implementation keeps the map inside an immediately invoked function so it is not intentionally retained after alias construction. The production follow-up is separately reviewed and re-runs this profile against the exact legacy implementation synthesized from the PR candidate.
