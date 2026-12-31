const { test, expect } = require('./fixtures');

test('production shared KJV residual matcher matches the full-scan oracle', async ({ extensionWorker }) => {
  test.setTimeout(180000);
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const corpus = self.KJV_CORPUS_VERSES;
    if (!Array.isArray(corpus) || corpus.length !== 31102 ||
        !self.KJV_CORPUS_WORD_VERSE_INDEX) {
      throw new Error('The production matcher differential requires the complete KJV corpus and word index');
    }

    const phrases = [];
    const stride = Math.max(1, Math.floor(corpus.length / 64));
    for (let i = 0; i < corpus.length && phrases.length < 64; i += stride) {
      const entry = corpus[i];
      if (!entry?.[3]) continue;
      const words = normalizeOmniboxSearchPhrase(entry[3]).split(/\s+/).filter(Boolean);
      if (words.length < 5) continue;
      const start = (phrases.length * 11) % (words.length - 3);
      const phrase = words.slice(start, start + 4).join(' ');
      if (phrase && !phrases.includes(phrase)) phrases.push(phrase);
    }
    if (phrases.length < 50) throw new Error('Insufficient corpus-derived differential phrases');

    const queries = [
      ...phrases.map(phrase => '"' + phrase + '"'),
      ...Array.from({length:32}, (_, i) =>
        '"' + phrases[i] + '" OR "' + phrases[(i + 1) % phrases.length] + '"'),
      '"the Lord"',
      '"zqxv impossible kjv phrase"',
      '"faith" AND "grace"',
      '"the Lord" NOT "God"',
      '""',
      '"for God so loved the world" OR "gave his only begotten Son"',
      '"young man named Eutychus" OR "God commendeth his love toward us"',
      '"the" OR "young man named Eutychus"',
      '"the"',
      '"and"',
      '"JESUS CHRIST"'
    ];

    const signature = match => match
      ? [Number(match[0]), Number(match[1]), Number(match[2])]
      : null;
    const expected = [];
    for (const query of queries) {
      expected.push(signature(await findSingleKjvCriteriaQueryMatch(query)));
    }
    const actual = (await findSingleKjvCriteriaQueryMatches(queries)).map(signature);
    const mismatches = [];
    for (let i = 0; i < queries.length; i++) {
      if (JSON.stringify(expected[i]) !== JSON.stringify(actual[i])) {
        mismatches.push({query:queries[i], expected:expected[i], actual:actual[i]});
      }
    }
    return {
      verseCount: corpus.length,
      wordCount: Object.keys(self.KJV_CORPUS_WORD_VERSE_INDEX).length,
      queryCount: queries.length,
      corpusDerivedPhraseCount: phrases.length,
      mismatches
    };
  });

  expect(result.verseCount).toBe(31102);
  expect(result.wordCount).toBe(12843);
  expect(result.queryCount).toBeGreaterThanOrEqual(100);
  expect(result.corpusDerivedPhraseCount).toBeGreaterThanOrEqual(50);
  expect(result.mismatches, JSON.stringify(result.mismatches.slice(0, 10))).toEqual([]);
});


test('generic clause extraction prunes only fully covered longer clauses and keeps commentary-derived KJV phrases', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    const selection = [
      'if any man will come after me let him deny himself.',
      'if any man will come after me.',
      'let him deny himself.',
      'their own works.',
      'work of christ.'
    ].join(' ');
    const discovery = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      selection,
      KJV_CORPUS_VERSES,
      KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
    return {
      candidates: discovery.candidates.map(candidate => candidate.criteriaQuery),
      diagnostics: discovery.diagnostics
    };
  });

  expect(result.diagnostics.ready).toBe(true);
  expect(result.diagnostics.redundantCoveragePrunedCount).toBeGreaterThanOrEqual(1);
  expect(result.diagnostics.redundantCoveragePrunedQueries).toContain('\"if any man will come after me let him deny himself\"');
  expect(result.candidates).not.toContain('"if any man will come after me let him deny himself"');
  expect(result.candidates).toContain('"if any man will come after me"');
  expect(result.candidates).toContain('"let him deny himself"');
  expect(result.candidates).toContain('"their own works"');
  expect(result.candidates).toContain('"work of christ"');
});

test('one shorter KJV clause cannot prune a complete longer clause by itself', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    const discovery = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'God so loved the world that he gave his only begotten Son.',
      KJV_CORPUS_VERSES,
      KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
    return {
      candidates:discovery.candidates.map(candidate=>candidate.criteriaQuery),
      pruned:discovery.diagnostics.redundantCoveragePrunedQueries
    };
  });

  expect(result.candidates).toContain('"god so loved the world that he gave his only begotten son"');
  expect(result.candidates).toContain('"he gave his only begotten son"');
  expect(result.pruned).not.toContain('"god so loved the world that he gave his only begotten son"');
});

test('KJV phrase extraction does not require a minimum content-word count', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const discovery = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'The Lord. I am.',
      KJV_CORPUS_VERSES,
      KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
    return discovery.candidates.map(candidate => candidate.criteriaQuery);
  });

  expect(result).toContain('"the lord"');
  expect(result).toContain('"i am"');
});
