const {test, expect} = require('./fixtures');

test('legacy Criteria validation avoids timer yields for small scans and retains them for larger scans', async ({extensionWorker}) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const index = self.KJV_CORPUS_WORD_VERSE_INDEX;

    // Count the delta-varint entries without materializing the verse indexes.
    const postingCount = word => {
      const encoded = index?.[String(word || '').toLowerCase()];
      if (!encoded) return 0;
      const bytes = atob(encoded);
      let count = 0;
      for (let i = 0; i < bytes.length; i++) {
        if ((bytes.charCodeAt(i) & 128) === 0) count++;
      }
      return count;
    };

    const smallAnchorPostingCount = Math.min(postingCount('free'), postingCount('gift'));
    const largeAnchorPostingCount = Math.min(postingCount('christ'), postingCount('jesus'));

    const runAndCountYields = async term => {
      const originalSetTimeout = globalThis.setTimeout;
      let zeroDelayYieldCount = 0;
      globalThis.setTimeout = function(callback, delay, ...args) {
        if (Number(delay) === 0) zeroDelayYieldCount++;
        return originalSetTimeout.call(globalThis, callback, delay, ...args);
      };
      try {
        const qualified = await globalThis.BLBGenericClauseDiscovery.qualifyCriteriaTerms(
          [term], KJV_CORPUS_VERSES, index
        );
        return {
          zeroDelayYieldCount,
          qualified: qualified.map(item => ({
            term:item.term,
            matchingVerseCount:item.matchingVerses.length
          }))
        };
      } finally {
        globalThis.setTimeout = originalSetTimeout;
      }
    };

    return {
      smallAnchorPostingCount,
      largeAnchorPostingCount,
      small:await runAndCountYields('free gift'),
      large:await runAndCountYields('Christ Jesus')
    };
  });

  expect(result.smallAnchorPostingCount).toBeGreaterThan(0);
  expect(result.smallAnchorPostingCount).toBeLessThanOrEqual(512);
  expect(result.largeAnchorPostingCount).toBeGreaterThan(512);
  expect(result.small.zeroDelayYieldCount).toBe(0);
  expect(result.large.zeroDelayYieldCount).toBeGreaterThan(0);
  expect(result.small.qualified).toEqual([{term:'free gift', matchingVerseCount:3}]);
  expect(result.large.qualified.length).toBeGreaterThan(0);
  expect(result.large.qualified[0].term).toBe('christ jesus');
});


test('MultiVerse exclusion ranges preserve Criteria and generic clause results', async ({extensionWorker}) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const corpus = KJV_CORPUS_VERSES;
    const index = self.KJV_CORPUS_WORD_VERSE_INDEX;
    const discovery = globalThis.BLBGenericClauseDiscovery;
    const refs = [
      {bookNumber:45, chapter:1, from:17, to:17},
      {bookNumber:43, chapter:3, from:16, to:17},
      {bookNumber:49, chapter:2, from:8, to:9},
      {bookNumber:55, chapter:2, from:15, to:15},
      {bookNumber:43, chapter:3, from:16, to:17},
      {bookNumber:45, chapter:8, from:1, to:39},
      {bookNumber:1, chapter:1},
      {bookNumber:'invalid', chapter:1}
    ];
    // Reproduce the former per-reference full-corpus scan as an independent
    // expected-set oracle, including its invalid-reference handling.
    const expectedExcludedIds = new Set();
    for (const ref of refs) {
      const book = Number(ref?.bookNumber);
      const chapter = Number(ref?.chapter);
      const from = ref?.from == null ? 1 : Number(ref.from);
      const to = ref?.to == null ? (ref?.from == null ? Number.MAX_SAFE_INTEGER : from) : Number(ref.to);
      if (!Number.isInteger(book) || !Number.isInteger(chapter) ||
          !Number.isInteger(from) || !(Number.isInteger(to) || to === Number.MAX_SAFE_INTEGER)) continue;
      for (const verse of corpus) {
        if (Number(verse?.[0]) === book && Number(verse?.[1]) === chapter &&
            Number(verse?.[2]) >= from && Number(verse?.[2]) <= to) {
          expectedExcludedIds.add(String(verse[0])+':'+String(verse[1])+':'+String(verse[2]));
        }
      }
    }
    const terms = ['the free gift', 'the word of God', 'the just shall live by faith', 'charity suffereth long'];
    const allLegacy = await discovery.qualifyCriteriaTerms(terms, corpus, index, []);
    const expectedLegacy = allLegacy.filter(item =>
      !item.matchingVerses.length || !item.matchingVerses.every(verse => expectedExcludedIds.has(verse.id))
    );
    const actualLegacy = await discovery.qualifyCriteriaTerms(terms, corpus, index, refs);
    const residual = 'Charity suffereth long, and is kind; charity envieth not; charity vaunteth not itself, is not puffed up.';
    const allGeneric = await discovery.discoverGenericClauseCandidates(residual, corpus, index, []);
    const expectedGenericCandidates = allGeneric.candidates.filter(candidate =>
      !candidate.matchingVerses.length || !candidate.matchingVerses.every(verse => expectedExcludedIds.has(verse.id))
    );
    const actualGeneric = await discovery.discoverGenericClauseCandidates(residual, corpus, index, refs);
    return {
      expectedExcludedVerseCount:expectedExcludedIds.size,
      legacyEquivalent:JSON.stringify(actualLegacy) === JSON.stringify(expectedLegacy),
      genericCandidatesEquivalent:JSON.stringify(actualGeneric.candidates) === JSON.stringify(expectedGenericCandidates),
      legacyQualifiedCount:actualLegacy.length,
      genericCandidateCount:actualGeneric.candidates.length,
      genericMultiVerseClauseCount:actualGeneric.diagnostics.multiVerseClauseCount
    };
  });
  expect(result.expectedExcludedVerseCount).toBeGreaterThan(0);
  expect(result.legacyEquivalent).toBe(true);
  expect(result.genericCandidatesEquivalent).toBe(true);
});
