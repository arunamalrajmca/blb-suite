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
          },
          "sourceContext": {
            "assessment": "not-explicit-Spirit-agency",
            "reason": "Romans 6:4 describes believers being buried with Christ by baptism into death; it does not identify the Holy Spirit as the agent. Exact searchable wording does not validate the source's Spirit-agent claim.",
            "recommendedDisposition": "rewrite-as-believer-identification-or-remove-from-Spirit-list"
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
          },
          "sourceContext": {
            "assessment": "not-explicit-Spirit-agency",
            "reason": "Colossians 2:12 attributes the operation to God; Ephesians 2:6 says God raised and seated believers with Christ. These verses do not identify the Holy Spirit as the agent.",
            "recommendedDisposition": "rewrite-as-God's-work-or-remove-from-Spirit-list"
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
          },
          "sourceContext": {
            "assessment": "not-explicit-Spirit-agency",
            "reason": "Ephesians 2:6 attributes raising and seating believers to God; it does not identify the Holy Spirit as the agent.",
            "recommendedDisposition": "rewrite-as-God's-work-or-remove-from-Spirit-list"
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
          },
          "sourceContext": {
            "assessment": "direct-Spirit-reference-but-ambiguous-query",
            "reason": "Romans 8:26 explicitly says the Spirit makes intercession for us. The same query also returns Romans 8:34, where Christ makes intercession. The basic Spirit-intercession clause is supported, but the source's proposed direction contrast ('on behalf of the Father to us') is not stated; narrow the claim to the wording of Romans 8:26. A phrase containing 'the Spirit itself' may isolate the intended statement and needs its own live BLB validation.",
            "recommendedDisposition": "retain-basic-intercession-claim-correct-direction-wording-and-narrow-query"
          }
        },
        {
          "phrase": "the Spirit itself maketh intercession",
          "refs": [
            "Romans 8:26"
          ],
          "evidence": "actual-live-BLB-Criteria-search-2026-12-23",
          "liveBlb": {
            "status": "unique-single-result-and-exact-match",
            "returnedReferences": [
              "Rom 8:26"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 1,
            "occurrenceCount": 7,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-23; extracted-KJV-verse-text-confirms-exact-continuous-phrase"
          },
          "sourceContext": {
            "assessment": "direct-Spirit-intercession-unique-exact-anchor",
            "reason": "The live BLB Criteria search returned only Romans 8:26, and the extracted KJV verse contains the complete exact phrase 'the Spirit itself maketh intercession'. This distinguishes the Spirit's intercession in Romans 8:26 from Christ's intercession in Romans 8:34. Retain the basic intercession claim, but do not retain the unsupported direction contrast ('on behalf of the Father to us').",
            "recommendedDisposition": "use-narrow-live-validated-anchor-and-correct-direction-wording"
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
          },
          "sourceContext": {
            "assessment": "unrelated-to-source-claim",
            "reason": "Romans 8:28 does not state that calling is from the Father, by Jesus Christ, and through the Spirit. The search phrase is real KJV wording but does not support this source claim.",
            "recommendedDisposition": "remove-anchor-and-correct-or-remove-source-claim"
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
          },
          "sourceContext": {
            "assessment": "does-not-state-Spirit-is-the-witness",
            "reason": "Romans 9:1 says Paul's conscience bears witness to him in the Holy Ghost. It does not say the Spirit bears witness to us about Paul's apostleship or message.",
            "recommendedDisposition": "rewrite-as-Paul's-testimony-or-remove-from-Spirit-list"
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
          },
          "sourceContext": {
            "assessment": "Father-not-Spirit",
            "reason": "1 Corinthians 8:6 identifies the Father as the one God, of whom are all things; it does not mention the Spirit as the source.",
            "recommendedDisposition": "retain-only-as-Father-statement-not-Spirit-anchor"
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
          },
          "sourceContext": {
            "assessment": "Christ-not-Spirit",
            "reason": "1 Corinthians 8:6 identifies Jesus Christ as the one Lord, by whom are all things; it does not mention the Spirit as the agent.",
            "recommendedDisposition": "retain-only-as-Christ-statement-not-Spirit-anchor"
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
          },
          "sourceContext": {
            "assessment": "Spirit-is-object-not-agent",
            "reason": "Galatians 3:5 describes the one ministering the Spirit to believers; the Spirit is the object supplied, not the grammatical agent doing the ministering. The subject is God, not the Holy Spirit.",
            "recommendedDisposition": "correct-subject-to-God-or-remove-from-Spirit-list"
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
          },
          "sourceContext": {
            "assessment": "context-does-not-establish-regeneration-claim",
            "reason": "Galatians 4:29 contrasts one born after the flesh with one born after the Spirit in the Hagar/Sarah allegory. It does not directly state that the Holy Spirit regenerates believers.",
            "recommendedDisposition": "rewrite-to-match-Galatians-allegory-or-remove-from-Spirit-list"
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
          },
          "sourceContext": {
            "assessment": "God-not-Spirit-as-agent",
            "reason": "Ephesians 2:10 calls believers God's workmanship, created in Christ Jesus unto good works; it does not identify the Holy Spirit as the agent.",
            "recommendedDisposition": "correct-agent-to-God-or-remove-from-Spirit-list"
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
            "status": "multiple-results-single-exact-match",
            "returnedReferences": [
              "Eph 3:5",
              "Neh 9:30",
              "Zec 7:12"
            ],
            "exactPhraseVerseCount": 1,
            "totalResultCount": 3,
            "evidence": "actual-live-BLB-Criteria-search-2026-12-22"
          },
          "sourceContext": {
            "assessment": "wrong-source-point-association",
            "reason": "The phrase is from Ephesians 3:5, corresponding to the revised source's point 121 about revelation to apostles and prophets. Revised point 123 cites Ephesians 3:9 and concerns the fellowship of the mystery; that verse does not contain this phrase or identify the Spirit as its agent.",
            "recommendedDisposition": "reassign-to-point-121-and-review-point-123-separately"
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
          },
          "sourceContext": {
            "assessment": "direct-Spirit-agency-but-source-wording-overstates",
            "reason": "Ephesians 3:16 directly says believers are strengthened with might by God's Spirit in the inner man. It does not say this strengthening is through the Word. The source wording should remove 'through His Word'.",
            "recommendedDisposition": "retain-anchor-and-correct-source-wording"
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
          },
          "sourceContext": {
            "assessment": "metaphor-not-Spirit-word-agency",
            "reason": "Ephesians 6:17 names the helmet as salvation; it does not say the Spirit protects the mind through the Word. The Word is identified separately as the sword of the Spirit.",
            "recommendedDisposition": "remove-as-Spirit-anchor-or-rewrite-as-salvation-armour"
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
          },
          "sourceContext": {
            "assessment": "direct-Spirit-reference-wrong-point",
            "reason": "Ephesians 6:17 explicitly identifies the sword of the Spirit as the word of God. This supports the revised source's point 146 about Scripture as the sword, not point 147 about the helmet.",
            "recommendedDisposition": "reassign-to-point-146"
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
          },
          "sourceContext": {
            "assessment": "Christ-not-Spirit-as-agent",
            "reason": "Philippians 1:11 says the fruits of righteousness are by Jesus Christ; it does not identify the Holy Spirit as the agent filling believers.",
            "recommendedDisposition": "correct-agent-or-remove-from-Spirit-list"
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
          },
          "sourceContext": {
            "assessment": "misreads-KJV-conversation",
            "reason": "In Philippians 3:20, 'conversation' means citizenship/commonwealth, not spoken conversation. The verse does not say the Spirit helps believers speak heavenly conversations.",
            "recommendedDisposition": "rewrite-as-heavenly-citizenship-or-remove-from-Spirit-list"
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
          },
          "sourceContext": {
            "assessment": "Christological-statement-not-Spirit-item",
            "reason": "Colossians 1:16 identifies Christ as the one by whom all things were created. The revised source's point 173 is a Christological statement and explicitly distinguishes it from the Holy Spirit statements listed separately.",
            "recommendedDisposition": "retain-only-as-Christological-reference-not-Spirit-anchor"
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
          },
          "sourceContext": {
            "assessment": "explicitly-Father-and-Son-not-Spirit",
            "reason": "Second Thessalonians 2:16-17 names the Lord Jesus Christ and God the Father as those who comfort believers' hearts. It does not attribute this comfort to the Holy Spirit. The BLB query also returns several unrelated verses.",
            "recommendedDisposition": "remove-from-Spirit-list-or-correct-agent-to-Christ-and-Father"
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
    "frozenQueryInventory": "historical 120-query baseline preserved; current controlling inventory is the separate 114-entry record",
    "liveBlbStatus": "Manual BLB evidence exists for points 10, 25, and 51; point 25's earlier phrase contains 'and' and is retained as historical evidence only under the current no-and query rule.",
    "automationBoundary": "Corpus phrase existence and inventory integrity are deterministic. Contextual/doctrinal approval and actual live BLB search outcomes require separate review/validation."
  },
  "liveValidationSummary": {
    "date": "2026-12-22",
    "searches": 19,
    "successful": 19,
    "failed": 0,
    "uniqueSingleResultSearches": 15,
    "multipleResultSingleExactMatchSearches": 1,
    "ambiguousMultipleExactPhraseSearches": 3,
    "uniqueDirectOpeningCandidates": 16,
    "ambiguousPoints": [
      33,
      147,
      196
    ],
    "note": "A phrase with exactly one exact KJV verse match may open directly even when BLB Criteria also lists fuzzy or related results. Point 123 returns three BLB results, but the exact phrase occurs only in Ephesians 3:5; routing CI confirms direct opening to that verse. Points 33, 147 helmet phrase, and 196 have multiple exact phrase occurrences and remain Criteria searches."
  },
  "followUpValidation": {
    "date": "2026-12-23",
    "sourcePoint": 33,
    "phrase": "the Spirit itself maketh intercession",
    "expectedReference": "Romans 8:26",
    "actualBlbCriteriaUrl": "https://www.blueletterbible.org/search/search.cfm?Criteria=the+Spirit+itself+maketh+intercession&t=KJV",
    "httpStatus": 200,
    "returnedReferences": [
      "Rom 8:26"
    ],
    "uniqueKjvVerseLinkCount": 1,
    "exactPhraseVerseCount": 1,
    "occurrenceCount": 7,
    "verseText": "Likewise the Spirit also helpeth our infirmities: for we know not what we should pray for as we ought: but the Spirit itself maketh intercession for us with groanings which cannot be uttered.",
    "resultFiles": [
      "artifacts/source-context-intercession-followup/results.json",
      "artifacts/source-context-intercession-followup/results.csv",
      "artifacts/source-context-intercession-followup/checkpoint.json"
    ],
    "evidence": "actual-live-Playwright-BLB-Criteria-search-2026-12-23",
    "productionRoutingChanged": false
  },
  "sourceContextReconciliation": {
    "controllingSource": "docs/research/revised-holy-spirit-250-point-source.md@403e4845c1ac7f762ed4b37185874c02bedfdaa8",
    "reviewedLiveSearchCandidates": 19,
    "directSpiritSupportIdentified": [
      {
        "sourcePoint": 33,
        "qualification": "The live-validated narrow phrase \"the Spirit itself maketh intercession\" uniquely identifies Romans 8:26; revise the unsupported direction contrast. The original broad phrase remains historically ambiguous with Romans 8:34."
      },
      {
        "sourcePoint": 126,
        "qualification": "Ephesians 3:16 directly identifies God's Spirit as the agent; remove the unsupported 'through His Word' wording."
      },
      {
        "sourcePoint": 146,
        "qualification": "Ephesians 6:17 directly calls the Word the sword of the Spirit; phrase was mistakenly attached to point 147."
      },
      {
        "sourcePoint": 121,
        "qualification": "Ephesians 3:5 directly says the mystery was revealed by the Spirit to apostles and prophets; phrase was mistakenly attached to point 123."
      }
    ],
    "importantQualification": "BLB result cardinality is not identical to exact KJV phrase cardinality. Exact phrase matching can identify one direct verse even when BLB Criteria includes additional fuzzy/related results. Neither kind of search evidence by itself validates the source claim.",
    "pointsRequiringSourceCorrection": [
      12,
      13,
      33,
      34,
      36,
      64,
      98,
      103,
      118,
      123,
      126,
      147,
      152,
      163,
      173,
      196
    ],
    "point123Correction": "The Ephesians 3:5 phrase belongs with revised source point 121, not point 123 (Ephesians 3:9).",
    "point147Correction": "The sword phrase belongs with revised source point 146; 'helmet of salvation' is not a Spirit/Word agency statement.",
    "point173Correction": "Colossians 1:16 is a Christological creation statement, not a Holy Spirit action.",
    "automationBoundary": "These are textual/contextual review findings; owner approval is still required before changing the controlling source or adopting editorial corrections."
  }
};
