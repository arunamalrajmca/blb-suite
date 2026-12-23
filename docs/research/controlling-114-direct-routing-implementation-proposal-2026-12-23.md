# Controlling 114 DIRECT recommendations — production implementation proposal

**Date:** 2026-12-23  
**Status:** test-only validation merged in PR #1502 on 2026-12-23; all post-merge GitHub workflows passed; no production runtime changes and no release created.  
**Baseline:** `main` at PR #1505 merge commit `ef9039a718a4f35e42a7cfb2d466af7e91df56ea` (includes PR #1502 at `b7ffb9ccd184facb66bcc7a881875a9aab6c8662`).  
**Branch ancestry:** proposal branch refreshed directly from the current `main` baseline before this documentation-only update.  
**Controlling inventory:** 114 entries; Markdown blob `293752a05c5fe7def7fd4ec9049beba3d95ec471`.  
**Routing decisions:** `controlling-114-query-routing-decisions-2026-12-23.json`, blob `a67ed00ec9d7f811c8e12675de842fd9d66e641b`.  
**Approved source:** 250-point source blob `6d6a184a12eb9d148f38a697e207a120ad06448f`.

## 1. Executive conclusion

The requested single-verse direct-routing capability is already present in production `main`. It was introduced by merged PR [#1475 — Open single-verse KJV selection results directly](https://github.com/arunamalrajmca/blb-suite/pull/1475), merged on 2026-12-20.

The controlling research inventory now contains 114 DIRECT recommendations. The appropriate implementation step is **not** to add 114 hardcoded phrase rules. It is to prove that the existing generic corpus-driven selection route handles all 114 validated phrases and opens each expected unique verse.

PR #1502 completed this validation as a test-and-research-only change. It did not change runtime code. The regression passed, so this work produced no evidence requiring a production routing fix.

## 2. What production already does

The relevant implementation is in `extension/background.js`:

- `findSingleKjvCriteriaQueryMatch(value)` loads the KJV verse corpus and checks whether a Criteria query has a single unique verse destination. For quoted OR queries, each matching term must resolve uniquely and all matching terms must identify the same verse.
- `openKjvCriteriaQueryDestination(query, tabBehavior)` opens the canonical BLB verse URL when that unique match exists; otherwise it retains Criteria Search.
- `openSelectedPdfBibleRefs(selectionText, tabBehavior, ...)` routes KJV passage, KJV word, and other KJV text-search decisions through the shared destination helper.
- Explicit references and MultiVerse handling remain separate and authoritative; the 114 phrase list does not replace the reference parser.

PR #1475 also added focused tests for unique words/phrases, ambiguous terms, OR terms, and actual selection routing. The new regression extends that coverage from representative examples to the complete controlling 114-entry set.

## 3. Required behavior

| Input classification | Expected destination |
|---|---|
| KJV selection/query resolves to exactly one unique verse | Open that verse directly |
| Query is ambiguous across verses | Criteria Search |
| No KJV verse match | Criteria Search / existing fallback |
| OR terms all resolve to the same single verse | Open that verse directly |
| OR terms resolve to different verses, or any term is ambiguous | Criteria Search |
| Explicit multiple Bible references | Preserve existing MultiVerse/reference routing |
| Selection contains explicit references plus residual prose | Preserve existing mixed-reference reconciliation behavior |

The direct route must be corpus-driven. No source-point ID, inventory row, or phrase-specific branch belongs in production code.

## 4. Evidence and data handling

The 114-entry routing decision JSON records 114 DIRECT recommendations and zero REVISE, CRITERIA, MULTIVERSE, or EXCLUDE recommendations. Each phrase has one exact contiguous KJV phrase match and one unique BLB verse link in the live validation evidence.

The regression uses the exact-match result reference as its expected route. This distinction matters for source point 14: the inventory metadata lists all related source references (`Rom 8:11; Rom 6:4; Col 2:12`), while the exact live phrase result is Romans 8:11. The test must expect Romans 8:11, not redirect the phrase to every related metadata reference.

The test dataset is embedded in `tests/browser/kjv-corpus-lazy-loading.spec.js` so it remains a test-only edit under the existing focused CI routing. Each row retains its inventory index, source point, exact phrase, exact-match reference, and expected verse URL. The dataset is validation input only; runtime does not import it.

## 5. Completed validation diff — merged in PR #1502

PR #1502 combined the 114-case DIRECT routing validation with the generic selection-extraction browser regressions. It changed eight test, CI-support, and research-documentation files:

- `tests/browser/kjv-corpus-lazy-loading.spec.js` — adds all 114 owner-approved DIRECT phrase cases and checks the actual selection-routing entry point against each live-validated exact-match verse.
- `tests/browser/generic-selection-extraction.spec.js` — adds generic selection extraction coverage independent of the Holy Spirit inventory.
- `docs/research/controlling-114-direct-routing-implementation-proposal-2026-12-23.md` — records the rationale and validation boundary.
- `scripts/ci-routing-registry.mjs`, `scripts/reference-e2e-matrix.json`, and `scripts/test-ci-routing-selector.js` — register and validate CI ownership for the generic-selection suite.
- `tests/selector/browser-selector-decisions.test.mjs` — adds selector/fixture contract coverage.
- `tests/browser/fixtures.js` — adds `https://www.bibleref.com/*` only to worker-scoped Playwright test fixture permissions for the existing BibleRef regression.

No production runtime file, extension manifest, production host permission, sensitive-site rule, site opt-in behavior, or injection behavior changed. The BibleRef permission change is test-fixture-only.

## 6. Existing and added test coverage

Existing coverage in the same spec already checks:

- Unique KJV word and phrase direct routing.
- Ambiguous phrase fallback.
- Same-verse OR terms versus different-verse OR terms.
- Missing terms and tab behavior.
- A paragraph containing separate KJV quotations remains a Criteria query when the union is ambiguous.
- Mixed-reference residual handling.

The new test adds complete 114/114 inventory coverage through the selection-routing entry point. It is intentionally separate from the generic arbitrary-webpage regression suite: the 114 entries validate phrase-to-verse routing, while the generic suite validates site-independent selection extraction and entry-point behavior.

## 7. Validation results

### Pre-merge PR #1502 validation

PR #1502's final pre-merge head was `3ce310348daab56f7fa98581e853648f330da799`. Applicable GitHub Actions passed:

- References & Double-click — PR: success.
- HARD-GATE — PR: success.
- CI Checkpoint Contract Validation: success.
- Native Browser Regressions (X11/Chromium): success.
- Full Browser Concurrency Equivalence: success.
- Generic selection extraction browser suite: passed.
- Generic verse-context gate: passed.
- BibleRef command-and-redirect batch: passed after the test-fixture host permission correction.
- Selected References batches: passed.

### Post-merge validation

PR #1502 was squash-merged as commit `b7ffb9ccd184facb66bcc7a881875a9aab6c8662`. The post-merge Native Browser Regressions, HARD-GATE, and References & Double-click workflows completed successfully.

One existing BibleRef redirect-race test initially timed out after the first seven tests passed. The failed job was rerun in isolation and passed; the final workflow completed with 44/44 jobs and zero failures.

### Post-merge selection-routing edge cases — PR #1505

PR #1505 was merged as `ef9039a718a4f35e42a7cfb2d466af7e91df56ea`. It adds test-only coverage for ampersand-separated same-book references (`Romans 3:10, 3:28 & 5:8`) and confirms standalone `and` remains on Criteria Search while unrelated prose and nonsense do not produce arbitrary verse matches. Both post-merge GitHub Actions workflows completed successfully: References & Double-click (run `51362027168`) and HARD-GATE (run `51362027070`). The PR changed only `tests/browser/kjv-corpus-lazy-loading.spec.js`; no production code or release files changed.

No local Playwright Chromium run was requested because GitHub Actions executed the applicable browser suites. This follows the rule to use local Chromium only when GitHub automation cannot cover a required test.

A passing browser test proves the local production classifier and routing path behave as expected for these 114 inputs. It does not rerun BLB's live search engine; live BLB result evidence remains separately preserved in the controlling validation artifacts.

## 8. Manual smoke tests still required before any production release

- Select a representative exact phrase from a non-BLB webpage with Show on BLB enabled; verify direct opening of the expected verse.
- Select an ambiguous KJV phrase; verify Criteria Search remains the destination.
- Select a phrase absent from the KJV corpus; verify no arbitrary verse is opened.
- Select two explicit references; verify the existing MultiVerse behavior.
- Select explicit references with unrelated residual prose; verify reference routing and residual Criteria behavior remain intact.
- Confirm disabled-site, missing-permission, and sensitive-site safeguards are unchanged.

## 9. Controlling inventory/source reconciliation — PR #1504

The follow-up reconciliation was documented in draft PR [#1504](https://github.com/arunamalrajmca/blb-suite/pull/1504), based on the approved 250-point source, controlling 114-entry inventory, and KJV corpus.

Results:

- 250/250 numbered source points present.
- 114/114 inventory rows map to valid source-point IDs (110 distinct points).
- All 114 reference fields are supported by their mapped source points; point 207's Second Thessalonians 2:7 citation is explicitly stated in prose.
- All 114 phrases occur contiguously in the KJV corpus at one or more references listed for the row.
- All 114 phrase/reference mappings were reviewed against the mapped source-point context; no contextual mismatch or inventory correction was identified.
- Contextual qualifications remain material and are not to be erased by a direct-navigation result. Examples include the related-reference convention at point 14, the interpretive caution at point 207, the “spirit of fear” ambiguity at point 230, and the Titus 3:5 wording at point 246.

The two reports in #1504 are documentation-only and do not change the approved source, inventory, production behavior, permissions, or release state. Its applicable GitHub checks completed successfully: HARD-GATE, latest-main ancestry, Full Browser Concurrency Equivalence, and References & Double-click. Performance and focused regressions were skipped as not applicable to this documentation-only change.

This reconciliation strengthens the research provenance and phrase/context alignment evidence. It does not change the implementation conclusion: keep the generic corpus-driven runtime and do not introduce phrase-specific production rules.

## 10. Decision

**Result:** retain the existing generic production implementation. The 114-case regression and generic selection suite are now merged as test coverage; do not add a 114-item runtime whitelist or special-case table. The validation exposed no production routing defect requiring a fix.

The 114 DIRECT recommendations are research/test inputs, not production runtime rules. Manual smoke tests listed above remain the practical release checks. No release was created by PR #1502, and this proposal does not authorize a future release.
