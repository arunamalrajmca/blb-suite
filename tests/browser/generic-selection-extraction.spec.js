const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');
const { installGenericClauseExtractionResearch } = require('../fixtures/generic-clause-extraction-research');


test('tab edit retry recovers from a transient tab-drag rejection', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const tab = await chrome.tabs.create({url:'about:blank', active:false});
    try {
      let attempts = 0;
      const updated = await updateTabWithTransientRetry(
        tab.id,
        {url:chrome.runtime.getURL('multiverse-post.html'), active:true},
        async (id, properties) => {
          attempts += 1;
          if (attempts < 3) {
            throw new Error('Tabs cannot be edited right now (user may be dragging a tab).');
          }
          return {id, ...properties};
        }
      );
      return {attempts, updated, expectedUrl:chrome.runtime.getURL('multiverse-post.html')};
    } finally {
      await chrome.tabs.remove(tab.id);
    }
  });

  expect(result.attempts).toBe(3);
  expect(result.updated.url).toBe(result.expectedUrl);
  expect(result.updated.active).toBe(true);
});

test('tab edit retry does not retry permanent tab API errors', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const tab = await chrome.tabs.create({url:'about:blank', active:false});
    try {
      let attempts = 0;
      let message = '';
      try {
        await updateTabWithTransientRetry(tab.id, {active:true}, async () => {
          attempts += 1;
          throw new Error('The tab is unavailable.');
        });
      } catch (error) {
        message = error.message;
      }
      return {attempts, message};
    } finally {
      await chrome.tabs.remove(tab.id);
    }
  });

  expect(result.attempts).toBe(1);
  expect(result.message).toBe('The tab is unavailable.');
});

// Embed the test-only installer into the serialized worker callback. The
// installer itself is never loaded by the shipped extension or evaluated via
// dynamic code execution inside the extension service worker.
const makeGenericClauseResearchEvaluator = () => new Function('selectionText', `
  const installGenericClauseExtractionResearch = ${installGenericClauseExtractionResearch.toString()};
  installGenericClauseExtractionResearch();
  return (async () => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    return discoverGenericClauseCandidates(selectionText);
  })();
`);

// These fixtures intentionally use ordinary article-style prose and no
// Holy-Spirit source-point IDs or curated inventory phrases. They exercise
// the shared corpus-driven classifier as a general selected-text service.
const makeGenericClauseResearchBatchEvaluator = () => new Function('selections', `
  const installGenericClauseExtractionResearch = ${installGenericClauseExtractionResearch.toString()};
  installGenericClauseExtractionResearch();
  return (async () => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    return selections.map(selection => discoverGenericClauseCandidates(selection));
  })();
`);

test('generic classifier resolves an exact KJV clause from ordinary article prose', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return classifySelectionForBlb('For God so loved the world');
  });

  expect(result.valid).toBe(true);
  expect(result.type).toBe('KJV_REFERENCE_RANGE');
  expect(result.directRef).toMatchObject({
    book: 'john',
    chapter: 3,
    from: 16,
    to: 16
  });
});

test('generic classifier recognizes explicit references embedded in unrelated prose', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => {
    const selection = [
      'An article may discuss several passages without following a curated topic list.',
      'The writer refers to John 3:16 and Romans 1:17.',
      'The surrounding explanation is ordinary editorial prose.'
    ].join(' ');
    return extractBibleRefsFromSelectedTextUncached(selection).map(ref => ({
      book: ref.book,
      chapter: ref.chapter,
      from: ref.from,
      to: ref.to
    }));
  });

  expect(result).toEqual([
    { book: 'john', chapter: 3, from: 16, to: 16 },
    { book: 'romans', chapter: 1, from: 17, to: 17 }
  ]);
});

test('generic classifier preserves an independent KJV clause alongside an explicit citation', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    const selection = 'The article cites John 3:16. The just shall live by faith.';
    const decision = await classifySelectionForBlb(selection);
    const directQuery = await extractKjvPassageSearchQuery(
      'The just shall live by faith',
      [],
      {allowResidualProseTerms:true}
    );
    const refs = extractBibleRefsFromSelectedTextUncached(selection);
    let residual = selection;
    for (const label of [...new Set(refs.map(ref => String(ref?.text || '').trim()).filter(Boolean))]) {
      const escaped = label.replace(/ /g, '\\s+');
      residual = residual.replace(new RegExp('(?<![A-Za-z0-9])' + escaped + '(?![A-Za-z0-9])', 'gi'), ' ');
    }
    residual = normalizeMixedReferenceResidualText(residual);
    const residualQuery = await extractKjvPassageSearchQuery(
      residual, [], {allowResidualProseTerms:true}
    );
    const discovery = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      residual, KJV_CORPUS_VERSES, self.KJV_CORPUS_WORD_VERSE_INDEX
    );
    return {
      decision,directQuery,refs:refs.map(ref=>({text:ref.text,book:ref.book,chapter:ref.chapter})),
      residual,residualQuery,
      discovery:{diagnostics:discovery.diagnostics,candidates:discovery.candidates.map(item=>item.criteriaQuery)}
    };
  });

  expect(result.directQuery).toContain('"the just shall live by faith"');
  expect(result.decision.valid).toBe(true);
  expect(result.decision.type, JSON.stringify({refs:result.refs,residual:result.residual,residualQuery:result.residualQuery,discovery:result.discovery})).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.decision.refs).toHaveLength(1);
  expect(result.decision.refs[0]).toMatchObject({
    book: 'john',
    chapter: 3,
    from: 16,
    to: 16
  });
  // The residual scanner emits independently searchable contiguous KJV
  // fragments as OR terms; the complete selected clause remains in residual
  // text, and both exact fragments must survive in the Criteria query.
  expect(result.decision.remainingText).toContain('The just shall live by faith');
  expect(result.decision.kjvPassageQuery).toContain('the just shall live by faith');
  expect(result.decision.remainingText).not.toMatch(/John\s+3\s*:\s*16/i);
});

test('single explicit reference uses generic discovery for independent residual KJV wording', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return classifySelectionForBlb(
      'The article cites John 3:16. For thy pleasure they are and were created.'
    );
  });

  expect(result.valid).toBe(true);
  expect(result.type).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.refs).toHaveLength(1);
  expect(result.refs[0]).toMatchObject({
    book:'john',
    chapter:3,
    from:16,
    to:16
  });
  expect(result.remainingText).toContain('For thy pleasure they are and were created');
  expect(result.kjvPassageQuery).toContain('for thy pleasure they are and were created');
});

test('single-reference handoff opens the explicit reference before independent residual extraction', async ({ extensionWorker }) => {
  const events = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const events = [];
    const originalOpen = openBlbDestination;
    const originalStudy = recordStudyRefs;
    const originalCriteria = openKjvCriteriaQueryDestination;
    const originalDiscover = BLBGenericClauseDiscovery.discoverGenericClauseCandidates;
    try {
      openBlbDestination = async () => { events.push('reference-open'); };
      recordStudyRefs = async () => {};
      openKjvCriteriaQueryDestination = async () => { events.push('criteria-open'); };
      BLBGenericClauseDiscovery.discoverGenericClauseCandidates = async (...args) => {
        events.push('generic-discovery');
        return originalDiscover(...args);
      };
      await openSelectedPdfBibleRefs(
        'The article cites John 3:16. The Lord direct your hearts into the love of God. For the word of God is quick, and powerful, and sharper than any twoedged sword.',
        {activeIfNew:true, activateExisting:true}
      );
      return events;
    } finally {
      openBlbDestination = originalOpen;
      recordStudyRefs = originalStudy;
      openKjvCriteriaQueryDestination = originalCriteria;
      BLBGenericClauseDiscovery.discoverGenericClauseCandidates = originalDiscover;
    }
  });

  expect(events.indexOf('reference-open')).toBeGreaterThanOrEqual(0);
  expect(events.indexOf('generic-discovery')).toBeGreaterThan(events.indexOf('reference-open'));
  expect(events.indexOf('criteria-open')).toBeGreaterThan(events.indexOf('generic-discovery'));
});

test('250-point Substack selection cited-verse exclusion completes without blocking the worker', async ({ extensionWorker }) => {
  test.setTimeout(45000);
  const selectedText = fs.readFileSync(
    path.join(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  );
  const result = await extensionWorker.evaluate(async selection => {
    await ensureKjvVerseCorpusLoaded();
    const refs = extractBibleRefsFromSelectedTextUncached(selection);
    let heartbeat = 0;
    const timer = setInterval(() => { heartbeat += 1; }, 0);
    const started = performance.now();
    try {
      const residual = await removeKjvVerseTextFromSelectionAsync(selection, refs);
      return {
        elapsedMs:Number((performance.now() - started).toFixed(1)),
        heartbeat,
        referenceCount:refs.length,
        residualWordCount:normalizeKjvPassageWords(residual).length
      };
    } finally {
      clearInterval(timer);
    }
  }, selectedText);
  expect(result.referenceCount).toBeGreaterThan(100);
  expect(result.heartbeat).toBeGreaterThan(0);
  expect(result.residualWordCount).toBeGreaterThan(100);
  console.log('BLB_LONG_SELECTION_EXCLUSION ' + JSON.stringify(result));
});


test('250-point Substack legacy residual Criteria scan completes within its performance budget', async ({ extensionWorker }) => {
  test.setTimeout(45000);
  const selectedText = fs.readFileSync(
    path.join(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  );
  const result = await extensionWorker.evaluate(async selection => {
    await ensureKjvVerseCorpusLoaded();
    const refs = extractBibleRefsFromSelectedTextUncached(selection);
    const excludedVerseTexts = refs.map(ref => getKjvVerseTextForSelectionRef(ref)).filter(Boolean);
    let residual = await removeKjvVerseTextFromSelectionAsync(selection, refs);
    residual = removeQuotedTextFromSelection(residual);
    residual = normalizeMixedReferenceResidualText(residual);
    const started = performance.now();
    const query = extractKjvPassageSearchQueryLegacy(
      residual,
      excludedVerseTexts,
      {allowResidualProseTerms:true}
    );
    return {
      elapsedMs:Number((performance.now() - started).toFixed(1)),
      residualWordCount:normalizeKjvPassageWords(residual).length,
      queryLength:String(query || '').length
    };
  }, selectedText);
  console.log('BLB_LONG_SELECTION_LEGACY_CRITERIA ' + JSON.stringify(result));
});


test('250-point Substack generic residual Criteria discovery completes without blocking the worker', async ({ extensionWorker }) => {
  test.setTimeout(45000);
  const selectedText = fs.readFileSync(
    path.join(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  );
  const result = await extensionWorker.evaluate(async selection => {
    await ensureKjvVerseCorpusLoaded();
    const refs = extractBibleRefsFromSelectedTextUncached(selection);
    const excludedVerseTexts = refs.map(ref => getKjvVerseTextForSelectionRef(ref)).filter(Boolean);
    let residual = await removeKjvVerseTextFromSelectionAsync(selection, refs);
    residual = removeQuotedTextFromSelection(residual);
    residual = normalizeMixedReferenceResidualText(residual);
    const excludedVerseRefs = refs.map(ref => {
      const book = bookData.find(item =>
        String(item.name || '').toLowerCase() === String(ref.book || '').toLowerCase()
      );
      return {
        bookNumber:Number(ref.bookNumber ?? book?.bookNumber),
        chapter:Number(ref.chapter),
        from:ref.from,
        to:ref.to
      };
    });
    let heartbeat = 0;
    const timer = setInterval(() => { heartbeat += 1; }, 0);
    const started = performance.now();
    try {
      const query = await buildResidualCriteriaSearchQuery(
        null,
        residual,
        excludedVerseTexts,
        excludedVerseRefs
      );
      return {
        elapsedMs:Number((performance.now() - started).toFixed(1)),
        heartbeat,
        residualWordCount:normalizeKjvPassageWords(residual).length,
        queryLength:String(query || '').length
      };
    } finally {
      clearInterval(timer);
    }
  }, selectedText);
  expect(result.heartbeat).toBeGreaterThan(0);
  console.log('BLB_LONG_SELECTION_GENERIC_CRITERIA ' + JSON.stringify(result));
});

test('the complete 250-point Substack selection yields while removing cited KJV verse wording', async ({ extensionWorker }) => {
  test.setTimeout(120000);
  const selectedText = fs.readFileSync(
    path.join(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  );
  const result = await extensionWorker.evaluate(async selection => {
    await ensureKjvVerseCorpusLoaded();
    const originalOpenMultiVerse = openBlbMultiVerseRefs;
    const originalRecordStudyRefs = recordStudyRefs;
    const originalOpenCriteria = openKjvCriteriaQueryDestination;
    let heartbeat = 0;
    let multiVerseCalls = 0;
    let openedReferenceCount = 0;
    let criteriaCalls = 0;
    const startedAt = performance.now();
    const heartbeatTimer = setInterval(() => { heartbeat += 1; }, 0);
    try {
      openBlbMultiVerseRefs = async refs => {
        multiVerseCalls += 1;
        openedReferenceCount = refs.length;
        return {ok:true};
      };
      recordStudyRefs = async () => ({ok:true});
      openKjvCriteriaQueryDestination = async () => {
        criteriaCalls += 1;
        return {ok:true};
      };
      await openSelectedPdfBibleRefs(selection, {
        activeIfNew:true,
        activateExisting:true
      });
      return {
        elapsedMs:Number((performance.now() - startedAt).toFixed(1)),
        heartbeat,
        explicitReferenceCount:extractBibleRefsFromSelectedTextUncached(selection).length,
        multiVerseCalls,
        openedReferenceCount,
        criteriaCalls
      };
    } finally {
      clearInterval(heartbeatTimer);
      openBlbMultiVerseRefs = originalOpenMultiVerse;
      recordStudyRefs = originalRecordStudyRefs;
      openKjvCriteriaQueryDestination = originalOpenCriteria;
    }
  }, selectedText);

  expect(result.explicitReferenceCount).toBeGreaterThan(100);
  expect(result.multiVerseCalls).toBe(1);
  expect(result.openedReferenceCount).toBeGreaterThan(100);
  expect(result.heartbeat).toBeGreaterThan(0);
  expect(result.elapsedMs).toBeLessThan(60000);
  console.log('BLB_LONG_SUBSTACK_SELECTION ' + JSON.stringify(result));
});


test('Show on BLB responds when asynchronous selection preflight rejects', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const tab = await chrome.tabs.create({url:'https://example.com/', active:true});
    const currentTab = await chrome.tabs.get(tab.id);
    if (currentTab.status !== 'complete') {
      await new Promise(resolve => {
        const listener = (tabId, changeInfo) => {
          if (tabId !== tab.id || changeInfo.status !== 'complete') return;
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        };
        chrome.tabs.onUpdated.addListener(listener);
        setTimeout(() => {
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }, 15000);
      });
    }
    const originalGetSessionId = getStudyCaptureSessionIdAtRequestStart;
    try {
      getStudyCaptureSessionIdAtRequestStart = async () => {
        throw new Error('simulated selection preflight failure');
      };
      const injected = await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'ISOLATED',
        func: () => new Promise(resolve => {
          chrome.runtime.sendMessage({
            type:'blbSuiteOpenSelectionText',
            text:'Romans 1:16',
            requestId:'show-on-blb-preflight-rejection-regression',
            contextualReferenceResolved:true
          }, response => {
            resolve({
              response:response || null,
              lastError:chrome.runtime.lastError?.message || ''
            });
          });
        })
      });
      return injected[0]?.result || null;
    } finally {
      getStudyCaptureSessionIdAtRequestStart = originalGetSessionId;
      await chrome.tabs.remove(tab.id).catch(() => {});
    }
  });
  expect(result?.lastError).toBe('');
  expect(result?.response?.ok).toBe(false);
  expect(result?.response?.reason).toBe('selection-preflight-failed');
  expect(result?.response?.error).toContain('simulated selection preflight failure');
});

test('Show on BLB content-script message responds for the complete 250-point Substack selection', async ({ extensionWorker }) => {
  test.setTimeout(120000);
  const selectedText = fs.readFileSync(
    path.join(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  ).replace(
    '\n\n3. He also affirms',
    '\n\nThanks for reading Joel’s Substack! Subscribe for free to receive new posts and support my work. Subscribe\n\n3. He also affirms'
  );
  const result = await extensionWorker.evaluate(async selection => {
    await ensureKjvVerseCorpusLoaded();
    const tab = await chrome.tabs.create({url:'https://example.com/', active:true});
    const originalOpenMultiVerse = openBlbMultiVerseRefs;
    const originalRecordStudyRefs = recordStudyRefs;
    let multiVerseCalls = 0;
    let openedReferenceCount = 0;
    try {
      const currentTab = await chrome.tabs.get(tab.id);
      if (currentTab.status !== 'complete') {
        await new Promise(resolve => {
          const listener = (tabId, changeInfo) => {
            if (tabId !== tab.id || changeInfo.status !== 'complete') return;
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
          };
          chrome.tabs.onUpdated.addListener(listener);
          setTimeout(() => {
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
          }, 15000);
        });
      }

      openBlbMultiVerseRefs = async refs => {
        multiVerseCalls += 1;
        openedReferenceCount = refs.length;
        return {ok:true};
      };
      recordStudyRefs = async () => ({ok:true});

      const injected = await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'ISOLATED',
        args:[selection],
        func: text => new Promise(resolve => {
          chrome.runtime.sendMessage({
            type:'blbSuiteOpenSelectionText',
            text,
            requestId:'show-on-blb-250-point-integration',
            contextualReferenceResolved:true,
            tabBehavior:{activeIfNew:true, activateExisting:true}
          }, response => {
            resolve({
              response:response || null,
              lastError:chrome.runtime.lastError?.message || ''
            });
          });
        })
      });
      return {
        ...injected[0]?.result,
        multiVerseCalls,
        openedReferenceCount
      };
    } finally {
      openBlbMultiVerseRefs = originalOpenMultiVerse;
      recordStudyRefs = originalRecordStudyRefs;
      await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }, selectedText);

  expect(result.lastError).toBe('');
  expect(result.response?.ok).toBe(true);
  expect(result.multiVerseCalls).toBe(1);
  expect(result.openedReferenceCount).toBeGreaterThan(100);
});


test('generic classifier does not manufacture Scripture matches from unrelated article prose', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    return classifySelectionForBlb(
      'This article compares several historical publishing methods and explains how modern readers organize research notes.'
    );
  });

  expect(result.valid).toBe(false);
  expect(['INVALID', 'NON_KJV_SINGLE_WORD']).toContain(result.type);
});

test('generic selection text is analyzed identically when selected from an unrelated webpage origin', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true }
  });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

  const selectedText = await page.evaluate(() => {
    const article = document.createElement('article');
    article.innerHTML = [
      '<h2>Notes from an unrelated article</h2>',
      '<p>Readers may encounter this statement in any ordinary webpage:</p>',
      '<p id="generic-kjv-selection">For God so loved the world</p>'
    ].join('');
    document.body.append(article);
    const target = document.getElementById('generic-kjv-selection');
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });

  const result = await extensionWorker.evaluate(async text => {
    await ensureKjvVerseCorpusLoaded();
    return classifySelectionForBlb(text);
  }, selectedText);

  expect(selectedText).toBe('For God so loved the world');
  expect(result.valid).toBe(true);
  expect(result.type).toBe('KJV_REFERENCE_RANGE');
  expect(result.directRef).toMatchObject({
    book: 'john',
    chapter: 3,
    from: 16,
    to: 16
  });
});

test('generic normalization preserves meaningful boundaries in multiline and Unicode selections', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => {
    const input = 'Article note:\n\u00A0For God so loved the world\u2014John 3:16';
    const normalized = normalizeSelectedScriptureText(input);
    const refs = extractBibleRefsFromSelectedTextUncached(normalized).map(ref => ({
      book: ref.book,
      chapter: ref.chapter,
      from: ref.from,
      to: ref.to
    }));
    return { normalized, refs };
  });

  expect(result.normalized).toBe('Article note: For God so loved the world—John 3:16');
  expect(result.refs).toEqual([
    { book: 'john', chapter: 3, from: 16, to: 16 }
  ]);
});

test('generic selection from an unrelated webpage routes through the shared action to its unique verse', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true }
  });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

  const selectedText = await page.evaluate(() => {
    const paragraph = document.createElement('p');
    paragraph.textContent = 'For God so loved the world';
    document.body.append(paragraph);
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });
  expect(selectedText).toBe('For God so loved the world');

  const outcome = await extensionWorker.evaluate(async ({ text, sourceUrl }) => {
    const sourceTab = (await chrome.tabs.query({ url: sourceUrl }))[0];
    if (!sourceTab?.id) throw new Error('The unrelated source webpage tab was not found');
    const result = await openSharedSelectionAction({
      tabId: sourceTab.id,
      tabUrl: sourceUrl,
      text,
      contextualReferenceResolved: true,
      behavior: { activeIfNew: true, activateExisting: true }
    });
    const tabs = await chrome.tabs.query({});
    return {
      result,
      destinations: tabs
        .filter(tab => String(tab.url || tab.pendingUrl || '').includes('/kjv/jhn/3/16/'))
        .map(tab => ({ active: !!tab.active, url: tab.url || tab.pendingUrl || '' }))
    };
  }, { text: selectedText, sourceUrl: page.url() });

  expect(outcome.result.ok).toBe(true);
  expect(outcome.destinations.length).toBeGreaterThan(0);
  expect(outcome.destinations.some(tab => tab.active)).toBe(true);
});

test('generic KJV clause from an unrelated webpage opens Criteria Search when its verse match is ambiguous', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true }
  });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

  const selectedText = await page.evaluate(() => {
    const paragraph = document.createElement('p');
    paragraph.textContent = 'The just shall live by faith';
    document.body.append(paragraph);
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });

  const outcome = await extensionWorker.evaluate(async ({ text, sourceUrl }) => {
    const sourceTab = (await chrome.tabs.query({ url: sourceUrl }))[0];
    if (!sourceTab?.id) throw new Error('The unrelated source webpage tab was not found');
    const searchBase = BLB_SEARCH_URL;
    const result = await openSharedSelectionAction({
      tabId: sourceTab.id,
      tabUrl: sourceUrl,
      text,
      contextualReferenceResolved: true,
      behavior: { activeIfNew: true, activateExisting: true }
    });
    const tabs = await chrome.tabs.query({});
    return {
      result,
      searchBase,
      searches: tabs
        .filter(tab => String(tab.url || tab.pendingUrl || '').startsWith(searchBase))
        .map(tab => ({ active: !!tab.active, url: tab.url || tab.pendingUrl || '' }))
    };
  }, { text: selectedText, sourceUrl: page.url() });

  expect(outcome.result.ok).toBe(true);
  expect(outcome.searches.length).toBeGreaterThan(0);
  expect(outcome.searches.some(tab => new URL(tab.url).searchParams.has('Criteria'))).toBe(true);
});


test('generic classifier resolves a partial exact KJV quotation without a curated phrase rule', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return classifySelectionForBlb('that he gave his only begotten Son');
  });

  expect(result.valid).toBe(true);
  expect(result.type).toBe('KJV_REFERENCE_RANGE');
  expect(result.directRef).toMatchObject({
    book: 'john',
    chapter: 3,
    from: 16,
    to: 16
  });
});

test('generic webpage selection spanning nested block elements preserves a continuous KJV clause', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true }
  });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

  const selectedText = await page.evaluate(() => {
    const article = document.createElement('article');
    article.innerHTML = [
      '<section><p>For God so loved</p>',
      '<div><blockquote><p>the world</p></blockquote></div></section>'
    ].join('');
    document.body.append(article);
    const range = document.createRange();
    range.selectNodeContents(article);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });

  const result = await extensionWorker.evaluate(async text => {
    await ensureKjvVerseCorpusLoaded();
    // Browser selections across block elements can contain structural whitespace.
    const normalized = normalizeSelectedScriptureText(text);
    const classification = await classifySelectionForBlb(normalized);
    return { normalized, classification };
  }, selectedText);

  expect(result.normalized).toBe('For God so loved the world');
  expect(result.classification.valid).toBe(true);
  expect(result.classification.type).toBe('KJV_REFERENCE_RANGE');
  expect(result.classification.directRef).toMatchObject({
    book: 'john',
    chapter: 3,
    from: 16,
    to: 16
  });
});

test('generic webpage selection preserves a partial KJV quotation across nested inline markup', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true }
  });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

  const selectedText = await page.evaluate(() => {
    const article = document.createElement('article');
    article.innerHTML =
      '<p id="partial-kjv">that he gave his <em>only begotten</em> <strong>Son</strong></p>';
    document.body.append(article);
    const paragraph = document.getElementById('partial-kjv');
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });

  const result = await extensionWorker.evaluate(async text => {
    await ensureKjvVerseCorpusLoaded();
    return classifySelectionForBlb(normalizeSelectedScriptureText(text));
  }, selectedText);

  expect(selectedText).toBe('that he gave his only begotten Son');
  expect(result.valid).toBe(true);
  expect(result.type).toBe('KJV_REFERENCE_RANGE');
  expect(result.directRef).toMatchObject({
    book: 'john',
    chapter: 3,
    from: 16,
    to: 16
  });
});

test('generic classifier can find a partial KJV quotation inside unrelated article wording', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return classifySelectionForBlb(
      'The article quotes the words “that he gave his only begotten Son” as part of its explanation.'
    );
  });

  expect(result.valid).toBe(true);
  expect(result.directRef).toMatchObject({
    book: 'john',
    chapter: 3,
    from: 16,
    to: 16
  });
});


test('generic classifier resolves exact KJV clauses across unrelated subjects and books', async ({ extensionWorker }) => {
  const cases = [
    { selection: 'In the beginning God created the heaven and the earth', book: 'genesis', chapter: 1, verse: 1 },
    { selection: 'The LORD is my shepherd; I shall not want', book: 'psalms', chapter: 23, verse: 1 },
    { selection: 'A soft answer turneth away wrath', book: 'proverbs', chapter: 15, verse: 1 },
    { selection: 'I am the way, the truth, and the life', book: 'john', chapter: 14, verse: 6 },
    { selection: 'be not conformed to this world', book: 'romans', chapter: 12, verse: 2 },
    { selection: 'My grace is sufficient for thee', book: '2 corinthians', chapter: 12, verse: 9 },
    { selection: 'I can do all things through Christ which strengtheneth me', book: 'philippians', chapter: 4, verse: 13 },
    { selection: 'Casting all your care upon him; for he careth for you', book: '1 peter', chapter: 5, verse: 7 }
  ];

  const results = await extensionWorker.evaluate(async cases => {
    await ensureKjvVerseCorpusLoaded();
    const results = [];
    for (const item of cases) {
      const result = await classifySelectionForBlb(item.selection);
      results.push({
        selection: item.selection,
        valid: result.valid,
        type: result.type,
        directRef: result.directRef && {
          book: result.directRef.book,
          chapter: result.directRef.chapter,
          from: result.directRef.from,
          to: result.directRef.to
        }
      });
    }
    return results;
  }, cases);

  expect(results).toHaveLength(cases.length);
  for (let i = 0; i < cases.length; i++) {
    expect(results[i].valid, cases[i].selection).toBe(true);
    expect(results[i].type, cases[i].selection).toBe('KJV_REFERENCE_RANGE');
    expect(results[i].directRef, cases[i].selection).toEqual({
      book: cases[i].book,
      chapter: cases[i].chapter,
      from: cases[i].verse,
      to: cases[i].verse
    });
  }
});


test('generic partial KJV quotation selected from an unrelated webpage routes to its unique verse', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true }
  });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

  const selectedText = await page.evaluate(() => {
    const article = document.createElement('article');
    article.innerHTML =
      '<p>One sentence in this unrelated article quotes:</p>' +
      '<blockquote><p id="partial-route">that he gave his <em>only begotten</em> Son</p></blockquote>';
    document.body.append(article);
    const target = document.getElementById('partial-route');
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });

  const outcome = await extensionWorker.evaluate(async ({ text, sourceUrl }) => {
    const sourceTab = (await chrome.tabs.query({ url: sourceUrl }))[0];
    if (!sourceTab?.id) throw new Error('The unrelated source webpage tab was not found');
    const result = await openSharedSelectionAction({
      tabId: sourceTab.id,
      tabUrl: sourceUrl,
      text: normalizeSelectedScriptureText(text),
      contextualReferenceResolved: true,
      behavior: { activeIfNew: true, activateExisting: true }
    });
    const tabs = await chrome.tabs.query({});
    return {
      result,
      destinations: tabs
        .filter(tab => String(tab.url || tab.pendingUrl || '').includes('/kjv/jhn/3/16/'))
        .map(tab => ({ active: !!tab.active, url: tab.url || tab.pendingUrl || '' }))
    };
  }, { text: selectedText, sourceUrl: page.url() });

  expect(selectedText).toBe('that he gave his only begotten Son');
  expect(outcome.result.ok).toBe(true);
  expect(outcome.destinations.length).toBeGreaterThan(0);
  expect(outcome.destinations.some(tab => tab.active)).toBe(true);
});




test('independent discovery finds a coherent KJV clause in an arbitrary selection', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'A short reflection on belief: The just shall live by faith.');
  expect(result.candidates.length).toBeGreaterThan(0);
  expect(result.candidates.some(item => item.phrase.includes('The just shall live by faith'))).toBe(true);
  expect(result.candidates.every(item => item.criteriaQuery.length > 0)).toBe(true);
  expect(result.candidates.every(item => item.reviewStatus === 'PENDING')).toBe(true);
  expect(result.candidates.every(item => item.qualityReasons.length >= 4)).toBe(true);
});

test('a clause shared by multiple KJV verses retains every matching verse', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'The just shall live by faith.');
  const candidate = result.candidates.find(item =>
    item.criteriaQuery === '"the just shall live by faith"'
  );
  expect(candidate).toBeTruthy();
  expect(candidate.matchingVerses.map(item => item.id)).toEqual(
    expect.arrayContaining(['45:1:17','48:3:11','58:10:38'])
  );
  expect(candidate.matchingVerses).toHaveLength(3);
  expect(candidate.criteriaQuery).toBe('"the just shall live by faith"');
});

test('independent discovery rejects incidental KJV fragments in ordinary prose', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'The report was prepared at the end of the year after the committee reviewed several unrelated archives and publishing workflows.');
  expect(result.candidates).toEqual([]);
  expect(result.reviewQueue).toEqual([]);
});

test('independent discovery returns no candidates for prose without KJV search material', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'This article compares publishing methods, archival systems, and modern research workflows.');
  expect(result.candidates).toEqual([]);
  expect(result.reviewQueue).toEqual([]);
});

test('independent discovery finds a relevant subordinate clause inside a longer sentence', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'The report, which examined several unrelated archives, concluded that the just shall live by faith.');
  expect(result.candidates.some(item =>
    item.clauseKind === 'subordinate-clause' &&
    item.phrase === 'that the just shall live by faith'
  )).toBe(true);
});

test('independent discovery rejects low-density incidental KJV overlap without rejecting grammatical form', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'The report was prepared at the end of the year.');
  expect(result.candidates).toEqual([]);
  expect(result.unitEvaluations[0].evaluations[0].grammaticality.accepted).toBe(true);
  expect(result.unitEvaluations[0].evaluations[0].searchability).toEqual({
    searchable: false,
    reason: 'no-sufficient-KJV-match'
  });
});

test('independent discovery implementation does not call the existing phrase extractors', () => {
  const source = installGenericClauseExtractionResearch.toString();
  expect(source).not.toContain('extractResidualProseShortCriteriaQuery');
  expect(source).not.toContain('extractKjvPassageSearchQuery');
  expect(source).not.toContain('compareGenericClauseExtraction');
});


test('sentence discovery continues after each period and validates the original sentence wording', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'An opening sentence about an unrelated subject. The just shall live by faith. A final unrelated sentence about archives.');
  expect(result.units).toHaveLength(3);
  expect(result.candidates.some(item => item.phrase === 'The just shall live by faith')).toBe(true);
  expect(result.candidates.every(item => item.phrase === item.sourceUnit)).toBe(true);
});

test('explicit Scripture references are extracted separately before period-based sentence discovery', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'John 3:16. The just shall live by faith. Romans 1:17. Another sentence about unrelated archives.');
  expect(result.references).toEqual([
    { book: 'john', chapter: 3, from: 16, to: 16 },
    { book: 'romans', chapter: 1, from: 17, to: 17 }
  ]);
  expect(result.units.some(sentence => /John\s+3:16|Romans\s+1:17/i.test(sentence))).toBe(false);
  expect(result.candidates.some(item => item.phrase === 'The just shall live by faith')).toBe(true);
});

test('independent discovery finds a coordinated KJV clause in a longer sentence', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'The passage contrasts two outcomes in a longer explanation: the wages of sin is death, but the gift of God is eternal life through Jesus Christ our Lord.');
  expect(result.candidates.some(item =>
    item.clauseKind === 'coordinated-clause' &&
    item.phrase.replace(/[.!?]+$/, '') === 'the gift of God is eternal life through Jesus Christ our Lord'
  )).toBe(true);
});

test('independent discovery rejects incidental conjunction fragments in ordinary prose', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'The committee reviewed the archives and then prepared a report about its findings.');
  expect(result.candidates).toEqual([]);
});


// Held-out evaluation set: independently authored article-style selections.
// These examples are not imported from prior phrase inventories or research
// result lists. Expected phrases are review labels, not discovery inputs.
test('held-out selections measure useful-clause discovery and empty-result precision', async ({ extensionWorker }) => {
  const cases = [
    {
      id: 'subordinate-clause-in-explanatory-prose',
      selection: 'The speaker closed the discussion by reminding the group that be ye doers of the word, and not hearers only.',
      expected: 'that be ye doers of the word, and not hearers only'
    },
    {
      id: 'subordinate-clause-after-although',
      selection: 'Although the audience had heard many arguments, the love of Christ constraineth us.',
      expected: 'the love of Christ constraineth us'
    },
    {
      id: 'coordinated-clause-in-contrast',
      selection: 'The lesson contrasted human effort with grace, for by grace are ye saved through faith, and that not of yourselves.',
      expected: 'by grace are ye saved through faith'
    },
    {
      id: 'quotation-after-contextual-introducer',
      selection: 'The writer explained the purpose of patience and said that charity suffereth long, and is kind.',
      expected: 'that charity suffereth long, and is kind'
    },
    {
      id: 'independent-clause-in-multi-sentence-selection',
      selection: 'The first paragraph introduces the historical setting. We walk by faith, not by sight. The final paragraph discusses the audience.',
      expected: 'We walk by faith, not by sight'
    },
    {
      id: 'coordinated-clause-after-but',
      selection: 'The account describes the difficulty of the journey, but the LORD is my shepherd; I shall not want.',
      expected: 'the LORD is my shepherd'
    },
    {
      id: 'reference-separated-from-independent-quotation',
      selection: 'The article cites Romans 8:28. A soft answer turneth away wrath. The writer then returns to the historical setting.',
      expected: 'A soft answer turneth away wrath'
    },
    {
      id: 'incidental-common-phrase-negative',
      selection: 'The report was completed at the end of the year after the committee reviewed several unrelated archives.',
      expected: null
    },
    {
      id: 'ordinary-modern-prose-negative',
      selection: 'The project compares digital catalogues, regional publishing systems, and modern methods for organizing research notes.',
      expected: null
    },
    {
      id: 'short-overlap-negative',
      selection: 'The editor said the work was good and useful.',
      expected: null
    },
    {
      id: 'conjunction-without-searchable-clause-negative',
      selection: 'The committee reviewed the archives and then prepared a report about its findings.',
      expected: null
    },
    {
      id: 'multi-sentence-with-only-one-relevant-clause',
      selection: 'The opening section describes the location. The just shall live by faith. The closing section lists publication dates.',
      expected: 'The just shall live by faith'
    }
  ];

  const results = [];
  for (const item of cases) {
    results.push(await extensionWorker.evaluate(
      makeGenericClauseResearchEvaluator(),
      item.selection
    ));
  }
  const rows = cases.map((item, index) => {
    const candidates = results[index].candidates || [];
    const matched = item.expected
      ? candidates.some(candidate => candidate.phrase.toLowerCase().includes(item.expected.toLowerCase()))
      : candidates.length === 0;
    return {
      id: item.id,
      selection: item.selection,
      expected: item.expected,
      references: results[index].references,
      residualText: results[index].residualText,
      units: results[index].units,
      unitEvaluations: results[index].unitEvaluations,
      candidates: candidates.map(candidate => ({
        phrase: candidate.phrase,
        sourceUnit: candidate.sourceUnit,
        sourceUnitIndex: candidate.sourceUnitIndex,
        kind: candidate.clauseKind,
        wordCount: candidate.wordCount,
        contentWordCount: candidate.contentWordCount,
        criteriaQuery: candidate.criteriaQuery,
        matchingVerses: candidate.matchingVerses,
        qualityReasons: candidate.qualityReasons,
        reviewStatus: candidate.reviewStatus
      })),
      matched
    };
  });

  const artifactPath = path.join(process.cwd(), 'test-results', 'generic-clause-evaluation.json');
  fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
  fs.writeFileSync(artifactPath, JSON.stringify({
    schemaVersion: 1,
    generatedBy: 'held-out generic clause extraction browser test',
    source: 'independently authored held-out selections; expected values are evaluation labels only',
    caseCount: rows.length,
    matchedCount: rows.filter(row => row.matched).length,
    mismatchCount: rows.filter(row => !row.matched).length,
    rows
  }, null, 2) + '\n');
  console.log('HELD_OUT_GENERIC_CLAUSE_EVALUATION', JSON.stringify(rows));
  console.log('GENERIC_CLAUSE_EVALUATION_ARTIFACT', artifactPath);
  const failedRows = rows.filter(row => !row.matched);
  expect(failedRows, 'Held-out mismatches: ' + JSON.stringify(failedRows)).toEqual([]);
});


test('generic clause discovery bounds coordinated clauses at independent continuation boundaries', async ({ extensionWorker }) => {
  const evaluate = makeGenericClauseResearchEvaluator();
  const grace = await extensionWorker.evaluate(evaluate,
    'The lesson contrasted human effort with grace, for by grace are ye saved through faith, and that not of yourselves.');
  const psalm = await extensionWorker.evaluate(evaluate,
    'The account describes the difficulty of the journey, but the LORD is my shepherd; I shall not want.');
  expect(grace.candidates.some(item =>
    item.criteriaQuery === '"by grace are ye saved through faith"'
  )).toBe(true);
  expect(grace.candidates.some(item =>
    item.criteriaQuery === '"for by grace are ye saved through faith and that not of yourselves"'
  )).toBe(false);
  expect(psalm.candidates.some(item =>
    item.criteriaQuery === '"the lord is my shepherd"'
  )).toBe(true);
  expect(psalm.candidates.some(item =>
    item.criteriaQuery === '"the lord is my shepherd i shall not want"'
  )).toBe(false);
});

test('generic clause review queue deduplicates identical Criteria queries across sentences while retaining provenance', async ({ extensionWorker }) => {
  const repeated = 'The just shall live by faith.';
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    repeated + ' ' + repeated);
  const matching = result.reviewQueue.filter(item =>
    item.criteriaQuery === '"the just shall live by faith"'
  );
  expect(result.units).toHaveLength(2);
  expect(matching).toHaveLength(1);
  expect(matching[0].sourceCandidates).toHaveLength(2);
  expect(matching[0].sourceCandidates.map(item => item.sourceUnitIndex)).toEqual([0, 1]);
  expect(result.diagnostics.rawCandidateCount).toBeGreaterThan(result.diagnostics.candidateCount);
});


// Grammatical structure is assessed independently of semantic completeness.
test('short grammatical clauses can produce exact KJV Criteria queries', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'God is love.');
  const candidate = result.candidates.find(item => item.criteriaQuery === '"god is love"');

  expect(result.units).toEqual(['God is love']);
  expect(result.unitEvaluations[0].evaluations[0].grammaticality.accepted).toBe(true);
  expect(candidate).toBeTruthy();
  expect(candidate.wordCount).toBe(3);
  expect(candidate.criteriaQuery).toBe('"god is love"');
  expect(candidate.matchingVerses.map(item => item.id)).toEqual(
    expect.arrayContaining(['62:4:8','62:4:16'])
  );
  expect(candidate.matchingVerses).toHaveLength(2);
});

test('grammatical acceptance is independent of word count and semantic completeness', async ({ extensionWorker }) => {
  const short = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'God is love.');
  const longer = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'For God so loved the world.');
  const shortAssessment = short.unitEvaluations[0].evaluations[0].grammaticality;
  const longAssessment = longer.unitEvaluations[0].evaluations[0].grammaticality;

  expect(shortAssessment.accepted).toBe(true);
  expect(shortAssessment.wordCount).toBe(3);
  expect(longAssessment.accepted).toBe(true);
  expect(longer.candidates.some(item => item.criteriaQuery === '"for god so loved the world"')).toBe(true);
});

test('a grammatical clause is not rejected merely because it feels semantically incomplete', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'God is.');
  const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;

  expect(assessment.accepted).toBe(true);
  expect(assessment.form).toBe('clause');
});

test('grammatical fragments and dependent clauses are accepted without semantic-completeness requirements', async ({ extensionWorker }) => {
  const cases = [
    ['God is.', 'clause'],
    ['The faithful servant of God.', 'noun-phrase'],
    ['The man who walked away.', 'relative-clause-phrase'],
    ['Because God is love.', 'clause'],
    ['Although the Lord is faithful.', 'clause'],
    ['That God is love.', 'clause'],
    ['The blue house sings loudly.', 'clause'],
    ['By grace are ye saved.', 'clause']
  ];
  for (const [selection, expectedForm] of cases) {
    const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), selection);
    expect(result.unitEvaluations[0].evaluations[0].grammaticality, selection).toMatchObject({
      accepted: true,
      form: expectedForm
    });
  }
});

test('an introductory content-clause that is not mislabeled as a relative clause', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'That God is love.');
  expect(result.unitEvaluations[0].evaluations[0].grammaticality).toMatchObject({
    accepted: true,
    form: 'clause'
  });
});

test('a stranded preposition in a grammatical relative construction is not rejected by a suffix blacklist', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'The man I spoke to.');
  expect(result.unitEvaluations[0].evaluations[0].grammaticality.accepted).toBe(true);
});

test('unmistakably dangling coordinators and determiners are rejected', async ({ extensionWorker }) => {
  for (const selection of ['God is love and.', 'The faithful servant of the.']) {
    const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), selection);
    expect(result.unitEvaluations[0].evaluations[0].grammaticality).toMatchObject({
      accepted: false,
      reason: 'dangling-structural-word'
    });
  }
});

test('a grammatical construction without a sufficiently distinctive KJV match is not forced into a Criteria query', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'The committee reviewed the archive.');
  const assessment = result.unitEvaluations[0].evaluations[0];

  expect(assessment.grammaticality.accepted).toBe(true);
  expect(assessment.searchability.searchable).toBe(false);
  expect(result.candidates).toEqual([]);
  expect(result.reviewQueue).toEqual([]);
});

test('long selections can contain multiple grammatical constructions without a length ceiling', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'An unrelated introduction describes the historical setting. God is love. For God so loved the world. A final sentence discusses the publication history.');

  expect(result.units).toHaveLength(4);
  expect(result.candidates.some(item => item.criteriaQuery === '"god is love"')).toBe(true);
  expect(result.candidates.some(item => item.criteriaQuery === '"for god so loved the world"')).toBe(true);
  expect(result.candidates.every(item => item.reviewStatus === 'PENDING')).toBe(true);
});
test('dependent clauses are accepted as grammatical constructions without requiring independent meaning', async ({ extensionWorker }) => {
  const cases = ['Because God is love.', 'Although the Lord is faithful.', 'That God is love.'];
  for (const input of cases) {
    const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), input);
    const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;
    expect(assessment.accepted, input).toBe(true);
  }
});

test('a dependent introduction with a main clause remains grammatically acceptable', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'Because God is love, we rejoice.');
  const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;

  expect(assessment.accepted).toBe(true);
  expect(assessment.form).toBe('clause');
});

test('questions and recognizable imperatives are assessed as grammatical forms', async ({ extensionWorker }) => {
  const question = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'Who is the King?');
  const imperative = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'Rejoice in the Lord.');

  expect(question.unitEvaluations[0].evaluations[0].grammaticality.accepted).toBe(true);
  expect(imperative.unitEvaluations[0].evaluations[0].grammaticality.accepted).toBe(true);
  expect(imperative.unitEvaluations[0].evaluations[0].grammaticality.predicateType).toBe('imperative');
});

test('a grammatically structured noun phrase is accepted without a finite predicate', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'The faithful servant of God.');
  const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;

  expect(assessment.accepted).toBe(true);
  expect(assessment.form).toBe('noun-phrase');
});
test('inverted predicates and yes-no questions retain grammatical structure', async ({ extensionWorker }) => {
  const inverted = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'By grace are ye saved.');
  const question = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'Is God love?');
  const invertedAssessment = inverted.unitEvaluations[0].evaluations[0].grammaticality;
  const questionAssessment = question.unitEvaluations[0].evaluations[0].grammaticality;

  expect(invertedAssessment.accepted).toBe(true);
  expect(questionAssessment.accepted).toBe(true);
});

test('a prepositional phrase alone is not mistaken for the subject of an inverted clause', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'By grace are saved.');
  const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;

  expect(assessment.accepted).toBe(false);
  expect(assessment.reason).toBe('invalid-clause-subject-order');
});

test('a relative-clause phrase is accepted without requiring an independent main clause', async ({ extensionWorker }) => {
  const fragment = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'The man who walked away.');
  const complete = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'The man who walked away is wise.');
  const fragmentAssessment = fragment.unitEvaluations[0].evaluations[0].grammaticality;
  const completeAssessment = complete.unitEvaluations[0].evaluations[0].grammaticality;

  expect(fragmentAssessment.accepted).toBe(true);
  expect(fragmentAssessment.form).toBe('relative-clause-phrase');
  expect(fragment.candidates).toEqual([]);
  expect(completeAssessment.accepted).toBe(true);
  expect(completeAssessment.form).toBe('clause');
});

test('malformed lexical-predicate and auxiliary order is rejected', async ({ extensionWorker }) => {
  for (const input of ['God love is.', 'Love God is.']) {
    const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), input);
    const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;
    expect(assessment.accepted, input).toBe(false);
    expect(assessment.reason).toBe('malformed-predicate-order');
  }
});

test('grammatical but semantically unusual clauses are not rejected for lacking sensible meaning', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(), 'The blue house sings loudly.');
  const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;

  expect(assessment.accepted).toBe(true);
  expect(assessment.form).toBe('clause');
});


// Exploratory evidence only: selections are independently authored and carry
// no expected phrase labels into discovery. Review the resulting candidates
// for precision, contextual relevance, missed useful clauses, and false
// positives; this test deliberately does not reward candidate volume.
test('independent varied selections produce an unlabelled human-review artifact', async ({ extensionWorker }) => {
  const selections = [
    { id: 'technical-process-prose', group: 'ordinary-prose', selection: 'The deployment team reviewed the configuration, compared the available options, and documented the final decision for the next release.' },
    { id: 'education-prose', group: 'ordinary-prose', selection: 'The instructor introduced the subject, answered questions from the class, and assigned a short exercise for the following week.' },
    { id: 'travel-prose', group: 'ordinary-prose', selection: 'After the train reached the station, the passengers collected their luggage and walked toward the main entrance.' },
    { id: 'historical-prose', group: 'ordinary-prose', selection: 'The archive preserves several letters from the period, although the author and the intended recipient are not always identified.' },
    { id: 'editorial-prose', group: 'ordinary-prose', selection: 'The article compares two approaches to public education. Its final section summarizes the evidence and identifies questions for further study.' },
    { id: 'procedural-prose', group: 'ordinary-prose', selection: 'Before the committee publishes its report, each department must verify the figures and explain any substantial changes.' },
    { id: 'descriptive-prose', group: 'ordinary-prose', selection: 'A narrow path crossed the garden, passed beneath the old trees, and ended beside a small stone building.' },
    { id: 'argumentative-prose', group: 'ordinary-prose', selection: 'The proposal appears practical, but the available evidence does not establish that the additional expense would produce a measurable benefit.' },
    { id: 'quotation-in-explanatory-prose', group: 'embedded-quotation', selection: 'The speaker concluded the lesson by quoting the words, be ye doers of the word, and not hearers only.' },
    { id: 'quotation-in-historical-prose', group: 'embedded-quotation', selection: 'The surviving letter refers to the promise that the just shall live by faith, then returns to the writer’s account of the journey.' },
    { id: 'quotation-after-reference', group: 'embedded-quotation', selection: 'The notes cite Proverbs 15:1. A soft answer turneth away wrath. The next paragraph discusses the historical setting.' },
    { id: 'quotation-in-comparison', group: 'embedded-quotation', selection: 'The author contrasts human effort with the statement, by grace are ye saved through faith, and explains why the distinction matters.' },
    { id: 'quotation-in-personal-reflection', group: 'embedded-quotation', selection: 'The reflection recalls the words, the LORD is my shepherd; I shall not want, before describing an ordinary day.' },
    { id: 'quotation-with-coordination', group: 'embedded-quotation', selection: 'The paragraph quotes that charity suffereth long, and is kind, while the surrounding sentences explain the historical setting.' },
    { id: 'multi-sentence-mixed-context', group: 'mixed-context', selection: 'The first section introduces the topic and its background. We walk by faith, not by sight. The final section lists the sources consulted.' },
    { id: 'multiple-unrelated-clauses', group: 'mixed-context', selection: 'The editor described the problem, but the LORD is my shepherd. The next page explains the publication history, and the appendix lists the contributors.' },
    { id: 'no-scripture-overlap-short', group: 'negative-control', selection: 'The committee reviewed the archive and prepared a report.' },
    { id: 'no-scripture-overlap-long', group: 'negative-control', selection: 'The research group collected regional catalogues, compared publication dates, checked the indexing system, and prepared a summary for the annual meeting.' },
    { id: 'generic-phrase-negative', group: 'negative-control', selection: 'The report was completed at the end of the year after the committee reviewed several unrelated archives.' },
    { id: 'reference-only-context', group: 'reference-context', selection: 'The author discusses Romans 8:28 and then explains the historical circumstances surrounding the letter.' }
  ];

  const rows = [];
  for (const item of selections) {
    const result = await extensionWorker.evaluate(
      makeGenericClauseResearchEvaluator(),
      item.selection
    );
    rows.push({
      id: item.id,
      group: item.group,
      selection: item.selection,
      references: result.references,
      residualText: result.residualText,
      units: result.units,
      unitEvaluations: result.unitEvaluations,
      candidates: (result.candidates || []).map(candidate => ({
        phrase: candidate.phrase,
        sourceUnit: candidate.sourceUnit,
        sourceUnitIndex: candidate.sourceUnitIndex,
        kind: candidate.clauseKind,
        wordCount: candidate.wordCount,
        contentWordCount: candidate.contentWordCount,
        criteriaQuery: candidate.criteriaQuery,
        matchingVerses: candidate.matchingVerses,
        sourceCandidates: candidate.sourceCandidates,
        qualityReasons: candidate.qualityReasons,
        reviewStatus: candidate.reviewStatus
      })),
      reviewQueue: result.reviewQueue
    });
  }

  const rowsById = new Map(rows.map(row => [row.id, row]));
  const matchingVerseIds = id => new Set(
    rowsById.get(id).candidates.flatMap(candidate => candidate.matchingVerses.map(verse => verse.id))
  );
  const expectedVerseCoverage = [
    ['quotation-in-explanatory-prose', ['59:1:22']],
    ['quotation-in-historical-prose', ['45:1:17', '48:3:11', '58:10:38']],
    ['quotation-after-reference', ['20:15:1']],
    ['quotation-in-comparison', ['49:2:8']],
    ['quotation-in-personal-reflection', ['19:23:1']],
    ['quotation-with-coordination', ['46:13:4']],
    ['multi-sentence-mixed-context', ['47:5:7']],
    ['multiple-unrelated-clauses', ['19:23:1']]
  ];
  for (const [id, expectedIds] of expectedVerseCoverage) {
    const actual = matchingVerseIds(id);
    for (const expectedId of expectedIds) {
      expect(actual.has(expectedId), `Expected ${id} to discover and retain KJV verse ${expectedId}; got ${[...actual].join(', ')}`).toBe(true);
    }
  }
  expect(rowsById.get('quotation-in-personal-reflection').candidates.some(candidate =>
    candidate.criteriaQuery === '"i shall not want"'
  )).toBe(true);
  expect(rowsById.get('quotation-with-coordination').candidates.some(candidate =>
    candidate.criteriaQuery === '"charity suffereth long and is kind"'
  )).toBe(true);
  expect(rowsById.get('quotation-in-explanatory-prose').candidates.some(candidate =>
    candidate.criteriaQuery === '"be ye doers of the word and not hearers only"'
  )).toBe(true);
  expect(rowsById.get('quotation-in-explanatory-prose').candidates.some(candidate =>
    /speaker concluded the lesson/i.test(candidate.phrase)
  )).toBe(false);
  for (const row of rows) {
    for (const candidate of row.candidates) {
      expect(candidate.criteriaQuery, `Search query must not end in a dangling coordinator: ${candidate.criteriaQuery}`)
        .not.toMatch(/\b(?:and|but|or|nor|yet)"$/i);
      const phraseWordCount=(candidate.phrase.match(/[a-z0-9'-]+/gi)||[]).length;
      const queryWordCount=(candidate.criteriaQuery.match(/[a-z0-9'-]+/gi)||[]).length;
      expect(queryWordCount/phraseWordCount, `KJV wording must cover at least 80% of the candidate: ${candidate.phrase}`)
        .toBeGreaterThanOrEqual(0.8);
    }
  }
  for (const id of ['no-scripture-overlap-short', 'no-scripture-overlap-long', 'generic-phrase-negative']) {
    expect(rowsById.get(id).candidates, `Expected negative control ${id} to remain empty`).toHaveLength(0);
  }

  const artifactPath = path.join(process.cwd(), 'test-results', 'generic-clause-independent-review.json');
  fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
  fs.writeFileSync(artifactPath, JSON.stringify({
    schemaVersion: 1,
    generatedBy: 'independent varied-selection exploratory browser test',
    source: 'independently authored selections; no expected candidate phrases or discovery seeds',
    selectionCount: rows.length,
    groups: [...new Set(rows.map(row => row.group))],
    rows
  }, null, 2) + '\n');
  console.log('GENERIC_CLAUSE_INDEPENDENT_REVIEW', JSON.stringify(rows));
  console.log('GENERIC_CLAUSE_INDEPENDENT_REVIEW_ARTIFACT', artifactPath);
});


// A second, independently authored challenge set broadens the negative
// controls. Each item is a grammatical ordinary-language selection, not a
// candidate phrase inventory. The test checks that grammaticality diagnostics
// can remain positive while the Scripture candidate and review queues stay
// empty.
test('broader independent grammatical non-Scripture selections never enter the candidate queue', async ({ extensionWorker }) => {
  const selections = [
    'The blue house sings loudly.',
    'The committee reviewed the proposal and approved the revised schedule.',
    'The train crossed the river before sunrise.',
    'Several engineers inspected the bridge and recorded the measurements.',
    'The student placed the book beside the window.',
    'The manager explained why the schedule had changed.',
    'The road crosses the valley and reaches the coast.',
    'Because the meeting ended early, the visitors returned home.',
    'The artist painted a quiet landscape.',
    'The company will publish its annual report tomorrow.',
    'The small machine stopped working after the power failed.',
    'The audience listened carefully to the speaker.',
    'The researcher compared the samples and revised the table.',
    'At the end of the year, the committee met to review its accounts.',
    'The local newspaper described how the new library serves its readers.',
    'A narrow path crossed the garden and ended beside a stone building.',
    'The teacher asked whether the students had completed the assignment.',
    'Although the weather improved, the event remained indoors.',
    'The archive contains letters written by several different authors.',
    'The technician replaced the damaged cable and tested the equipment.',
    'The final chapter explains how the railway changed the region.',
    'The department prepared a report about the cost of the project.',
    'The blue folder is on the desk, and the green folder is in the cabinet.',
    'The visitors spoke with the guide before they entered the museum.'
  ];
  const results = await extensionWorker.evaluate(makeGenericClauseResearchBatchEvaluator(), selections);
  expect(results).toHaveLength(selections.length);
  for (let index = 0; index < selections.length; index++) {
    const result = results[index];
    expect(result.candidates, selections[index]).toEqual([]);
    expect(result.reviewQueue, selections[index]).toEqual([]);
    expect(result.unitEvaluations.some(unit =>
      unit.evaluations.some(item => item.grammaticality.accepted)
    ), `Expected grammatical diagnostics for: ${selections[index]}`).toBe(true);
  }
  const artifactPath = path.join(process.cwd(), 'test-results', 'generic-clause-nonscripture-challenge.json');
  fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
  fs.writeFileSync(artifactPath, JSON.stringify({
    schemaVersion: 1,
    generatedBy: 'independent grammatical non-Scripture challenge set',
    source: 'independently authored ordinary prose; no expected candidate phrases supplied to discovery',
    selectionCount: selections.length,
    results: results.map((result, index) => ({
      selection: selections[index],
      grammaticalUnits: result.unitEvaluations.flatMap(unit =>
        unit.evaluations.filter(item => item.grammaticality.accepted).map(item => ({
          text: item.text,
          form: item.grammaticality.form,
          searchable: item.searchability.searchable
        }))
      ),
      candidates: result.candidates,
      reviewQueue: result.reviewQueue
    }))
  }, null, 2) + '\n');
  console.log('GENERIC_CLAUSE_NONSCRIPTURE_CHALLENGE', JSON.stringify(results.map((result, index) => ({
    selection: selections[index],
    grammaticalUnits: result.unitEvaluations.flatMap(unit => unit.evaluations.filter(item => item.grammaticality.accepted).length),
    candidates: result.candidates.length
  }))));
});


test('production generic clause discovery operates only on caller-supplied residual text', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'The just shall live by faith.',
      KJV_CORPUS_VERSES
    );
  });
  expect(result.diagnostics.ready).toBe(true);
  expect(result.candidates.some(item =>
    item.criteriaQuery === '"the just shall live by faith"'
  )).toBe(true);
  const candidate = result.candidates.find(item =>
    item.criteriaQuery === '"the just shall live by faith"'
  );
  expect(candidate.matchingVerses.map(item => item.id)).toEqual(
    expect.arrayContaining(['45:1:17','48:3:11','58:10:38'])
  );
  expect(candidate.matchingVerses).toHaveLength(3);
});

test('production generic clause discovery yields to pending background events', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    let timerFired = false;
    setTimeout(() => { timerFired = true; }, 0);
    const discovered = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'The just shall live by faith.',
      KJV_CORPUS_VERSES
    );
    return {timerFired, candidateCount:discovered.candidates.length};
  });
  expect(result.timerFired).toBe(true);
  expect(result.candidateCount).toBeGreaterThan(0);
});


test('production generic clause discovery does not invoke reference extraction or cited-verse removal', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const originalExtract = globalThis.extractBibleRefsFromSelectedTextUncached;
    const originalRemove = globalThis.removeKjvVerseTextFromSelection;
    let extractionCalls = 0;
    let removalCalls = 0;
    globalThis.extractBibleRefsFromSelectedTextUncached = (...args) => {
      extractionCalls++;
      return originalExtract(...args);
    };
    globalThis.removeKjvVerseTextFromSelection = (...args) => {
      removalCalls++;
      return originalRemove(...args);
    };
    try {
      const discovered = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
        'The just shall live by faith.',
        KJV_CORPUS_VERSES
      );
      return {extractionCalls, removalCalls, candidateCount:discovered.candidates.length};
    } finally {
      globalThis.extractBibleRefsFromSelectedTextUncached = originalExtract;
      globalThis.removeKjvVerseTextFromSelection = originalRemove;
    }
  });
  expect(result.extractionCalls).toBe(0);
  expect(result.removalCalls).toBe(0);
  expect(result.candidateCount).toBeGreaterThan(0);
});


test('cited verse wording is excluded from both legacy and generic residual Criteria terms', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return await buildResidualCriteriaSearchQuery(
      '"the just shall live by faith" OR "in christ jesus"',
      'The just shall live by faith.',
      ['The just shall live by faith.'],
      [{bookNumber:45,chapter:1,from:17,to:17}]
    );
  });
  const terms = [...String(result || '').matchAll(/"([^"]+)"/g)].map(match => match[1]);
  expect(terms).toEqual(['in christ jesus']);
  expect(result).not.toContain('the just shall live by faith');
});


test('generic clauses compete with the established Criteria terms instead of being crowded out', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const legacyQuery = [
      '"in christ jesus"',
      '"the grace of god"',
      '"the word of god"',
      '"by faith"',
      '"the love of god"',
      '"the son of god"',
      '"the will of god"',
      '"the lord jesus christ"'
    ].join(' OR ');
    return await buildResidualCriteriaSearchQuery(
      legacyQuery,
      'The just shall live by faith.',
      []
    );
  });
  expect(result).toContain('"the just shall live by faith"');
  const terms = [...result.matchAll(/"([^"]+)"/g)].map(match => match[1]);
  expect(terms.length).toBeLessThanOrEqual(8);
  expect(terms).toContain('in christ jesus');
  expect(terms.every(term => term.length > 0)).toBe(true);
});


test('generic clause discovery is skipped for ordinary extraction and used by residual-prose extraction', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const selection = 'The just shall live by faith.';
    const legacy = extractKjvPassageSearchQueryLegacy(selection);
    const ordinary = await extractKjvPassageSearchQuery(selection);
    const residual = await buildResidualCriteriaSearchQuery(
      '"in christ jesus"',
      selection,
      []
    );
    const residualMode = await extractKjvPassageSearchQuery(selection, [], {
      allowResidualProseTerms:true
    });
    return {legacy, ordinary, residual, residualMode};
  });
  expect(result.ordinary).toBe(result.legacy);
  expect(result.residual).toContain('"in christ jesus"');
  expect(result.residual).toContain('"the just shall live by faith"');
  expect(result.residualMode).toContain('"the just shall live by faith"');
});


test('single-verse Criteria terms remain available when their verse is also represented by MultiVerse', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const phrase = 'A soft answer turneth away wrath.';
    const uncovered = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      phrase,
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
    const covered = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      phrase,
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      [{bookNumber:20,chapter:15,from:1,to:1}]
    );
    const legacyUncovered = await BLBGenericClauseDiscovery.qualifyCriteriaTerms(
      ['a soft answer turneth away wrath'],
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
    const legacyCovered = await BLBGenericClauseDiscovery.qualifyCriteriaTerms(
      ['a soft answer turneth away wrath'],
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      [{bookNumber:20,chapter:15,from:1,to:1}]
    );
    return {
      uncovered:uncovered.candidates,
      covered:covered.candidates,
      diagnostics:uncovered.diagnostics,
      legacyUncovered:legacyUncovered.map(item=>item.term),
      legacyCovered:legacyCovered.map(item=>item.term)
    };
  });
  expect(result.diagnostics.singleVerseMatchCount).toBeGreaterThan(0);
  // Other exact KJV phrases may overlap this source wording and match
  // multiple verses. That does not make the complete Proverbs 15:1 phrase
  // itself a multi-verse match or invalidate its single-verse coverage rule.
  const completePhrase = result.uncovered.find(item => item.criteriaQuery === '"a soft answer turneth away wrath"');
  expect(completePhrase).toBeDefined();
  expect(completePhrase.matchingVerses).toHaveLength(1);
  // Other overlapping exact KJV phrases can have additional matches.
  // Criteria retains the complete phrase even when Proverbs 15:1 is in MultiVerse.
  expect(result.covered.some(item => item.criteriaQuery === '"a soft answer turneth away wrath"')).toBe(true);
  expect(result.legacyUncovered).toContain('a soft answer turneth away wrath');
  expect(result.legacyCovered).toContain('a soft answer turneth away wrath');
});

test('residual clauses with uncovered matches remain available when only some matches are in MultiVerse', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const excludedVerseRefs = [{bookNumber:45,chapter:1,from:17,to:17}];
    const discovered = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'The just shall live by faith.',
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      excludedVerseRefs
    );
    const qualified = await BLBGenericClauseDiscovery.qualifyCriteriaTerms(
      ['the just shall live by faith'],
      KJV_CORPUS_VERSES,
      KJV_CORPUS_WORD_VERSE_INDEX,
      excludedVerseRefs
    );
    return {discovered:discovered.candidates, qualified:qualified.map(item=>item.term)};
  });
  expect(result.discovered.some(item => item.criteriaQuery === '"the just shall live by faith"')).toBe(true);
  expect(result.qualified).toContain('the just shall live by faith');
});

test('residual clauses remain available when every matching verse is also represented by MultiVerse', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const excludedVerseRefs = [
      {bookNumber:45,chapter:1,from:17,to:17},
      {bookNumber:48,chapter:3,from:11,to:11},
      {bookNumber:58,chapter:10,from:38,to:38}
    ];
    const discovered = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'The just shall live by faith.',
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      excludedVerseRefs
    );
    const qualified = await BLBGenericClauseDiscovery.qualifyCriteriaTerms(
      ['the just shall live by faith'],
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      excludedVerseRefs
    );
    return {discovered:discovered.candidates,qualified:qualified.map(item=>item.term)};
  });
  // Full MultiVerse coverage must not suppress an independent Criteria result.
  expect(result.discovered.some(item => item.criteriaQuery === '"the just shall live by faith"')).toBe(true);
  expect(result.qualified).toContain('the just shall live by faith');
});

test('residual criteria retain all multiple verse matches when none are in MultiVerse', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return await BLBGenericClauseDiscovery.qualifyCriteriaTerms(
      ['the just shall live by faith'],
      KJV_CORPUS_VERSES,
      KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
  });
  expect(result).toHaveLength(1);
  expect(result[0].matchingVerses.map(item=>item.id)).toEqual(['45:1:17','48:3:11','58:10:38']);
});


test('zero-clause discovery reports each extraction and qualification stage', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'zxqvplm nrtkwb qjvfxp.',
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
  });
  expect(result.diagnostics.ready).toBe(true);
  expect(result.diagnostics.evaluatedClauseCount).toBeGreaterThan(0);
  expect(result.diagnostics.discoveredClauseCount).toBe(0);
  expect(result.diagnostics.retainedClauseCount).toBe(0);
  expect(result.candidates).toEqual([]);
});

test('fully covered exact phrases remain available alongside MultiVerse references', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'The just shall live by faith.',
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      [
        {bookNumber:45,chapter:1,from:17,to:17},
        {bookNumber:48,chapter:3,from:11,to:11},
        {bookNumber:58,chapter:10,from:38,to:38}
      ]
    );
  });
  expect(result.diagnostics.kjvRelevantClauseCount).toBeGreaterThan(0);
  expect(result.diagnostics.multiVerseClauseCount).toBeGreaterThan(0);
  expect(result.diagnostics.rejectedByMultiVerseCoverageCount).toBe(0);
  expect(result.candidates.some(item => item.criteriaQuery === '"the just shall live by faith"')).toBe(true);
  expect(result.diagnostics.discoveredClauseCount).toBeGreaterThan(0);
  expect(result.diagnostics.retainedClauseCount).toBe(result.candidates.length);
});


test('residual Criteria extraction reports source counts without logging selected text', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const originalInfo = console.info;
    const summaries = [];
    console.info = (...args) => {
      if (args[0] === '[KJV-ST] Residual Criteria extraction summary.') summaries.push(args[1]);
    };
    try {
      const query = await buildResidualCriteriaSearchQuery(
        '"in christ jesus"',
        'The just shall live by faith.',
        []
      );
      return {query, summaries};
    } finally {
      console.info = originalInfo;
    }
  });
  expect(result.query).toContain('"the just shall live by faith"');
  expect(result.summaries).toHaveLength(1);
  expect(result.summaries[0].legacyCandidateCount).toBe(1);
  expect(result.summaries[0].legacyQualifiedCount).toBe(1);
  expect(result.summaries[0].genericCandidateCount).toBeGreaterThan(0);
  expect(result.summaries[0].genericQualifiedCount).toBeGreaterThan(0);
  expect(result.summaries[0].finalTermCount).toBeGreaterThan(0);
  expect(JSON.stringify(result.summaries)).not.toContain('The just shall live by faith');
});


test('generic clause grammar accepts lexical-looking nouns before a later auxiliary', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const discovery = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'The love of God is shed abroad in our hearts.',
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX
    );
    return {
      units:discovery.units,
      candidates:discovery.candidates.map(item=>item.criteriaQuery)
    };
  });
  expect(result.units).toEqual(['The love of God is shed abroad in our hearts']);
  expect(result.candidates).toContain('"the love of god is shed abroad in our hearts"');
});

test('generic clause discovery treats source line breaks as independent units', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const discovery = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'The just shall live by faith\nThe love of God is shed abroad in our hearts.',
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX
    );
    return {
      units:discovery.units,
      candidates:discovery.candidates.map(item=>item.criteriaQuery)
    };
  });
  expect(result.units).toEqual([
    'The just shall live by faith',
    'The love of God is shed abroad in our hearts'
  ]);
  expect(result.candidates).toContain('"the just shall live by faith"');
  expect(result.candidates).toContain('"the love of god is shed abroad in our hearts"');
});


test('production discovery retains a complete exact unique KJV clause with low content-word density', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const discovered = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'For thy pleasure they are and were created.',
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
    return discovered.candidates.map(item => ({
      query:item.criteriaQuery,
      verses:item.matchingVerses.map(verse => verse.id)
    }));
  });
  expect(result).toContainEqual({
    query:'"for thy pleasure they are and were created"',
    verses:['66:4:11']
  });
});

test('exact multiword KJV phrases with common words are retained without density filtering', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const discovered = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'At the end of the year, the committee met to review its accounts.',
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
    return discovered.candidates;
  });
  const phrase = result.find(item => item.criteriaQuery === '"at the end of the year"');
  expect(phrase).toBeTruthy();
  expect(phrase.matchingVerses.length).toBeGreaterThan(0);
  expect(phrase.matchingVerses.every(verse => verse.id)).toBe(true);
});

test('production residual Criteria extraction preserves every matching verse across partial MultiVerse coverage', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const discovery = globalThis.BLBGenericClauseDiscovery;
    const originalDiscover = discovery.discoverGenericClauseCandidates;
    const observedMatches = [];
    discovery.discoverGenericClauseCandidates = async (...args) => {
      const result = await originalDiscover(...args);
      const match = result.candidates.find(item =>
        item.criteriaQuery === '"the just shall live by faith"'
      );
      if (match) observedMatches.push(match.matchingVerses.map(verse => verse.id));
      return result;
    };
    try {
      const residual = 'The just shall live by faith.';
      const partiallyCoveredQuery = await buildResidualCriteriaSearchQuery(
        null,
        residual,
        [],
        [
          {bookNumber:45,chapter:1,from:17,to:17},
          {bookNumber:48,chapter:3,from:11,to:11}
        ]
      );
      const fullyCoveredQuery = await buildResidualCriteriaSearchQuery(
        null,
        residual,
        [],
        [
          {bookNumber:45,chapter:1,from:17,to:17},
          {bookNumber:48,chapter:3,from:11,to:11},
          {bookNumber:58,chapter:10,from:38,to:38}
        ]
      );
      return {partiallyCoveredQuery,fullyCoveredQuery,observedMatches};
    } finally {
      discovery.discoverGenericClauseCandidates = originalDiscover;
    }
  });

  expect(result.partiallyCoveredQuery).toContain('"the just shall live by faith"');
  // The Criteria query remains complete even when every matching verse is
  // also represented by MultiVerse.
  expect(result.fullyCoveredQuery).toContain('"the just shall live by faith"');
  expect(result.observedMatches).toContainEqual(['45:1:17','48:3:11','58:10:38']);
});


// Unique-result destination regressions: Criteria and MultiVerse must both
// bypass search/tool pages when their final KJV result set contains one verse.
test('unique single-verse Criteria result opens the verse directly', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const events = [];
    const originalOpen = openBlbDestination;
    try {
      openBlbDestination = async (url, active, activateExisting) => {
        events.push({url,active,activateExisting});
        return {id:901};
      };
      const query = '"is the exceeding greatness of his power to us-ward who believe"';
      const match = await findSingleKjvCriteriaQueryMatch(query);
      await openKjvCriteriaQueryDestination(query, {
        activeIfNew:true,
        activateExisting:true
      });
      return {match:match && match.slice(0,3),events};
    } finally {
      openBlbDestination = originalOpen;
    }
  });

  expect(result.match).toEqual([49,1,19]);
  expect(result.events).toEqual([{
    url:'https://www.blueletterbible.org/kjv/eph/1/19/',
    active:true,
    activateExisting:true
  }]);
});

test('ambiguous multi-verse Criteria result remains a Criteria Search', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const events = [];
    const originalOpen = openBlbDestination;
    try {
      openBlbDestination = async (url, active, activateExisting) => {
        events.push({url,active,activateExisting});
        return {id:902};
      };
      const query = '"the just shall live by faith"';
      const match = await findSingleKjvCriteriaQueryMatch(query);
      await openKjvCriteriaQueryDestination(query, {
        activeIfNew:true,
        activateExisting:true
      });
      return {match:match && match.slice(0,3),events};
    } finally {
      openBlbDestination = originalOpen;
    }
  });

  expect(result.match).toBeNull();
  expect(result.events).toHaveLength(1);
  expect(result.events[0].url).toContain('/search/search.cfm?Criteria=');
  expect(result.events[0].url).toContain('the+just+shall+live+by+faith');
});

test('one-verse MultiVerse result opens the verse directly', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const events = [];
    const originalOpen = openBlbDestination;
    try {
      openBlbDestination = async (url, active, activateExisting) => {
        events.push({url,active,activateExisting});
        return {id:903};
      };
      const outcome = await openBlbMultiVerseRefs([{
        book:'Ephesians',
        chapter:1,
        from:19,
        to:19,
        version:'kjv'
      }], true);
      return {outcome,events};
    } finally {
      openBlbDestination = originalOpen;
    }
  });

  expect(result.outcome).toMatchObject({ok:true,count:1,singleVerse:true});
  expect(result.events).toEqual([{
    url:'https://www.blueletterbible.org/kjv/eph/1/19/',
    active:true,
    activateExisting:true
  }]);
});

// End-to-end service-worker handoff coverage for the PDF selection path.
// Destination boundaries are observed so the tests stay deterministic and do
// not depend on the live BLB site's response time; the production parser,
// corpus lookup, residual extraction, and handoff ordering remain real.
test('PDF single-reference handoff opens the reference before residual Criteria Search', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const events = [];
    const originalOpen = openBlbDestination;
    const originalStudy = recordStudyRefs;
    const originalCriteria = openKjvCriteriaQueryDestination;
    try {
      openBlbDestination = async url => { events.push({type:'reference',url}); };
      recordStudyRefs = async () => {};
      openKjvCriteriaQueryDestination = async (query, behavior) => {
        events.push({type:'criteria',query,behavior});
      };
      await openSelectedPdfBibleRefs(
        'The article cites John 3:16. The just shall live by faith.',
        {activeIfNew:true,activateExisting:true}
      );
      return events;
    } finally {
      openBlbDestination = originalOpen;
      recordStudyRefs = originalStudy;
      openKjvCriteriaQueryDestination = originalCriteria;
    }
  });

  const referenceIndex = result.findIndex(event => event.type === 'reference');
  const criteriaIndex = result.findIndex(event => event.type === 'criteria');
  expect(referenceIndex).toBeGreaterThanOrEqual(0);
  expect(criteriaIndex).toBeGreaterThan(referenceIndex);
  expect(new URL(result[referenceIndex].url).pathname).toBe('/kjv/jhn/3/16/');
  expect(result[criteriaIndex].query).toContain('"the just shall live by faith"');
  expect(result[criteriaIndex].behavior).toMatchObject({
    activeIfNew:false,
    activateExisting:false
  });
});

test('Show on BLB preserves explicit references and routes ambiguous exact residual phrases to Criteria', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const events = [];
    const originalMultiVerse = openBlbMultiVerseRefs;
    const originalOpen = openBlbDestination;
    const originalStudy = recordStudyRefs;
    const originalCriteria = openKjvCriteriaQueryDestination;
    try {
      openBlbMultiVerseRefs = async refs => {
        events.push({
          type:'multiverse',
          refs:refs.map(ref => ({
            book:String(ref.book).toLowerCase(),
            chapter:Number(ref.chapter),
            from:Number(ref.from),
            to:Number(ref.to)
          }))
        });
        return {ok:true,count:refs.length};
      };
      openBlbDestination = async url => {
        events.push({type:'individual',url});
        return {id:904};
      };
      recordStudyRefs = async refs => {
        events.push({type:'study',count:refs.length});
      };
      openKjvCriteriaQueryDestination = async query => {
        events.push({type:'criteria',query});
      };
      await openSelectedPdfBibleRefs(
        `Gods Will Is to BELIEVE
John 6:40

Gods Perfect Will Is for the BELIEVER to WORK
Romans 12:1-2

Believing Is a "MUST"
John 6:28-29

Believers Working Is "REASONABLE"
Romans 12:1-2

You're not RIGHTLY DIVIDING
2 Timothy 2:15

between

GRACE & WORKS
Romans 11:6

So Christ Is vain.`,
        {activeIfNew:true,activateExisting:true}
      );
      return events;
    } finally {
      openBlbMultiVerseRefs = originalMultiVerse;
      openBlbDestination = originalOpen;
      recordStudyRefs = originalStudy;
      openKjvCriteriaQueryDestination = originalCriteria;
    }
  });

  const multiVerseEvents = result.filter(event => event.type === 'multiverse');
  expect(multiVerseEvents).toHaveLength(1);
  expect(multiVerseEvents[0].refs).toEqual(expect.arrayContaining([
    expect.objectContaining({book:'john',chapter:6,from:40,to:40}),
    expect.objectContaining({book:'john',chapter:6,from:28,to:29}),
    expect.objectContaining({book:'romans',chapter:12,from:1,to:2}),
    expect.objectContaining({book:'2 timothy',chapter:2,from:15,to:15}),
    expect.objectContaining({book:'romans',chapter:11,from:6,to:6})
  ]));
  expect(result.filter(event => event.type === 'individual')).toHaveLength(0);
  const criteriaEvents = result.filter(event => event.type === 'criteria');
  expect(criteriaEvents).toHaveLength(1);
  expect(criteriaEvents[0].query).toContain('"so christ"');
  expect(criteriaEvents[0].query).toContain('"is vain"');
  expect(criteriaEvents[0].query).toContain(' OR ');
});

test('Show on BLB keeps a unique Criteria result separate from one explicit reference', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const selection = `James 1:5
Do therefore according to thy wisdom.`;
    const decision = await classifySelectionForBlb(selection);
    // The full Criteria OR query may contain overlapping exact KJV
    // phrases with different verse matches. The literal residual phrase is
    // independently unique and is what permits the combined MultiVerse route.
    const criteriaMatch = await findSingleKjvCriteriaQueryMatch(
      '"do therefore according to thy wisdom"'
    );
    const events = [];
    const originalMultiVerse = openBlbMultiVerseRefs;
    const originalOpen = openBlbDestination;
    const originalStudy = recordStudyRefs;
    const originalCriteria = openKjvCriteriaQueryDestination;
    try {
      openBlbMultiVerseRefs = async refs => {
        events.push({
          type:'multiverse',
          refs:refs.map(ref => ({
            book:String(ref.book).toLowerCase(),
            chapter:Number(ref.chapter),
            from:Number(ref.from),
            to:Number(ref.to)
          }))
        });
        return {ok:true,count:refs.length};
      };
      openBlbDestination = async url => {
        events.push({type:'individual',url});
        return {id:905};
      };
      recordStudyRefs = async refs => {
        events.push({type:'study',count:refs.length});
      };
      openKjvCriteriaQueryDestination = async (query, behavior) => {
        events.push({type:'criteria',query,behavior});
      };
      await openSelectedPdfBibleRefs(
        selection,
        {activeIfNew:true,activateExisting:true}
      );
      return {decision,criteriaMatch:criteriaMatch?.slice(0,3),events};
    } finally {
      openBlbMultiVerseRefs = originalMultiVerse;
      openBlbDestination = originalOpen;
      recordStudyRefs = originalStudy;
      openKjvCriteriaQueryDestination = originalCriteria;
    }
  });

  expect(result.decision.type).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.criteriaMatch).toEqual([11,2,6]);
  expect(result.events.filter(event => event.type === 'multiverse')).toHaveLength(0);
  const individualEvents = result.events.filter(event => event.type === 'individual');
  expect(individualEvents).toHaveLength(1);
  expect(individualEvents[0].url).toContain('/kjv/jas/1/5/');
  const criteriaEvents = result.events.filter(event => event.type === 'criteria');
  expect(criteriaEvents).toHaveLength(1);
  expect(criteriaEvents[0].query).toContain('"do therefore according to thy wisdom"');
  expect(criteriaEvents[0].query).toBe(result.decision.kjvPassageQuery);
});

test('PDF multiple-reference handoff waits for MultiVerse opening before residual Criteria Search', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const events = [];
    const originalMultiVerse = openBlbMultiVerseRefs;
    const originalStudy = recordStudyRefs;
    const originalCriteria = openKjvCriteriaQueryDestination;
    try {
      openBlbMultiVerseRefs = async refs => {
        events.push({
          type:'multiverse',
          refs:refs.map(ref => ({
            book:String(ref.book).toLowerCase(),
            chapter:Number(ref.chapter),
            from:Number(ref.from),
            to:Number(ref.to)
          }))
        });
        return {ok:true,count:refs.length};
      };
      recordStudyRefs = async () => {};
      openKjvCriteriaQueryDestination = async (query, behavior) => {
        events.push({type:'criteria',query,behavior});
      };
      await openSelectedPdfBibleRefs(
        'The article cites John 3:16 and Romans 1:17. The just shall live by faith.',
        {activeIfNew:true,activateExisting:true}
      );
      return events;
    } finally {
      openBlbMultiVerseRefs = originalMultiVerse;
      recordStudyRefs = originalStudy;
      openKjvCriteriaQueryDestination = originalCriteria;
    }
  });

  const multiVerseIndex = result.findIndex(event => event.type === 'multiverse');
  const criteriaIndex = result.findIndex(event => event.type === 'criteria');
  expect(multiVerseIndex).toBeGreaterThanOrEqual(0);
  expect(criteriaIndex).toBeGreaterThan(multiVerseIndex);
  expect(result[multiVerseIndex].refs).toEqual(expect.arrayContaining([
    expect.objectContaining({book:'john',chapter:3,from:16,to:16}),
    expect.objectContaining({book:'romans',chapter:1,from:17,to:17})
  ]));
  expect(result[criteriaIndex].query).toContain('"the just shall live by faith"');
  expect(result[criteriaIndex].behavior).toMatchObject({
    activeIfNew:false,
    activateExisting:false
  });
});



test('explicit references and residual Criteria clauses remain separate destinations', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const events = [];
    const originalMultiVerse = openBlbMultiVerseRefs;
    const originalStudy = recordStudyRefs;
    const originalCriteria = openKjvCriteriaQueryDestination;
    try {
      openBlbMultiVerseRefs = async refs => {
        events.push({
          type:'multiverse',
          refs:refs.map(ref => ({
            book:String(ref.book).toLowerCase(),
            chapter:Number(ref.chapter),
            from:Number(ref.from),
            to:Number(ref.to)
          }))
        });
        return {ok:true,count:refs.length};
      };
      recordStudyRefs = async () => {};
      openKjvCriteriaQueryDestination = async query => {
        events.push({type:'criteria',query});
      };
      await openSelectedPdfBibleRefs(
        'The article cites John 3:16 and Romans 1:17. A soft answer turneth away wrath.',
        {activeIfNew:true,activateExisting:true}
      );
      return events;
    } finally {
      openBlbMultiVerseRefs = originalMultiVerse;
      recordStudyRefs = originalStudy;
      openKjvCriteriaQueryDestination = originalCriteria;
    }
  });

  const multiverse = result.find(event => event.type === 'multiverse');
  const criteria = result.find(event => event.type === 'criteria');
  expect(multiverse).toBeDefined();
  expect(criteria).toBeDefined();
  expect(multiverse.refs).toEqual(expect.arrayContaining([
    expect.objectContaining({book:'john',chapter:3,from:16,to:16}),
    expect.objectContaining({book:'romans',chapter:1,from:17,to:17})
  ]));
  expect(multiverse.refs).toHaveLength(2);
  expect(criteria.query).toContain('"a soft answer turneth away wrath"');
});
test('Show on BLB excludes cited verse wording before single- and multi-reference clause discovery', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const originalMultiVerse = openBlbMultiVerseRefs;
    const originalOpen = openBlbDestination;
    const originalStudy = recordStudyRefs;
    const originalCriteria = openKjvCriteriaQueryDestination;
    const originalDiscover = BLBGenericClauseDiscovery.discoverGenericClauseCandidates;
    const runs = [];
    let activeRun = null;
    try {
      openBlbMultiVerseRefs = async refs => {
        activeRun.references = refs.length;
        return {ok:true,count:refs.length};
      };
      openBlbDestination = async () => {};
      recordStudyRefs = async () => {};
      openKjvCriteriaQueryDestination = async query => {
        activeRun.criteriaQuery = query;
      };
      BLBGenericClauseDiscovery.discoverGenericClauseCandidates = async (residual, ...args) => {
        activeRun.discoveryInput = residual;
        return originalDiscover(residual, ...args);
      };

      const johnQuote = 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.';
      const romansQuote = 'For therein is the righteousness of God revealed from faith to faith: as it is written, The just shall live by faith.';
      activeRun = {};
      await openSelectedPdfBibleRefs(
        'The article cites John 3:16: ' + johnQuote + ' It also cites Romans 1:17: “' + romansQuote + '” A soft answer turneth away wrath.',
        {activeIfNew:true,activateExisting:true}
      );
      runs.push(activeRun);

      activeRun = {};
      await openSelectedPdfBibleRefs(
        'The article cites John 3:16: ' + johnQuote + ' A soft answer turneth away wrath.',
        {activeIfNew:true,activateExisting:true}
      );
      runs.push(activeRun);
      return runs;
    } finally {
      openBlbMultiVerseRefs = originalMultiVerse;
      openBlbDestination = originalOpen;
      recordStudyRefs = originalStudy;
      openKjvCriteriaQueryDestination = originalCriteria;
      BLBGenericClauseDiscovery.discoverGenericClauseCandidates = originalDiscover;
    }
  });

  expect(result[0].references).toBe(2);
  expect(result[0].discoveryInput.toLowerCase()).not.toContain('for god so loved the world');
  expect(result[0].discoveryInput.toLowerCase()).not.toContain('righteousness of god revealed from faith to faith');
  expect(result[0].criteriaQuery).toContain('"a soft answer turneth away wrath"');

  expect(result[1].discoveryInput.toLowerCase()).not.toContain('for god so loved the world');
  expect(result[1].criteriaQuery).toContain('"a soft answer turneth away wrath"');
});

test('stopword-heavy exact phrases preserve every KJV match without content-word filtering', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const discovery = await globalThis.BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'The just shall live by faith.',
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
    return {
      diagnostics:discovery.diagnostics,
      candidates:discovery.candidates.map(candidate => ({
        phrase:candidate.phrase,
        criteriaQuery:candidate.criteriaQuery,
        matchingVerseIds:candidate.matchingVerses.map(verse => verse.id).sort()
      }))
    };
  });

  expect(result.diagnostics.ready).toBe(true);
  expect(result.diagnostics.multiVerseClauseCount).toBeGreaterThan(0);
  // Keep every match for the complete phrase while also retaining other
  // overlapping exact KJV phrases discovered in the same source wording.
  const completePhrase = result.candidates.find(candidate =>
    candidate.criteriaQuery === '"the just shall live by faith"'
  );
  expect(completePhrase).toBeDefined();
  expect(completePhrase.matchingVerseIds).toEqual(['45:1:17','48:3:11','58:10:38']);
});


test('long pasted selections yield to the worker event loop during indexed phrase discovery', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    let heartbeat = 0;
    const timer = setInterval(() => { heartbeat++; }, 0);
    try {
      // Keep the source genuinely long while making most bigrams unique.
      // This exercises cooperative yields without creating a pathological
      // Cartesian product of repeated source positions and KJV verse hits.
      const unrelatedWords = Array.from({length:1800}, (_, index) => 'longtoken' + index);
      const selection = unrelatedWords.join(' ') + ' the word of God is true';
      const discovery = await globalThis.BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
        selection, KJV_CORPUS_VERSES, self.KJV_CORPUS_WORD_VERSE_INDEX, []
      );
      return {ready:discovery.diagnostics.ready, heartbeat, candidateCount:discovery.candidates.length};
    } finally {
      clearInterval(timer);
    }
  });
  expect(result.ready).toBe(true);
  expect(result.heartbeat).toBeGreaterThan(0);
  expect(result.candidateCount).toBeGreaterThan(0);
});

test('generic KJV discovery remains responsive with repeated common KJV bigrams', async ({ extensionWorker }) => {
  test.setTimeout(20000);
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    let heartbeat = 0;
    const timer = setInterval(() => { heartbeat++; }, 0);
    try {
      // Repeated common bigrams create much larger corpus posting work than a
      // long selection made mostly of unique, non-KJV tokens.
      const selection = Array.from({length:1500}, (_, index) =>
        index % 2 ? 'the word of the Lord' : 'the word of God'
      ).join(', ');
      const discovery = await globalThis.BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
        selection, KJV_CORPUS_VERSES, self.KJV_CORPUS_WORD_VERSE_INDEX, []
      );
      return {
        ready:discovery.diagnostics.ready,
        heartbeat,
        candidateCount:discovery.candidates.length,
        phrases:discovery.candidates.map(candidate => candidate.phrase)
      };
    } finally {
      clearInterval(timer);
    }
  });
  expect(result.ready).toBe(true);
  expect(result.heartbeat).toBeGreaterThan(0);
  expect(result.candidateCount).toBeGreaterThan(0);
  expect(result.phrases).toContain('the word of the lord');
});

test('generic KJV discovery retains the complete phrase and adds comma and semicolon clauses', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const discovery = globalThis.BLBGenericClauseDiscovery;
    const comma = await discovery.discoverGenericClauseCandidates(
      'For God so loved the world, that he gave his only begotten Son.',
      KJV_CORPUS_VERSES, self.KJV_CORPUS_WORD_VERSE_INDEX, []
    );
    const semicolon = await discovery.discoverGenericClauseCandidates(
      'The Lord is my shepherd; I shall not want.',
      KJV_CORPUS_VERSES, self.KJV_CORPUS_WORD_VERSE_INDEX, []
    );
    return {
      comma:comma.candidates.map(item=>item.criteriaQuery),
      semicolon:semicolon.candidates.map(item=>item.criteriaQuery)
    };
  });
  expect(result.comma).toEqual(expect.arrayContaining([
    '"for god so loved the world that he gave his only begotten son"',
    '"for god so loved the world"',
    '"that he gave his only begotten son"'
  ]));
  expect(result.semicolon).toEqual(expect.arrayContaining([
    '"the lord is my shepherd i shall not want"',
    '"the lord is my shepherd"',
    '"i shall not want"'
  ]));
});


test('shorter KJV phrases are pruned only when their source occurrence is inside a longer phrase', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const corpus = [
      [1,1,1,'the sons of God'],
      [1,1,2,'the sons'],
      [1,1,3,'of God']
    ];
    const originalCaseCorpus = self.KJV_CORPUS_ORIGINAL_CASE;
    self.KJV_CORPUS_ORIGINAL_CASE = corpus;
    try {
      const embedded = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
        'the sons of God', corpus, null, []
      );
      const independent = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
        'the sons of God; the sons', corpus, null, []
      );
      const independentShort = independent.candidates.find(item =>
        item.criteriaQuery === '"the sons"'
      );
      return {
        embedded:embedded.candidates.map(item=>item.criteriaQuery),
        independent:independent.candidates.map(item=>item.criteriaQuery),
        independentShortMatches:independentShort?.matchingVerses.map(verse=>verse.id).sort() || []
      };
    } finally {
      self.KJV_CORPUS_ORIGINAL_CASE = originalCaseCorpus;
    }
  });
  expect(result.embedded).toContain('"the sons of god"');
  expect(result.embedded).not.toContain('"the sons"');
  expect(result.embedded).not.toContain('"of god"');
  expect(result.independent).toContain('"the sons of god"');
  expect(result.independent).toContain('"the sons"');
  expect(result.independent).not.toContain('"of god"');
  expect(result.independentShortMatches).toEqual(['1:1:1','1:1:2']);
});

test('generic KJV discovery does not split one source occurrence into shorter phrases', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const discovery = await globalThis.BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'The just shall live by faith.',
      KJV_CORPUS_VERSES, self.KJV_CORPUS_WORD_VERSE_INDEX, []
    );
    return discovery.candidates.map(item=>item.criteriaQuery);
  });
  expect(result).toEqual(['"the just shall live by faith"']);
});

test('generic KJV discovery recognizes and/or as separators without dropping the complete phrase', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const discovery = globalThis.BLBGenericClauseDiscovery;
    const andPhrase = await discovery.discoverGenericClauseCandidates(
      'I am the way, the truth, and the life.',
      KJV_CORPUS_VERSES, self.KJV_CORPUS_WORD_VERSE_INDEX, []
    );
    const orPhrase = await discovery.discoverGenericClauseCandidates(
      'Whether it be good, or whether it be evil.',
      KJV_CORPUS_VERSES, self.KJV_CORPUS_WORD_VERSE_INDEX, []
    );
    return {
      and:andPhrase.candidates.map(item=>item.criteriaQuery),
      or:orPhrase.candidates.map(item=>item.criteriaQuery)
    };
  });
  expect(result.and).toEqual(expect.arrayContaining([
    '"i am the way the truth and the life"',
    '"i am the way"',
    '"the truth"',
    '"the life"'
  ]));
  expect(result.or).toEqual(expect.arrayContaining([
    '"whether it be good or whether it be evil"',
    '"whether it be good"',
    '"whether it be evil"'
  ]));
});

test('generic KJV discovery preserves a complete colon-delimited verse phrase', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const discovery = await globalThis.BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'For therein is the righteousness of God revealed from faith to faith: as it is written, The just shall live by faith.',
      KJV_CORPUS_VERSES, self.KJV_CORPUS_WORD_VERSE_INDEX, []
    );
    return discovery.candidates.map(item=>item.criteriaQuery);
  });
  expect(result).toContain('"for therein is the righteousness of god revealed from faith to faith as it is written the just shall live by faith"');
});

test('generic discovery indexes only KJV bigrams present in the selected residual text', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    const discovered = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'The just shall live by faith.',
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
    return {
      diagnostics:discovered.diagnostics,
      phrases:discovered.candidates.map(item=>item.criteriaQuery)
    };
  });

  expect(result.diagnostics.sourceBigramCount).toBe(5);
  expect(result.diagnostics.indexedBigramCount).toBeGreaterThan(0);
  expect(result.diagnostics.indexedBigramCount).toBeLessThanOrEqual(result.diagnostics.sourceBigramCount);
  expect(result.diagnostics.indexedBigramPostingCount).toBeGreaterThanOrEqual(result.diagnostics.indexedBigramCount);
  expect(result.phrases).toContain('"the just shall live by faith"');
});

test('single-word residual selection skips KJV bigram index construction', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    const discovered = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
      'grace',
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      []
    );
    return discovered.diagnostics;
  });

  expect(result.sourceBigramCount).toBe(0);
  expect(result.indexedBigramCount).toBe(0);
  expect(result.indexedBigramPostingCount).toBe(0);
  expect(result.candidateCount).toBe(0);
});


test('complete 250-point selection completes production classification without worker failure', async ({ extensionWorker }) => {
  test.setTimeout(120000);
  const selection = fs.readFileSync(
    path.resolve(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  );
  expect(selection.length).toBeGreaterThan(23000);

  const result = await extensionWorker.evaluate(async source => {
    const startedAt = Date.now();
    try {
      await ensureKjvVerseCorpusLoaded();
      const decision = await classifySelectionForBlb(source);
      return {
        ok:true,
        elapsedMs:Date.now() - startedAt,
        valid:decision?.valid === true,
        type:decision?.type || '',
        referenceCount:Array.isArray(decision?.refs) ? decision.refs.length :
          Array.isArray(decision?.extractedRefs) ? decision.extractedRefs.length : 0,
        remainingWordCount:(String(decision?.remainingText || '').match(/\\S+/g) || []).length,
        criteriaQueryLength:String(decision?.kjvPassageQuery || '').length,
        criteriaTermCount:(String(decision?.kjvPassageQuery || '').match(/"[^"]+"/g) || []).length
      };
    } catch (error) {
      return {
        ok:false,
        errorName:String(error?.name || 'Error'),
        errorMessage:String(error?.message || error),
        errorStack:String(error?.stack || '')
      };
    }
  }, selection);

  expect(result, JSON.stringify(result)).toMatchObject({ok:true,valid:true});
  expect(result.referenceCount).toBeGreaterThan(0);
  expect(result.criteriaQueryLength).toBeGreaterThan(0);
});

test('250-point Substack rich-text selection completes the real Show on BLB handoff', async ({ page, extensionStorage, extensionWorker }) => {
  test.setTimeout(180000);
  const sourceUrl = 'https://substack.com/inbox/post/221616042?utm_source=unread-posts-digest-email&inbox=true&utm_medium=email&triedRedirect=true';
  const sourceOrigin = 'https://substack.com/*';
  const sourceTabMatch = 'https://substack.com/inbox/post/221616042*';
  const selection = fs.readFileSync(
    path.resolve(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  ).trim();
  expect(selection.length).toBeGreaterThan(23000);

  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'substack.com':true}
  });

  const submittedPayloads = [];
  let resolveFirstPost;
  const firstPost = new Promise(resolve => { resolveFirstPost = resolve; });
  await page.context().route('https://www.blueletterbible.org/tools/**', async route => {
    if (route.request().method() === 'POST') {
      const payload = new URLSearchParams(route.request().postData() || '').get('mvText') || '';
      submittedPayloads.push(payload);
      resolveFirstPost(payload);
    }
    await route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html><body>POST captured</body></html>'
    });
  });
  await page.route(sourceUrl, route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><body><main class="container"><article class="post" data-testid="post-content"><div class="available-content"><div id="long-selection-target"></div></div></article></main></body></html>'
  }));
  await page.goto(sourceUrl,{waitUntil:'domcontentloaded'});
  const pageErrors = [];
  page.on('console', message => {
    if (message.type() === 'error') pageErrors.push(message.text());
  });
  page.on('pageerror', error => pageErrors.push(String(error)));

  try {
  const permissionResult = await extensionWorker.evaluate(async originPattern => {
    if (!globalThis.__longSelectionOriginalContains) {
      globalThis.__longSelectionOriginalContains = chrome.permissions.contains;
    }
    const originalContains = globalThis.__longSelectionOriginalContains;
    chrome.permissions.contains = async details =>
      details?.origins?.includes(originPattern) ? true : originalContains(details);
    await injectEnabledTabsForGrantedOrigins([originPattern]);
    return true;
  },sourceOrigin);
  expect(permissionResult).toBe(true);

  await expect.poll(() => extensionWorker.evaluate(async url => {
    const [tab] = await chrome.tabs.query({url});
    if (!Number.isInteger(tab?.id)) return false;
    try {
      const [injected] = await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'ISOLATED',
        func:() => window.__blbSuiteContentScriptLoadedV2 === true
      });
      return injected?.result === true;
    } catch (_) {
      return false;
    }
  },sourceTabMatch),{timeout:15000}).toBe(true);

  await page.locator('#long-selection-target').evaluate((element,text) => {
    const lines = text.split(/\r?\n/);
    let wordIndex = 0;
    for (const line of lines) {
      const paragraph = document.createElement('p');
      paragraph.className = 'markup--p';
      for (const token of line.split(/(\s+)/)) {
        if (!token) continue;
        if (/^\s+$/.test(token)) {
          paragraph.appendChild(document.createTextNode(token));
          continue;
        }
        const tag = wordIndex % 31 === 0 ? 'a' : wordIndex % 13 === 0 ? 'em' : 'span';
        const wrapper = document.createElement(tag);
        if (tag === 'a') wrapper.href = '/@publication/archive';
        if (tag === 'span') wrapper.className = 'markup--inline';
        wrapper.textContent = token;
        paragraph.appendChild(wrapper);
        wordIndex++;
      }
      element.appendChild(paragraph);
    }
    const range = document.createRange();
    range.selectNodeContents(element);
    const nativeSelection = window.getSelection();
    nativeSelection.removeAllRanges();
    nativeSelection.addRange(range);
  },selection);

  await page.dispatchEvent('body','mouseup');
  const showButton = page.locator('#blb-suite-page-selection-button');
  await expect(showButton).toBeVisible({timeout:30000});
  const workerToken = await extensionWorker.evaluate(() => {
    globalThis.__longSelectionWorkerToken = String(Date.now()) + '-' + String(Math.random());
    return globalThis.__longSelectionWorkerToken;
  });
  await showButton.evaluate(element => element.click());

  const firstSubmittedPayload = await Promise.race([
    firstPost,
    page.waitForTimeout(120000).then(() => null)
  ]);
  // The first MultiVerse POST is the early reference-handoff milestone.
  // Residual clause extraction intentionally continues afterward, so wait for
  // its original-case corpus load before asserting the worker's final state.
  await expect.poll(
    () => extensionWorker.evaluate(() => Array.isArray(self.KJV_CORPUS_ORIGINAL_CASE)),
    {timeout:60000,intervals:[100,250,500,1000]}
  ).toBe(true);
  const workerState = await extensionWorker.evaluate(async () => {
    await chrome.storage.local.get('masterEnabled');
    return {
      alive:true,
      token:globalThis.__longSelectionWorkerToken,
      originalCaseCorpusLoaded:Array.isArray(self.KJV_CORPUS_ORIGINAL_CASE),
      caseSensitiveVerseIndexLoaded:!!self.KJV_CORPUS_CASE_VERSE_INDEX
    };
  });
  await expect.poll(() => page.evaluate(() =>
    window.getSelection?.()?.toString?.() || ''
  ),{timeout:15000}).toBe('');
  expect(firstSubmittedPayload,JSON.stringify({
    selectedTextLength:selection.length,
    postCount:submittedPayloads.length,
    buttonText:await showButton.textContent().catch(() => null)
  })).toBeTruthy();
  expect(firstSubmittedPayload.length).toBeGreaterThan(0);
  expect(workerState.alive).toBe(true);
  expect(workerState.token).toBe(workerToken);
  expect(workerState.originalCaseCorpusLoaded).toBe(true);
  expect(workerState.caseSensitiveVerseIndexLoaded).toBe(false);
  expect(submittedPayloads.length).toBeGreaterThan(0);
  expect(pageErrors.filter(message =>
    /listener indicated an asynchronous response|message channel closed|Show on BLB message failed/i.test(message)
  )).toEqual([]);

  } finally {
    await extensionWorker.evaluate(() => {
      if (globalThis.__longSelectionOriginalContains) {
        chrome.permissions.contains = globalThis.__longSelectionOriginalContains;
        delete globalThis.__longSelectionOriginalContains;
      }
    });
  }
});
