# Archived residual-phrase research artifacts

These files were moved out of `tests/fixtures/` to distinguish the original research inputs and experimental helper from the ordinary fixture inventory.

- `holy-spirit-250-point-selection.txt` preserves the full 250-point source selection used during the residual-phrase investigation.
- `experimental-residual-phrase-quality-helpers.js` preserves the experimental, test-only candidate and context-quality stages.
- `context-residual-quality-labels.json` preserves the associated experimental phrase labels.

The files are retained byte-for-byte. The dedicated browser spec `tests/browser/multiverse-disjoint-chapter-post.spec.js` still imports/reads these archived paths so its optional diagnostics remain reproducible. Its routine-CI invocation excludes the fixed-source 250-point and related live-BLB diagnostic cases; the explicit workflow-dispatch option can run the full audit on demand.

The separate `tests/browser/source-review-correction-validation.spec.js` and its `tests/fixtures/source-review-correction-validation.js` inventory remain active regression coverage for curated source-context corrections, KJV wording, and expected selection-routing behavior.

No extension production code, packaged assets, or workflow policy is changed by this archival move. The browser spec's fixture paths are updated so the moved research files remain accessible.
