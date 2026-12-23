# Corrected 119-query editorial changed-phrase live BLB validation — 2026-12-23

## Outcome

**PASS — 21/21 changed-phrase searches completed successfully.**

- Method: real Playwright browser navigations to official Blue Letter Bible KJV Criteria Search pages.
- Run timestamp: 2026-12-23T09:36:54.016Z
- Attempted / completed: 21/21
- Successful / failed: 21/0
- Phrase-match metric: Normalized contiguous phrase match against extracted KJV verse body text
- Metric unavailable: 0
- Zero exact phrase matches: 0
- Multiple exact-match verse results: 0
- Every changed phrase returned exactly one KJV verse with an exact contiguous phrase match.
- All HTTP responses were 200; no navigation errors or page errors were recorded.

## Changed phrases

| Source point | Proposed phrase | Exact KJV result | Exact-match verses |
|---:|---|---|---:|
| 16 | our old man is crucified with him | Rom 6:6 | 1 |
| 70 | comforteth us in all our tribulation | 2Co 1:4 | 1 |
| 71 | all the promises of God in him | 2Co 1:20 | 1 |
| 77 | causeth us to triumph in Christ | 2Co 2:14 | 1 |
| 117 | made us sit together in heavenly places in Christ Jesus | Eph 2:6 | 1 |
| 135 | unto the edifying of itself in love | Eph 4:16 | 1 |
| 148 | he which hath begun a good work in you | Phl 1:6 | 1 |
| 149 | that your love may abound yet more | Phl 1:9 | 1 |
| 188 | your work of faith | 1Th 1:3 | 1 |
| 198 | if ye stand fast in the Lord | 1Th 3:8 | 1 |
| 207 | he who now letteth will let | 2Th 2:7 | 1 |
| 210 | direct your hearts into the love of God | 2Th 3:5 | 1 |
| 227 | follow after righteousness, godliness | 1Ti 6:11 | 1 |
| 237 | the foundation of God standeth sure | 2Ti 2:19 | 1 |
| 242 | that the aged men be sober, grave, temperate | Tit 2:2 | 1 |
| 22 | they that are after the Spirit the things of the Spirit | Rom 8:5 | 1 |
| 35 | whom he justified, them he also glorified | Rom 8:30 | 1 |
| 110 | who hath blessed us with all spiritual blessings in heavenly places in Christ | Eph 1:3 | 1 |
| 129 | may be able to comprehend with all saints | Eph 3:18 | 1 |
| 164 | shall change our vile body | Phl 3:21 | 1 |
| 248 | communication of thy faith may become effectual | Phm 1:6 | 1 |

## Important interpretation

This validates that all 21 proposed phrases are searchable as exact contiguous wording in the returned KJV verse text and that each search resolves to one verse. It does **not**, by itself, establish that each phrase is the best theological/editorial anchor for its mapped source point. That judgment remains subject to the source-context editorial review.

The Ephesians mapping is intentionally:
- Ephesians 1:3, `who hath blessed us with all spiritual blessings in heavenly places in Christ` → source point 110.
- Ephesians 1:13, `sealed with that holy Spirit of promise` → source point 111.

The latter phrase was a mapping correction, not one of the 21 changed phrases; its wording did not require a new search.

## Provenance

- Proposed inventory: `docs/research/corrected-119-query-editorial-proposed-inventory.json`
- Proposed inventory blob SHA: `11d78bd8c4e45ef4054322c3428f346b3b658315`
- Changed-phrase input: `corrected-119-query-editorial-changed-phrase-validation-input.json`
- Results JSON blob SHA: `b66ef04be91f7eef2aebdd8ae5248a01b3b212a4`
- Checkpoint blob SHA: `cae1035830ae044cbf2ef3f68d59a4882d8ade78`
- Results CSV and checkpoint are retained alongside the JSON under `artifacts/corrected-119-query-editorial-change-validation/`.

## Approval boundary

This is research validation only. It does not modify the controlling 119-query baseline, approved 250-point source, production routing/code, package, or release. It does not merge any PR or authorize production implementation.
