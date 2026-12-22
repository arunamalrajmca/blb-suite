module.exports = {
  "schemaVersion": 1,
  "title": "250-point source-context correction validation inventory",
  "controllingSource": {
    "path": "docs/research/revised-holy-spirit-250-point-source.md",
    "commit": "403e4845c1ac7f762ed4b37185874c02bedfdaa8"
  },
  "reviewReports": [
    "diagnostics/live-blb-criteria-comparison-results/unchanged-130-source-context-review-tranche-1.md",
    "diagnostics/live-blb-criteria-comparison-results/unchanged-source-context-review-tranche-2.md",
    "diagnostics/live-blb-criteria-comparison-results/unchanged-source-context-review-tranche-3.md",
    "diagnostics/live-blb-criteria-comparison-results/proposed-source-editorial-corrections-and-query-addendum.md"
  ],
  "reviewedUnchangedPoints": [
    1,
    2,
    4,
    5,
    6,
    7,
    8,
    9,
    11,
    12,
    13,
    17,
    19,
    20,
    23,
    24,
    26,
    27,
    28,
    30,
    33,
    34,
    36,
    37,
    38,
    40,
    41,
    42,
    45,
    46,
    47,
    48,
    50,
    53,
    54,
    55,
    56,
    57,
    58,
    59,
    60,
    61,
    64,
    65,
    66,
    67,
    74,
    75,
    76,
    78,
    79,
    80,
    81,
    83,
    85,
    86,
    87,
    88,
    89,
    91,
    97,
    98,
    99,
    100,
    101,
    103,
    104,
    105,
    106,
    107,
    108,
    109,
    111,
    118,
    119,
    122,
    123,
    126,
    132,
    134,
    137,
    138,
    139,
    140,
    142,
    144,
    146,
    147,
    152,
    154,
    155,
    159,
    161,
    163,
    166,
    167,
    176,
    177,
    178,
    180,
    181,
    182,
    192,
    193,
    194,
    195,
    196,
    199,
    200,
    201,
    202,
    205,
    206,
    212,
    213,
    214,
    215,
    216,
    217,
    218,
    219,
    220,
    222,
    223,
    224,
    225,
    226,
    234,
    235,
    236,
    240,
    241,
    245,
    249
  ],
  "cases": [
    {
      "point": 10,
      "status": "manually-verified",
      "action": "search",
      "anchors": [
        {
          "phrase": "baptized into Jesus Christ",
          "refs": [
            "Romans 6:3"
          ],
          "evidence": "user-manual-BLB-verification",
          "expectedPath": "/kjv/rom/6/3/"
        }
      ]
    },
    {
      "point": 11,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "baptized into Jesus Christ",
          "refs": [
            "Romans 6:3"
          ],
          "evidence": "same-KJV-anchor-as-point-10",
          "expectedPath": "/kjv/rom/6/3/"
        }
      ]
    },
    {
      "point": 12,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "buried with him by baptism into death",
          "refs": [
            "Romans 6:4"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Rom 6:4"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 13,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "risen with him through the faith of the operation of God",
          "refs": [
            "Colossians 2:12"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Col 2:12"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        },
        {
          "phrase": "raised us up together",
          "refs": [
            "Ephesians 2:6"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Eph 2:6"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 25,
      "status": "historical-manual-evidence-no-and-hold",
      "action": "hold",
      "anchors": [],
      "reason": "The prior manual BLB check found Romans 8:6 for this phrase, but the phrase contains 'and'. Preserve that evidence separately; do not use it as a current searchable anchor under the no-and query rule.",
      "historicalManualEvidence": {
        "phrase": "spiritually minded is life and peace",
        "refs": [
          "Romans 8:6"
        ],
        "evidence": "user-manual-BLB-verification",
        "searchableUnderCurrentRule": false
      }
    },
    {
      "point": 33,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "maketh intercession for us",
          "refs": [
            "Romans 8:26"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "ambiguous-multiple-results",
            "returnedReferences": [
              "Rom 8:26",
              "Rom 8:34"
            ],
            "exactPhraseVerseCount": 2,
            "totalResultCount": 2,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 34,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "all things work together for good",
          "refs": [
            "Romans 8:28"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Rom 8:28"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 36,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "my conscience also bearing me witness in the Holy Ghost",
          "refs": [
            "Romans 9:1"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Rom 9:1"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 51,
      "status": "manually-verified",
      "action": "search",
      "anchors": [
        {
          "phrase": "comfort of the scriptures",
          "refs": [
            "Romans 15:4"
          ],
          "evidence": "user-manual-BLB-verification",
          "expectedPath": "/kjv/rom/15/4/"
        }
      ]
    },
    {
      "point": 64,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "one God the Father of whom are all things",
          "refs": [
            "1 Corinthians 8:6"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "1Co 8:6"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        },
        {
          "phrase": "one Lord Jesus Christ by whom are all things",
          "refs": [
            "1 Corinthians 8:6"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "1Co 8:6"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 89,
      "status": "proposed-removal",
      "action": "no-search",
      "anchors": [],
      "reason": "Cited verse does not support the claim; no replacement is proposed."
    },
    {
      "point": 98,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "he therefore that ministereth to you the Spirit",
          "refs": [
            "Galatians 3:5"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated; retains the word 'therefore' in the exact KJV wording",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Gal 3:5"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 103,
      "status": "proposed-contextual-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "born after the Spirit",
          "refs": [
            "Galatians 4:29"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Gal 4:29"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 118,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "we are his workmanship",
          "refs": [
            "Ephesians 2:10"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Eph 2:10"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 123,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "prophets by the Spirit",
          "refs": [
            "Ephesians 3:5"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated; excludes conjunction and",
          "liveBlb": {
            "status": "ambiguous-multiple-results",
            "returnedReferences": [
              "Eph 3:5",
              "Neh 9:30",
              "Zec 7:12"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 3,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 126,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "by his Spirit in the inner man",
          "refs": [
            "Ephesians 3:16"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Eph 3:16"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 147,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "helmet of salvation",
          "refs": [
            "Ephesians 6:17"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "ambiguous-multiple-results",
            "returnedReferences": [
              "Isa 59:17",
              "Eph 6:17",
              "1Th 5:8"
            ],
            "exactPhraseVerseCount": 2,
            "totalResultCount": 3,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        },
        {
          "phrase": "sword of the Spirit which is the word of God",
          "refs": [
            "Ephesians 6:17"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Eph 6:17"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 152,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "fruits of righteousness which are by Jesus Christ",
          "refs": [
            "Philippians 1:11"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Phl 1:11"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 163,
      "status": "proposed-rewrite",
      "action": "search",
      "anchors": [
        {
          "phrase": "our conversation is in heaven",
          "refs": [
            "Philippians 3:20"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Phl 3:20"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 173,
      "status": "mapping-approved-new-anchor-live-validated",
      "action": "search-existing-only",
      "anchors": [
        {
          "phrase": "by him all things consist",
          "refs": [
            "Colossians 1:17"
          ],
          "evidence": "existing-query-mapping"
        },
        {
          "phrase": "by him were all things created",
          "refs": [
            "Colossians 1:16"
          ],
          "evidence": "actual-live-BLB-Criteria-search-returned-Colossians-1:16-as-the-only-result",
          "liveBlb": {
            "status": "unique-single-result",
            "returnedReferences": [
              "Col 1:16"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ],
      "pendingAnchors": []
    },
    {
      "point": 174,
      "status": "proposed-duplicate-removal",
      "action": "no-search",
      "anchors": [],
      "reason": "Duplicate of point 173 unless owner supplies a distinct replacement."
    },
    {
      "point": 193,
      "status": "owner-confirmation-required",
      "action": "hold",
      "anchors": [],
      "reason": "1 Thessalonians 1:16 is invalid; 1:6 is plausible but must not be silently substituted."
    },
    {
      "point": 196,
      "status": "proposed-merge-with-197",
      "action": "search",
      "anchors": [
        {
          "phrase": "comfort your hearts",
          "refs": [
            "2 Thessalonians 2:17"
          ],
          "evidence": "KJV-corpus-anchor-not-live-BLB-validated",
          "liveBlb": {
            "status": "ambiguous-multiple-results",
            "returnedReferences": [
              "Eph 6:22",
              "Col 4:8",
              "2Th 2:17",
              "Gen 18:5"
            ],
            "exactPhraseVerseCount": 3,
            "totalResultCount": 4,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          }
        }
      ]
    },
    {
      "point": 249,
      "status": "owner-confirmation-required",
      "action": "hold",
      "anchors": [],
      "reason": "Phil. 18 is invalid; Philemon 1:18 is only a likely intended reference and does not support the Spirit-attribution claim."
    }
  ],
  "additionalReviewPoints": [
    17,
    19,
    23,
    24,
    37,
    38,
    41,
    42,
    45,
    46,
    47,
    48,
    54,
    55,
    56,
    57,
    58,
    59,
    65,
    66,
    67,
    75,
    76,
    79,
    80,
    81,
    83,
    85,
    86,
    87,
    88,
    91,
    97,
    99,
    100,
    101,
    104,
    105,
    106,
    107,
    108,
    109,
    111,
    119,
    122,
    132,
    134,
    137,
    138,
    139,
    140,
    142,
    144,
    146,
    154,
    155,
    159,
    161,
    166,
    167,
    176,
    177,
    178,
    180,
    181,
    182,
    192,
    194,
    195,
    199,
    200,
    201,
    202,
    205,
    206,
    212,
    213,
    214,
    215,
    216,
    217,
    218,
    219,
    220,
    222,
    223,
    224,
    225,
    226,
    234,
    235,
    236,
    240,
    241,
    245
  ],
  "notes": {
    "frozenQueryInventory": "120-query baseline unchanged",
    "liveBlbStatus": "Manual BLB evidence exists for points 10, 25, and 51; point 25's earlier phrase contains 'and' and is retained as historical evidence only under the current no-and query rule.",
    "automationBoundary": "Corpus phrase existence and inventory integrity are deterministic. Contextual/doctrinal approval and actual live BLB search outcomes require separate review/validation."
  },
  "liveValidationSummary": {
    "date": "2026-12-22",
    "searches": 19,
    "successful": 19,
    "failed": 0,
    "uniqueSingleResultSearches": 15,
    "ambiguousMultipleResultSearches": 4,
    "uniqueDirectOpeningCandidates": 15,
    "ambiguousPoints": [
      33,
      123,
      147,
      196
    ],
    "note": "A unique single-result BLB search is eligible for direct opening. Ambiguous searches remain Criteria searches even when the exact phrase occurs in one returned verse. Point 173's Colossians 1:16 candidate is now live-validated and no longer pending."
  }
};
