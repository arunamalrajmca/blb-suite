# Archived residual-phrase research artifacts

These files were moved out of `tests/fixtures/` because they are research inputs and experimental helpers, not active automated test fixtures.

- `holy-spirit-250-point-selection.txt` preserves the full 250-point source selection used during the residual-phrase investigation.
- `experimental-residual-phrase-quality-helpers.js` preserves the experimental, test-only candidate and context-quality stages. It is not imported by the active browser test suite.
- `context-residual-quality-labels.json` preserves the associated experimental phrase labels.

The files are retained byte-for-byte for traceability. They are not invoked by CI from this archive location.

## What remains in routine regression coverage

- `tests/browser/source-review-correction-validation.spec.js` and its inventory fixture remain active. They validate the curated source-context corrections, KJV wording, and expected selection-routing behavior.
- `tests/browser/substack-selection-parser.spec.js` remains active. It tests discrete parser edge cases, including selected references drawn from source points 224 and 250; it does not replay the complete 250-point source.

No extension production code, packaged assets, CI workflows, or test ownership rules are changed by this archival move.
