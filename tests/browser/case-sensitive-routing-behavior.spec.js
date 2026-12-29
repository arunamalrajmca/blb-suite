const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const wordsSource = fs.readFileSync(path.join(root, 'extension/kjv-case-sensitive-words.js'), 'utf8');
const routingSource = fs.readFileSync(path.join(root, 'extension/case-sensitive-routing.js'), 'utf8');
const coreSource = fs.readFileSync(path.join(root, 'extension/case-sensitive-search-core.js'), 'utf8');
const backgroundSource = fs.readFileSync(path.join(root, 'extension/background.js'), 'utf8');

function loadRouting() {
  const context = {};
  context.self = context;
  vm.runInNewContext(wordsSource + String.fromCharCode(10) + 'this.KJV_CASE_SENSITIVE_WORDS = KJV_CASE_SENSITIVE_WORDS;', context, { filename: 'kjv-case-sensitive-words.js' });
  vm.runInNewContext(routingSource, context, { filename: 'case-sensitive-routing.js' });
  return context;
}

test.describe('KJV case-sensitive word-set and routing behavior', () => {
  test('loads the generated word set and preserves lowercase identities', () => {
    const context = loadRouting();
    const words = context.KJV_CASE_SENSITIVE_WORDS;
    expect(words).toBeTruthy();
    expect(typeof words.size).toBe('number');
    expect(words.size).toBeGreaterThan(900);
    expect(words.has('lord')).toBe(true);
    expect(words.has('jesus')).toBe(true);
    expect(words.has('faith')).toBe(false);
    for (const word of words) {
      expect(word).toBe(word.toLowerCase());
      expect(word.trim()).toBe(word);
    }
  });

  test('routes queries containing a generated case-sensitive word and leaves ordinary words alone', () => {
    const context = loadRouting();
    expect(context.shouldUseCaseSensitiveRouting('LORD')).toBe(true);
    expect(context.shouldUseCaseSensitiveRouting('Jesus')).toBe(true);
    expect(context.shouldUseCaseSensitiveRouting('grace and LORD')).toBe(true);
    expect(context.shouldUseCaseSensitiveRouting('faith')).toBe(false);
    expect(context.shouldUseCaseSensitiveRouting('unlistedword')).toBe(false);
    expect(context.shouldUseCaseSensitiveRouting('   ')).toBe(false);
  });

  test('distinguishes scrambled casing from normal title case and valid LORD possessives', () => {
    const context = loadRouting();
    expect(context.hasScrambledCase('jEsUs')).toBe(true);
    expect(context.hasScrambledCase('loRd')).toBe(true);
    expect(context.hasScrambledCase('Jesus')).toBe(false);
    expect(context.hasScrambledCase('JESUS')).toBe(false);
    expect(context.hasScrambledCase('lord')).toBe(false);
    expect(context.hasScrambledCase("LORD's")).toBe(false);
    expect(context.hasScrambledCase("Lord's")).toBe(false);
  });

  test('parses quoted cs searches without losing the requested capitalization', () => {
    const context = { self: {} };
    vm.runInNewContext(coreSource, context, { filename: 'case-sensitive-search-core.js' });
    const core = context.self.BLBCaseSensitiveCore;
    const parsed = core.parseCaseSensitiveQuery('cs "LORD and Jesus"');
    expect(parsed).toEqual({
      query: 'LORD and Jesus',
      rawQuery: '"LORD and Jesus"',
      words: ['LORD', 'and', 'Jesus']
    });
    expect(core.parseCaseSensitiveQuery('faith and hope')).toBe(null);
  });

  test('background loads the generated routing set on demand before using it', () => {
    const loaderIndex = backgroundSource.indexOf('async function ensureKjvCaseSensitiveWordsLoaded');
    const useIndex = backgroundSource.indexOf('await ensureKjvCaseSensitiveWordsLoaded();');
    const routeIndex = backgroundSource.indexOf('shouldUseCaseSensitiveRouting(parsed.query)');
    expect(loaderIndex).toBeGreaterThan(-1);
    expect(useIndex).toBeGreaterThan(loaderIndex);
    expect(routeIndex).toBeGreaterThan(useIndex);
    expect(/BLB_BACKGROUND_STARTUP_IMPORTS[\s\S]*?["']case-sensitive-routing\.js["']/.test(backgroundSource)).toBe(true);
  });

  test('packaged assignment loader accepts both LF and CRLF generated files', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalFetch = globalThis.fetch;
      const loaded = {};
      try {
        for (const [label, newline] of [['lf', '\n'], ['crlf', '\r\n']]) {
          const source = 'const TEST_WORDS = new Set(["god","gods"]);'
            + newline
            + 'if (typeof self !== "undefined") self.TEST_WORDS = TEST_WORDS;';
          globalThis.fetch = async () => new Response(source, { status: 200 });
          loaded[label] = await fetchPackagedJsonAssignment(
            'test-generated-words.js',
            'const TEST_WORDS = new Set(',
            ');\nif (typeof self'
          );
        }
        return loaded;
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    expect(result).toEqual({
      lf: ['god', 'gods'],
      crlf: ['god', 'gods']
    });
  });
});

test('MV3 worker routes a real exact-case KJV word to its single matching verse', async ({ extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true });
  const beforeIds = await extensionWorker.evaluate(() =>
    chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
  );

  // Verify ordinary worker startup omits the original-case corpus, then exercise
  // the real omnibox entry point before deriving the exact expected destination.
  const runtimeRouting = await extensionWorker.evaluate(() => ({
    caseSensitiveWordsLoaded: typeof KJV_CASE_SENSITIVE_WORDS !== 'undefined',
    originalCaseLoaded: typeof KJV_CORPUS_ORIGINAL_CASE !== 'undefined',
    caseVerseIndexLoaded: typeof KJV_CORPUS_CASE_VERSE_INDEX !== 'undefined'
  }));
  expect(runtimeRouting.caseSensitiveWordsLoaded,
    'the case-sensitive routing set must stay unloaded during ordinary worker startup').toBe(false);
  expect(runtimeRouting.originalCaseLoaded,
    'the multi-megabyte original-case corpus must stay unloaded during ordinary worker startup').toBe(false);
  expect(runtimeRouting.caseVerseIndexLoaded,
    'the case-sensitive verse index must stay unloaded during ordinary worker startup').toBe(false);

  let expected = null;
  try {
    // Exercise the real command first; it must load the corpus only when the
    // query actually takes the exact-case local-search path.
    await extensionWorker.evaluate(async () => {
      await handleOmniboxCommand('cs Fathers', 'newBackgroundTab');
    });
    expected = await extensionWorker.evaluate(() => {
    const matches = BLBCaseSensitiveCore.searchCaseSensitiveCorpus(
      'Fathers',
      KJV_CORPUS_ORIGINAL_CASE,
      KJV_CORPUS_CASE_VERSE_INDEX
    );
    if (matches.length !== 1) return { count: matches.length };
    const entry = matches[0];
    const book = BOOKS.find(item => Number(item.bookNumber) === Number(entry[0]));
    return {
      count: matches.length,
      text: entry[3],
      url: book
        ? 'https://www.blueletterbible.org/kjv/' + book.urlKey + '/' + entry[1] + '/' + entry[2] + '/'
        : null
    };
    });
    expect(expected.count, 'the exact-case fixture term should resolve to one KJV verse').toBe(1);
    expect(expected.text.split(/[^A-Za-z]+/).includes('Fathers'),
      'the selected original-case verse must contain the requested capitalization').toBe(true);
    expect(expected.url).toMatch(/^https:\/\/www\.blueletterbible\.org\/kjv\//);
    const loadedAfterSearch = await extensionWorker.evaluate(() => ({
      caseSensitiveWords: typeof KJV_CASE_SENSITIVE_WORDS !== 'undefined',
      originalCaseCorpus: typeof KJV_CORPUS_ORIGINAL_CASE !== 'undefined',
      caseVerseIndex: typeof KJV_CORPUS_CASE_VERSE_INDEX !== 'undefined'
    }));
    expect(loadedAfterSearch.caseSensitiveWords,
      'the exact-case routing set must load before the local routing decision').toBe(true);
    expect(loadedAfterSearch.originalCaseCorpus,
      'an actual exact-case search must load the original-case corpus before matching').toBe(true);
    expect(loadedAfterSearch.caseVerseIndex,
      'an actual exact-case search must load its verse index before matching').toBe(true);

    await expect.poll(async () => extensionWorker.evaluate(({ beforeIds, expectedUrl }) =>
      chrome.tabs.query({}).then(tabs => tabs.some(tab =>
        !beforeIds.includes(tab.id) &&
        String(tab.url || tab.pendingUrl || '') === expectedUrl
      ))
    , { beforeIds, expectedUrl: expected.url }), {
      timeout: 10000,
      intervals: [100, 200, 300]
    }).toBe(true);
  } finally {
    if (expected?.url) {
      await extensionWorker.evaluate(({ beforeIds, expectedUrl }) =>
        chrome.tabs.query({}).then(async tabs => {
          for (const tab of tabs) {
            if (!beforeIds.includes(tab.id) &&
                String(tab.url || tab.pendingUrl || '') === expectedUrl &&
                Number.isInteger(tab.id)) {
              await chrome.tabs.remove(tab.id).catch(() => {});
            }
          }
        })
      , { beforeIds, expectedUrl: expected.url });
    }
  }
});

test('MV3 worker keeps the large exact-case corpus unloaded for a native-fallback cs query', async ({ extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true });
  const beforeIds = await extensionWorker.evaluate(() =>
    chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
  );
  try {
    await extensionWorker.evaluate(async () => {
      await handleOmniboxCommand('cs faith', 'newBackgroundTab');
    });
    const loaded = await extensionWorker.evaluate(() => ({
      caseSensitiveWords: typeof KJV_CASE_SENSITIVE_WORDS !== 'undefined',
      originalCaseCorpus: typeof KJV_CORPUS_ORIGINAL_CASE !== 'undefined',
      caseVerseIndex: typeof KJV_CORPUS_CASE_VERSE_INDEX !== 'undefined'
    }));
    expect(loaded.caseSensitiveWords,
      'the compact routing set is needed to decide whether local exact-case search applies').toBe(true);
    expect(loaded.originalCaseCorpus,
      'a query outside the local case-sensitive routing set must not load the large corpus').toBe(false);
    expect(loaded.caseVerseIndex,
      'a native-fallback query must not load the local exact-case verse index').toBe(false);
  } finally {
    await extensionWorker.evaluate(beforeIds => chrome.tabs.query({}).then(async tabs => {
      for (const tab of tabs) {
        if (!beforeIds.includes(tab.id) && Number.isInteger(tab.id)) {
          await chrome.tabs.remove(tab.id).catch(() => {});
        }
      }
    }), beforeIds);
  }
});

test('multi-word cs fallback direct-opens an exact verse without loading word postings', async ({ extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true });
  const beforeIds = await extensionWorker.evaluate(() =>
    chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
  );

  try {
    const result = await extensionWorker.evaluate(async beforeIds => {
      const query = 'Eleazar begat Phinehas Phinehas begat Abishua';
      await ensureKjvCaseSensitiveWordsLoaded();
      const usesExactCaseRouting = shouldUseCaseSensitiveRouting(query);
      const wordIndexBefore = typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
        && !!KJV_CORPUS_WORD_VERSE_INDEX;
      const expectedBook = BOOKS.find(book => Number(book.bookNumber) === 13);
      await handleOmniboxCommand('cs "' + query + '"', 'newBackgroundTab');
      const tabs = await chrome.tabs.query({});
      return {
        usesExactCaseRouting,
        wordIndexBefore,
        verseEntriesLoaded: Array.isArray(KJV_CORPUS_VERSES),
        wordVerseIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
          && !!KJV_CORPUS_WORD_VERSE_INDEX,
        expectedPath: expectedBook?.urlKey + '/6/4/',
        newUrls: tabs
          .filter(tab => !beforeIds.includes(tab.id))
          .map(tab => String(tab.url || tab.pendingUrl || ''))
      };
    }, beforeIds);

    expect(result.usesExactCaseRouting).toBe(false);
    expect(result.wordIndexBefore).toBe(false);
    expect(result.verseEntriesLoaded).toBe(true);
    expect(result.wordVerseIndexLoaded).toBe(false);
    expect(result.newUrls.some(url => url.includes(result.expectedPath))).toBe(true);
  } finally {
    await extensionWorker.evaluate(beforeIds => chrome.tabs.query({}).then(async tabs => {
      for (const tab of tabs) {
        if (!beforeIds.includes(tab.id) && Number.isInteger(tab.id)) {
          await chrome.tabs.remove(tab.id).catch(() => {});
        }
      }
    }), beforeIds);
  }
});

test('case-sensitive omnibox searches open an unambiguous single verse directly', async ({ extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true });
  const beforeIds = await extensionWorker.evaluate(() =>
    chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
  );
  const expected = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const match = findSingleKjvPhraseMatch('JAH');
    if (!match) return null;
    const book = BOOKS.find(item => Number(item.bookNumber) === Number(match[0]));
    return book
      ? 'https://www.blueletterbible.org/kjv/' + book.urlKey + '/' + match[1] + '/' + match[2] + '/'
      : null;
  });
  expect(expected, 'JAH should have one case-insensitive KJV verse match').toBeTruthy();

  try {
    await extensionWorker.evaluate(async () => {
      await handleOmniboxCommand('cs JAH', 'newBackgroundTab');
    });
    await expect.poll(async () => extensionWorker.evaluate(({ beforeIds, expectedUrl }) =>
      chrome.tabs.query({}).then(tabs => tabs.some(tab =>
        !beforeIds.includes(tab.id) &&
        String(tab.url || tab.pendingUrl || '') === expectedUrl
      ))
    , { beforeIds, expectedUrl: expected }), {
      timeout: 10000,
      intervals: [100, 200, 300]
    }).toBe(true);
  } finally {
    await extensionWorker.evaluate(({ beforeIds, expectedUrl }) =>
      chrome.tabs.query({}).then(async tabs => {
        for (const tab of tabs) {
          if (!beforeIds.includes(tab.id) &&
              String(tab.url || tab.pendingUrl || '') === expectedUrl &&
              Number.isInteger(tab.id)) {
            await chrome.tabs.remove(tab.id).catch(() => {});
          }
        }
      })
    , { beforeIds, expectedUrl: expected });
  }
});



test('MV3 worker preserves multiple exact-case matches for MultiVerse routing', async ({ extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true });
  const captured = await extensionWorker.evaluate(async () => {
    await ensureKjvOriginalCaseCorpusLoaded();
    const originalOpen = openBlbMultiVerseRefs;
    let routed = null;
    try {
      globalThis.openBlbMultiVerseRefs = async (refs, active, options) => {
        routed = {
          refs: refs.map(ref => ({
            book: ref.book,
            bookNumber: ref.bookNumber,
            chapter: ref.chapter,
            from: ref.from,
            to: ref.to,
            version: ref.version
          })),
          active,
          preferredTabId: options?.preferredTabId ?? null
        };
        return { ok: true, count: refs.length, batchCount: 1, tabIds: [] };
      };
      await handleOmniboxCommand('cs LORD', 'newBackgroundTab');
      return routed;
    } finally {
      globalThis.openBlbMultiVerseRefs = originalOpen;
    }
  });

  expect(captured, 'multiple exact-case LORD matches must reach the MultiVerse manager').toBeTruthy();
  expect(captured.refs.length).toBeGreaterThan(1);
  expect(captured.refs.every(ref =>
    Number.isInteger(ref.bookNumber) &&
    Number.isInteger(ref.chapter) &&
    Number.isInteger(ref.from) &&
    ref.from === ref.to &&
    ref.version === 'kjv'
  )).toBe(true);
});

test('MV3 worker sends a zero-result exact-case query to BLB Criteria Search', async ({ extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true });
  const beforeIds = await extensionWorker.evaluate(() =>
    chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
  );
  const query = 'LORD ZXQWVUQKJH';
  try {
    await extensionWorker.evaluate(async value => {
      await handleOmniboxCommand('cs ' + value, 'newBackgroundTab');
    }, query);

    await expect.poll(async () => extensionWorker.evaluate(({ beforeIds, query }) =>
      chrome.tabs.query({}).then(tabs => tabs.some(tab => {
        if (beforeIds.includes(tab.id)) return false;
        const url = String(tab.url || tab.pendingUrl || '');
        if (!/^https:\/\/(?:www\.)?blueletterbible\.org\/search\/search\.cfm\?/i.test(url)) return false;
        try {
          const criteria = new URL(url).searchParams.get('Criteria') || '';
          return decodeURIComponent(criteria.replace(/\+/g, ' ')).toLowerCase().includes(query.toLowerCase());
        } catch (_) {
          return url.toLowerCase().includes(encodeURIComponent(query).toLowerCase());
        }
      }))
    , { beforeIds, query }), {
      timeout: 10000,
      intervals: [100, 200, 300]
    }).toBe(true);
  } finally {
    await extensionWorker.evaluate(beforeIds => chrome.tabs.query({}).then(async tabs => {
      for (const tab of tabs) {
        if (!beforeIds.includes(tab.id) && Number.isInteger(tab.id)) {
          await chrome.tabs.remove(tab.id).catch(() => {});
        }
      }
    }), beforeIds);
  }
});
