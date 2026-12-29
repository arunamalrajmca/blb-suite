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
  expect(result.large.qualified[0].term).toBe('Christ Jesus');
});
