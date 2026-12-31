const { test, expect } = require('./fixtures');

test.describe('remaining omnibox command routing', () => {
  test.describe.configure({ mode: 'serial' });

  test('study opens the popup only through the omnibox shortcut', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originals = {
        isSuiteEnabled,
        openPopup:chrome.action.openPopup,
        tabsUpdate:chrome.tabs.update,
        ensureKjvVerseEntriesLoaded,
        ensureKjvVerseCorpusLoaded,
        ensureKjvWordVerseIndexLoaded,
        findSingleKjvPhraseMatch,
        findSingleKjvWordIntersectionMatch,
        parseSearchInputForFallback,
        recordStudyEntry,
        recordStudySearchTerm
      };
      const calls = [];
      try {
        isSuiteEnabled = async () => true;
        chrome.action.openPopup = async () => { calls.push('popup'); };
        chrome.tabs.update = async details => { calls.push(['navigate', details.url]); return {}; };
        ensureKjvVerseEntriesLoaded = async () => {};
        ensureKjvVerseCorpusLoaded = async () => {};
        ensureKjvWordVerseIndexLoaded = async () => {};
        findSingleKjvPhraseMatch = () => null;
        findSingleKjvWordIntersectionMatch = () => null;
        parseSearchInputForFallback = () => ({searchCriteria:'study', searchBookNumber:null, searchCsr:null});
        recordStudyEntry = async () => {};
        recordStudySearchTerm = async () => {};

        await handleOmniboxCommand('study', 'currentTab');
        const omniboxCalls = [...calls];
        calls.length = 0;
        await handleBCommand('study', 'currentTab');
        return {omniboxCalls, directCalls:calls};
      } finally {
        isSuiteEnabled = originals.isSuiteEnabled;
        chrome.action.openPopup = originals.openPopup;
        chrome.tabs.update = originals.tabsUpdate;
        ensureKjvVerseEntriesLoaded = originals.ensureKjvVerseEntriesLoaded;
        ensureKjvVerseCorpusLoaded = originals.ensureKjvVerseCorpusLoaded;
        ensureKjvWordVerseIndexLoaded = originals.ensureKjvWordVerseIndexLoaded;
        findSingleKjvPhraseMatch = originals.findSingleKjvPhraseMatch;
        findSingleKjvWordIntersectionMatch = originals.findSingleKjvWordIntersectionMatch;
        parseSearchInputForFallback = originals.parseSearchInputForFallback;
        recordStudyEntry = originals.recordStudyEntry;
        recordStudySearchTerm = originals.recordStudySearchTerm;
      }
    });

    expect(result.omniboxCalls).toEqual(['popup']);
    expect(result.directCalls).toEqual([
      ['navigate', 'https://www.blueletterbible.org/search/search.cfm?Criteria=%22study%22&t=KJV#s=s_primary_0_1']
    ]);
  });

  test('dict opens only a single ASCII word and safely falls back for invalid input', async ({ extensionWorker }) => {
    const results = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.tabs.update;
      const navigations = [];
      chrome.tabs.update = async details => {
        navigations.push(details.url);
        return {};
      };
      try {
        for (const input of ['dict Grace', 'DICT mercy', 'dict grace works', 'dict grace!', 'dict']) {
          navigations.push('---' + input);
          await handleOmniboxCommand(input, 'currentTab');
        }
        return navigations;
      } finally {
        chrome.tabs.update = originalUpdate;
      }
    });

    expect(results).toEqual([
      '---dict Grace',
      'https://webstersdictionary1828.com/Dictionary/Grace',
      '---DICT mercy',
      'https://webstersdictionary1828.com/Dictionary/mercy',
      '---dict grace works',
      'https://webstersdictionary1828.com/',
      '---dict grace!',
      'https://webstersdictionary1828.com/',
      '---dict',
      'https://webstersdictionary1828.com/'
    ]);
  });

  test('excessive chapter and verse numbers clamp through the omnibox reference resolver', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.tabs.update;
      const originalRecordStudyEntry = recordStudyEntry;
      const navigations = [];
      chrome.tabs.update = async details => { navigations.push(details.url); return {}; };
      recordStudyEntry = async () => {};
      try {
        for (const input of ['Romans 185 5', 'Romans 16 5', 'Romans 185', 'Romans 5 185']) {
          await handleBCommand(input, 'currentTab');
        }
        return navigations;
      } finally {
        chrome.tabs.update = originalUpdate;
        recordStudyEntry = originalRecordStudyEntry;
      }
    });
    expect(result).toEqual([
      'https://www.blueletterbible.org/kjv/rom/16/5/',
      'https://www.blueletterbible.org/kjv/rom/16/5/',
      'https://www.blueletterbible.org/kjv/rom/16/',
      'https://www.blueletterbible.org/kjv/rom/5/21/'
    ]);
  });

  test('explicit omnibox version suffixes navigate to KJV without activating Parallel view', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalRecordStudyEntry = recordStudyEntry;
      const originalOpenOmniboxDestination = openOmniboxDestination;
      const navigations = [];
      try {
        openOmniboxDestination = async (url, disposition) => {
          navigations.push({url, disposition});
          return true;
        };
        recordStudyEntry = async () => {};
        await handleBCommand('Rom2 2 NIV', 'newBackgroundTab');
        await handleBCommand('Romans 2:2', 'currentTab');
        return navigations;
      } finally {
        recordStudyEntry = originalRecordStudyEntry;
        openOmniboxDestination = originalOpenOmniboxDestination;
      }
    });
    expect(result).toEqual([
      {url:'https://www.blueletterbible.org/kjv/rom/2/2/', disposition:'newBackgroundTab'},
      {url:'https://www.blueletterbible.org/kjv/rom/2/2/', disposition:'currentTab'}
    ]);
  });

  test('cs command is gated by the master switch and forwards the disposition', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalIsSuiteEnabled = isSuiteEnabled;
      const originalRecordStudySearchTerm = recordStudySearchTerm;
      const originalHandleCaseSensitiveBCommand = handleCaseSensitiveBCommand;
      const originalHandleBCommand = handleBCommand;
      const calls = [];
      try {
        isSuiteEnabled = async () => false;
        recordStudySearchTerm = async value => { calls.push(['record', value]); };
        handleCaseSensitiveBCommand = async (value, disposition) => {
          calls.push(['cs', value, disposition]);
        };
        handleBCommand = async (value, disposition) => {
          calls.push(['b', value, disposition]);
        };

        await handleOmniboxCommand('cs faith and hope', 'newBackgroundTab');
        const whileDisabled = [...calls];

        isSuiteEnabled = async () => true;
        await handleOmniboxCommand('cs faith and hope', 'newBackgroundTab');
        await handleOmniboxCommand('John 3:16', 'newBackgroundTab');
        return { whileDisabled, calls };
      } finally {
        isSuiteEnabled = originalIsSuiteEnabled;
        recordStudySearchTerm = originalRecordStudySearchTerm;
        handleCaseSensitiveBCommand = originalHandleCaseSensitiveBCommand;
        handleBCommand = originalHandleBCommand;
      }
    });

    expect(result.whileDisabled).toEqual([]);
    expect(result.calls).toEqual([
      ['record', 'cs faith and hope'],
      ['cs', 'cs faith and hope', 'newBackgroundTab'],
      ['b', 'John 3:16', 'newBackgroundTab']
    ]);
  });

  test('b command preserves lowercase natural-language connectors and recognizes uppercase Boolean operators', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originals = {
        isSuiteEnabled,
        tabsUpdate:chrome.tabs.update,
        ensureKjvVerseEntriesLoaded,
        ensureKjvVerseCorpusLoaded,
        ensureKjvWordVerseIndexLoaded,
        findSingleKjvPhraseMatch,
        findSingleKjvWordIntersectionMatch,
        recordStudyEntry,
        recordStudySearchTerm
      };
      const navigations = [];
      try {
        isSuiteEnabled = async () => true;
        chrome.tabs.update = async details => { navigations.push(details.url); return {}; };
        ensureKjvVerseEntriesLoaded = async () => {};
        ensureKjvVerseCorpusLoaded = async () => {};
        ensureKjvWordVerseIndexLoaded = async () => {};
        findSingleKjvPhraseMatch = () => null;
        findSingleKjvWordIntersectionMatch = () => null;
        recordStudyEntry = async () => {};
        recordStudySearchTerm = async () => {};

        const helperResults = {
          lowercaseOr: BLBOmniboxSearchHelpers.normalizeBooleanOperatorsOutsideQuotes('faith or hope'),
          lowercaseAnd: BLBOmniboxSearchHelpers.normalizeBooleanOperatorsOutsideQuotes('faith and hope'),
          lowercaseNot: BLBOmniboxSearchHelpers.normalizeBooleanOperatorsOutsideQuotes('not of works'),
          lowercaseDetected: BLBOmniboxSearchHelpers.hasUnquotedBooleanOperator('faith or hope'),
          uppercaseDetected: BLBOmniboxSearchHelpers.hasUnquotedBooleanOperator('faith OR hope'),
          punctuationDetected: BLBOmniboxSearchHelpers.hasUnquotedBooleanOperator('faith,OR,hope')
        };

        for (const input of [
          'faith or hope',
          'faith and hope',
          'not of works',
          'faith OR hope',
          'faith AND hope',
          'faith NOT hope'
        ]) {
          await handleBCommand(input, 'currentTab');
        }
        return {helperResults, navigations};
      } finally {
        isSuiteEnabled = originals.isSuiteEnabled;
        chrome.tabs.update = originals.tabsUpdate;
        ensureKjvVerseEntriesLoaded = originals.ensureKjvVerseEntriesLoaded;
        ensureKjvVerseCorpusLoaded = originals.ensureKjvVerseCorpusLoaded;
        ensureKjvWordVerseIndexLoaded = originals.ensureKjvWordVerseIndexLoaded;
        findSingleKjvPhraseMatch = originals.findSingleKjvPhraseMatch;
        findSingleKjvWordIntersectionMatch = originals.findSingleKjvWordIntersectionMatch;
        recordStudyEntry = originals.recordStudyEntry;
        recordStudySearchTerm = originals.recordStudySearchTerm;
      }
    });

    expect(result.helperResults).toEqual({
      lowercaseOr: 'faith or hope',
      lowercaseAnd: 'faith and hope',
      lowercaseNot: 'not of works',
      lowercaseDetected: false,
      uppercaseDetected: true,
      punctuationDetected: false
    });
    expect(result.navigations).toEqual([
      'https://www.blueletterbible.org/search/search.cfm?Criteria=%22faith+or+hope%22&t=KJV#s=s_primary_0_1',
      'https://www.blueletterbible.org/search/search.cfm?Criteria=%22faith+and+hope%22&t=KJV#s=s_primary_0_1',
      'https://www.blueletterbible.org/search/search.cfm?Criteria=%22not+of+works%22&t=KJV#s=s_primary_0_1',
      'https://www.blueletterbible.org/search/search.cfm?Criteria=%22faith%22+OR+%22hope%22&t=KJV#s=s_primary_0_1',
      'https://www.blueletterbible.org/search/search.cfm?Criteria=%22faith%22+AND+%22hope%22&t=KJV#s=s_primary_0_1',
      'https://www.blueletterbible.org/search/search.cfm?Criteria=%22faith%22+NOT+%22hope%22&t=KJV#s=s_primary_0_1'
    ]);
  });


  test('quoted single-verse omnibox phrase honors the requested tab disposition', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originals = {
        isSuiteEnabled,
        ensureKjvVerseEntriesLoaded,
        findSingleKjvPhraseMatch,
        openSingleKjvVerse,
        recordStudySearchTerm
      };
      const calls = [];
      try {
        isSuiteEnabled = async () => true;
        ensureKjvVerseEntriesLoaded = async () => {};
        findSingleKjvPhraseMatch = () => [43, 3, 16];
        openSingleKjvVerse = async (entry, disposition) => {
          calls.push({ entry, disposition });
          return true;
        };
        recordStudySearchTerm = async () => {};

        for (const disposition of ['currentTab', 'newForegroundTab', 'newBackgroundTab']) {
          await handleBCommand('"For God so loved the world"', disposition);
        }
        return calls;
      } finally {
        isSuiteEnabled = originals.isSuiteEnabled;
        ensureKjvVerseEntriesLoaded = originals.ensureKjvVerseEntriesLoaded;
        findSingleKjvPhraseMatch = originals.findSingleKjvPhraseMatch;
        openSingleKjvVerse = originals.openSingleKjvVerse;
        recordStudySearchTerm = originals.recordStudySearchTerm;
      }
    });

    expect(result).toEqual([
      { entry: [43, 3, 16], disposition: 'currentTab' },
      { entry: [43, 3, 16], disposition: 'newForegroundTab' },
      { entry: [43, 3, 16], disposition: 'newBackgroundTab' }
    ]);
  });


  test('unquoted unique KJV phrase and word matches honor the requested tab disposition', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originals = {
        isSuiteEnabled,
        ensureKjvVerseEntriesLoaded,
        ensureKjvVerseCorpusLoaded,
        ensureKjvWordVerseIndexLoaded,
        findSingleKjvPhraseMatch,
        findSingleKjvWordIntersectionMatch,
        openSingleKjvVerse,
        recordStudySearchTerm
      };
      const calls = [];
      try {
        isSuiteEnabled = async () => true;
        ensureKjvVerseEntriesLoaded = async () => {};
        ensureKjvVerseCorpusLoaded = async () => {};
        ensureKjvWordVerseIndexLoaded = async () => {};
        findSingleKjvPhraseMatch = query =>
          query === 'unique phrase' ? [43, 3, 16] : null;
        findSingleKjvWordIntersectionMatch = query =>
          query === 'unique words' ? [43, 3, 16] : null;
        openSingleKjvVerse = async (entry, disposition) => {
          calls.push({ entry, disposition });
          return true;
        };
        recordStudySearchTerm = async () => {};

        for (const disposition of ['currentTab', 'newForegroundTab', 'newBackgroundTab']) {
          await handleBCommand('unique phrase', disposition);
          await handleBCommand('unique words', disposition);
        }
        return calls;
      } finally {
        isSuiteEnabled = originals.isSuiteEnabled;
        ensureKjvVerseEntriesLoaded = originals.ensureKjvVerseEntriesLoaded;
        ensureKjvVerseCorpusLoaded = originals.ensureKjvVerseCorpusLoaded;
        ensureKjvWordVerseIndexLoaded = originals.ensureKjvWordVerseIndexLoaded;
        findSingleKjvPhraseMatch = originals.findSingleKjvPhraseMatch;
        findSingleKjvWordIntersectionMatch = originals.findSingleKjvWordIntersectionMatch;
        openSingleKjvVerse = originals.openSingleKjvVerse;
        recordStudySearchTerm = originals.recordStudySearchTerm;
      }
    });

    expect(result).toEqual(
      ['currentTab', 'newForegroundTab', 'newBackgroundTab'].flatMap(disposition => [
        { entry: [43, 3, 16], disposition },
        { entry: [43, 3, 16], disposition }
      ])
    );
  });

  test('omnibox destination helper honors all three dispositions for BLB and external destinations', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originals = {
        tabsUpdate:chrome.tabs.update,
        tabsCreate:chrome.tabs.create,
        openBlbDestination
      };
      const calls = [];
      try {
        chrome.tabs.update = async details => { calls.push(['update', details.url]); return {id:1}; };
        chrome.tabs.create = async details => { calls.push(['create', details.url, details.active]); return {id:2}; };
        openBlbDestination = async (url, active, activateExisting) => {
          calls.push(['blb', url, active, activateExisting]);
          return {id:3};
        };
        for (const disposition of ['currentTab', 'newForegroundTab', 'newBackgroundTab']) {
          await openOmniboxDestination('https://www.blueletterbible.org/kjv/jhn/3/16/', disposition);
        }
        for (const disposition of ['currentTab', 'newForegroundTab', 'newBackgroundTab']) {
          await openOmniboxDestination('https://webstersdictionary1828.com/Dictionary/Grace', disposition);
        }
        return calls;
      } finally {
        chrome.tabs.update = originals.tabsUpdate;
        chrome.tabs.create = originals.tabsCreate;
        openBlbDestination = originals.openBlbDestination;
      }
    });

    expect(result).toEqual([
      ['update', 'https://www.blueletterbible.org/kjv/jhn/3/16/'],
      ['blb', 'https://www.blueletterbible.org/kjv/jhn/3/16/', true, true],
      ['blb', 'https://www.blueletterbible.org/kjv/jhn/3/16/', false, false],
      ['update', 'https://webstersdictionary1828.com/Dictionary/Grace'],
      ['create', 'https://webstersdictionary1828.com/Dictionary/Grace', true],
      ['create', 'https://webstersdictionary1828.com/Dictionary/Grace', false]
    ]);
  });


  test('Bible reference, quoted search, and dictionary routes forward omnibox disposition', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originals = {
        isSuiteEnabled,
        openOmniboxDestination,
        recordStudyEntry,
        recordStudySearchTerm,
        ensureKjvVerseEntriesLoaded,
        findSingleKjvPhraseMatch
      };
      const calls = [];
      try {
        isSuiteEnabled = async () => true;
        openOmniboxDestination = async (url, disposition) => {
          calls.push({url, disposition});
          return true;
        };
        recordStudyEntry = async () => {};
        recordStudySearchTerm = async () => {};
        ensureKjvVerseEntriesLoaded = async () => {};
        findSingleKjvPhraseMatch = () => null;

        for (const disposition of ['currentTab', 'newForegroundTab', 'newBackgroundTab']) {
          await handleBCommand('John 3:16', disposition);
          await handleBCommand('"in the beginning"', disposition);
          await handleOmniboxCommand('dict Grace', disposition);
        }
        return calls;
      } finally {
        isSuiteEnabled = originals.isSuiteEnabled;
        openOmniboxDestination = originals.openOmniboxDestination;
        recordStudyEntry = originals.recordStudyEntry;
        recordStudySearchTerm = originals.recordStudySearchTerm;
        ensureKjvVerseEntriesLoaded = originals.ensureKjvVerseEntriesLoaded;
        findSingleKjvPhraseMatch = originals.findSingleKjvPhraseMatch;
      }
    });

    expect(result).toEqual(
      ['currentTab', 'newForegroundTab', 'newBackgroundTab'].flatMap(disposition => [
        {url:'https://www.blueletterbible.org/kjv/jhn/3/16/', disposition},
        {url:'https://www.blueletterbible.org/search/search.cfm?Criteria=%22in+the+beginning%22&t=KJV#s=s_primary_0_1', disposition},
        {url:'https://webstersdictionary1828.com/Dictionary/Grace', disposition}
      ])
    );
  });


});
