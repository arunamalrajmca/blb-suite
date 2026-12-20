const { test, expect } = require('./fixtures');
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function readCorpusAbCheckpoint(performanceOutputPath, baselineSha) {
  const samples = [];
  const seenSamples = new Set();
  let staleBaselineCheckpoint = false;
  if (fs.existsSync(performanceOutputPath)) {
    const contents = fs.readFileSync(performanceOutputPath, 'utf8');
    const hasTerminatingNewline = /\r?\n$/.test(contents);
    const lines = contents.split(/\r?\n/);
    if (hasTerminatingNewline) lines.pop();
    for (const [lineIndex, line] of lines.entries()) {
      let record;
      try { record = JSON.parse(line); }
      catch {
        // An interrupted append can leave only the final JSONL record partial.
        // Discard that tail and let the missing sample/summary be regenerated;
        // malformed complete records or interior lines remain hard failures.
        if (!hasTerminatingNewline && lineIndex === lines.length - 1) {
          console.warn('Ignoring incomplete trailing corpus A/B checkpoint line ' + (lineIndex + 1));
          break;
        }
        throw new Error('Malformed corpus A/B checkpoint at line ' + (lineIndex + 1));
      }
      // The final summary record is regenerated after all 30 paired observations.
      if (!record.sample) continue;
      if (record.scenario !== 'kjv-short-whitelist-first-use-ab' ||
          !['baseline', 'candidate'].includes(record.sample.variant) ||
          !Number.isInteger(record.sample.repetition) || record.sample.repetition < 1 ||
          record.sample.repetition > 15) {
        throw new Error('Corpus A/B checkpoint has an invalid sample identity.');
      }
      if (record.baselineSha !== baselineSha) {
        staleBaselineCheckpoint = true;
        continue;
      }
      const key = record.sample.variant + '|' + record.sample.repetition;
      if (seenSamples.has(key)) throw new Error('Duplicate corpus A/B checkpoint: ' + key);
      seenSamples.add(key);
      samples.push(record.sample);
    }
  }
  if (staleBaselineCheckpoint) {
    samples.length = 0;
    seenSamples.clear();
  }
  return { samples, seenSamples };
}

test('profiles cold and warm paragraph classification subphases', async ({ extensionWorker }) => {
  test.setTimeout(90000);
  const selectionText = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
  const profile = await extensionWorker.evaluate(async source => {
    const targetNames = [
      'ensureKjvVerseEntriesLoaded',
      'ensureKjvWordVerseIndexLoaded',
      'ensureKjvVerseCorpusLoaded',
      'ensureKjvPhraseIndexLoaded',
      'fetchPackagedGzipJson',
      'extractBibleRefsFromSelectedTextUncached',
      'findKjvVerseRangeForSelection',
      'getKjvVerseTextForSelectionRef',
      'removeKjvVerseTextFromSelection',
      'removeQuotedTextFromSelection',
      'extractKjvPassageSearchQuery',
      'residualPhraseExistsInCorpus',
      'decodeKjvResidualWordVerseIndexes',
      'hasSortedKjvVerseIndex',
      'residualPhraseDefinitelyAbsent',
      'isGeneratedKjvPhraseCandidate',
      'isKjvScannerCandidate',
      'findExactKjvPhraseInLoadedCorpus',
      'longestCommonKjvPassage',
      'normalizeKjvPassageWords'
    ];
    const originals = new Map();
    let metrics = {};
    const resetMetrics = () => {
      metrics = Object.fromEntries(targetNames.map(name => [name, {
        calls: 0, totalMs: 0, maxMs: 0, byAsset: {}
      }]));
    };
    const record = (name, started, args) => {
      const item = metrics[name];
      if (!item) return;
      item.calls++;
      // Count normalizer invocations without timing each tiny call; its
      // per-call timer overhead would distort the surrounding scanner profile.
      if (name === 'normalizeKjvPassageWords') return;
      const elapsed = performance.now() - started;
      item.totalMs += elapsed;
      item.maxMs = Math.max(item.maxMs, elapsed);
      if (name === 'fetchPackagedGzipJson') {
        const asset = String(args?.[0] || 'unknown');
        const current = item.byAsset[asset] || {calls: 0, totalMs: 0, maxMs: 0};
        current.calls++;
        current.totalMs += elapsed;
        current.maxMs = Math.max(current.maxMs, elapsed);
        item.byAsset[asset] = current;
      }
    };

    for (const name of targetNames) {
      const original = globalThis[name];
      if (typeof original !== 'function') continue;
      originals.set(name, original);
      globalThis[name] = function (...args) {
        const started = performance.now();
        let result;
        try {
          result = original.apply(this, args);
        } catch (error) {
          record(name, started, args);
          throw error;
        }
        if (result && typeof result.then === 'function') {
          return result.finally(() => record(name, started, args));
        }
        record(name, started, args);
        return result;
      };
    }

    const corpusState = () => ({
      verseEntriesLoaded: Array.isArray(globalThis.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!globalThis.KJV_CORPUS_WORD_VERSE_INDEX,
      phraseIndexLoaded: typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
    });
    const runOnce = async () => {
      resetMetrics();
      const started = performance.now();
      const result = await classifySelectionForBlb(source);
      return {
        durationMs: Number((performance.now() - started).toFixed(3)),
        result: {
          valid: !!result?.valid,
          type: String(result?.type || ''),
          referenceCount: Array.isArray(result?.refs) ? result.refs.length : 0,
          hasKjvPassageQuery: !!result?.kjvPassageQuery
        },
        metrics: JSON.parse(JSON.stringify(metrics)),
        corpusState: corpusState()
      };
    };

    const before = corpusState();
    try {
      const cold = await runOnce();
      const warm = await runOnce();
      return {selectionText:source, before, cold, warm, wrappedFunctions:[...originals.keys()]};
    } finally {
      for (const [name, original] of originals) globalThis[name] = original;
    }
  }, selectionText);

  console.log('BLB_SELECTION_CLASSIFICATION_PROFILE ' + JSON.stringify(profile));
  expect(profile.cold.result.valid).toBe(true);
  expect(profile.cold.result.referenceCount).toBe(2);
  expect(profile.wrappedFunctions).toContain('decodeKjvResidualWordVerseIndexes');
  expect(profile.wrappedFunctions).toContain('hasSortedKjvVerseIndex');
  expect(profile.cold.corpusState.verseEntriesLoaded).toBe(true);
  expect(profile.cold.corpusState.wordVerseIndexLoaded).toBe(true);
  // Explicit-reference residual classification must not load the phrase index.
  expect(profile.cold.corpusState.phraseIndexLoaded).toBe(false);
  expect(profile.warm.result.valid).toBe(true);

  const outputPath = process.env.BLB_CLASSIFICATION_PROFILE_OUTPUT;
  if (outputPath) fs.writeFileSync(outputPath, JSON.stringify(profile, null, 2) + '\n');
});

test('residual phrase absence checks preserve exact contiguous corpus semantics', async ({ extensionWorker }) => {
  const results = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const presentPhrases = [
      ['for', 'god', 'so'],
      ['for', 'god', 'so', 'loved'],
      ['for', 'god', 'so', 'loved', 'the']
    ];
    const absentCandidates = {
      3: [
        ['world', 'so', 'loved'], ['loved', 'so', 'god'],
        ['god', 'for', 'world'], ['world', 'god', 'for']
      ],
      4: [
        ['world', 'so', 'loved', 'for'], ['loved', 'so', 'god', 'for'],
        ['god', 'for', 'world', 'so']
      ],
      5: [
        ['world', 'so', 'loved', 'for', 'god'],
        ['loved', 'so', 'god', 'for', 'world'],
        ['god', 'for', 'world', 'so', 'loved']
      ]
    };
    const absentPhrases = {};
    for (const length of [3, 4, 5]) {
      absentPhrases[length] = absentCandidates[length].find(words =>
        words.every(word => !!KJV_CORPUS_WORD_VERSE_INDEX[word])
          && !findExactKjvPhraseInLoadedCorpus(words)
      );
      if (!absentPhrases[length]) throw new Error('Could not find deterministic absent phrase for length ' + length);
    }

    const cases = [
      ...presentPhrases.map(words => ({words, expectedAbsent:false})),
      ...Object.values(absentPhrases).map(words => ({words, expectedAbsent:true})),
      {words:['for','god','so','loved','the','world','not','in','vain'], expectedAbsent:false},
      {words:[...absentPhrases[5],'and','the','lord'], expectedAbsent:true}
    ];
    return cases.map(({words, expectedAbsent}) => {
      const oracleWords = words.length > 5 ? words.slice(0, 5) : words;
      const oracleAbsent = !findExactKjvPhraseInLoadedCorpus(oracleWords);
      return {
        words,
        expectedAbsent,
        oracleAbsent,
        actualAbsent:residualPhraseDefinitelyAbsent(words)
      };
    });
  });

  expect(results.every(result =>
    result.oracleAbsent === result.expectedAbsent
      && result.actualAbsent === result.expectedAbsent
  )).toBe(true);
});

test.describe('On-demand normalized KJV corpus loading', () => {
  test('corpus A/B checkpoint recovery discards only a malformed unterminated tail', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-corpus-checkpoint-test-'));
    const file = path.join(root, 'samples.jsonl');
    const baselineSha = 'a'.repeat(40);
    const sampleRecord = {
      scenario: 'kjv-short-whitelist-first-use-ab',
      baselineSha,
      sample: { variant: 'baseline', repetition: 1 }
    };
    const literalBackslashN = String.fromCharCode(92) + 'n';
    try {
      fs.writeFileSync(file,
        JSON.stringify(sampleRecord) + '\n' +
        JSON.stringify({ scenario: 'kjv-short-whitelist-first-use-ab', baselineSha }) + literalBackslashN
      );
      const recovered = readCorpusAbCheckpoint(file, baselineSha);
      expect(recovered.samples).toEqual([sampleRecord.sample]);
      expect([...recovered.seenSamples]).toEqual(['baseline|1']);

      fs.writeFileSync(file, JSON.stringify(sampleRecord) + '\n' + '{malformed}\n');
      expect(() => readCorpusAbCheckpoint(file, baselineSha)).toThrow('Malformed corpus A/B checkpoint at line 2');

      fs.writeFileSync(file, JSON.stringify(sampleRecord) + '\n' + '{malformed}\n' + JSON.stringify(sampleRecord) + '\n');
      expect(() => readCorpusAbCheckpoint(file, baselineSha)).toThrow('Malformed corpus A/B checkpoint at line 2');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  test('background defers KJV vocabulary module until first vocabulary classification', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const loadedAtStartup = KJV_CORPUS_WORD_INDEX instanceof Set;
      const reference = await classifySelectionForBlb('John 3:16');
      const loadedAfterReference = KJV_CORPUS_WORD_INDEX instanceof Set;
      const word = await classifySelectionForBlb('grace');
      return {
        loadedAtStartup,
        loadedAfterReference,
        loadedAfterWord: KJV_CORPUS_WORD_INDEX instanceof Set,
        referenceType: reference.type,
        wordType: word.type,
        hasGrace: KJV_CORPUS_WORD_INDEX.has('grace')
      };
    });

    expect(result).toEqual({
      loadedAtStartup:false,
      loadedAfterReference:false,
      loadedAfterWord:true,
      referenceType:'REFERENCE',
      wordType:'KJV_WORD',
      hasGrace:true
    });
  });

  test('background KJV vocabulary data is loaded once and preserves exact word membership', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const before = KJV_CORPUS_WORD_INDEX instanceof Set;
      await ensureKjvCorpusWordIndexLoaded();
      const afterFirstLoad = KJV_CORPUS_WORD_INDEX instanceof Set;
      const size = KJV_CORPUS_WORD_INDEX.size;
      const knownWord = KJV_CORPUS_WORD_INDEX.has('grace');
      const knownApostropheWord = KJV_CORPUS_WORD_INDEX.has("aaron's");
      const unknownWord = KJV_CORPUS_WORD_INDEX.has('notawordblbsuite');
      await ensureKjvCorpusWordIndexLoaded();
      return { before, afterFirstLoad, size, knownWord, knownApostropheWord, unknownWord, afterSecondLoad: KJV_CORPUS_WORD_INDEX instanceof Set };
    });
    expect(result).toEqual({
      before: false,
      afterFirstLoad: true,
      size: 12780,
      knownWord: true,
      knownApostropheWord: true,
      unknownWord: false,
      afterSecondLoad: true
    });
  });

  test('multi-word quoted omnibox exact matches defer the word-to-verse index', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.tabs.update;
      const originalRecordStudySearchTerm = recordStudySearchTerm;
      const navigations = [];
      chrome.tabs.update = async details => { navigations.push(details.url); return {}; };
      recordStudySearchTerm = async () => {};
      try {
        await handleBCommand('"For God so loved the world"', 'currentTab');
        return {
          navigations,
          versesLoaded: Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX
        };
      } finally {
        chrome.tabs.update = originalUpdate;
        recordStudySearchTerm = originalRecordStudySearchTerm;
      }
    });

    expect(result.navigations).toEqual(['https://www.blueletterbible.org/kjv/jhn/3/16/']);
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(false);
  });

  test('multi-word unquoted exact omnibox matches defer the word-to-verse index', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.tabs.update;
      const originalRecordStudyEntry = recordStudyEntry;
      const originalRecordStudySearchTerm = recordStudySearchTerm;
      const navigations = [];
      chrome.tabs.update = async details => { navigations.push(details.url); return {}; };
      recordStudyEntry = async () => {};
      recordStudySearchTerm = async () => {};
      try {
        await handleBCommand('For God so loved the world', 'currentTab');
        return {
          navigations,
          versesLoaded: Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX
        };
      } finally {
        chrome.tabs.update = originalUpdate;
        recordStudyEntry = originalRecordStudyEntry;
        recordStudySearchTerm = originalRecordStudySearchTerm;
      }
    });

    expect(result.navigations).toEqual(['https://www.blueletterbible.org/kjv/jhn/3/16/']);
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(false);
  });

  test('multi-word omnibox fallback still loads the word-to-verse index', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.tabs.update;
      const originalRecordStudyEntry = recordStudyEntry;
      const navigations = [];
      chrome.tabs.update = async details => { navigations.push(details.url); return {}; };
      recordStudyEntry = async () => {};
      try {
        await handleBCommand('the Lord said', 'currentTab');
        return {
          navigations,
          versesLoaded: Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX
        };
      } finally {
        chrome.tabs.update = originalUpdate;
        recordStudyEntry = originalRecordStudyEntry;
      }
    });

    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.navigations).toHaveLength(1);
    expect(result.navigations[0]).toContain('/search/search.cfm?Criteria=');
  });

  test('ordinary startup and reference-only classification do not load corpus data', async ({ extensionWorker }) => {
    const state = await extensionWorker.evaluate(async () => {
      const before = {
        verses: typeof KJV_CORPUS_VERSES !== 'undefined',
        wordVerseIndex: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
      };
      const reference = await classifySelectionForBlb('John 3:16');
      const word = await classifySelectionForBlb('grace');
      return {
        before,
        referenceType: reference.type,
        wordType: word.type,
        after: {
          verses: typeof KJV_CORPUS_VERSES !== 'undefined',
          wordVerseIndex: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
        }
      };
    });

    expect(state.before).toEqual({ verses: false, wordVerseIndex: false });
    expect(state.referenceType).toBe('REFERENCE');
    expect(state.wordType).toBe('KJV_WORD');
    expect(state.after).toEqual({ verses: false, wordVerseIndex: false });
  });

  test('first corpus-dependent classification loads both datasets and preserves exact verse matching', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('For God so loved the world');
      return {
        decisionType: decision.type,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        verseCount: KJV_CORPUS_VERSES?.length,
        indexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX)
          && typeof KJV_CORPUS_WORD_VERSE_INDEX === 'object',
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX,
        exactMatch: findSingleKjvPhraseMatch('For God so loved the world')?.slice(0, 3)
      };
    });

    expect(result.versesLoaded).toBe(true);
    expect(result.verseCount).toBe(31102);
    expect(result.indexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(false);
    expect(result.exactMatch).toEqual([43, 3, 16]);
    expect(['KJV_PHRASE', 'KJV_REFERENCE_RANGE']).toContain(result.decisionType);
  });

  test('standalone two- and three-word KJV selections allow any exact contiguous phrase', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const standalonePair = await classifySelectionForBlb('of God');
      const standaloneTriple = await classifySelectionForBlb('came to pass');
      const longer = await classifySelectionForBlb('For God so loved the world');
      return {
        pairType: standalonePair.type,
        pairQuery: standalonePair.kjvPassageQuery,
        tripleType: standaloneTriple.type,
        tripleQuery: standaloneTriple.kjvPassageQuery,
        longerType: longer.type,
        longerQuery: longer.kjvPassageQuery
      };
    });

    expect(result.pairType).toBe('KJV_PASSAGE');
    expect(result.pairQuery).toBe('"of god"');
    expect(result.tripleType).toBe('KJV_PASSAGE');
    expect(result.tripleQuery).toBe('"came to pass"');
    // A longer selection must continue through the established matching
    // path; it must not be reduced to the relaxed standalone "of god" rule.
    expect(['KJV_PHRASE', 'KJV_REFERENCE_RANGE']).toContain(result.longerType);
    expect(result.longerQuery).not.toBe('"of god"');
  });

  test('a unique KJV word or phrase resolves directly, while ambiguous Criteria queries do not', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const singleWord = await findSingleKjvCriteriaQueryMatch('Eutychus');
      const single = await findSingleKjvCriteriaQueryMatch('all scripture is given by inspiration of God');
      const sameVerseOr = await findSingleKjvCriteriaQueryMatch('"all scripture is given" OR "by inspiration of God"');
      const ambiguous = await findSingleKjvCriteriaQueryMatch('the Lord');
      return {
        singleWord: singleWord?.slice(0, 3) || null,
        single: single?.slice(0, 3) || null,
        sameVerseOr: sameVerseOr?.slice(0, 3) || null,
        ambiguous: ambiguous?.slice(0, 3) || null
      };
    });

    expect(result.singleWord).toEqual([44, 20, 9]);
    expect(result.single).toEqual([55, 3, 16]);
    expect(result.sameVerseOr).toEqual([55, 3, 16]);
    expect(result.ambiguous).toBeNull();
  });

  test('actual selection routing sends a paragraph with separate KJV quotations to Criteria Search', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const paragraph = 'All scripture is given by inspiration of God. For God so loved the world.';
      const originalOpen = openBlbDestination;
      const destinations = [];
      openBlbDestination = async (url, activeIfNew, activateExisting) => {
        destinations.push({ url, activeIfNew, activateExisting });
      };
      try {
        await openSelectedPdfBibleRefs(paragraph, {
          activeIfNew:true,
          activateExisting:true
        });
        return { destinations };
      } finally {
        openBlbDestination = originalOpen;
      }
    });

    expect(result.destinations).toHaveLength(1);
    const destination = result.destinations[0];
    expect(destination.url).toContain('/search/search.cfm?Criteria=');
    const query = decodeURIComponent(destination.url.split('Criteria=')[1].replace(/\+/g, ' '));
    // The established Criteria extractor keeps concise quoted KJV search
    // terms rather than reproducing every word of each selected quotation.
    // Both independent, concise search terms must survive extraction.
    // The routing test below verifies their combined result remains ambiguous.
    expect(query.toLowerCase()).toContain('"all scripture is"');
    expect(query.toLowerCase()).toContain('"for god so"');
    expect(destination.activeIfNew).toBe(true);
    expect(destination.activateExisting).toBe(true);
  });

  test('KJV Criteria routing opens one unique verse and preserves ambiguous, empty, OR, and tab behavior', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalOpen = openBlbDestination;
      const destinations = [];
      openBlbDestination = async (url, activeIfNew, activateExisting) => {
        destinations.push({ url, activeIfNew, activateExisting });
      };
      const criteriaUrl = query =>
        `${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(String(query).trim()).replace(/%20/g, '+')}`;
      const tabBehavior = { activeIfNew: true, activateExisting: true };
      const cases = [
        { query: 'Eutychus', expected: `${BLB_HOME_URL}kjv/act/20/9/` },
        { query: 'all scripture is given by inspiration of God', expected: `${BLB_HOME_URL}kjv/2ti/3/16/` },
        { query: 'For God so loved the world,', expected: `${BLB_HOME_URL}kjv/jhn/3/16/` },
        { query: 'all scripture is', expected: `${BLB_HOME_URL}kjv/2ti/3/16/` },
        { query: 'for god so', expected: `${BLB_HOME_URL}kjv/jhn/3/16/` },
        {
          query: '"all scripture is" OR "for god so"',
          expected: criteriaUrl('"all scripture is" OR "for god so"')
        },
        { query: 'the Lord', expected: criteriaUrl('the Lord') },
        { query: 'notawordblbsuite', expected: criteriaUrl('notawordblbsuite') },
        {
          query: '"Eutychus" OR "all scripture is given by inspiration of God"',
          expected: criteriaUrl('"Eutychus" OR "all scripture is given by inspiration of God"')
        },
        {
          query: '"Eutychus" OR "phrase not found in the KJV corpus"',
          expected: `${BLB_HOME_URL}kjv/act/20/9/`
        }
      ];
      try {
        for (const item of cases) {
          await openKjvCriteriaQueryDestination(item.query, tabBehavior);
        }
        return { cases, destinations };
      } finally {
        openBlbDestination = originalOpen;
      }
    });
  
    expect(result.destinations.map(item => item.url))
      .toEqual(result.cases.map(item => item.expected));
    expect(result.destinations).toHaveLength(result.cases.length);
    expect(result.destinations.every(item =>
      item.activeIfNew === true && item.activateExisting === true
    )).toBe(true);
  });

  test('short exact whitelist phrases return without loading corpus data', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('God is love');
      return {
        decisionType: decision.type,
        query: decision.kjvPassageQuery,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
      };
    });

    expect(result.decisionType).toBe('KJV_PASSAGE');
    expect(result.query).toBe('"god is love"');
    expect(result.versesLoaded).toBe(false);
    expect(result.wordIndexLoaded).toBe(false);
    expect(result.phraseIndexLoaded).toBe(false);
  });

  test('every curated short-whitelist phrase is present in the normalized KJV corpus', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      await ensureKjvVerseEntriesLoaded();
      const phrases = [...KJV_PASSAGE_SHORT_WHITELIST];
      const missing = phrases.filter(phrase =>
        !findExactKjvPhraseInLoadedCorpus(phrase.split(/\s+/))
      );
      return {phrases, missing};
    });

    expect(result.phrases.length).toBeGreaterThan(0);
    expect(result.missing).toEqual([]);
  });

  test('generated short phrases preserve Criteria Search and load the phrase index on demand', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('good conscience');
      return {
        decisionType: decision.type,
        query: decision.kjvPassageQuery,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
      };
    });

    expect(result.decisionType).toBe('KJV_PASSAGE');
    expect(result.query).toContain('good conscience');
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(true);
  });

  test('non-whitelist short phrases retain indexed corpus verification', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('For God so loved');
      return {
        decisionType: decision.type,
        query: decision.kjvPassageQuery,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
      };
    });

    expect(result.decisionType).toBe('KJV_PASSAGE');
    expect(result.query).toBeTruthy();
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(true);
  });

  test('lazy corpus state is safely reinitialized in a fresh service-worker process', async ({ extensionPath }) => {
    const launchExtensionContext = () => chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        '--headless=new',
        '--disable-extensions-except=' + extensionPath,
        '--load-extension=' + extensionPath,
        '--no-first-run',
        '--no-default-browser-check'
      ]
    });
    const waitForWorker = async context => {
      let [worker] = context.serviceWorkers();
      if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
      return worker;
    };

    const firstContext = await launchExtensionContext();
    try {
      const firstWorker = await waitForWorker(firstContext);
      const beforeRestart = await firstWorker.evaluate(async () => {
        const decision = await classifySelectionForBlb('God is love');
        return {
          type: decision.type,
          query: decision.kjvPassageQuery,
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
            && !!KJV_CORPUS_WORD_VERSE_INDEX,
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };
      });
      expect(beforeRestart).toEqual({
        type: 'KJV_PASSAGE',
        query: '"god is love"',
        versesLoaded: false,
        wordIndexLoaded: false,
        phraseIndexLoaded: false
      });
    } finally {
      await firstContext.close();
    }

    // A new persistent browser context creates a new extension service-worker
    // process with fresh module globals, matching the state boundary after a
    // browser-managed service-worker termination/restart.
    const restartedContext = await launchExtensionContext();
    try {
      const restartedWorker = await waitForWorker(restartedContext);
      const afterRestart = await restartedWorker.evaluate(async () => {
        const initial = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined',
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
        };
        const reference = await classifySelectionForBlb('John 3:16');
        const word = await classifySelectionForBlb('grace');
        const afterFastPaths = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined',
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
        };
        const phrase = await classifySelectionForBlb('God is love');
        const afterWhitelistPhrase = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
            && !!KJV_CORPUS_WORD_VERSE_INDEX,
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };
        const passage = await classifySelectionForBlb('For God so loved the world');
        return {
          initial,
          referenceType: reference.type,
          wordType: word.type,
          afterFastPaths,
          phraseType: phrase.type,
          phraseQuery: phrase.kjvPassageQuery,
          afterWhitelistPhrase,
          passageType: passage.type,
          versesLoadedAfterPassage: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoadedAfterPassage: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
            && !!KJV_CORPUS_WORD_VERSE_INDEX,
          phraseIndexLoadedAfterPassage: !!KJV_CORPUS_PHRASE_INDEX
        };
      });

      expect(afterRestart.initial).toEqual({ versesLoaded:false, wordIndexLoaded:false });
      expect(afterRestart.referenceType).toBe('REFERENCE');
      expect(afterRestart.wordType).toBe('KJV_WORD');
      expect(afterRestart.afterFastPaths).toEqual({ versesLoaded:false, wordIndexLoaded:false });
      expect(afterRestart.phraseType).toBe('KJV_PASSAGE');
      expect(afterRestart.phraseQuery).toBe('"god is love"');
      expect(afterRestart.afterWhitelistPhrase).toEqual({
        versesLoaded:false,
        wordIndexLoaded:false,
        phraseIndexLoaded:false
      });
      expect(afterRestart.passageType).toBe('KJV_REFERENCE_RANGE');
      expect(afterRestart.versesLoadedAfterPassage).toBe(true);
      expect(afterRestart.wordIndexLoadedAfterPassage).toBe(true);
      expect(afterRestart.phraseIndexLoadedAfterPassage).toBe(false);
    } finally {
      await restartedContext.close();
    }
  });

  test('rejected compressed-resource fetches fall back to original packaged JavaScript data', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalFetch = self.fetch;
      let gzipRequests = 0;
      let fallbackRequests = 0;
      self.fetch = async (input, ...args) => {
        const url = String(input);
        if (url.endsWith('.json.gz')) {
          gzipRequests++;
          throw new TypeError('Failed to fetch');
        }
        if (/kjv-corpus-(verses|word-verse-index|phrase-index)\.js(?:$|[?#])/.test(url)) {
          fallbackRequests++;
        }
        return originalFetch(input, ...args);
      };
      try {
        await ensureKjvVerseCorpusLoaded();
        await ensureKjvPhraseIndexLoaded();
        return {
          gzipRequests,
          fallbackRequests,
          verseCount: KJV_CORPUS_VERSES?.length,
          wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX,
          exactMatch: findSingleKjvPhraseMatch('For God so loved the world')?.slice(0, 3)
        };
      } finally {
        self.fetch = originalFetch;
      }
    });

    expect(result.gzipRequests).toBe(3);
    expect(result.fallbackRequests).toBe(3);
    expect(result.verseCount).toBe(31102);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(true);
    expect(result.exactMatch).toEqual([43, 3, 16]);
  });

  test('HTTP and corrupt compressed-sidecar failures fall back to original packaged data', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalFetch = self.fetch;
      const gzipFailures = [];
      const fallbackFiles = [];
      self.fetch = async (input, ...args) => {
        const url = String(input);
        if (url.endsWith('kjv-corpus-verses.json.gz')) {
          gzipFailures.push('http-503');
          return new Response('', { status:503 });
        }
        if (url.endsWith('kjv-corpus-word-verse-index.json.gz')) {
          gzipFailures.push('invalid-gzip');
          return new Response('not a gzip stream', { status:200 });
        }
        if (/kjv-corpus-(verses|word-verse-index)\.js(?:$|[?#])/.test(url)) {
          fallbackFiles.push(url.split('/').pop());
        }
        return originalFetch(input, ...args);
      };
      try {
        const [verses, wordVerseEntries] = await Promise.all([
          fetchPackagedGzipJson('kjv-corpus-verses.json.gz'),
          fetchPackagedGzipJson('kjv-corpus-word-verse-index.json.gz')
        ]);
        return {
          gzipFailures,
          fallbackFiles,
          verseCount:verses.length,
          wordEntryCount:wordVerseEntries.length
        };
      } finally {
        self.fetch = originalFetch;
      }
    });

    expect(result.gzipFailures).toEqual(['http-503', 'invalid-gzip']);
    expect(result.fallbackFiles).toEqual(expect.arrayContaining([
      'kjv-corpus-verses.js',
      'kjv-corpus-word-verse-index.js'
    ]));
    expect(result.verseCount).toBe(31102);
    expect(result.wordEntryCount).toBeGreaterThan(0);
  });

  test('concurrent loads are deduplicated and a failed load can be retried', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalFetch = self.fetch;
      let requests = 0;
      let gzipFailureInjected = false;
      let fallbackFailureInjected = false;
      self.fetch = async (input, ...args) => {
        requests++;
        const url = String(input);
        if (!gzipFailureInjected && url.endsWith('kjv-corpus-verses.json.gz')) {
          gzipFailureInjected = true;
          return new Response('', { status:503 });
        }
        if (!fallbackFailureInjected && url.endsWith('kjv-corpus-verses.js')) {
          fallbackFailureInjected = true;
          return new Response('', { status:503 });
        }
        return originalFetch(input, ...args);
      };
      let firstAttemptFailed = false;
      try {
        await ensureKjvVerseCorpusLoaded();
      } catch (_) {
        firstAttemptFailed = true;
      }
      await Promise.all([
        ensureKjvVerseCorpusLoaded(),
        ensureKjvVerseCorpusLoaded(),
        ensureKjvVerseCorpusLoaded()
      ]);
      self.fetch = originalFetch;
      return {
        firstAttemptFailed,
        requests,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        indexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX)
      };
    });

    expect(result.firstAttemptFailed).toBe(true);
    // The word index succeeds during the first parallel attempt and is retained;
    // only the failed verse asset is retried.
    expect(result.requests).toBe(4);
    expect(result.versesLoaded).toBe(true);
    expect(result.indexLoaded).toBe(true);
  });
});


test('interleaved 15-pair cold-start and first-corpus-use A/B against current main', async () => {
  // Keep ordinary browser suites fast; only the dedicated performance job
  // supplies BLB_PERF_OUTPUT and runs the paired benchmark.
  test.skip(!process.env.BLB_PERF_OUTPUT, 'runs only in the dedicated performance qualification job');
  test.setTimeout(300000);

  const repoRoot = path.resolve(__dirname, '../..');
  const baselineRef = process.env.GITHUB_BASE_REF || 'main';
  execFileSync('git', ['fetch', '--depth=1', 'origin', baselineRef], { cwd: repoRoot, stdio: 'pipe' });
  const baselineSha = execFileSync('git', ['rev-parse', 'FETCH_HEAD'], {
    cwd: repoRoot, encoding: 'utf8'
  }).trim();

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-corpus-ab-'));
  const baselineRoot = path.join(tempRoot, 'baseline');
  const candidateRoot = path.join(tempRoot, 'candidate');
  fs.mkdirSync(baselineRoot, { recursive: true });
  fs.cpSync(path.join(repoRoot, 'extension'), candidateRoot, { recursive: true });

  // Generate the exact compressed assets used by the production candidate.
  execFileSync(process.execPath, [
    path.resolve(repoRoot, 'scripts/generate-kjv-gzip-assets.cjs'),
    candidateRoot
  ], { cwd: repoRoot, stdio: 'pipe' });

  const archive = execFileSync('git', ['archive', baselineSha, 'extension'], {
    cwd: repoRoot,
    maxBuffer: 100 * 1024 * 1024
  });
  execFileSync('tar', ['-xf', '-', '-C', baselineRoot], { cwd: repoRoot, input: archive });

  // Build the same ignored gzip sidecars for the current-main baseline; without
  // them the baseline silently falls back to the slower uncompressed JS assets.
  execFileSync(process.execPath, [
    path.resolve(repoRoot, 'scripts/generate-kjv-gzip-assets.cjs'),
    path.join(baselineRoot, 'extension')
  ], { cwd: repoRoot, stdio: 'pipe' });

  const variants = {
    baseline: path.join(baselineRoot, 'extension'),
    candidate: candidateRoot
  };

  const instrument = extensionDir => {
    const backgroundPath = path.join(extensionDir, 'background.js');
    let source = fs.readFileSync(backgroundPath, 'utf8');
    let scripts = [];
    const legacyMatch = source.match(/^\uFEFF?\s*importScripts\(([^;]+)\);/);

    if (legacyMatch) {
      // The current-main baseline uses one importScripts(...) statement.
      scripts = [...legacyMatch[1].matchAll(/['"]([^'"]+\.js)['"]/g)].map(item => item[1]);
      if (!scripts.length) throw new Error('No service-worker imports were found for A/B timing');
      const replacement = 'const __blbProfileBootstrapAt = performance.now();\n'
        + 'const __blbProfilePhases = [];\n'
        + 'for (const __blbScript of ' + JSON.stringify(scripts) + ') {\n'
        + '  const __blbImportStartedAt = performance.now();\n'
        + '  importScripts(__blbScript);\n'
        + "  __blbProfilePhases.push({ phase: 'service-worker-importScript', script: __blbScript, durationMs: performance.now() - __blbImportStartedAt });\n"
        + '}\n'
        + 'globalThis.__BLB_PROFILE_STARTUP__ = { bootstrapAt: __blbProfileBootstrapAt, phases: __blbProfilePhases };\n'
        + 'globalThis.__BLB_PROFILE_LOAD__ = { events: [] };';
      source = source.replace(legacyMatch[0], replacement);
    } else {
      // The candidate now declares its ordered imports and imports each file
      // separately so startup failures can be attributed to a filename.
      const arrayMatch = source.match(/^\uFEFF?\s*const BLB_BACKGROUND_STARTUP_IMPORTS\s*=\s*(\[[\s\S]*?\]);/);
      const loopMatch = source.match(/for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/);
      if (!arrayMatch || !loopMatch) {
        throw new Error('Unable to instrument either legacy or per-file service-worker import bootstrap');
      }
      scripts = [...arrayMatch[1].matchAll(/['"]([^'"]+\.js)['"]/g)].map(item => item[1]);
      if (!scripts.length) throw new Error('No service-worker imports were found for A/B timing');
      const importCall = '    importScripts(scriptFile);';
      if (!loopMatch[0].includes(importCall)) {
        throw new Error('Per-file service-worker import loop did not contain its expected import call');
      }
      source = source.replace(arrayMatch[0],
        'const __blbProfileBootstrapAt = performance.now();\n'
        + 'const __blbProfilePhases = [];\n'
        + arrayMatch[0]);
      source = source.replace(importCall,
        '    const __blbImportStartedAt = performance.now();\n'
        + importCall + '\n'
        + "    __blbProfilePhases.push({ phase: 'service-worker-importScript', script: scriptFile, durationMs: performance.now() - __blbImportStartedAt });");
      const updatedLoopMatch = source.match(/for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{[\s\S]*?\n  \}\n\}/);
      if (!updatedLoopMatch) throw new Error('Unable to locate instrumented per-file import loop');
      source = source.replace(updatedLoopMatch[0],
        updatedLoopMatch[0] + '\n'
        + 'globalThis.__BLB_PROFILE_STARTUP__ = { bootstrapAt: __blbProfileBootstrapAt, phases: __blbProfilePhases };\n'
        + 'globalThis.__BLB_PROFILE_LOAD__ = { events: [] };');
    }

    const assignmentStart = source.indexOf('async function fetchPackagedJsonAssignment(');
    const assignmentEnd = source.indexOf('\nasync function fetchPackagedGzipJson(', assignmentStart);
    if (assignmentStart < 0 || assignmentEnd <= assignmentStart) {
      throw new Error('Unable to isolate packaged JSON fetch/read/parse helper');
    }
    let assignmentLoader = source.slice(assignmentStart, assignmentEnd);
    const fetchStart = "  const response = await fetch(chrome.runtime.getURL(filename));";
    const fetchEnd = "  const source = await response.text();";
    const extractStart = "  const start = source.indexOf(assignment);";
    const extractEnd = "  const json = source.slice(start + assignment.length, end);";
    const parseLine = assignmentLoader.split('\n').find(line =>
      line.trim().startsWith('return JSON.parse(allowTrailingObjectComma ? json.replace(')
    );
    if (!assignmentLoader.includes(fetchStart) || !assignmentLoader.includes(fetchEnd) || !parseLine) {
      throw new Error('Unable to instrument packaged JSON fetch/read/parse phases');
    }
    assignmentLoader = assignmentLoader.replace(fetchStart,
      "  const __blbFetchStarted = performance.now();\n" + fetchStart);
    assignmentLoader = assignmentLoader.replace("  if (!response.ok) {",
      "  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-fetch', file: filename, durationMs: performance.now() - __blbFetchStarted });\n  if (!response.ok) {");
    assignmentLoader = assignmentLoader.replace(fetchEnd,
      "  const __blbReadStarted = performance.now();\n" + fetchEnd +
      "\n  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-read', file: filename, durationMs: performance.now() - __blbReadStarted });");
    assignmentLoader = assignmentLoader.replace(extractStart,
      "  const __blbExtractStarted = performance.now();\n" + extractStart);
    assignmentLoader = assignmentLoader.replace(extractEnd,
      extractEnd + "\n  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-extract', file: filename, durationMs: performance.now() - __blbExtractStarted });");
    assignmentLoader = assignmentLoader.replace(parseLine,
      "  const __blbParseStarted = performance.now();\n" +
      "  const __blbParsed = JSON.parse(allowTrailingObjectComma ? json.replace(/,(\\s*})$/, '$1') : json);\n" +
      "  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-parse', file: filename, durationMs: performance.now() - __blbParseStarted });\n" +
      "  return __blbParsed;");
    source = source.slice(0, assignmentStart) + assignmentLoader + source.slice(assignmentEnd);
    const gzipStart = source.indexOf('async function fetchPackagedGzipJson(filename) {');
    const gzipEnd = source.indexOf('\nasync function ensureKjvVerseCorpusLoaded()', gzipStart);
    if (gzipStart >= 0 && gzipEnd > gzipStart) {
      let gzipLoader = source.slice(gzipStart, gzipEnd);
      const gzipFetchCall = 'const response = await fetch(chrome.runtime.getURL(filename));';
      const gzipDecodeCall = "const decompressed = response.body.pipeThrough(new DecompressionStream('gzip'));";
      const gzipJsonReturn = 'return await new Response(decompressed).json();';
      if (!gzipLoader.includes(gzipFetchCall)
          || !gzipLoader.includes(gzipDecodeCall)
          || !gzipLoader.includes(gzipJsonReturn)) {
        throw new Error('Unable to instrument gzip fetch/decompress/parse phases');
      }
      gzipLoader = gzipLoader.replace(gzipFetchCall,
        'const __blbGzipFetchStarted = performance.now();\n    ' + gzipFetchCall
        + "\n    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-gzip-fetch', file: filename, durationMs: performance.now() - __blbGzipFetchStarted });");
      gzipLoader = gzipLoader.replace(gzipDecodeCall,
        'const __blbGzipDecodeStarted = performance.now();\n    ' + gzipDecodeCall);
      gzipLoader = gzipLoader.replace(gzipJsonReturn,
        'const __blbDecompressedText = await new Response(decompressed).text();\n'
        + "    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-gzip-decompress-read', file: filename, durationMs: performance.now() - __blbGzipDecodeStarted });\n"
        + '    const __blbJsonParseStarted = performance.now();\n'
        + '    const __blbDecoded = JSON.parse(__blbDecompressedText);\n'
        + "    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-gzip-json-parse', file: filename, durationMs: performance.now() - __blbJsonParseStarted });\n"
        + '    return __blbDecoded;');
      source = source.slice(0, gzipStart) + gzipLoader + source.slice(gzipEnd);
    }
    const fromEntries = "      const wordVerseIndex = Object.fromEntries(wordVerseEntries);";
    source = source.replace(fromEntries,
      "      const __blbIndexBuildStarted = performance.now();\n" + fromEntries +
      "\n      globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'word-verse-index-build', durationMs: performance.now() - __blbIndexBuildStarted });");
    const corpusValidationStart = "      if (!Array.isArray(verseEntries) || verseEntries.length !== 31102) {";
    source = source.replace(corpusValidationStart,
      "      const __blbCorpusValidationStarted = performance.now();\n" + corpusValidationStart);
    const wordIndexValidationStart = "      if (!wordVerseIndex || typeof wordVerseIndex !== 'object'";
    source = source.replace(wordIndexValidationStart,
      "      const __blbWordIndexValidationStarted = performance.now();\n" + wordIndexValidationStart);
    const verseAssignment = "      self.KJV_CORPUS_VERSES = verseEntries;";
    source = source.replace(verseAssignment,
      "      globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'corpus-data-validation', durationMs: performance.now() - __blbCorpusValidationStarted });\n" + verseAssignment);
    const wordIndexAssignment = "      self.KJV_CORPUS_WORD_VERSE_INDEX = wordVerseIndex;";
    source = source.replace(wordIndexAssignment,
      "      globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'word-index-validation', durationMs: performance.now() - __blbWordIndexValidationStarted });\n" + wordIndexAssignment);
    const rangeCall = "    const corpusRange = findKjvVerseRangeForSelection(source);";
    source = source.replace(rangeCall,
      "    const __blbRangeStarted = performance.now();\n" + rangeCall +
      "\n    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'downstream-corpus-classification', durationMs: performance.now() - __blbRangeStarted });");
    const shortPhraseCall = "if (findExactKjvPhraseInLoadedCorpus(shortPhraseWords)) {";
    if (source.includes(shortPhraseCall)) {
      source = source.replace(shortPhraseCall,
        "const __blbShortPhraseStarted = performance.now();\n"
        + "const __blbShortPhraseMatch = findExactKjvPhraseInLoadedCorpus(shortPhraseWords);\n"
        + "globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'short-whitelist-exact-verification', durationMs: performance.now() - __blbShortPhraseStarted });\n"
        + "if (__blbShortPhraseMatch) {");
    }
    const criteriaExtractionCall = "passageQuery = extractKjvPassageSearchQuery(remainingText, excludedVerseTexts);";
    if (source.includes(criteriaExtractionCall)) {
      source = source.replace(criteriaExtractionCall,
        "const __blbCriteriaExtractionStarted = performance.now();\n"
        + criteriaExtractionCall + "\n"
        + "globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'criteria-passage-extraction', durationMs: performance.now() - __blbCriteriaExtractionStarted });");
    }
    fs.writeFileSync(backgroundPath, source);
  };
  instrument(variants.baseline);
  instrument(variants.candidate);

  const measureColdRun = async (extensionDir, variant, repetition) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        '--headless=new',
        '--disable-extensions-except=' + extensionDir,
        '--load-extension=' + extensionDir,
        '--no-first-run',
        '--no-default-browser-check'
      ]
    });
    try {
      let [worker] = context.serviceWorkers();
      if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
      await worker.evaluate(async () => {
        const deadline = performance.now() + 10000;
        while (!globalThis.__BLB_PROFILE_STARTUP__ && performance.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        if (!globalThis.__BLB_PROFILE_STARTUP__) {
          throw new Error('Service-worker startup instrumentation was not initialized before measurement');
        }
      });
      return await worker.evaluate(async ({ variant, repetition }) => {
        const startup = globalThis.__BLB_PROFILE_STARTUP__;
        if (!startup || !Array.isArray(startup.phases)) {
          throw new Error('Service-worker startup timing instrumentation was not initialized');
        }
        const startupToFirstEvaluationMs = performance.now() - startup.bootstrapAt;
        const importPhases = startup.phases.filter(phase => phase.phase === 'service-worker-importScript');
        const importScriptsMs = importPhases.reduce((sum, phase) => sum + phase.durationMs, 0);
        const corpusLoadedAtStartup = typeof KJV_CORPUS_VERSES !== 'undefined'
          && typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined';
        const wordVocabularyLoadedAtStartup = KJV_CORPUS_WORD_INDEX instanceof Set;

        const referenceStartedAt = performance.now();
        const reference = await classifySelectionForBlb('John 3:16');
        const referenceOnlyMs = performance.now() - referenceStartedAt;
        const wordVocabularyLoadedAfterReference = KJV_CORPUS_WORD_INDEX instanceof Set;

        const wordStartedAt = performance.now();
        const word = await classifySelectionForBlb('grace');
        const singleWordMs = performance.now() - wordStartedAt;
        const wordVocabularyLoadedAfterSingleWord = KJV_CORPUS_WORD_INDEX instanceof Set;
        const corpusStillLoadedAfterFastPaths = typeof KJV_CORPUS_VERSES !== 'undefined'
          && typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined';

        // Both current-main and candidate use the short-phrase whitelist:
        // verify against normalized verse text without loading either large index.
        // The A/B comparison measures startup and deferred indexed-use costs.
        const firstPhraseStartedAt = performance.now();
        const phrase = await classifySelectionForBlb('God is love');
        const firstPhraseUseMs = performance.now() - firstPhraseStartedAt;
        const firstUseProfileEvents = [...(globalThis.__BLB_PROFILE_LOAD__?.events || [])];
        const afterFirstPhrase = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };

        // A longer exact passage needs the indexed word→verse resolver. This
        // measures the deferred index load separately from the short-phrase path.
        const deferredStartedAt = performance.now();
        const passage = await classifySelectionForBlb('For God so loved the world');
        const deferredWordIndexUseMs = performance.now() - deferredStartedAt;
        const deferredUseProfileEvents = [...(globalThis.__BLB_PROFILE_LOAD__?.events || [])];
        const afterDeferredUse = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };

        const warmStartedAt = performance.now();
        const warmPassage = await classifySelectionForBlb('For God so loved the world');
        const warmCorpusUseMs = performance.now() - warmStartedAt;
        const warmUseProfileEvents = [...(globalThis.__BLB_PROFILE_LOAD__?.events || [])];

        return {
          variant,
          repetition,
          startupToFirstEvaluationMs,
          importScriptsMs,
          importedScripts: importPhases.map(phase => ({
            script: phase.script,
            durationMs: phase.durationMs
          })),
          corpusLoadedAtStartup,
          wordVocabularyLoadedAtStartup,
          wordVocabularyLoadedAfterReference,
          wordVocabularyLoadedAfterSingleWord,
          corpusStillLoadedAfterFastPaths,
          afterFirstPhrase,
          afterDeferredUse,
          referenceType: reference.type,
          wordType: word.type,
          passageType: passage.type,
          warmPassageType: warmPassage.type,
          phraseType: phrase.type,
          phraseQuery: phrase.kjvPassageQuery || phrase.text,
          passageRef: passage.directRef ? {
            book: passage.directRef.book,
            chapter: passage.directRef.chapter,
            from: passage.directRef.from,
            to: passage.directRef.to
          } : null,
          referenceOnlyMs,
          singleWordMs,
          firstCorpusUseMs: firstPhraseUseMs,
          firstUseProfileEvents,
          firstPhraseUseMs,
          deferredWordIndexUseMs,
          deferredUseProfileEvents,
          warmCorpusUseMs,
          warmUseProfileEvents
        };
      }, { variant, repetition });
    } finally {
      await context.close();
    }
  };

  const performanceOutputPath = process.env.BLB_PERF_OUTPUT || path.join(repoRoot, 'blb-corpus-ab-results.jsonl');
  fs.mkdirSync(path.dirname(performanceOutputPath), { recursive: true });
  const { samples, seenSamples } = readCorpusAbCheckpoint(performanceOutputPath, baselineSha);
  // Strip any stale summary line while preserving every validated raw sample.
  fs.writeFileSync(performanceOutputPath, samples.map(sample => JSON.stringify({
    scenario:'kjv-short-whitelist-first-use-ab', baselineSha, sample
  })).join('\n') + (samples.length ? '\n' : ''));
  try {
    for (let repetition = 1; repetition <= 15; repetition++) {
      const order = repetition % 2 === 1
        ? ['baseline', 'candidate']
        : ['candidate', 'baseline'];
      for (const variant of order) {
        const key = variant + '|' + repetition;
        if (seenSamples.has(key)) {
          console.log('BLB_CORPUS_AB_REUSE ' + key);
          continue;
        }
        const sample = await measureColdRun(variants[variant], variant, repetition);
        samples.push(sample);
        seenSamples.add(key);
        // Save each completed baseline/candidate observation immediately.
        fs.appendFileSync(performanceOutputPath, JSON.stringify({
          scenario:'kjv-short-whitelist-first-use-ab',
          baselineSha,
          sample
        }) + '\n');
        console.log('BLB_CORPUS_AB_SAMPLE ' + JSON.stringify(sample));
      }
    }
    if (samples.length !== 30 || seenSamples.size !== 30) {
      throw new Error('Corpus A/B checkpoint is incomplete: ' + samples.length + '/30 observations.');
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const summarize = variant => {
    const rows = samples.filter(sample => sample.variant === variant);
    return {
      repetitions: rows.length,
      startupToFirstEvaluationMs: median(rows.map(row => row.startupToFirstEvaluationMs)),
      importScriptsMs: median(rows.map(row => row.importScriptsMs)),
      referenceOnlyMs: median(rows.map(row => row.referenceOnlyMs)),
      singleWordMs: median(rows.map(row => row.singleWordMs)),
      startupPlusReferenceMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.referenceOnlyMs)),
      startupPlusSingleWordMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.singleWordMs)),
      firstCorpusUseMs: median(rows.map(row => row.firstCorpusUseMs)),
      firstPhraseUseMs: median(rows.map(row => row.firstPhraseUseMs)),
      deferredWordIndexUseMs: median(rows.map(row => row.deferredWordIndexUseMs)),
      warmCorpusUseMs: median(rows.map(row => row.warmCorpusUseMs)),
      startupPlusFirstPhraseMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.firstPhraseUseMs)),
      firstPhrasePlusDeferredMs: median(rows.map(row => row.firstPhraseUseMs + row.deferredWordIndexUseMs)),
      startupPlusFirstPhrasePlusDeferredMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.firstPhraseUseMs + row.deferredWordIndexUseMs))
    };
  };
  const metricValue = (sample, key) => {
    if (key === 'startupPlusReferenceMs') return sample.startupToFirstEvaluationMs + sample.referenceOnlyMs;
    if (key === 'startupPlusSingleWordMs') return sample.startupToFirstEvaluationMs + sample.singleWordMs;
    if (key === 'startupPlusFirstPhraseMs') return sample.startupToFirstEvaluationMs + sample.firstPhraseUseMs;
    if (key === 'firstPhrasePlusDeferredMs') return sample.firstPhraseUseMs + sample.deferredWordIndexUseMs;
    if (key === 'startupPlusFirstPhrasePlusDeferredMs') return sample.startupToFirstEvaluationMs + sample.firstPhraseUseMs + sample.deferredWordIndexUseMs;
    return sample[key];
  };
  const metricKeys = [
    'startupToFirstEvaluationMs',
    'importScriptsMs',
    'firstPhraseUseMs',
    'deferredWordIndexUseMs',
    'warmCorpusUseMs',
    'referenceOnlyMs',
    'singleWordMs',
    'startupPlusReferenceMs',
    'startupPlusSingleWordMs',
    'startupPlusFirstPhraseMs',
    'firstPhrasePlusDeferredMs',
    'startupPlusFirstPhrasePlusDeferredMs'
  ];
  const pairedChanges = Object.fromEntries(metricKeys.map(key => {
    const pairs = [];
    for (let repetition = 1; repetition <= 15; repetition++) {
      const baseline = samples.find(row => row.variant === 'baseline' && row.repetition === repetition);
      const candidate = samples.find(row => row.variant === 'candidate' && row.repetition === repetition);
      if (!baseline || !candidate) continue;
      const before = metricValue(baseline, key);
      const after = metricValue(candidate, key);
      pairs.push({
        repetition,
        baselineMs:before,
        candidateMs:after,
        deltaMs:after-before,
        percentChange:before ? (after-before)/before*100 : null
      });
    }
    const deltas = pairs.map(pair => pair.deltaMs);
    const percentages = pairs.map(pair => pair.percentChange).filter(Number.isFinite);
    return [key, {
      pairs:pairs.length,
      medianDeltaMs:median(deltas),
      medianPercentChange:median(percentages),
      improvedPairs:pairs.filter(pair => pair.deltaMs < 0).length,
      paired:pairs
    }];
  }));
  const summary = {
    baselineSha,
    baseline: summarize('baseline'),
    candidate: summarize('candidate'),
    pairedChanges,
    rawSamples: samples
  };
  const output = JSON.stringify({ scenario: 'kjv-short-whitelist-first-use-ab', ...summary });
  fs.appendFileSync(performanceOutputPath, output + '\n');
  console.log('BLB_CORPUS_AB_OUTPUT ' + performanceOutputPath);
  console.log('BLB_CORPUS_AB_SUMMARY ' + output);

  for (const sample of samples) {
    expect(sample.referenceType).toBe('REFERENCE');
    expect(sample.wordType).toBe('KJV_WORD');
    expect(sample.passageType).toBe('KJV_REFERENCE_RANGE');
    // The lazy-loading experiment must preserve the baseline classification
    // for both variants; only the data-loading timing is allowed to differ.
    expect(sample.phraseType).toBe('KJV_PASSAGE');
    expect(sample.phraseQuery).toBe('"god is love"');
    expect(sample.passageRef).toEqual({ book: 'john', chapter: 3, from: 16, to: 16 });
    // Both variants inherit the already-merged short-whitelist fast path:
    // neither loads verse entries or the word index for this exact short phrase.
    // The later indexed passage request still loads both datasets.
    expect(sample.corpusLoadedAtStartup).toBe(false);
    expect(sample.corpusStillLoadedAfterFastPaths).toBe(false);
    expect(sample.wordVocabularyLoadedAtStartup).toBe(false);
    expect(sample.wordVocabularyLoadedAfterReference).toBe(false);
    expect(sample.wordVocabularyLoadedAfterSingleWord).toBe(true);
    expect(sample.afterFirstPhrase.versesLoaded).toBe(false);
    expect(sample.afterDeferredUse.versesLoaded).toBe(true);
    expect(sample.afterDeferredUse.wordIndexLoaded).toBe(true);
    // Only the candidate bypasses verse-corpus loading for the curated
    // whitelist phrase. Both variants defer the word and phrase indexes.
    expect(sample.afterFirstPhrase.wordIndexLoaded).toBe(false);
    expect(sample.afterFirstPhrase.phraseIndexLoaded).toBe(false);
    // The longer exact passage loads the word index, but not the phrase index.
    expect(sample.afterDeferredUse.phraseIndexLoaded).toBe(false);
    expect(sample.warmPassageType).toBe('KJV_REFERENCE_RANGE');
  }
});

test('measures whether explicit-reference residual classification requires the phrase index', async ({ extensionWorker }) => {
  const selectionText = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
  const comparison = await extensionWorker.evaluate(async source => {
    const originalLoader = ensureKjvPhraseIndexLoaded;
    const originalIndex = KJV_CORPUS_PHRASE_INDEX;
    try {
      // First run without loading the generated phrase candidate index.
      globalThis.ensureKjvPhraseIndexLoaded = async () => {};
      const withoutPhraseIndex = await classifySelectionForBlb(source);
      const phraseIndexStayedUnloaded = !KJV_CORPUS_PHRASE_INDEX;

      // Restore the real loader, explicitly load the index, then compare
      // against the established indexed-corpus result. The optimized path
      // intentionally does not request this loader itself.
      globalThis.ensureKjvPhraseIndexLoaded = originalLoader;
      await ensureKjvPhraseIndexLoaded();
      const withPhraseIndex = await classifySelectionForBlb(source);
      const summarize = result => ({
        valid: !!result?.valid,
        type: String(result?.type || ''),
        refs: Array.isArray(result?.refs) ? result.refs.map(ref => JSON.stringify(ref)) : [],
        kjvPassageQuery: String(result?.kjvPassageQuery || '')
      });
      return {
        phraseIndexStayedUnloaded,
        withoutPhraseIndex: summarize(withoutPhraseIndex),
        withPhraseIndex: summarize(withPhraseIndex),
        phraseIndexLoadedAfterComparison: !!KJV_CORPUS_PHRASE_INDEX
      };
    } finally {
      globalThis.ensureKjvPhraseIndexLoaded = originalLoader;
      if (!originalIndex && KJV_CORPUS_PHRASE_INDEX) {
        // Keep the real loaded index intact for the remainder of this worker.
      }
    }
  }, selectionText);

  console.log('BLB_PHRASE_INDEX_REFERENCE_COMPARISON ' + JSON.stringify(comparison));
  expect(comparison.phraseIndexStayedUnloaded).toBe(true);
  expect(comparison.phraseIndexLoadedAfterComparison).toBe(true);
  expect(comparison.withoutPhraseIndex.valid).toBe(true);
  expect(comparison.withoutPhraseIndex.type).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(comparison.withoutPhraseIndex.refs).toHaveLength(2);
  expect(comparison.withoutPhraseIndex.type).toBe(comparison.withPhraseIndex.type);
  expect(comparison.withoutPhraseIndex.refs).toEqual(comparison.withPhraseIndex.refs);
  expect(comparison.withoutPhraseIndex.kjvPassageQuery).toBe(comparison.withPhraseIndex.kjvPassageQuery);
});


test('profile background service-worker startup with individual versus batched imports', async () => {
  test.skip(process.env.BLB_PROFILE_BACKGROUND_IMPORT_BATCHING !== '1',
    'background import batching is measured only in its dedicated profiling workflow');
  test.setTimeout(20 * 60 * 1000);

  const sampleCount = Number(process.env.BLB_BACKGROUND_IMPORT_PROFILE_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_BACKGROUND_IMPORT_PROFILE_OUTPUT ||
    path.join(__dirname, '../../test-results/background-import-profile.jsonl')
  );
  const sourceExtensionPath = path.resolve(
    process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension')
  );
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_BACKGROUND_IMPORT_PROFILE_SAMPLES must be an integer of at least 11');
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-background-import-profile-'));
  const variants = {
    individual: path.join(tempRoot, 'individual'),
    batched: path.join(tempRoot, 'batched')
  };
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  let expectedImportNames = null;

  try {
    for (const [variant, extensionDir] of Object.entries(variants)) {
      fs.cpSync(sourceExtensionPath, extensionDir, { recursive: true });
      const backgroundPath = path.join(extensionDir, 'background.js');
      let source = fs.readFileSync(backgroundPath, 'utf8');
      const arrayMatch = source.match(/^\uFEFF?\s*const BLB_BACKGROUND_STARTUP_IMPORTS\s*=\s*(\[[\s\S]*?\]);/);
      const loopMatch = source.match(/for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/);
      if (!arrayMatch || !loopMatch) {
        throw new Error('Unable to locate the ordered background startup imports for A/B profiling');
      }
      const scriptNames = [...arrayMatch[1].matchAll(/['"]([^'"]+\.js)['"]/g)].map(match => match[1]);
      if (!scriptNames.length || new Set(scriptNames).size !== scriptNames.length) {
        throw new Error('Expected a non-empty, duplicate-free ordered background import list');
      }
      if (expectedImportNames && JSON.stringify(scriptNames) !== JSON.stringify(expectedImportNames)) {
        throw new Error('Background import list differs between profiling variants');
      }
      expectedImportNames = scriptNames;

      source = source.replace(arrayMatch[0],
        'const __BLB_IMPORT_PROFILE_BOOTSTRAP_AT = performance.now();\n' + arrayMatch[0]);

      let replacement;
      if (variant === 'individual') {
        replacement = [
          'const __BLB_IMPORT_PROFILE_PHASES = [];',
          'for (const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS) {',
          '  const __blbImportStartedAt = performance.now();',
          '  try { importScripts(scriptFile); }',
          "  catch (error) { console.error('KJV Scripture Tools background startup import failed:', scriptFile, error); throw error; }",
          '  __BLB_IMPORT_PROFILE_PHASES.push({ script:scriptFile, durationMs:performance.now() - __blbImportStartedAt });',
          '}',
          'globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__ = {',
          "  mode:'individual',",
          '  bootstrapAt:__BLB_IMPORT_PROFILE_BOOTSTRAP_AT,',
          '  importCount:__BLB_IMPORT_PROFILE_PHASES.length,',
          '  importDurationMs:__BLB_IMPORT_PROFILE_PHASES.reduce((sum, phase) => sum + phase.durationMs, 0),',
          '  phases:__BLB_IMPORT_PROFILE_PHASES',
          '};'
        ].join('\n') + '\n';
      } else {
        replacement = [
          'const __BLB_IMPORT_PROFILE_STARTED_AT = performance.now();',
          'try { importScripts(...BLB_BACKGROUND_STARTUP_IMPORTS); }',
          "catch (error) { console.error('KJV Scripture Tools batched background startup imports failed:', BLB_BACKGROUND_STARTUP_IMPORTS, error); throw error; }",
          'globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__ = {',
          "  mode:'batched',",
          '  bootstrapAt:__BLB_IMPORT_PROFILE_BOOTSTRAP_AT,',
          '  importCount:BLB_BACKGROUND_STARTUP_IMPORTS.length,',
          '  importDurationMs:performance.now() - __BLB_IMPORT_PROFILE_STARTED_AT,',
          '  phases:[]',
          '};'
        ].join('\n') + '\n';
      }
      source = source.replace(loopMatch[0], replacement);
      fs.writeFileSync(backgroundPath, source);
    }

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, '');
    const samples = [];

    const measure = async (variant, repetition) => {
      const extensionDir = variants[variant];
      const context = await chromium.launchPersistentContext('', {
        channel: 'chromium',
        headless: true,
        args: [
          '--headless=new',
          '--disable-extensions-except=' + extensionDir,
          '--load-extension=' + extensionDir,
          '--no-first-run',
          '--no-default-browser-check'
        ]
      });
      try {
        let [worker] = context.serviceWorkers();
        if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
        const result = await worker.evaluate(async () => {
          const deadline = performance.now() + 10000;
          while (!globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__ && performance.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 5));
          }
          const profile = globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__;
          if (!profile) throw new Error('Background import profile was not initialized');
          return {
            mode: profile.mode,
            startupToFirstEvaluationMs: performance.now() - profile.bootstrapAt,
            importDurationMs: profile.importDurationMs,
            importCount: profile.importCount,
            phases: Array.isArray(profile.phases) ? profile.phases.map(phase => ({
              script: phase.script,
              durationMs: phase.durationMs
            })) : [],
            requiredFunctionsAvailable:
              typeof classifySelectionForBlb === 'function' &&
              typeof resolveBibleReference === 'function' &&
              Array.isArray(BOOKS),
            vocabularyDeferred: !(KJV_CORPUS_WORD_INDEX instanceof Set)
          };
        });
        expect(result.mode).toBe(variant);
        expect(result.importCount).toBe(expectedImportNames.length);
        expect(result.phases).toHaveLength(variant === 'individual' ? expectedImportNames.length : 0);
        if (variant === 'individual') {
          expect(result.phases.every(phase =>
            typeof phase.script === 'string' && Number.isFinite(phase.durationMs) &&
            phase.durationMs >= 0)).toBe(true);
        }
        expect(result.requiredFunctionsAvailable).toBe(true);
        expect(result.vocabularyDeferred).toBe(true);
        expect(Number.isFinite(result.startupToFirstEvaluationMs)).toBe(true);
        expect(Number.isFinite(result.importDurationMs)).toBe(true);
        return { variant, repetition, ...result };
      } finally {
        await context.close();
      }
    };

    for (let repetition = 1; repetition <= sampleCount; repetition++) {
      const order = repetition % 2 === 1
        ? ['individual', 'batched']
        : ['batched', 'individual'];
      for (const variant of order) {
        const sample = await measure(variant, repetition);
        samples.push(sample);
        fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
        console.log('BLB_BACKGROUND_IMPORT_PROFILE_SAMPLE ' + JSON.stringify(sample));
      }
    }

    const summarize = variant => {
      const rows = samples.filter(sample => sample.variant === variant);
      return {
        repetitions: rows.length,
        startupToFirstEvaluationMs: median(rows.map(row => row.startupToFirstEvaluationMs)),
        importDurationMs: median(rows.map(row => row.importDurationMs))
      };
    };
    const paired = [];
    for (let repetition = 1; repetition <= sampleCount; repetition++) {
      const individual = samples.find(row => row.variant === 'individual' && row.repetition === repetition);
      const batched = samples.find(row => row.variant === 'batched' && row.repetition === repetition);
      if (!individual || !batched) continue;
      paired.push({
        repetition,
        individualImportMs: individual.importDurationMs,
        batchedImportMs: batched.importDurationMs,
        importDeltaMs: batched.importDurationMs - individual.importDurationMs,
        individualStartupMs: individual.startupToFirstEvaluationMs,
        batchedStartupMs: batched.startupToFirstEvaluationMs,
        startupDeltaMs: batched.startupToFirstEvaluationMs - individual.startupToFirstEvaluationMs
      });
    }
    const report = {
      samplesPerVariant: sampleCount,
      importedScriptCount: 12,
      individual: summarize('individual'),
      batched: summarize('batched'),
      paired: {
        repetitions: paired.length,
        medianImportDeltaMs: median(paired.map(row => row.importDeltaMs)),
        medianStartupDeltaMs: median(paired.map(row => row.startupDeltaMs)),
        importImprovedPairs: paired.filter(row => row.importDeltaMs < 0).length,
        startupImprovedPairs: paired.filter(row => row.startupDeltaMs < 0).length,
        rows: paired
      }
    };
    console.log('BLB_BACKGROUND_IMPORT_PROFILE_SUMMARY ' + JSON.stringify(report));
    expect(samples).toHaveLength(sampleCount * 2);
    expect(paired).toHaveLength(sampleCount);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});


test('profile background worker top-level execution separately from startup imports', async () => {
  test.skip(process.env.BLB_PROFILE_BACKGROUND_WORKER_TOP_LEVEL !== '1',
    'background worker top-level profiling runs only in its dedicated workflow');
  test.setTimeout(20 * 60 * 1000);

  const sampleCount = Number(process.env.BLB_BACKGROUND_WORKER_PROFILE_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_BACKGROUND_WORKER_PROFILE_OUTPUT ||
    path.join(__dirname, '../../test-results/background-worker-top-level-profile.jsonl')
  );
  const sourceExtensionPath = path.resolve(
    process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension')
  );
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_BACKGROUND_WORKER_PROFILE_SAMPLES must be an integer of at least 11');
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-background-worker-profile-'));
  const extensionDir = path.join(tempRoot, 'instrumented-extension');
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  try {
    fs.cpSync(sourceExtensionPath, extensionDir, { recursive: true });
    const backgroundPath = path.join(extensionDir, 'background.js');
    let source = fs.readFileSync(backgroundPath, 'utf8');
    const importArrayMatch = source.match(/const BLB_BACKGROUND_STARTUP_IMPORTS\s*=\s*(\[[\s\S]*?\]);/);
    const expectedImportCount = importArrayMatch
      ? [...importArrayMatch[1].matchAll(/[\"']([^\"']+\.js)[\"']/g)].length
      : 0;
    if (!expectedImportCount) throw new Error('Unable to determine the background startup import count');
    const importLoop = /for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/;
    if (!source.includes('const BLB_BACKGROUND_STARTUP_IMPORTS = [') || !importLoop.test(source)) {
      throw new Error('Unable to locate background startup import block for instrumentation');
    }
    source = 'globalThis.__BLB_BACKGROUND_PROFILE_STARTED_AT__ = performance.now();\n' + source;
    source = source.replace(importLoop, match =>
      match + '\nglobalThis.__BLB_BACKGROUND_PROFILE_IMPORTS_FINISHED_AT__ = performance.now();'
    );
    source += '\nglobalThis.__BLB_BACKGROUND_PROFILE_SCRIPT_FINISHED_AT__ = performance.now();\n';
    fs.writeFileSync(backgroundPath, source);

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, '');
    const samples = [];

    for (let repetition = 1; repetition <= sampleCount; repetition++) {
      const context = await chromium.launchPersistentContext('', {
        channel: 'chromium',
        headless: true,
        args: [
          '--headless=new',
          '--disable-extensions-except=' + extensionDir,
          '--load-extension=' + extensionDir,
          '--no-first-run',
          '--no-default-browser-check'
        ]
      });
      try {
        let [worker] = context.serviceWorkers();
        if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
        const sample = await worker.evaluate(async repetitionNumber => {
          const deadline = performance.now() + 10000;
          while (
            (!Number.isFinite(globalThis.__BLB_BACKGROUND_PROFILE_STARTED_AT__) ||
             !Number.isFinite(globalThis.__BLB_BACKGROUND_PROFILE_IMPORTS_FINISHED_AT__) ||
             !Number.isFinite(globalThis.__BLB_BACKGROUND_PROFILE_SCRIPT_FINISHED_AT__)) &&
            performance.now() < deadline
          ) {
            await new Promise(resolve => setTimeout(resolve, 5));
          }
          const startedAt = globalThis.__BLB_BACKGROUND_PROFILE_STARTED_AT__;
          const importsFinishedAt = globalThis.__BLB_BACKGROUND_PROFILE_IMPORTS_FINISHED_AT__;
          const scriptFinishedAt = globalThis.__BLB_BACKGROUND_PROFILE_SCRIPT_FINISHED_AT__;
          if (![startedAt, importsFinishedAt, scriptFinishedAt].every(Number.isFinite)) {
            throw new Error('Background worker top-level timing markers were not initialized');
          }
          return {
            repetition: repetitionNumber,
            importsMs: importsFinishedAt - startedAt,
            postImportTopLevelMs: scriptFinishedAt - importsFinishedAt,
            totalTopLevelMs: scriptFinishedAt - startedAt,
            importCount: BLB_BACKGROUND_STARTUP_IMPORTS.length,
            requiredFunctionsAvailable:
              typeof classifySelectionForBlb === 'function' &&
              typeof resolveBibleReference === 'function' &&
              Array.isArray(BOOKS),
            vocabularyDeferred: !(KJV_CORPUS_WORD_INDEX instanceof Set)
          };
        }, repetition);
        expect(sample.importCount).toBe(expectedImportCount);
        expect(sample.requiredFunctionsAvailable).toBe(true);
        expect(sample.vocabularyDeferred).toBe(true);
        for (const key of ['importsMs', 'postImportTopLevelMs', 'totalTopLevelMs']) {
          expect(Number.isFinite(sample[key])).toBe(true);
          expect(sample[key]).toBeGreaterThanOrEqual(0);
        }
        samples.push(sample);
        fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
        console.log('BLB_BACKGROUND_WORKER_TOP_LEVEL_SAMPLE ' + JSON.stringify(sample));
      } finally {
        await context.close();
      }
    }

    const report = {
      samples: samples.length,
      importCount: expectedImportCount,
      medianImportsMs: median(samples.map(sample => sample.importsMs)),
      medianPostImportTopLevelMs: median(samples.map(sample => sample.postImportTopLevelMs)),
      medianTotalTopLevelMs: median(samples.map(sample => sample.totalTopLevelMs)),
      samplesData: samples
    };
    console.log('BLB_BACKGROUND_WORKER_TOP_LEVEL_SUMMARY ' + JSON.stringify(report));
    expect(samples).toHaveLength(sampleCount);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});


test('Study search-term cold vocabulary load holds unrelated Study mutations', async ({ extensionPath }) => {
  const outputPath = process.env.BLB_STUDY_QUEUE_PERF_OUTPUT;
  test.skip(!outputPath, 'dedicated Study queue timing audit only');
  test.setTimeout(8 * 60 * 1000);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, '');
  const samples = [];
  const sampleCount = 15;

  for (let repetition = 1; repetition <= sampleCount; repetition++) {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        '--headless=new',
        '--disable-extensions-except=' + extensionPath,
        '--load-extension=' + extensionPath,
        '--no-first-run',
        '--no-default-browser-check'
      ]
    });

    try {
      let [worker] = context.serviceWorkers();
      if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
      const sample = await worker.evaluate(async repetitionNumber => {
        let initialized = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          const { masterEnabled } = await chrome.storage.local.get({ masterEnabled:null });
          if (masterEnabled !== null) {
            initialized = true;
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        if (!initialized) throw new Error('Extension storage did not initialize');
        if (KJV_CORPUS_WORD_INDEX instanceof Set) {
          throw new Error('KJV vocabulary unexpectedly loaded before the cold Study capture');
        }

        const topic = 'Study queue cold vocabulary ' + repetitionNumber + ' ' + Date.now();
        const started = await startStudyTopicFromPopup(topic);
        if (!started?.ok) throw new Error('Could not start Study topic: ' + JSON.stringify(started));

        const originalFetch = globalThis.fetch;
        let vocabularyFetchMs = null;
        globalThis.fetch = async (...args) => {
          const input = args[0];
          const requestUrl = typeof input === 'string' ? input : String(input?.url || '');
          if (!requestUrl.includes('kjv-corpus-word-index.js')) {
            return originalFetch.apply(globalThis, args);
          }
          const fetchStartedAt = performance.now();
          const response = await originalFetch.apply(globalThis, args);
          vocabularyFetchMs = performance.now() - fetchStartedAt;
          return response;
        };

        let coldRecorded;
        let coldQueueProbeAt;
        let coldCaptureMs;
        let coldQueueWaitMs;
        try {
          const coldStartedAt = performance.now();
          const coldCapture = recordStudySearchTerm('grace');
          const coldQueueProbe = runStudyMutation(() => performance.now());
          [coldRecorded, coldQueueProbeAt] = await Promise.all([coldCapture, coldQueueProbe]);
          coldCaptureMs = performance.now() - coldStartedAt;
          coldQueueWaitMs = coldQueueProbeAt - coldStartedAt;
        } finally {
          globalThis.fetch = originalFetch;
        }

        const warmStartedAt = performance.now();
        const warmCapture = recordStudySearchTerm('mercy');
        const warmQueueProbe = runStudyMutation(() => performance.now());
        const [warmRecorded, warmQueueProbeAt] = await Promise.all([warmCapture, warmQueueProbe]);
        return {
          repetition: repetitionNumber,
          vocabularyFetchMs,
          coldCaptureMs,
          coldQueueWaitMs,
          warmCaptureMs: performance.now() - warmStartedAt,
          warmQueueWaitMs: warmQueueProbeAt - warmStartedAt,
          coldRecorded,
          warmRecorded,
          vocabularyWords: KJV_CORPUS_WORD_INDEX?.size || 0
        };
      }, repetition);

      expect(sample.vocabularyFetchMs).not.toBeNull();
      expect(sample.coldRecorded).toBe(true);
      expect(sample.warmRecorded).toBe(true);
      expect(sample.vocabularyWords).toBe(12780);
      for (const key of ['vocabularyFetchMs', 'coldCaptureMs', 'coldQueueWaitMs', 'warmCaptureMs', 'warmQueueWaitMs']) {
        expect(Number.isFinite(sample[key])).toBe(true);
        expect(sample[key]).toBeGreaterThanOrEqual(0);
      }
      samples.push(sample);
      fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
      console.log('BLB_STUDY_QUEUE_COLD_VOCABULARY_SAMPLE ' + JSON.stringify(sample));
    } finally {
      await context.close();
    }
  }

  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const p95 = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(sorted.length * 0.95) - 1];
  };
  const report = {
    samples: samples.length,
    medianVocabularyFetchMs: median(samples.map(sample => sample.vocabularyFetchMs)),
    medianColdCaptureMs: median(samples.map(sample => sample.coldCaptureMs)),
    medianColdQueueWaitMs: median(samples.map(sample => sample.coldQueueWaitMs)),
    p95ColdQueueWaitMs: p95(samples.map(sample => sample.coldQueueWaitMs)),
    medianWarmCaptureMs: median(samples.map(sample => sample.warmCaptureMs)),
    medianWarmQueueWaitMs: median(samples.map(sample => sample.warmQueueWaitMs)),
    pairedColdMinusWarmQueueWaitMs: median(samples.map(sample => sample.coldQueueWaitMs - sample.warmQueueWaitMs))
  };
  console.log('BLB_STUDY_QUEUE_COLD_VOCABULARY_SUMMARY ' + JSON.stringify(report));
  expect(samples).toHaveLength(sampleCount);
});


test('Study UI state aggregation queue wait scales with history', async ({ extensionStorage, extensionWorker }) => {
  const outputPath = process.env.BLB_STUDY_QUEUE_PERF_OUTPUT;
  test.skip(!outputPath, 'dedicated Study queue timing audit only');
  test.setTimeout(4 * 60 * 1000);
  await extensionStorage.clear();

  const historySizes = [10, 50, 100, 250, 500];
  const samplesPerSize = 5;
  const samples = [];
  for (const size of historySizes) {
    const topics = Array.from({ length:size }, (_, index) => 'Queue history topic ' + index);
    const sessions = topics.map((title, index) => ({
      id:'queue-history-' + size + '-' + index,
      title,
      date:'2026-12-15',
      dateLabel:'15 December 2026',
      refs:[],
      strongs:[],
      searchTerms:[],
      notes:[]
    }));
    await extensionStorage.set({
      studySessions:sessions,
      studyTopics:topics,
      currentStudySessionId:null,
      studyPausedTopic:'',
      studyPauseReason:''
    });
    await extensionWorker.evaluate(async () => { await pendingStudyMutation; });

    for (let repetition = 1; repetition <= samplesPerSize; repetition++) {
      const sample = await extensionWorker.evaluate(async ({ historySize, sampleNumber }) => {
        const startedAt = performance.now();
        const statePromise = getStudyUiState();
        const queueProbe = runStudyMutation(() => performance.now());
        const [state, queueProbeAt] = await Promise.all([statePromise, queueProbe]);
        return {
          scenario:'study-ui-state-aggregation',
          historySize,
          repetition:sampleNumber,
          topicCount:state.topics.length,
          queueWaitMs:queueProbeAt - startedAt
        };
      }, { historySize:size, sampleNumber:repetition });
      expect(sample.topicCount).toBe(size);
      expect(Number.isFinite(sample.queueWaitMs)).toBe(true);
      expect(sample.queueWaitMs).toBeGreaterThanOrEqual(0);
      samples.push(sample);
      fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
      console.log('BLB_STUDY_UI_QUEUE_SAMPLE ' + JSON.stringify(sample));
    }
  }

  for (const size of historySizes) {
    const values = samples.filter(sample => sample.historySize === size).map(sample => sample.queueWaitMs).sort((a,b) => a-b);
    console.log('BLB_STUDY_UI_QUEUE_SUMMARY ' + JSON.stringify({
      historySize:size,
      samples:values.length,
      medianQueueWaitMs:values[Math.floor(values.length / 2)],
      maxQueueWaitMs:values[values.length - 1]
    }));
  }
  expect(samples).toHaveLength(historySizes.length * samplesPerSize);
});


test('Study start and stop alarm refresh queue wait', async ({ extensionStorage, extensionWorker }) => {
  const outputPath = process.env.BLB_STUDY_QUEUE_PERF_OUTPUT;
  test.skip(!outputPath, 'dedicated Study queue timing audit only');
  test.setTimeout(3 * 60 * 1000);
  await extensionStorage.clear();

  const samples = [];
  for (let repetition = 1; repetition <= 7; repetition++) {
    const sample = await extensionWorker.evaluate(async sampleNumber => {
      const startAt = performance.now();
      const startPromise = startStudyTopicFromPopup('Queue alarm timing ' + sampleNumber);
      const startProbe = runStudyMutation(() => performance.now());
      const [started, startProbeAt] = await Promise.all([startPromise, startProbe]);

      const stopAt = performance.now();
      const stopPromise = stopStudyRecording();
      const stopProbe = runStudyMutation(() => performance.now());
      const [stopped, stopProbeAt] = await Promise.all([stopPromise, stopProbe]);
      return {
        scenario:'study-start-stop-alarm-queue',
        repetition:sampleNumber,
        startQueueWaitMs:startProbeAt - startAt,
        stopQueueWaitMs:stopProbeAt - stopAt,
        startSucceeded:started?.ok === true,
        stopSucceeded:stopped?.ok === true
      };
    }, repetition);
    expect(sample.startSucceeded).toBe(true);
    expect(sample.stopSucceeded).toBe(true);
    expect(Number.isFinite(sample.startQueueWaitMs)).toBe(true);
    expect(Number.isFinite(sample.stopQueueWaitMs)).toBe(true);
    samples.push(sample);
    fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
    console.log('BLB_STUDY_ALARM_QUEUE_SAMPLE ' + JSON.stringify(sample));
  }

  const median = values => {
    const sorted = [...values].sort((a,b) => a-b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  console.log('BLB_STUDY_ALARM_QUEUE_SUMMARY ' + JSON.stringify({
    samples:samples.length,
    medianStartQueueWaitMs:median(samples.map(sample => sample.startQueueWaitMs)),
    medianStopQueueWaitMs:median(samples.map(sample => sample.stopQueueWaitMs))
  }));
  expect(samples).toHaveLength(7);
});


test('mixed explicit-reference selections route unique residual KJV wording directly to its verse', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const originalOpen = openBlbDestination;
    const destinations = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({url, activeIfNew, activateExisting});
    };
    try {
      await openSelectedPdfBibleRefs('Romans 3:23 and young man named Eutychus', {
        activeIfNew:true,
        activateExisting:true
      });
      return {destinations};
    } finally {
      openBlbDestination = originalOpen;
    }
  });

  expect(result.destinations.map(item => item.url)).toEqual([
    expect.stringMatching(/\/kjv\/rom\/3\/23\/$/),
    expect.stringMatching(/\/kjv\/act\/20\/9\/$/)
  ]);
  expect(result.destinations[0].activeIfNew).toBe(true);
  expect(result.destinations[0].activateExisting).toBe(true);
  expect(result.destinations[1].activeIfNew).toBe(false);
  expect(result.destinations[1].activateExisting).toBe(false);
});

test('multi-reference selections route unique residual KJV wording directly while preserving MultiVerse', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({url, activeIfNew, activateExisting});
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs('Romans 3:23, John 3:16, and young man named Eutychus', {
        activeIfNew:true,
        activateExisting:true
      });
      return {destinations, multiVerseCalls};
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
  });

  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.destinations.map(item => item.url)).toEqual([
    expect.stringMatching(/\/kjv\/act\/20\/9\/$/)
  ]);
  expect(result.destinations[0].activeIfNew).toBe(false);
  expect(result.destinations[0].activateExisting).toBe(false);
});

test('Grace Life mixed-reference paragraph preserves clean residual wording', async ({ extensionWorker }) => {
  const selection = 'The Exercise of Godliness\n\nScripture tells us to “exercise thyself unto godliness” (1 Timothy 4:7). This isn’t a passive suggestion—it’s an active command. Godliness requires work, effort, and intentionality. Just as someone committed to physical fitness doesn’t accidentally stumble into peak condition, believers don’t accidentally grow in spiritual maturity.\n\nThe Apostle Paul instructs us to “work out your own salvation with fear and trembling” (Philippians 2:12). This isn’t about earning salvation—that’s a free gift of God’s grace—but about taking the life Christ has placed within us and manifesting it outwardly through our actions, attitudes, and relationships.';
  const result = await extensionWorker.evaluate(async selectionText => {
    const decision = await classifySelectionForBlb(selectionText);
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({url, activeIfNew, activateExisting});
      return {ok:true};
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs(selectionText, {activeIfNew:true, activateExisting:true});
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
    return {
      type:decision.type,
      refs:(decision.refs || []).map(ref => String(ref.book) + ' ' + ref.chapter + ':' + ref.from),
      remainingText:decision.remainingText || '',
      query:decision.kjvPassageQuery || '',
      destinations,
      multiVerseCalls
    };
  }, selection);

  expect(result.type).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.refs.map(ref => ref.toLowerCase())).toEqual(['1 timothy 4:7', 'philippians 2:12']);
  expect(result.remainingText).not.toMatch(/\+\+\+|\(\s*\)/);
  expect(result.query).not.toMatch(/\+\+\+|\(\s*\)/);
  expect(result.remainingText).toContain('This isn’t a passive suggestion');
  expect(result.remainingText).toContain('This isn’t about earning salvation');
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/1ti/4/7/'),
    expect.stringContaining('/kjv/phl/2/12/')
  ]));
  const criteria = result.destinations.find(item => item.url.includes('Criteria='));
  expect(criteria).toBeTruthy();
  expect(decodeURIComponent(criteria.url)).not.toMatch(/\+\+\+|\(\s*\)/);
});
