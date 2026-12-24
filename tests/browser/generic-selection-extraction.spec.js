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


// Pilot evaluation using text selections transcribed from public webpages.
// These are source-context samples, not a curated phrase inventory. The
// non-religious Babbage excerpt is a negative control for incidental matches.
test('generic clause research reports candidates from varied public webpage selections', async ({ extensionWorker }) => {
  const samples = [
    {
      source: 'Spurgeon Library — All of Grace',
      url: 'https://www.spurgeon.org/sermons/all-of-grace',
      kind: 'sermon-prose-with-scripture',
      text: '“For by grace are ye saved through faith; and that not of yourselves: it is the gift of God.” Of the things which I have spoken unto you these many years, this is the sum. Within the circle of these words my theology is contained, so far as it refers to the salvation of men. I rejoice also to remember that those of my family who were ministers of Christ before me preached this doctrine, and none other. My father, who is still able to bear his personal testimony for his Lord, knows no other doctrine, neither did his father before him. I am led to remember this by the fact that a somewhat singular circumstance, recorded in my memory, connects this text with myself and my grandfather. It is now long years ago. I was announced to preach in a certain country town in the Eastern Counties.'
    },
    {
      source: 'The Sermon Archive — How Can I Obtain Faith?',
      url: 'https://thesermonarchive.org/sermons/spurgeon/how-can-i-obtain-faith/',
      kind: 'long-sermon-paragraphs-with-citation',
      text: 'IT IS DIFFICULT to make men understand that the salvation of the gospel is not by works but entirely by grace, that it is not presented to men as the reward of their own endeavors, but is given to them freely upon their accepting it by an act of simple faith or trust in Jesus Christ. However plainly we may preach this truth, there will always be some who will misunderstand us, and as many more who will raise objections against it, as if it were their part to give an opinion, and not to do as they are bidden by the Lord. But when men are brought under the teaching of the word, to see that the pardon of their sins, and the acceptance of their souls does not lie with any merit of their own, or any doings of their own, another difficulty generally presents itself: they say, “What is this faith of which you speak?” and when we assure them that it is a simple trust or confidence in the finished work of Christ, then straightway they say, “How can we get this faith? How can we obtain this confidence?” To us, who have faith, this question is very easy to answer, for when we heard the gladsome news of a finished salvation for lost sinners, complete forgiveness for the guilty, and acceptance for the ungodly, simply upon believing in Jesus we came to Jesus, and we trusted in him, and we continue still to trust, and we have joy and peace through believing.'
    },
    {
      source: 'The Sermon Archive — How Can I Obtain Faith?',
      url: 'https://thesermonarchive.org/sermons/spurgeon/how-can-i-obtain-faith/',
      kind: 'multiple-scripture-allusions-and-prose',
      text: 'The text is forgotten which saith that the heirs of salvation are born, “not of blood, nor of the will of the flesh, but of God.” The typical covenant secured outward privileges to the children born after the flesh, but under the covenant of grace the blessing is secured to the spiritual and not to the natural seed. “He who was of the bondwoman was born after the flesh; but he of the freewoman was by promise.” That which is born of the flesh is flesh, and nothing more: the new-born nature is not transmissible from father to son like a natural temperament or a cast of countenance. I know the answer will be that “the promise is to us and to our children,” but it will be well for the objector to reply to himself by completing the quotation—even to as many as the Lord your God shall call.'
    },
    {
      source: 'Project Gutenberg — Reflections on the Decline of Science in England',
      url: 'https://www.gutenberg.org/ebooks/1216',
      kind: 'non-religious-negative-control',
      text: 'It cannot have escaped the attention of those, whose acquirements enable them to judge, and who have had opportunities of examining the state of science in other countries, that in England, particularly with respect to the more difficult and abstract sciences, we are much below other nations, not merely of equal rank, but below several even of inferior power. That a country, eminently distinguished for its mechanical and manufacturing ingenuity, should be indifferent to the progress of inquiries which form the highest departments of that knowledge on whose more elementary truths its wealth and rank depend, is a fact which is well deserving the attention of those who shall inquire into the causes that influence the progress of nations. The causes which have produced, and some of the effects which have resulted from, the present state of science in England, are so mixed, that it is difficult to distinguish accurately between them. I shall, therefore, in this volume, not attempt any minute discrimination, but rather present the result of my reflections on the concomitant circumstances which have attended the decay.'
    }
  ];

  const reports = await extensionWorker.evaluate(async samples => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    const output = [];
    for (const sample of samples) {
      const result = compareGenericClauseExtraction(sample.text);
      output.push({
        source: sample.source,
        url: sample.url,
        kind: sample.kind,
        sourceLength: sample.text.length,
        unitCount: result.units.length,
        strategyA: result.strategyA,
        strategyBCount: result.strategyB.candidateCount,
        candidates: result.candidates.map(item => ({
          phrase: item.phrase,
          provenance: item.provenance,
          contexts: item.contexts.map(context => ({
            unitIndex: context.unitIndex,
            text: context.text.slice(0, 180)
          })),
          sourceExcerpt: item.sourceExcerpt,
          reviewStatus: item.reviewStatus
        }))
      });
    }
    return output;
  }, samples);

  // Diagnostic output is intentionally data-driven. It exposes both useful
  // candidates and false positives for human review without blessing phrases.
  console.log('[GENERIC-PUBLIC-WEB-PILOT]', JSON.stringify(reports));
  expect(reports).toHaveLength(samples.length);
  for (const report of reports) {
    expect(report.sourceLength).toBeGreaterThan(100);
    expect(report.unitCount).toBeGreaterThan(0);
    expect(report.candidates.every(item => item.reviewStatus === 'PENDING')).toBe(true);
    expect(report.candidates.every(item => item.provenance.length > 0)).toBe(true);
  }
});
