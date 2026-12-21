# Supplementary BLB Criteria Search — results review

**Workflow:** [References & Double-click — PR, run 50802213860](https://github.com/arunamalrajmca/blb-suite/actions/runs/50802213860)  
**Artifact:** `blb-suite-holy-spirit-supplementary-criteria-diagnostics` (artifact ID `17439535654`)  
**Commit tested:** `3478c60b6231cae707e00e29ac2a33c4243685bf`  
**Purpose:** Diagnostic query coverage only. This report does not approve the source statements doctrinally.

## Run outcome

- Playwright: **62 expected, 0 unexpected, 0 skipped, 0 flaky**.
- Search navigation: **62/62** completed; no navigation errors.
- Search result pages: **62/62** contain captured BLB Primary KJV result text.
- Explicit no-result messages: **0**.
- The test's structured passage-link extractor returned zero links in all 62 cases. Therefore the JSON status for each case is `AJAX_CAPTURED_NO_PASSAGE_LINKS`. This is an extractor limitation, not evidence that the searches returned no verses: the captured `pageText` visibly contains the result references and KJV verse text.
- The table below records the reference(s) visible in the Primary result section of each captured page. Where a query returned multiple verses, all visible references are listed.

## Individual results

| Case | Point | Intended reference | Reference(s) visible in BLB Primary results | Search coverage |
|---|---:|---|---|---|
| supp-01 | 10 | Galatians 2:20 | Gal 2:20 | Intended reference returned |
| supp-02 | 14 | Romans 6:4 | Rom 6:4 | Intended reference returned |
| supp-03 | 14 | Colossians 2:12 | Col 2:12 | Intended reference returned |
| supp-04 | 16 | Galatians 2:20 | Gal 2:20 | Intended reference returned |
| supp-05 | 25 | Romans 8:6 | Rom 8:6 | Intended reference returned |
| supp-06 | 25 | 2 Corinthians 3:6 | 2Co 3:6 | Intended reference returned |
| supp-07 | 25 | Galatians 6:8 | Gal 6:8 | Intended reference returned |
| supp-08 | 43 | Romans 13:2 | Rom 13:2 | Intended reference returned |
| supp-09 | 43 | Romans 13:3-4 | Rom 13:4 | Intended verse 4 returned; this query does not cover verse 3 |
| supp-10 | 43 | Romans 13:5-6 | Rom 13:5 | Intended verse 5 returned; this query does not cover verse 6 |
| supp-11 | 43 | Romans 13:7 | Rom 13:7 | Intended reference returned |
| supp-12 | 43 | Titus 3:1 | Tit 3:1 | Intended reference returned |
| supp-13 | 51 | 1 Thessalonians 1:10 | 1Th 1:10 | Intended reference returned |
| supp-14 | 51 | 1 Thessalonians 3:7 | 1Th 3:7 | Intended reference returned |
| supp-15 | 51 | 2 Thessalonians 2:17 | Eph 6:22; Col 4:8; 2Th 2:17; Gen 18:5 | Intended reference returned among 4 results; broad query |
| supp-16 | 51 | 2 Thessalonians 3:5 | 2Th 3:5 | Intended reference returned |
| supp-17 | 68 | Ephesians 6:18 | Eph 6:18 | Intended reference returned |
| supp-18 | 110 | Ephesians 1:13 | Eph 1:13 | Intended reference returned |
| supp-19 | 120 | Ephesians 2:22 | Eph 2:22 | Intended reference returned |
| supp-20 | 128 | Colossians 2:7 | Col 2:7 | Intended reference returned |
| supp-21 | 135 | Ephesians 4:3 | Eph 4:3 | Intended reference returned |
| supp-22 | 136 | Ephesians 4:23-24 | Eph 4:23 | Intended verse 23 returned; verse 24 needs separate coverage or the next query |
| supp-23 | 136 | Colossians 3:8 | Col 3:8 | Intended reference returned |
| supp-24 | 136 | Colossians 3:10 | Eph 4:24; Col 3:10 | Intended reference returned among 2 results |
| supp-25 | 143 | Philippians 4:13 | Phl 4:13 | Intended reference returned |
| supp-26 | 156 | 1 Thessalonians 5:13 | 1Th 5:13 | Intended reference returned |
| supp-27 | 173 | Job 26:13 | Job 26:13 | Intended reference returned |
| supp-28 | 173 | Genesis 1:2 | Gen 1:2 | Intended reference returned |
| supp-29 | 173 | Luke 1:35 | Luk 1:35 | Intended reference returned |
| supp-30 | 175 | 1 Thessalonians 3:13 | 1Th 3:13 | Intended reference returned |
| supp-31 | 185 | 1 Thessalonians 1:8 | 1Th 1:8 | Intended reference returned |
| supp-32 | 187 | Ephesians 4:15 | Eph 4:15 | Intended reference returned |
| supp-33 | 187 | Titus 3:2 | Tit 3:2; Mar 9:39 | Intended reference returned among 2 results |
| supp-34 | 190 | 1 Thessalonians 1:5 | 1Th 1:5 | Intended reference returned |
| supp-35 | 239 | 2 Timothy 4:2-5 | Act 16:6; 2Ti 4:2; Rom 10:8 | Intended verse 2 returned among 3 results; query does not cover verses 3-5 |
| supp-36 | 250 | Jeremiah 23:29 | Jer 23:29 | Intended reference returned |
| supp-37 | 250 | 2 Corinthians 3:18 | 2Co 3:18 | Intended reference returned |
| supp-38 | 250 | James 1:25 | Jas 1:25 | Intended reference returned |
| supp-39 | 250 | Ephesians 5:26 | Eph 5:26 | Intended reference returned |
| supp-40 | 250 | Psalm 119:11 | Psa 119:11 | Intended reference returned |
| supp-41 | 250 | John 15:3 | Jhn 15:3 | Intended reference returned |
| supp-42 | 250 | Luke 8:11 | Luk 8:11 | Intended reference returned |
| supp-43 | 250 | 1 Peter 1:23 | 1Pe 1:23 | Intended reference returned |
| supp-44 | 250 | Psalm 19:1-6 | Psa 19:4 | Intended verse 4 returned; this does not establish the proposed “sun for seed sown” connection |
| supp-45 | 250 | Isaiah 55:10-11 | Isa 55:11 | Intended verse 11 returned |
| supp-46 | 250 | Job 23:12 | Job 23:12 | Intended reference returned |
| supp-47 | 250 | 1 Corinthians 3:2 | 1Co 3:2 | Intended reference returned |
| supp-48 | 250 | Hebrews 5:12-13 | Heb 5:12 | Intended verse 12 returned; verse 13 needs separate coverage if separately asserted |
| supp-49 | 250 | Deuteronomy 8:3 | Deu 8:3 | Intended reference returned |
| supp-50 | 250 | Isaiah 55:1-2 | Isa 55:2 | Intended verse 2 returned |
| supp-51 | 250 | Hebrews 5:14 | Heb 5:14 | Intended reference returned |
| supp-52 | 250 | Psalm 19:10 (honey) | Psa 19:10 | Intended reference returned |
| supp-53 | 250 | Psalm 19:10 (gold) | Psa 19:10 | Intended reference returned |
| supp-54 | 250 | Psalm 119:72 | Psa 119:72 | Intended reference returned |
| supp-55 | 250 | Psalm 119:105 | Psa 119:105 | Intended reference returned |
| supp-56 | 250 | Proverbs 6:23 | Pro 6:23 | Intended reference returned |
| supp-57 | 250 | 2 Corinthians 4:6 | 2Co 4:6 | Intended reference returned |
| supp-58 | 250 | 2 Peter 1:19 | 2Pe 1:19 | Intended reference returned |
| supp-59 | 250 | Ephesians 6:17 | Eph 6:17 | Intended reference returned |
| supp-60 | 250 | Revelation 19:15 | Rev 19:15 | Intended reference returned |
| supp-61 | 250 | Jeremiah 20:9 | Jer 20:9 | Intended reference returned |
| supp-62 | 250 | Psalm 39:3 | Psa 39:3 | Intended reference returned |

## Follow-up items

1. **Fix the result-link extractor separately.** It currently misses passage links even though the captured page text contains the verse reference and text. Do not relabel the raw run as link-capture success.
2. **Point 43:** Add a separate query for Romans 13:3 and Romans 13:6 if the source statement relies on those verses; the current queries found verses 2, 4, 5, and 7, plus Titus 3:1.
3. **Point 51:** The phrase `comfort your hearts` returns four verses, including the intended 2 Thessalonians 2:17. Refine the query if single-reference targeting is required.
4. **Point 136:** Ephesians 4:23 and Colossians 3:10 are now independently retrieved; the latter query also returns Ephesians 4:24.
5. **Point 239:** `preach the word` retrieves 2 Timothy 4:2 but also Acts 16:6 and Romans 10:8. This is search relevance, not a failure; review the intended verse in context.
6. **Point 250:** The search finds each candidate image's cited verse, but several citations refer to a range and only one verse was retrieved by the phrase. The image-to-doctrine links still require the source/context review, especially Psalm 19 and Jeremiah 23:29.

## Acceptance boundary

- Supplementary search coverage: **62/62 intended search targets visible in captured Primary result text** (for range entries, at least one specifically targeted verse was returned), with the caveats above for incomplete range coverage and broad multi-result queries.
- Structured passage-link extraction: **0/62**, known instrumentation limitation.
- Original 24-case evidence: unchanged.
- Doctrinal acceptance: **0/24**. These supplementary searches do not resolve the source-correction issues in the KJV context review.
- Production changes found: **No**. PR #1494 remains draft and unmerged.
