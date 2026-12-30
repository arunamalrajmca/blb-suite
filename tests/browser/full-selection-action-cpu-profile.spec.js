const { test, expect } = require('./fixtures');

const SELECTION = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';

test('profiles the complete mixed-reference selection action through first BLB tab creation', async ({
  page, extensionStorage, extensionWorker
}, testInfo) => {
  test.setTimeout(90000);
  await extensionStorage.set({ masterEnabled: true });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.bringToFront();

  const tabId = await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs.find(item => new URL(item.url || '').hostname === 'example.com');
    if (!tab?.id) throw new Error('The active example.com content-script tab was not found');
    return tab.id;
  });

  const profile = await extensionWorker.evaluate(async ({ tabId, selection, condition }) => {
    const originals = new Map();
    const timings = {};
    let classification = null;\n    let criteriaQuery = '';\n    let multiVerseReferenceCount = 0;
    const stateBefore = {
      verseEntriesLoaded: Array.isArray(self.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!self.KJV_CORPUS_WORD_VERSE_INDEX,
      phraseIndexLoaded: typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
    };
    if (stateBefore.verseEntriesLoaded || stateBefore.wordVerseIndexLoaded) {
      throw new Error('The end-to-end profile requires a fresh, unloaded extension worker');
    }

    const round = value => Number(value.toFixed(3));
    const names = [
      'classifySelectionForBlb',\n      'openSelectedPdfBibleRefs',
      'extractKjvPassageSearchQuery',
      'findSingleKjvCriteriaQueryMatch',\n      'extractKjvPassageSearchQuery',
      'ensureKjvVerseEntriesLoaded',
      'ensureKjvWordVerseIndexLoaded',
      'ensureKjvVerseCorpusLoaded',
      'openBlbMultiVerseRefs',
      'openKjvCriteriaQueryDestination',
      'openBlbDestination',
      'openSharedSelectionAction'
    ];
    for (const name of names) {
      const original = globalThis[name];
      if (typeof original !== 'function') continue;
      originals.set(name, original);
      globalThis[name] = async function (...args) {
        const started = performance.now();
        try {
          const result = await original.apply(this, args);
          if (name === 'openKjvCriteriaQueryDestination') criteriaQuery = String(args[0] || '');\n          if (name === 'openBlbMultiVerseRefs') multiVerseReferenceCount = Array.isArray(args[0]) ? args[0].length : 0;\n          if (name === 'classifySelectionForBlb') {
            classification = {
              valid: !!result?.valid,
              type: String(result?.type || ''),
              referenceCount: Array.isArray(result?.refs) ? result.refs.length : 0,
              criteriaQuery: String(result?.kjvPassageQuery || '')
            };
          }
          return result;
        } finally {
          const item = timings[name] || { calls: 0, totalMs: 0, maxMs: 0 };
          const elapsed = performance.now() - started;
          item.calls++;
          item.totalMs += elapsed;
          item.maxMs = Math.max(item.maxMs, elapsed);
          timings[name] = item;
        }
      };
    }

    const beforeTabs = await chrome.tabs.query({});
    const beforeIds = new Set(beforeTabs.map(tab => tab.id));
    const startedAt = performance.now();
    let response = null;
    let actionError = '';
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'ISOLATED',
        args: [selection],
        func: async text => chrome.runtime.sendMessage({
          type: 'blbSuiteOpenSelectionText',
          text,
          requestId: 'cpu-profile-' + Math.random().toString(36).slice(2),
          tabBehavior: { activeIfNew: true, activateExisting: true }
        })
      });
      response = results?.[0]?.result || null;
    } catch (error) {
      actionError = String(error);
    }
    const actionDurationMs = round(performance.now() - startedAt);
    const afterTabs = await chrome.tabs.query({});
    const newTabs = afterTabs.filter(tab => !beforeIds.has(tab.id)).map(tab => ({
      url: String(tab.url || tab.pendingUrl || ''),
      status: String(tab.status || '')
    }));
    const stateAfter = {
      verseEntriesLoaded: Array.isArray(self.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!self.KJV_CORPUS_WORD_VERSE_INDEX,
      phraseIndexLoaded: typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
    };

    for (const [name, original] of originals) globalThis[name] = original;
    return {
      condition,
      selection,
      actionDurationMs,
      response,
      actionError,
      classification,
      timings: Object.fromEntries(Object.entries(timings).map(([name, item]) => [name, {
        calls: item.calls,
        totalMs: round(item.totalMs),
        maxMs: round(item.maxMs)
      }])),
      stateBefore,
      stateAfter,
      newTabs
    };
  }, {
    tabId,
    selection: SELECTION,
    condition: process.env.BLB_SELECTION_PROFILE_CONDITION || 'unspecified'
  });

  console.log('BLB_FULL_SELECTION_ACTION_PROFILE ' + JSON.stringify(profile));
  expect(profile.actionError).toBe('');
  expect(profile.response?.ok).toBe(true);
  expect(profile.classification?.valid).toBe(true);
  expect(profile.classification?.referenceCount).toBe(2);
  expect(profile.timings.classifySelectionForBlb?.calls).toBeGreaterThan(0);
  expect(profile.timings.openBlbMultiVerseRefs?.calls).toBeGreaterThan(0);
  expect(profile.newTabs.length).toBeGreaterThan(0);
  expect(profile.newTabs.some(tab => /blueletterbible\.org/i.test(tab.url) || /multiverse-post\.html/i.test(tab.url))).toBe(true);
  expect(profile.stateAfter.verseEntriesLoaded).toBe(true);
  expect(profile.stateAfter.wordVerseIndexLoaded).toBe(true);
  expect(profile.stateAfter.phraseIndexLoaded).toBe(false);

  const outputPath = process.env.BLB_SELECTION_PROFILE_OUTPUT;
  if (outputPath) {
    const fs = require('node:fs');
    const path = require('node:path');
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.appendFileSync(outputPath, JSON.stringify(profile) + '\n');
    await testInfo.attach('full-selection-action-profile.json', {
      body: Buffer.from(JSON.stringify(profile, null, 2)),
      contentType: 'application/json'
    });
  }
});
