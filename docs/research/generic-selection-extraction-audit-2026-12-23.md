# Generic Selection Extraction Audit

**Date:** 2026-12-23  
**Scope:** Research-only audit of the current production selection pipeline and its test coverage.  
**Baseline:** `main` at `55bcc438f9a33dfed5270742f30862051fdb9d56` (extension version `5.2.51.115`).  
**Status:** Research proposal only. No production code, source inventory, release, or PR merge changed.

## Executive finding

The production selection classifier is already substantially generic: it normalizes arbitrary selected text, parses Bible references using the shared book/reference data, and searches the KJV corpus and its indexes. The inspected classifier does **not** consult the revised 250-point Holy Spirit source or the 114-query research inventory. Those research artifacts must remain validation data, not runtime extraction rules.

However, “generic algorithm” and “available on every page” are different things. The feature is not injected into every webpage automatically. A page must be enabled through the per-site feature setting and optional host permission; sensitive sites remain excluded. That is a deliberate privacy/permission boundary and should not be weakened as part of this work.

The audit also found test coverage concentrated around Bible-reference parsing on Facebook/Substack-like markup and specific regression examples. A dedicated, site-neutral extraction/routing suite is still needed to prove the complete behavior on arbitrary selected prose.

## 1. What is generic today

### Shared text normalization

`extension/selection-text-helpers.js` provides common selected-text normalization, Unicode cleanup, marker stripping, and single-word normalization. It does not contain the 250-point inventory.

### Shared Bible-reference parser

`extractBibleRefsFromSelectedTextUncached()` in `extension/background.js` builds its patterns from the shared `BOOKS` data and book aliases. It is text-driven rather than keyed to a particular website or the Holy Spirit source. The parser handles book/chapter/verse references, ranges, and multi-reference selections.

### KJV corpus matching

`classifySelectionForBlb()`, `findKjvVerseRangeForSelection()`, and `extractKjvPassageSearchQuery()` use the KJV verse corpus and supporting word/phrase indexes. They look for actual KJV wording in the selection. The 250-point source is not used as the runtime vocabulary or as a whitelist of statements.

### Shared selection routing

The external-page path runs through `openSharedSelectionAction()` and `openSelectedPdfBibleRefs()`. It can route explicit references, one unique KJV verse, multiple references, KJV words/phrases, and mixed reference-plus-prose selections. For mixed selections, it removes reference labels and wording belonging to cited verses before deriving residual Criteria terms.

The floating Show on BLB control, context-menu entry, and Alt+B command converge on shared selection handling, while Double-Click retains its own positional/contextual entry behavior.

## 2. Important scope distinction: any page vs. every page automatically

The runtime does not indiscriminately inject the full selection bundle into every HTTP(S) page.

- Per-site Show on BLB / Double-Click settings control eligibility.
- Optional HTTP(S) host permissions are required for the relevant site.
- Sensitive destinations are rejected before content-script injection.
- PDF viewers use a separate browser-managed selection path because their internal document text is protected.

Therefore the correct product requirement is:

> The extraction and routing algorithm must be site-agnostic and work with selected text from any supported webpage where the user has enabled the feature and granted the required permission.

It is **not** a requirement to silently enable or inject selection handling on every site. Do not change the existing opt-in, host-permission, or sensitive-site safeguards to make the algorithm generic.

## 3. Gaps and risks identified

### G1 — No dedicated site-neutral end-to-end extraction suite

Existing tests include Facebook and Substack reference-parser fixtures, plus focused selection-routing regressions. These are valuable, but they do not establish that the complete extraction pipeline behaves consistently across arbitrary article, sermon, blog, forum, documentation, and plain HTML selections.

**Required follow-up:** add neutral fixtures on unrelated test origins, enabling the fixture host explicitly in test storage and granting its host permission. Test the same selected content through the shared Show on BLB/Alt+B route.

### G2 — BLB-origin selection has a separate plain-text path

`openBlbPageSelection()` sends plain selected text directly to BLB Criteria Search when it does not detect an explicit reference/book. It does not run the same complete KJV phrase extraction path used for external pages.

This is a real routing distinction. It may be intentional because the source page is already BLB, but it should be explicitly characterized and tested rather than assumed to behave identically to arbitrary external pages.

**Recommendation:** preserve the existing BLB-origin behavior unless a separate product decision authorizes unifying it. Do not accidentally change it while improving generic external-page extraction.

### G3 — Mixed-reference residual handling needs broader generic tests

The multi-reference path opens references first, removes the corresponding cited verse wording, removes quoted material, and then tests the remaining prose for a unique KJV verse or Criteria terms. Existing Grace Life coverage is an important regression, but the generic combinations need broader fixtures.

**Required follow-up:** test references interleaved with ordinary commentary, multiple quoted KJV clauses, partial cited-verse quotations, punctuation/parentheses, repeated wording, and unmatched residual prose. Assert that no citation labels, empty parentheses, or connector-only fragments leak into Criteria terms.

### G4 — Avoid confusing a curated test set with the extraction algorithm

The 250-point source and the approved 114-query inventory are curated research artifacts. They can provide known-positive examples and editorial validation, but they cannot define the complete set of extractable clauses. A selection from an unrelated webpage may contain valid KJV wording not represented in those artifacts.

**Required follow-up:** keep the generic extractor corpus-driven. Add the 250 points as one regression dataset, alongside unrelated positive and negative fixtures. Do not add 250 point-specific production branches, phrase rules, or special-case routing.

### G5 — Entry-point and site-permission behavior must remain separate from text analysis

A correct classifier cannot compensate for a page where the feature is disabled, host access is missing, or the page is sensitive. Tests must distinguish “not eligible to run” from “eligible but no Scripture clause found.”

## 4. Proposed generic regression matrix

| Test family | Fixture examples | Expected assertion |
|---|---|---|
| Plain KJV clause | One exact KJV phrase embedded in unrelated prose | Extract the clause without requiring a 250-point match |
| Multiple KJV clauses | Two non-adjacent KJV phrases separated by commentary | Preserve both clauses as independent Criteria terms, unless one unique verse result is established |
| One unique verse | A selection whose exact KJV match identifies one verse | Open that verse directly |
| Ambiguous phrase | Common phrase matching multiple verses | Do not force a direct verse; retain Criteria routing |
| Explicit references | One reference and several references in different formats | One reference opens directly; multiple references use the established MultiVerse/range rules |
| Mixed references + prose | Several citations plus additional KJV wording | Open citations and independently route clean residual wording |
| Cited wording removal | Full or partial wording from the cited verses | Do not search cited wording again as residual text |
| Quotation boundaries | Quoted KJV wording plus unquoted explanatory prose | Apply quote-removal policy consistently; preserve eligible unquoted residual |
| Ordinary non-KJV prose | Article text with no explicit reference and no KJV clause | No false Scripture identification; follow the established safe fallback |
| Unicode/markup | NBSP, bidi marks, full-width characters, line breaks, lists, nested blocks | Normalize without joining unrelated tokens or losing references |
| Selection boundaries | Partial sentence, selection spanning multiple DOM blocks, headings/table/list | Analyze only the selected range and preserve meaningful boundaries |
| Site independence | Same fixture text served from unrelated hostnames | Identical extraction result after the feature is explicitly enabled |
| Permission/privacy | Disabled site, missing grant, sensitive site | No unauthorized injection or action |

For each test, record the raw selection, normalized selection, explicit references, removed cited wording, extracted KJV clauses, residual text, classifier result, destination decision, and opened destination(s). This makes failures diagnosable without relying only on tab counts.

## 5. Recommended implementation sequence

1. **Characterize before refactoring.** Add the site-neutral fixtures and assertions around the existing production functions. Do not create a new extraction module merely to make the work look generic.
2. **Test the pure extraction stages.** Cover normalization, reference extraction, cited-verse removal, quote handling, exact KJV clause matching, and residual Criteria construction independently.
3. **Test the full route.** Exercise Show on BLB and Alt+B on enabled unrelated origins; verify direct verse, Criteria, MultiVerse, and no-match outcomes.
4. **Test entry-point parity.** Ensure right-click and floating Show on BLB use the same selection text and routing decision where intended. Keep Double-Click positional context tests separate.
5. **Test privacy boundaries.** Confirm disabled sites, missing permissions, and sensitive sites remain blocked. Do not expand default injection.
6. **Use the 250-point source as a test corpus.** Verify its statements against the generic engine, but do not use the 250 points to special-case production behavior.
7. **Validate with real BLB Criteria Search only after local classification tests pass.** Live validation proves destination behavior, not generic extraction correctness.

## 6. Files inspected

- `extension/selection-text-helpers.js`
- `extension/background.js` — `extractBibleRefsFromSelectedTextUncached`, `classifySelectionForBlb`, `findKjvVerseRangeForSelection`, `extractKjvPassageSearchQuery`, `removeKjvVerseTextFromSelection`, `openSelectedPdfBibleRefs`, `openSharedSelectionAction`, `openCurrentSelectionInBlb`, and site injection/eligibility helpers
- `extension/blb-page-selection-button.js`
- `extension/manifest.json`
- `tests/browser/facebook-selection-parser.spec.js`
- `tests/browser/substack-selection-parser.spec.js`
- `tests/browser/criteria-search-navigation.spec.js`
- `regression-suite/tests/selection-tests.mjs`
- `docs/REFACTORING_EXTRACTION_POLICY.md`

## 7. Current conclusion

The core extraction design is already corpus-driven and substantially site-independent. The main missing proof is a dedicated generic end-to-end regression suite, plus explicit characterization of the BLB-origin plain-text route. The 250-point work should strengthen validation, not narrow or dictate the generic feature.

**No production code was changed. No source or inventory was changed. No pull request was opened or merged. No release was created.**


## 8. 250-point source-to-inventory mapping check

A mechanical comparison was performed against the approved 250-point source snapshot and the current controlling 114-entry inventory.

| Measure | Result |
|---|---:|
| Numbered source points | 250 (IDs 1–250, continuous) |
| Controlling phrase queries | 114 |
| Distinct source points represented in the inventory | 110 |
| Source points with no current inventory mapping | 140 |
| Routing decisions | 114 |
| Routing recommendation counts | 114 DIRECT; 0 REVISE; 0 CRITERIA; 0 MULTIVERSE; 0 EXCLUDE |
| Inventory-to-routing row mismatches | 0 |
| Four owner-approved replacement phrases present | 4/4 |

The four replacement phrases checked were:

- Point 49: `follow after the things which make for peace`
- Point 131: `do exceeding abundantly above all that we ask or think`
- Point 157: `among whom ye shine as lights in the world`
- Point 211: `charity out of a pure heart`

The 140 unmapped source-point IDs are:

`1, 2, 4, 5, 6, 7, 9, 10, 11, 12, 13, 17, 19, 23, 24, 25, 26, 27, 33, 34, 36, 37, 38, 40, 41, 42, 43, 45, 46, 47, 48, 50, 51, 53, 54, 55, 56, 57, 59, 60, 61, 64, 65, 67, 72, 74, 75, 76, 78, 79, 80, 81, 83, 85, 86, 87, 88, 89, 91, 93, 94, 95, 96, 97, 98, 99, 100, 103, 105, 106, 107, 108, 109, 113, 114, 115, 118, 119, 122, 123, 126, 127, 132, 134, 137, 138, 140, 142, 143, 146, 147, 152, 154, 155, 159, 162, 163, 166, 173, 176, 177, 178, 180, 181, 182, 183, 191, 192, 193, 194, 195, 196, 199, 200, 201, 202, 205, 206, 212, 213, 214, 215, 216, 217, 218, 219, 220, 222, 223, 224, 225, 226, 234, 235, 236, 240, 241, 245, 249, 250`

**Interpretation:** This is a source-point-to-curated-query mapping result, not a test of whether the generic runtime extractor can process all 250 source statements. The 114-entry inventory was intentionally curated and is not a complete index of every point. Several unmapped source points explicitly describe removals or consolidations (for example points 11, 43, 45, 50, 65, 67, 76, 81, 93–94, 113, 123, 126, 143, 162, 197, 206, 219, 249, and 250). Other unmapped points have no current phrase row; their absence must not be interpreted automatically as either an extraction defect or a confirmed editorial exclusion.

**What remains unproven:** No execution of the production classifier against all 250 full source statements was performed in this audit. The GitHub source review and mapping comparison establish the architecture and inventory relationship, but not end-to-end runtime behavior for every point. That requires focused local extension/browser tests using the actual extension bundle and corpus.

The correct next test is to feed representative source-point statements through the generic classifier without point IDs or whitelist assistance, then compare the extracted clauses and destinations against the approved phrase evidence. Include unmapped points as negative/qualification cases so the engine is not rewarded for manufacturing matches. This dataset must remain test-only; it must not become a runtime ruleset.
