# Controlling 114 DIRECT recommendations — production implementation proposal

**Date:** 2026-12-23  
**Status:** implementation proposal and test-only review diff; focused CI passed 114/114 routing cases; not merged and not released.  
**Baseline:** `main` at `c096ae07c484e6755684dba05997b6df1bf7680e`.  
**Controlling inventory:** 114 entries; Markdown blob `293752a05c5fe7def7fd4ec9049beba3d95ec471`.  
**Routing decisions:** `controlling-114-query-routing-decisions-2026-12-23.json`, blob `a67ed00ec9d7f811c8e12675de842fd9d66e641b`.  
**Approved source:** 250-point source blob `6d6a184a12eb9d148f38a697e207a120ad06448f`.

## 1. Executive conclusion

The requested single-verse direct-routing capability is already present in production `main`. It was introduced by merged PR [#1475 — Open single-verse KJV selection results directly](https://github.com/arunamalrajmca/blb-suite/pull/1475), merged on 2026-12-20.

The controlling research inventory now contains 114 DIRECT recommendations. The appropriate implementation step is **not** to add 114 hardcoded phrase rules. It is to prove that the existing generic corpus-driven selection route handles all 114 validated phrases and opens each expected unique verse.

This branch therefore proposes a test-only diff against the current production implementation. It does not change runtime code. If the regression exposes a genuine routing defect, a narrowly scoped production fix can be proposed from that evidence.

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

## 5. Proposed diff

One file is changed:

- `tests/browser/kjv-corpus-lazy-loading.spec.js`
  - Adds all 114 owner-approved DIRECT phrase cases.
  - Runs each phrase through the actual `openSelectedPdfBibleRefs` selection-routing entry point.
  - Captures the real destination helper call while stubbing tab creation.
  - Requires exactly one direct verse destination per phrase.
  - Requires the destination to match the live-validated exact-match reference.
  - Requires the expected active/new-tab behavior.
  - Fails if a DIRECT phrase is routed to MultiVerse or produces an error.

No production file, manifest, host permission, sensitive-site rule, site opt-in, or injection behavior is changed.

## 6. Existing and added test coverage

Existing coverage in the same spec already checks:

- Unique KJV word and phrase direct routing.
- Ambiguous phrase fallback.
- Same-verse OR terms versus different-verse OR terms.
- Missing terms and tab behavior.
- A paragraph containing separate KJV quotations remains a Criteria query when the union is ambiguous.
- Mixed-reference residual handling.

The new test adds complete 114/114 inventory coverage through the selection-routing entry point. It is intentionally separate from the generic arbitrary-webpage regression suite: the 114 entries validate phrase-to-verse routing, while the generic suite validates site-independent selection extraction and entry-point behavior.

## 7. Validation plan and acceptance criteria

### Completed focused CI

- References & Double-click workflow: [run 51316281613](https://github.com/arunamalrajmca/blb-suite/actions/runs/51316281613) — success.
- Focused behavior job: 33/33 tests completed; 27 passed, 0 failed, 6 skipped.
- The new 114-case regression passed: **114/114 expected direct verse destinations**, with zero errors and zero MultiVerse calls.
- Existing unique/ambiguous/OR and mixed-reference tests in the selected spec passed.
- HARD-GATE: [run 51316281426](https://github.com/arunamalrajmca/blb-suite/actions/runs/51316281426) — success.
- CI Checkpoint Contract Validation: [run 51316281427](https://github.com/arunamalrajmca/blb-suite/actions/runs/51316281427) — success.
- Repository-wide AST audit scope classifier ran; full repository-wide AST audit stages were correctly skipped for this test-only change.

A passing browser test proves the local production classifier and routing path behave as expected for these 114 inputs. It does not rerun BLB's live search engine; live BLB result evidence is separately preserved in the controlling validation artifacts.

## 8. Manual smoke tests still required before any production release

- Select a representative exact phrase from a non-BLB webpage with Show on BLB enabled; verify direct opening of the expected verse.
- Select an ambiguous KJV phrase; verify Criteria Search remains the destination.
- Select a phrase absent from the KJV corpus; verify no arbitrary verse is opened.
- Select two explicit references; verify the existing MultiVerse behavior.
- Select explicit references with unrelated residual prose; verify reference routing and residual Criteria behavior remain intact.
- Confirm disabled-site, missing-permission, and sensitive-site safeguards are unchanged.

## 9. Decision

**Recommendation:** retain the existing generic production implementation and add the 114-case regression. Do not add a 114-item runtime whitelist or special-case table. Only introduce production changes if the complete regression or a separate generic test demonstrates a concrete defect.

This proposal and its test diff are reviewable research work. They do not authorize merging, changing the production branch, or making a release.
