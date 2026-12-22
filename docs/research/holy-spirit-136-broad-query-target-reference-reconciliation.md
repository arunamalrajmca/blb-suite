# Broad-query target-reference reconciliation — 14 high-volume candidates

**Scope:** The 14 candidate searches with either at least 20 returned KJV verses or a separately unresolved source mapping, using the original unquoted BLB query and its complete returned-reference set. The purpose is to test whether the search returned the source-specific passage—not to approve the statement doctrinally.

**Evidence basis:** The original candidate search artifact (run 50821373565), the complete seven-search pagination artifact (run 50981385120), the candidate-to-source mapping register, and the exhaustive immediate-context documents indexed in `holy-spirit-136-blb-results-review-index.md`.

## Candidate-specific target check

| Candidate | Original unquoted query | BLB verses | Source-specific target passage(s) | Target returned? | Finding |
|---:|---|---:|---|---|---|
| 4 | `love of god` | 43 | Romans 5:5 | Yes | Direct target is present; the other hits express different aspects of God's love. |
| 6 | `eternal life` | 30 | Unmapped; legacy fragment is truncated after “8:” and does not preserve the complete source statement or citation | Unresolved | Do not map to revised P14 or P228 by phrase overlap. |
| 13 | `sons of god` | 72 | Romans 8:14 | Yes | Intended sonship passage is present; Genesis 6 / Job and other sonship contexts are distinct. |
| 16 | `children of god` | 136 | Romans 8:16 | Yes | Intended Spirit-witness passage is present; many other results concern different groups or settings. |
| 19 | `by jesus christ` | 57 | Romans 8:28 (legacy revised-P34 association) | No | The broad phrase does not retrieve the mapped passage and does not validate the Father–Christ–Spirit calling formula. |
| 24 | `lord jesus christ` | 105 | Romans 13:14 | Yes | Intended instruction is present, but the generic title phrase returns many unrelated occurrences. |
| 39 | `day by day` | 116 | 2 Corinthians 4:16 | Yes | Intended renewal statement is present; most results use the temporal phrase in unrelated settings. |
| 43 | `fear of god` | 68 | 2 Corinthians 7:1 | Yes | Intended exhortation is present; other fear-of-God contexts are not interchangeable. |
| 56 | `all the saints` | 29 | Ephesians 2:19–22 | No | Ephesians 2:19 says “fellowcitizens with the saints,” not “all the saints”; Ephesians 2:21–22 are separate temple / habitation clauses. Ephesians 3:18 is a different “with all saints” context. |
| 62 | `will of god` | 300 | Ephesians 3:16–17 | No | The broad query does not return the intended Ephesians 3 passage; its result set cannot validate the claim that Christ dwells in hearts by faith through the Spirit. |
| 70 | `the old man` | 40 | Ephesians 4:22; Colossians 3:9 | Yes | Both intended old-man passages are present; other “old man” hits are ordinary age/person references. |
| 114 | `father and christ` | 37 | 2 Thessalonians 2:16 | Yes | Intended everlasting-consolation passage is present; greetings and other Father/Christ pairings are different contexts. |
| 130 | `good works` | 23 | Titus 2:7 | Yes | Intended “pattern of good works” passage is present; other good-works references are related but not the same instruction. |
| 132 | `grace of god` | 43 | Titus 2:11–12 | Yes | Intended grace-that-brings-salvation-and-teaches passage is present; other grace references express different claims. |

## Count summary

- High-volume / unresolved candidates checked: **14**.
- Mapped candidates whose source-specific target is present in the original broad result set: **10**.
- Mapped candidates whose source-specific target is absent: **3** (candidates 19, 56, 62).
- Unmapped candidate: **1** (candidate 6).
- Exhaustive immediate-context windows across these 14 candidates: **1,099 returned-reference entries**.

## Interpretation and next action

A target reference appearing in a broad result set proves only that the search retrieved that passage. It does not make every other returned passage relevant or prove that the source statement's full agency, causal, or doctrinal wording is stated in that verse. Conversely, a target reference absent from a broad query means the query is not a reliable selector for that source passage; it does not by itself decide whether the source statement should be retained.

The three mapped misses need source-specific KJV wording rather than the generic phrases “by Jesus Christ,” “all the saints,” and “will of God.” Candidate 6 remains a separate source-recovery task. Quoted exact-phrase searches should be run as a distinct diagnostic set and never overwrite these preserved original unquoted results.

**Decision boundary:** No doctrinal approvals, final-126 membership decisions, or production changes are made by this report.


## Quoted exact-phrase comparison for the seven paginated searches

The prior quoted-query diagnostics are a separate evidence set. Compared with the original unquoted queries, quotation reduced BLB's reported KJV verse totals as follows:

| Candidate | Original unquoted verses | Quoted exact-phrase verses | Reduction |
|---:|---:|---:|---:|
| 13 — “sons of God” | 72 | 11 | 84.7% |
| 16 — “children of God” | 136 | 9 | 93.4% |
| 19 — “by Jesus Christ” | 57 | 11 | 80.7% |
| 24 — “Lord Jesus Christ” | 105 | 81 | 22.9% |
| 39 — “day by day” | 116 | 11 | 90.5% |
| 43 — “fear of God” | 68 | 8 | 88.2% |
| 62 — “will of God” | 300 | 23 | 92.3% |

The six non-candidate-24 quoted captures were preserved in run [50979439329](https://github.com/arunamalrajmca/blb-suite/actions/runs/50979439329), artifact [17514531899](https://github.com/arunamalrajmca/blb-suite/actions/runs/50979439329/artifacts/17514531899). Candidate 24's quoted 81-reference capture is separately documented in the PR pagination evidence.

**Finding:** quotation substantially reduces broad multiword AND-search noise in six of these seven cases, but it does not guarantee a source-specific result. For example, quoted “sons of God” still returns Genesis 6 and Job 1–2 as well as Romans 8:14; quoted “by Jesus Christ” still does not retrieve the mapped Romans 8:28 passage; and quoted “will of God” still does not retrieve Ephesians 3:16–17. Preserve quoted and unquoted evidence separately, and prefer a distinctive KJV clause tied to the intended citation over either generic form.


## Complete quoted-query comparison across the 14 high-volume candidates

The earlier seven quoted diagnostics cover the original multi-page searches. A further seven quoted single-page captures have now passed in focused run [50992698843](https://github.com/arunamalrajmca/blb-suite/actions/runs/50992698843), artifact [17520285173](https://github.com/arunamalrajmca/blb-suite/actions/runs/50992698843/artifacts/17520285173). Their complete captured reference lists are in `holy-spirit-136-quoted-single-page-results.csv`.

| Candidate | Unquoted verses | Quoted verses | Reduction | Source target in quoted results? |
|---:|---:|---:|---:|---|
| 4 — love of God | 43 | 13 | 69.8% | Yes — Rom. 5:5 |
| 6 — eternal life | 30 | 26 | 13.3% | Unresolved — source mapping remains open |
| 13 — sons of God | 72 | 11 | 84.7% | Yes — Rom. 8:14 |
| 16 — children of God | 136 | 9 | 93.4% | Yes — Rom. 8:16 |
| 19 — by Jesus Christ | 57 | 11 | 80.7% | No — Rom. 8:28 absent |
| 24 — Lord Jesus Christ | 105 | 81 | 22.9% | Yes — Rom. 13:14 |
| 39 — day by day | 116 | 11 | 90.5% | Yes — 2 Cor. 4:16 |
| 43 — fear of God | 68 | 8 | 88.2% | Yes — 2 Cor. 7:1 |
| 56 — all the saints | 29 | 9 | 69.0% | No — Eph. 2:19 absent |
| 62 — will of God | 300 | 23 | 92.3% | No — Eph. 3:16–17 absent |
| 70 — the old man | 40 | 7 | 82.5% | Yes — Eph. 4:22; Col. 3:9 |
| 114 — father and Christ | 37 | 1 | 97.3% | No — 2 Thess. 2:16 absent; only 2 Tim. 1:2 returned |
| 130 — good works | 23 | 16 | 30.4% | Yes — Titus 2:7 |
| 132 — grace of God | 43 | 23 | 46.5% | Yes — Titus 2:11 |

**Quoted-search result:** 9 mapped targets appear, 4 mapped targets are absent (candidates 19, 56, 62, 114), and candidate 6 remains unmapped. The candidate-24 quoted result is supported by its separate two-page capture, where Romans 13:14 is on page 1.

Quotation is a useful retrieval precision aid, not a correctness guarantee. In particular, candidate 114's quoted contiguous phrase suppresses the intended 2 Thessalonians 2:16 result because the verse's wording does not contain the exact contiguous sequence “Father and Christ.” A distinctive KJV clause or direct citation search is preferable when the source wording is a paraphrase or joins separate clauses.


## Source-specific quoted-clause follow-up — six targets recovered

The four target misses in the generic quoted-query comparison have now been checked with six separate exact KJV clause searches. Live BLB run [50994998830](https://github.com/arunamalrajmca/blb-suite/actions/runs/50994998830), artifact [17521210001](https://github.com/arunamalrajmca/blb-suite/actions/runs/50994998830/artifacts/17521210001), returned the intended source passage for every query:

| Candidate | Exact quoted KJV clause | Target | BLB verses / captured unique refs | Target |
|---:|---|---|---:|---|
| 19 | `"work together for good"` | Romans 8:28 | 1 / 1 | Found |
| 19 | `"called according to his purpose"` | Romans 8:28 | 1 / 1 | Found |
| 56 | `"fellowcitizens with the saints"` | Ephesians 2:19 | 1 / 1 | Found |
| 62 | `"strengthened with might by his Spirit"` | Ephesians 3:16 | 1 / 1 | Found |
| 62 | `"Christ may dwell in your hearts by faith"` | Ephesians 3:17 | 1 / 1 | Found |
| 114 | `"everlasting consolation"` | 2 Thessalonians 2:16 | 1 / 1 | Found |

All six were single-page captures with one occurrence, one verse, one unique reference, zero duplicates, and no count mismatch. This updates the retrieval conclusion: the generic quoted candidate phrases remain inadequate selectors for the four source passages, but the distinctive source-specific KJV clauses successfully retrieve all four targets (with two separate clauses each for candidates 19 and 62). Preserve the generic and source-specific query sets as separate evidence; do not retroactively relabel the generic searches as successful.

This resolves retrieval only. It does not establish that the complete candidate statements are accurate or approve final-126 membership. Candidate 6 remains unmapped.
