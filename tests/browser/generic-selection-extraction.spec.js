const { test, expect } = require('./fixtures');
const { installGenericClauseExtractionResearch } = require('../fixtures/generic-clause-extraction-research');

// Embed the test-only installer into the serialized worker callback. The
// installer itself is never loaded by the shipped extension or evaluated via
// dynamic code execution inside the extension service worker.
const makeGenericClauseResearchEvaluator = () => new Function('selectionText', `
  const installGenericClauseExtractionResearch = ${installGenericClauseExtractionResearch.toString()};
  installGenericClauseExtractionResearch();
  return (async () => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    return compareGenericClauseExtraction(selectionText);
  })();
`);

// These fixtures intentionally use ordinary article-style prose and no
// Holy-Spirit source-point IDs or curated inventory phrases. They exercise
// the shared corpus-driven classifier as a general selected-text service.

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
    return classifySelectionForBlb(
      'The article cites John 3:16. The just shall live by faith.'
    );
  });

  expect(result.valid).toBe(true);
  expect(result.type).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.refs).toHaveLength(1);
  expect(result.refs[0]).toMatchObject({
    book: 'john',
    chapter: 3,
    from: 16,
    to: 16
  });
  // The residual scanner emits independently searchable contiguous KJV
  // fragments as OR terms; the complete selected clause remains in residual
  // text, and both exact fragments must survive in the Criteria query.
  expect(result.remainingText).toContain('The just shall live by faith');
  expect(result.kjvPassageQuery).toContain('live by faith');
  expect(result.kjvPassageQuery).toContain('the just shall');
  expect(result.remainingText).not.toMatch(/John\s+3\s*:\s*16/i);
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



test('generic clause research compares whole-selection and context-unit extraction', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'An unrelated article discusses a difficult question. The just shall live by faith.\\n\\nReaders may also consider “that he gave his only begotten Son.”');

  expect(result.units.length).toBeGreaterThan(1);
  expect(result.candidates.length).toBeGreaterThan(0);
  expect(result.candidates.every(item => item.reviewStatus === 'PENDING')).toBe(true);
  expect(result.candidates.every(item => item.provenance.length > 0)).toBe(true);
  expect(result.reviewQueue).toHaveLength(result.candidates.length);
  expect(result.candidates.some(item => item.phrase.includes('live by faith'))).toBe(true);
  expect(result.candidates.some(item => item.phrase.includes('only begotten son'))).toBe(true);
});

test('generic clause research preserves conjunctions and source context', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'The article explains that grace and peace are central themes. The just shall live by faith.');

  expect(result.source).toContain('grace and peace');
  expect(result.units.some(unit => unit.includes('grace and peace'))).toBe(true);
  expect(result.candidates.every(item => item.sourceExcerpt.length > 0)).toBe(true);
  expect(result.candidates.some(item => item.provenance.includes('whole-enhanced'))).toBe(true);
});

test('generic clause research returns an empty review queue for unrelated prose', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeGenericClauseResearchEvaluator(),
    'This article compares publishing methods, archival systems, and modern research workflows.');

  expect(result.candidates).toEqual([]);
  expect(result.reviewQueue).toEqual([]);
});


// Source-based pilot for Joel Hayes's 250-point article.
// The article's original Substack URL is retained as provenance. Its complete
// numbered text is read at test time from the author's accessible Substack
// republication; no article text or fixed phrase inventory is committed.
test('generic clause research compares the complete 250-point article with point-level contexts', async ({
  page, extensionWorker
}) => {
  const originalSubstackUrl =
    'https://joelhayes.substack.com/p/250-things-the-holy-spirit-does-for';
  const accessibleRepublicationUrl =
    'https://www.supplyofgrace.com/p/250-things-the-holy-spirit-does-for-us';

  await page.goto(accessibleRepublicationUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const points = await page.evaluate(() => {
    const lines = document.body.innerText.split(/\r?\n/);
    const parsed = [];
    for (const line of lines) {
      const match = line.match(/^\s*(\d{1,3})\.\s+(.*)$/);
      if (match) {
        parsed.push({ number: Number(match[1]), text: match[2].trim() });
      } else if (parsed.length && line.trim()) {
        parsed[parsed.length - 1].text += ' ' + line.trim();
      }
    }
    return parsed.filter(point => point.number >= 1 && point.number <= 250);
  });

  expect(points).toHaveLength(250);
  expect(points.map(point => point.number)).toEqual(
    Array.from({ length: 250 }, (_, index) => index + 1)
  );
  expect(points[249].text.length).toBeGreaterThan(200);

  const report = await extensionWorker.evaluate(async ({ points, originalSubstackUrl, accessibleRepublicationUrl }) => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();

    const fullSelection = points
      .map(point => point.number + '. ' + point.text)
      .join('\n\n');
    const wholeArticle = compareGenericClauseExtraction(fullSelection);

    const pointResults = [];
    for (const point of points) {
      const result = compareGenericClauseExtraction(point.number + '. ' + point.text);
      pointResults.push({
        pointNumber: point.number,
        sourceCharacters: point.text.length,
        unitCount: result.units.length,
        contextCandidateCount: result.candidates.filter(item =>
          item.provenance.some(source => source.startsWith('context-'))
        ).length,
        provenance: [...new Set(result.candidates.flatMap(item =>
          item.provenance.filter(source => source.startsWith('context-'))
        ))],
        pendingContextCount: result.candidates.filter(item =>
          item.reviewStatus === 'PENDING' &&
          item.provenance.some(source => source.startsWith('context-'))
        ).length
      });
    }

    return {
      source: {
        originalSubstackUrl,
        accessibleRepublicationUrl,
        pointCount: points.length,
        totalCharacters: fullSelection.length
      },
      wholeSelection: {
        unitCount: wholeArticle.units.length,
        legacyTermCount: wholeArticle.strategyA.legacyTerms.length,
        enhancedTermCount: wholeArticle.strategyA.enhancedTerms.length,
        candidateCount: wholeArticle.candidates.length,
        pendingCount: wholeArticle.reviewQueue.filter(item => item.status === 'PENDING').length
      },
      pointLevel: {
        pointCount: pointResults.length,
        pointsWithCandidates: pointResults.filter(item => item.candidateCount > 0).length,
        totalContextCandidates: pointResults.reduce((sum, item) => sum + item.contextCandidateCount, 0),
        totalPendingContextCandidates: pointResults.reduce((sum, item) => sum + item.pendingContextCount, 0),
        results: pointResults
      }
    };
  }, { points, originalSubstackUrl, accessibleRepublicationUrl });

  // Log only counts, point numbers, and provenance. Do not copy the article's
  // copyrighted prose or candidate excerpts into CI logs or repository files.
  console.log('[JOEL-HAYES-250-POINT-PILOT]', JSON.stringify(report));
  expect(report.source.pointCount).toBe(250);
  expect(report.pointLevel.pointCount).toBe(250);
  expect(report.pointLevel.totalPendingContextCandidates).toBe(report.pointLevel.totalContextCandidates);
  expect(report.wholeSelection.pendingCount).toBe(report.wholeSelection.candidateCount);
  expect(report.pointLevel.results.every(item => item.pointNumber >= 1 && item.pointNumber <= 250)).toBe(true);
});
