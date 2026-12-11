# Content-script startup CPU baseline

This test-only change exists to run the dedicated content-script startup CPU attribution job against the current main revision.

The workflow profiles 31 fresh extension activations from the exact PR base and 31 from the candidate, then compares sampled source-line CPU attribution. No extension source, runtime behavior, permissions, storage, or production assets are changed.

The baseline and candidate intentionally contain identical extension code. This establishes a fresh, matched attribution profile; it is not an optimization A/B claim. Any follow-up production optimization must be a separate PR, supported by the profile evidence and its own before/after measurement.
