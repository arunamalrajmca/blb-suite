# Content-script startup CPU baseline

This test-only change exists to run the dedicated content-script startup CPU attribution job against the current main revision.

The workflow profiles 31 fresh extension activations from the exact PR base and 31 from the candidate, then compares sampled source-line CPU attribution. No extension source, runtime behavior, permissions, storage, or production assets are changed.

The baseline and candidate intentionally contain identical extension code. This establishes a fresh, matched attribution profile; it is not an optimization A/B claim. Any follow-up production optimization must be a separate PR, supported by the profile evidence and its own before/after measurement.

## Follow-up after sensitive-URL classification cache

Run the same matched 31-versus-31 startup profile after PR #1226. The purpose is to identify which startup costs remain after repeated classification of the same document URL was cached. Do not treat the prior pre-cache profile as proof of the next optimization opportunity, and do not change Bible-book alias code as part of this investigation.
