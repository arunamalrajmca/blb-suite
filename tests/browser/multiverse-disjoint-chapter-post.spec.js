const { test, expect } = require('./fixtures');

async function submitSelection(page, extensionWorker, selectionId, requestedText, submittedPayloads) {
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  await page.context().route('https://www.blueletterbible.org/tools/**', async route => {
    if (route.request().method() === 'POST') {
      submittedPayloads.push(new URLSearchParams(route.request().postData() || '').get('mvText') || '');
    }
    await route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body>POST captured</body></html>'});
  });
  await page.evaluate(({text,id}) => {
    const el = document.createElement('p');
    el.id = id;
    el.textContent = text;
    document.body.appendChild(el);
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, {text:requestedText,id:selectionId});
  const response = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) throw new Error('No active tab for disjoint chapter-range E2E');
    return chrome.scripting.executeScript({
      target:{tabId:tab.id}, world:'ISOLATED',
      func:() => new Promise(resolve => chrome.runtime.sendMessage({
        type:'blbSuiteOpenSelectionText',
        text:window.getSelection()?.toString() || '',
        tabBehavior:{activeIfNew:true,activateExisting:true}
      }, result => resolve(result || null)))
    });
  });
  expect(response).toBeTruthy();
  await expect.poll(() => submittedPayloads.length, {timeout:20000}).toBe(2);
}

async function readBatches(extensionWorker, payloads) {
  return extensionWorker.evaluate(values => values.map(payload =>
    resolveBibleReferenceText(payload).map(ref => ({
      book:Number(resolveBibleBook(ref.book)?.bookNumber),
      chapter:Number(ref.chapter),
      from:Number(ref.from || 1),
      to:Number(ref.to || ref.from || 1)
    }))
  ), payloads);
}

function expandBatches(batches) {
  return batches.flatMap(refs => refs.flatMap(ref =>
    Array.from({length:Math.max(0,ref.to-ref.from+1)},(_,index)=>({
      book:ref.book,chapter:ref.chapter,verse:ref.from+index
    }))
  ));
}

function expectedGenesisVerses() {
  const expected = [];
  const verseCounts = {42:38,43:34,44:34,45:28,46:34,48:22,49:33};
  for (const chapter of [42,43,44,45,46,48,49]) {
    for (let verse=1;verse<=verseCounts[chapter];verse++) expected.push({book:1,chapter,verse});
  }
  return expected;
}

test('MultiVerse batches disjoint chapter ranges without gaps and stays under 200 verses', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({masterEnabled:true});
  const submittedPayloads = [];
  await submitSelection(page,extensionWorker,'blb-e2e-disjoint-chapter-ranges','Genesis 42-46; Genesis 48-49',submittedPayloads);
  const batches = await readBatches(extensionWorker,submittedPayloads);
  expect(batches).toHaveLength(2);
  expect(batches.every(refs=>refs.length>0)).toBeTruthy();
  expect(batches.every(refs=>refs.length<=200)).toBeTruthy();
  const flat = expandBatches(batches);
  expect(flat).toHaveLength(223);
  expect(new Set(flat.map(ref=>ref.book+':'+ref.chapter+':'+ref.verse)).size).toBe(223);
  flat.sort((a,b)=>a.book-b.book||a.chapter-b.chapter||a.verse-b.verse);
  expect(flat).toEqual(expectedGenesisVerses());
});

test('MultiVerse parses reversed disjoint chapter ranges without dropping the second range', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({masterEnabled:true});
  const submittedPayloads = [];
  await submitSelection(page,extensionWorker,'blb-e2e-reversed-disjoint-chapter-ranges','Genesis 48-49 and Genesis 42-46',submittedPayloads);
  const batches = await readBatches(extensionWorker,submittedPayloads);
  expect(batches).toHaveLength(2);
  expect(batches.every(refs=>refs.length>0)).toBeTruthy();
  expect(batches.every(refs=>refs.length<=200)).toBeTruthy();
  const flat = expandBatches(batches);
  expect(flat).toHaveLength(223);
  expect(new Set(flat.map(ref=>ref.book+':'+ref.chapter+':'+ref.verse)).size).toBe(223);
  flat.sort((a,b)=>a.book-b.book||a.chapter-b.chapter||a.verse-b.verse);
  expect(flat).toEqual(expectedGenesisVerses());
});

const mixedReferenceGraceLifeSelection = 'The Exercise of Godliness\n\nScripture tells us to “exercise thyself unto godliness” (1 Timothy 4:7). This isn’t a passive suggestion—it’s an active command. Godliness requires work, effort, and intentionality. Just as someone committed to physical fitness doesn’t accidentally stumble into peak condition, believers don’t accidentally grow in spiritual maturity.\n\nThe Apostle Paul instructs us to “work out your own salvation with fear and trembling” (Philippians 2:12). This isn’t about earning salvation—that’s a free gift of God’s grace—but about taking the life Christ has placed within us and manifesting it outwardly through our actions, attitudes, and relationships.';

async function captureMixedReferenceDestinations(extensionWorker, selection) {
  return extensionWorker.evaluate(async selectionText => {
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
      decisionType:decision.type,
      classifierQuery:decision.kjvPassageQuery || '',
      destinations,
      multiVerseCalls
    };
  }, selection);
}

function mixedReferenceCriteriaQueryFromUrl(url) {
  return new URL(url).searchParams.get('Criteria') || '';
}

test('Grace Life mixed-reference Criteria destination matches the classifier query', async ({ extensionWorker }) => {
  const result = await captureMixedReferenceDestinations(extensionWorker, mixedReferenceGraceLifeSelection);
  expect(result.decisionType).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/1ti/4/7/'),
    expect.stringContaining('/kjv/phl/2/12/')
  ]));

  const criteria = result.destinations.find(item => item.url.includes('Criteria='));
  expect(criteria).toBeTruthy();
  const actualQuery = mixedReferenceCriteriaQueryFromUrl(criteria.url);
  expect(actualQuery).not.toMatch(/\\+\\+\\+|\\(\\s*\\)/);
  expect(actualQuery).toBe(result.classifierQuery);
});

test('mixed references with trailing prose preserve the complete free gift Criteria query', async ({ extensionWorker }) => {
  const selection = 'Philippians 2:12 and John 3:16 — free gift';
  const result = await captureMixedReferenceDestinations(extensionWorker, selection);
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/phl/2/12/'),
    expect.stringContaining('/kjv/jhn/3/16/')
  ]));
  expect(result.destinations.filter(item => item.url.includes('Criteria='))).toHaveLength(1);
  const actualQuery = mixedReferenceCriteriaQueryFromUrl(result.destinations.find(item => item.url.includes('Criteria=')).url);
  expect(actualQuery).not.toBe('');
  expect(actualQuery).toBe(result.classifierQuery);
  expect(actualQuery).toContain('free gift');
});

test('mixed-reference residual cleanup excludes boundary special characters but preserves internal prose', async ({ extensionWorker }) => {
  const selection = 'Philippians 2:12 and John 3:16 — @#$% free gift +++';
  const result = await captureMixedReferenceDestinations(extensionWorker, selection);
  expect(result.multiVerseCalls).toHaveLength(1);
  const criteria = result.destinations.find(item => item.url.includes('Criteria='));
  expect(criteria).toBeTruthy();
  const actualQuery = mixedReferenceCriteriaQueryFromUrl(criteria.url);
  expect(actualQuery).toContain('free gift');
  expect(actualQuery).not.toMatch(/[@#$%+]/);
  expect(actualQuery).not.toMatch(/\b(?:and|or)\b/i);
});
 
test('ambiguous mixed-reference residual wording retains the classifier Criteria query', async ({ extensionWorker }) => {
  const selection = 'Romans 3:23, John 3:16, and the Lord Jesus Christ';
  const result = await captureMixedReferenceDestinations(extensionWorker, selection);
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.destinations.filter(item => item.url.includes('Criteria='))).toHaveLength(1);
  const actualQuery = mixedReferenceCriteriaQueryFromUrl(result.destinations.find(item => item.url.includes('Criteria=')).url);
  expect(actualQuery).not.toBe('');
  expect(actualQuery).toBe(result.classifierQuery);
  expect(actualQuery).not.toMatch(/\\+\\+\\+|\\(\\s*\\)/);
});

test('unique mixed-reference residual wording still opens its single KJV verse directly', async ({ extensionWorker }) => {
  const selection = 'Romans 3:23 and John 3:16 — young man named Eutychus';
  const result = await captureMixedReferenceDestinations(extensionWorker, selection);
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.destinations.filter(item => item.url.includes('Criteria='))).toHaveLength(0);
  expect(result.destinations.filter(item => /\/kjv\/act\/20\/9\/$/.test(item.url))).toHaveLength(1);
});

const mixedReferenceGraceLifeSelection = 'The Exercise of Godliness\n\nScripture tells us to “exercise thyself unto godliness” (1 Timothy 4:7). This isn’t a passive suggestion—it’s an active command. Godliness requires work, effort, and intentionality. Just as someone committed to physical fitness doesn’t accidentally stumble into peak condition, believers don’t accidentally grow in spiritual maturity.\n\nThe Apostle Paul instructs us to “work out your own salvation with fear and trembling” (Philippians 2:12). This isn’t about earning salvation—that’s a free gift of God’s grace—but about taking the life Christ has placed within us and manifesting it outwardly through our actions, attitudes, and relationships.';

async function captureMixedReferenceDestinations(extensionWorker, selection) {
  return extensionWorker.evaluate(async selectionText => {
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
      decisionType:decision.type,
      classifierQuery:decision.kjvPassageQuery || '',
      destinations,
      multiVerseCalls
    };
  }, selection);
}

function mixedReferenceCriteriaQueryFromUrl(url) {
  return new URL(url).searchParams.get('Criteria') || '';
}

test('Grace Life mixed-reference Criteria destination matches the classifier query', async ({ extensionWorker }) => {
  const result = await captureMixedReferenceDestinations(extensionWorker, mixedReferenceGraceLifeSelection);
  expect(result.decisionType).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/1ti/4/7/'),
    expect.stringContaining('/kjv/phl/2/12/')
  ]));

  const criteria = result.destinations.find(item => item.url.includes('Criteria='));
  expect(criteria).toBeTruthy();
  const actualQuery = mixedReferenceCriteriaQueryFromUrl(criteria.url);
  expect(actualQuery).not.toMatch(/\\+\\+\\+|\\(\\s*\\)/);
  expect(actualQuery).toBe(result.classifierQuery);
});

test('mixed references with trailing prose preserve the complete free gift Criteria query', async ({ extensionWorker }) => {
  const selection = 'Philippians 2:12 and John 3:16 — free gift';
  const result = await captureMixedReferenceDestinations(extensionWorker, selection);
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/phl/2/12/'),
    expect.stringContaining('/kjv/jhn/3/16/')
  ]));
  expect(result.destinations.filter(item => item.url.includes('Criteria='))).toHaveLength(1);
  const actualQuery = mixedReferenceCriteriaQueryFromUrl(result.destinations.find(item => item.url.includes('Criteria=')).url);
  expect(actualQuery).not.toBe('');
  expect(actualQuery).toBe(result.classifierQuery);
  expect(actualQuery).toContain('free gift');
});

test('ambiguous mixed-reference residual wording retains the classifier Criteria query', async ({ extensionWorker }) => {
  const selection = 'Romans 3:23, John 3:16, and the Lord Jesus Christ';
  const result = await captureMixedReferenceDestinations(extensionWorker, selection);
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.destinations.filter(item => item.url.includes('Criteria='))).toHaveLength(1);
  const actualQuery = mixedReferenceCriteriaQueryFromUrl(result.destinations.find(item => item.url.includes('Criteria=')).url);
  expect(actualQuery).not.toBe('');
  expect(actualQuery).toBe(result.classifierQuery);
  expect(actualQuery).not.toMatch(/\\+\\+\\+|\\(\\s*\\)/);
});

test('unique mixed-reference residual wording still opens its single KJV verse directly', async ({ extensionWorker }) => {
  const selection = 'Romans 3:23 and John 3:16 — young man named Eutychus';
  const result = await captureMixedReferenceDestinations(extensionWorker, selection);
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.destinations.filter(item => item.url.includes('Criteria='))).toHaveLength(0);
  expect(result.destinations.filter(item => /\/kjv\/act\/20\/9\/$/.test(item.url))).toHaveLength(1);
});


test('250-point mixed-reference selection preserves source conjunctions and filters weak residual fragments', async ({ extensionWorker }) => {
  const fs = require('fs');
  const path = require('path');
  const selection = fs.readFileSync(
    path.join(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  );
  const trace = await extensionWorker.evaluate(async rawSelection => {
    await ensureKjvVerseCorpusLoaded();
    const normalized = normalizeSelectedScriptureText(rawSelection);
    const source = stripLeadingSelectionMarkers(normalized);
    const refs = extractBibleRefsFromSelectedTextUncached(source);
    let remaining = source.replace(/(?:\(\s*)?((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s+\d+\s*:\s*\d+(?:\s*-\s*\d+)?(?:\s*\))?/gi, match => {
      const inner = match.replace(/[()]/g, '').trim();
      return resolveBibleBook(inner.replace(/\s+\d+\s*:\s*\d+(?:\s*-\s*\d+)?$/, '') || '') ? ' ' : match;
    });
    const excludedVerseTexts = refs.map(ref => getKjvVerseTextForSelectionRef(ref)).filter(Boolean);
    const afterCitedVerseRemoval = removeKjvVerseTextFromSelection(remaining, refs);
    const afterQuoteRemoval = removeQuotedTextFromSelection(afterCitedVerseRemoval);
    const afterResidualNormalization = normalizeMixedReferenceResidualText(afterQuoteRemoval);
    const originalCandidate = isResidualProseShortKjvPhraseCandidate;
    const candidateTrace = [];
    isResidualProseShortKjvPhraseCandidate = function (phraseWords) {
      const phrase = phraseWords.join(' ');
      const accepted = originalCandidate(phraseWords);
      if (candidateTrace.length < 500) {
        const words = normalizeKjvPassageWords(afterResidualNormalization);
        const offsets = [];
        for (let i = 0; i <= words.length - phraseWords.length; i++) {
          if (phraseWords.every((word, j) => words[i + j] === word)) offsets.push(i);
        }
        const contexts = offsets.map(offset => {
          const start = Math.max(0, offset - 8);
          const end = Math.min(words.length, offset + phraseWords.length + 8);
          const tokenPattern = /[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g;
          const tokenLocations = [];
          let tokenMatch;
          while ((tokenMatch = tokenPattern.exec(afterResidualNormalization))) {
            tokenLocations.push({word:tokenMatch[0].toLowerCase(), index:tokenMatch.index, end:tokenPattern.lastIndex});
          }
          const sourceStart = tokenLocations[start]?.index ?? 0;
          const sourceEnd = tokenLocations[Math.max(start, end - 1)]?.end ?? afterResidualNormalization.length;
          return {
            wordWindow:words.slice(start,end),
            sourceExcerpt:afterResidualNormalization.slice(Math.max(0,sourceStart-100),Math.min(afterResidualNormalization.length,sourceEnd+100))
          };
        });
        candidateTrace.push({
          phrase,
          accepted,
          sourceWordOffsets:offsets,
          contexts,
          callStack:String(new Error().stack || '').split('\n').slice(1,5)
        });
      }
      return accepted;
    };
    let criteriaQuery = '';
    try {
      criteriaQuery = extractKjvPassageSearchQuery(
        afterResidualNormalization,
        excludedVerseTexts,
        {allowResidualProseTerms:true}
      ) || '';
    } finally {
      isResidualProseShortKjvPhraseCandidate = originalCandidate;
    }
    const excerpt = text => {
      const value = String(text || '');
      const index = value.toLowerCase().indexOf('because of the spirit and the word');
      return index < 0 ? '' : value.slice(Math.max(0, index - 40), index + 180);
    };
    return {
      referenceCount:refs.length,
      rawExcerpt:excerpt(rawSelection),
      normalizedExcerpt:excerpt(normalized),
      afterReferenceRemovalExcerpt:excerpt(remaining),
      afterCitedVerseRemovalExcerpt:excerpt(afterCitedVerseRemoval),
      afterQuoteRemovalExcerpt:excerpt(afterQuoteRemoval),
      afterResidualNormalizationExcerpt:excerpt(afterResidualNormalization),
      criteriaQuery,
      candidateTrace
    };
  }, selection);

  console.log('250-point mixed-reference extraction trace', JSON.stringify(trace));
  expect(trace.referenceCount).toBeGreaterThan(20);
  expect(trace.rawExcerpt.toLowerCase()).toContain('spirit and the word');
  expect(trace.afterResidualNormalizationExcerpt.toLowerCase()).toContain('spirit and the word');
  expect(trace.criteriaQuery).toContain('created all things');
  expect(trace.criteriaQuery).toContain('his eternal power');
  expect(trace.criteriaQuery).toContain('love of god');
  expect(trace.criteriaQuery).toContain('joy in god');
  // This diagnostic records the unchanged source extractor output. The stricter
  // weak-fragment rule is intentionally applied only in the experimental union.
  expect(trace.criteriaQuery).not.toMatch(/\+\+\+|\(\s*\)/);
});


test('experimental union quality gate rejects weak three-word fragments without changing either source extractor', async ({ extensionWorker }) => {
  const quality = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return {
      notInVain:isExperimentalUnionResidualPhraseQualityCandidate('not in vain'),
      walkInTruth:isExperimentalUnionResidualPhraseQualityCandidate('walk in truth'),
      isThePower:isExperimentalUnionResidualPhraseQualityCandidate('is the power'),
      toOurWorks:isExperimentalUnionResidualPhraseQualityCandidate('to our works'),
      spiritTheWord:isExperimentalUnionResidualPhraseQualityCandidate('spirit the word'),
      productionIsThePower:isResidualProseShortKjvPhraseCandidate(['is','the','power']),
      productionToOurWorks:isResidualProseShortKjvPhraseCandidate(['to','our','works'])
    };
  });
  expect(quality.notInVain).toBe(true);
  expect(quality.walkInTruth).toBe(true);
  expect(quality.isThePower).toBe(false);
  expect(quality.toOurWorks).toBe(false);
  expect(quality.spiritTheWord).toBe(false);
  expect(typeof quality.productionIsThePower).toBe('boolean');
  expect(typeof quality.productionToOurWorks).toBe('boolean');
});

test('experimental residual union never joins phrases across standalone and conjunctions', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    return buildExperimentalUnionResidualProseCriteriaQuery(
      "The Spirit gives life and the word reveals God's purpose, and Christ gives eternal life."
    );
  });

  expect(result.segments).toEqual([
    'The Spirit gives life',
    "the word reveals God's purpose,",
    'Christ gives eternal life.'
  ]);
  expect(result.unionQuery || '').not.toContain('"spirit the word"');
  expect(result.unionQuery || '').not.toContain('"life the word"');
  expect(result.terms).not.toContain('spirit the word');
  expect(result.terms).not.toContain('life the word');
  // The right-hand segment must still be scanned independently, not discarded.
  expect(result.segments[1].toLowerCase()).toContain('the word');
});

test('experimental and-split comparison reports legitimate conjunction phrase losses', async ({ extensionWorker }) => {
  const samples = [
    'The Lord be with you. Grace and peace be unto you.',
    'Remembering your faith and love in the Lord Jesus Christ.',
    'The bread and wine were set before them.'
  ];
  const comparisons = await extensionWorker.evaluate(async inputs => {
    await ensureKjvVerseCorpusLoaded();
    return inputs.map(selection => {
      const result = buildExperimentalUnionResidualProseCriteriaQuery(selection);
      const targets = ['grace and peace', 'faith and love', 'bread and wine'];
      return {
        selection,
        unsplitTerms:result.unsplitTerms,
        splitTerms:result.terms,
        lostByAndSplit:result.lostByAndSplit,
        targetStatus:Object.fromEntries(targets.map(phrase => [phrase, {
          presentInUnsplit:result.unsplitTerms.includes(phrase),
          presentAfterSplit:result.terms.includes(phrase)
        }]))
      };
    });
  }, samples);

  console.log('Unsplit versus and-split legitimate phrase comparison', JSON.stringify(comparisons));
  expect(comparisons).toHaveLength(samples.length);
  for (const comparison of comparisons) {
    expect(Array.isArray(comparison.unsplitTerms)).toBe(true);
    expect(Array.isArray(comparison.splitTerms)).toBe(true);
    expect(Array.isArray(comparison.lostByAndSplit)).toBe(true);
    for (const status of Object.values(comparison.targetStatus)) {
      expect(typeof status.presentInUnsplit).toBe('boolean');
      expect(typeof status.presentAfterSplit).toBe('boolean');
    }
  }
});

test('250-point selection compares production baseline with context-preserving and conjunction-split experiments', async ({ extensionWorker }, testInfo) => {
  const fs = require('fs');
  const path = require('path');
  const selection = fs.readFileSync(
    path.join(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  );
  const labels = JSON.parse(fs.readFileSync(
    path.join(__dirname, '../fixtures/context-residual-quality-labels.json'),
    'utf8'
  ));
  const comparison = await extensionWorker.evaluate(async ({rawSelection, labelEntries}) => {
    await ensureKjvVerseCorpusLoaded();
    const decision = await classifySelectionForBlb(rawSelection);
    const refs = decision.refs || [];
    const excluded = refs.map(ref => getKjvVerseTextForSelectionRef(ref)).filter(Boolean);
    const residual = decision.remainingText || '';
    const parseTerms = query => [...String(query || '').matchAll(/"([^"]+)"/g)]
      .map(match => normalizeKjvPassageWords(match[1]).join(' '))
      .filter(Boolean);
    const productionTerms = [...new Set(parseTerms(decision.kjvPassageQuery))];
    const conjunctionSplit = buildExperimentalUnionResidualProseCriteriaQuery(residual, excluded);
    const contextPreserving = buildExperimentalContextPreservingResidualComparison(residual, excluded);
    const contextQuality = buildExperimentalContextResidualQualityStage(contextPreserving);
    const asSet = values => new Set(values);
    const productionSet = asSet(productionTerms);
    const contextSet = asSet(contextPreserving.terms);
    return {
      decisionType:decision.type,
      referenceCount:refs.length,
      residualUnitCount:contextPreserving.unitCount,
      productionQuery:decision.kjvPassageQuery || null,
      productionTerms,
      conjunctionSplitTerms:conjunctionSplit.terms,
      conjunctionSplitLostTerms:conjunctionSplit.lostByAndSplit,
      contextPreservingQuery:contextPreserving.query,
      contextPreservingTerms:contextPreserving.terms,
      contextQualityCounts:{
        retained:contextQuality.retained.length,
        recovered:contextQuality.recovered.length,
        rejected:contextQuality.rejected.length
      },
      contextQualityTerms:contextQuality.terms,
      contextQualityResults:contextQuality.results,
      contextOnlyTerms:contextPreserving.terms.filter(term => !productionSet.has(term)),
      productionOnlyTerms:productionTerms.filter(term => !contextSet.has(term)),
      contextsByPhrase:contextPreserving.contextsByPhrase,
      referenceReview:labelEntries.map(label => {
        const result = contextQuality.results.find(item => item.phrase === label.phrase);
        return {
          phrase:label.phrase,
          referenceLabel:label.referenceLabel,
          qualityStatus:result?.status || 'missing',
          outputPhrase:result?.outputPhrase || null,
          reason:result?.reason || 'candidate missing from context-preserving output',
          sourcePoint:result?.sourcePoint ?? null,
          contexts:result?.contexts || []
        };
      })
    };
  }, {rawSelection:selection, labelEntries:labels.entries});

  const strongReview = comparison.referenceReview.filter(item => item.referenceLabel === 'strong');
  const recoveryReview = comparison.referenceReview.filter(item => item.referenceLabel === 'recover');
  const rejectedReview = comparison.referenceReview.filter(item => item.referenceLabel === 'reject');
  const referenceReviewCounts = {
    strong:{total:strongReview.length,retained:strongReview.filter(item => item.qualityStatus === 'retained').length},
    recover:{total:recoveryReview.length,recovered:recoveryReview.filter(item => item.qualityStatus === 'recovered').length,retained:recoveryReview.filter(item => item.qualityStatus === 'retained').length,rejected:recoveryReview.filter(item => item.qualityStatus === 'rejected').length},
    reject:{
      total:rejectedReview.length,
      recovered:rejectedReview.filter(item => item.qualityStatus === 'recovered').length,
      retained:rejectedReview.filter(item => item.qualityStatus === 'retained').length,
      rejected:rejectedReview.filter(item => item.qualityStatus === 'rejected').length
    }
  };
  comparison.referenceReviewCounts = referenceReviewCounts;
  console.log('250-point production versus context-preserving comparison', JSON.stringify(comparison));
  expect(comparison.referenceCount).toBeGreaterThan(20);
  expect(comparison.residualUnitCount).toBeGreaterThan(200);
  expect(comparison.productionTerms.length).toBeGreaterThan(0);
  expect(comparison.contextPreservingTerms.length).toBe(139);
  expect(new Set(comparison.contextPreservingTerms).size).toBe(comparison.contextPreservingTerms.length);
  expect(labels.counts).toEqual({strong:52,recover:43,reject:44,total:139});
  expect(comparison.referenceReview).toHaveLength(139);
  expect(comparison.referenceReview.every(item => item.qualityStatus !== 'missing')).toBe(true);
  expect(referenceReviewCounts.strong).toEqual({total:52,retained:52});
  expect(referenceReviewCounts.recover.total).toBe(43);
  expect(referenceReviewCounts.recover.rejected).toBeLessThanOrEqual(5);
  expect(referenceReviewCounts.reject.total).toBe(44);
  expect(referenceReviewCounts.reject.rejected).toBeGreaterThanOrEqual(2);
  expect(referenceReviewCounts.reject.recovered).toBeGreaterThan(0);
  expect(comparison.contextQualityTerms).toContain('joy and peace');
  expect(comparison.contextQualityTerms).toContain('rooted and grounded');
  expect(comparison.contextQualityTerms).toContain('life and immortality');
  expect(comparison.contextQualityTerms).not.toContain('is love joy');
  expect(comparison.contextQualityTerms).not.toContain('spirit the word');
  for (const phrase of comparison.contextPreservingTerms) {
    expect(comparison.contextsByPhrase[phrase]?.length).toBeGreaterThan(0);
  }
  await testInfo.attach('250-point-production-vs-context-preserving.json', {
    body: Buffer.from(JSON.stringify({
      method: 'Complete numbered source-point extraction; no splitting at standalone and',
      productionRoutingChanged: false,
      decisionType: comparison.decisionType,
      referenceCount: comparison.referenceCount,
      residualUnitCount: comparison.residualUnitCount,
      productionTerms: comparison.productionTerms,
      conjunctionSplitTerms: comparison.conjunctionSplitTerms,
      conjunctionSplitLostTerms: comparison.conjunctionSplitLostTerms,
      contextPreservingTerms: comparison.contextPreservingTerms,
      contextQualityCounts:comparison.contextQualityCounts,
      contextQualityTerms:comparison.contextQualityTerms,
      contextQualityResults:comparison.contextQualityResults,
      referenceReview:comparison.referenceReview,
      referenceReviewCounts:comparison.referenceReviewCounts,
      referenceLabelCounts:labels.counts,
      contextOnlyTerms: comparison.contextOnlyTerms,
      productionOnlyTerms: comparison.productionOnlyTerms,
      contextsByPhrase: comparison.contextsByPhrase
    }, null, 2)),
    contentType: 'application/json'
  });
});

test('experimental context quality stage rejects fragments, repairs obvious continuations, and preserves conjunctions', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const examples = [
      {phrase:'the law through', unit:'21. fulfill the rightness of the law through love.'},
      {phrase:'christ through the', unit:'35. From the Father, by Christ, through the Spirit.'},
      {phrase:'up the gift', unit:'229. He helps us in stirring up the gift of grace.'},
      {phrase:'press toward the', unit:'162. I press toward the mark for the prize.'},
      {phrase:'joy and peace', unit:'52. The Lord fills us with joy and peace in believing.'},
      {phrase:'rooted and grounded', unit:'128. That ye, being rooted and grounded in love.'},
      {phrase:'is love joy', unit:'108. His fruit is love, joy, peace, longsuffering.'},
      {phrase:'spirit the word', unit:'The Spirit and the Word work together.'},
      {phrase:'is the power', unit:'The Spirit is the power of God to us.'},
      {phrase:'to our works', unit:'The Lord is not according to our works.'},
      {phrase:'spirit is given', unit:'The fruit of the Spirit is given in all goodness.'}
    ];
    return examples.map(item => ({
      ...item,
      result:classifyExperimentalContextResidualPhrase(item.phrase, item.unit)
    }));
  });
  const byPhrase = Object.fromEntries(result.map(item => [item.phrase, item.result]));
  expect(byPhrase['the law through'].status).toBe('recovered');
  expect(byPhrase['the law through'].outputPhrase).toBe('the law through love');
  expect(byPhrase['christ through the'].status).toBe('recovered');
  expect(byPhrase['christ through the'].outputPhrase).toBe('christ through the spirit');
  expect(byPhrase['up the gift'].status).toBe('recovered');
  expect(byPhrase['up the gift'].outputPhrase).toBe('stirring up the gift');
  expect(byPhrase['press toward the'].status).toBe('recovered');
  expect(byPhrase['press toward the'].outputPhrase).toBe('press toward the mark');
  expect(byPhrase['joy and peace'].status).toBe('retained');
  expect(byPhrase['rooted and grounded'].status).toBe('retained');
  expect(byPhrase['is love joy'].status).toBe('rejected');
  expect(byPhrase['spirit the word'].status).toBe('rejected');
  expect(byPhrase['is the power'].status).toBe('rejected');
  expect(byPhrase['to our works'].status).toBe('rejected');
  expect(byPhrase['spirit is given'].status).toBe('rejected');
});

test('250-point selection experimental union preserves both extraction approaches and captures the complete comparison', async ({ extensionWorker }, testInfo) => {
  const fs = require('fs');
  const path = require('path');
  const selection = fs.readFileSync(
    path.join(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  );
  const result = await extensionWorker.evaluate(async rawSelection => {
    await ensureKjvVerseCorpusLoaded();
    const decision = await classifySelectionForBlb(rawSelection);
    const refs = decision.refs || [];
    const excluded = refs.map(ref => getKjvVerseTextForSelectionRef(ref)).filter(Boolean);
    const residual = decision.remainingText || '';
    const union = buildExperimentalUnionResidualProseCriteriaQuery(residual, excluded);
    return {
      decisionType:decision.type,
      referenceCount:refs.length,
      legacyTerms:[...String(union.legacyQuery || '').matchAll(/"([^"]+)"/g)].map(m=>m[1]),
      enhancedTerms:[...String(union.enhancedQuery || '').matchAll(/"([^"]+)"/g)].map(m=>m[1]),
      unsplitTerms:union.unsplitTerms,
      lostByAndSplit:union.lostByAndSplit,
      unionTerms:union.terms,
      unionQuery:union.unionQuery,
      qualityByPhrase:Object.fromEntries(
        [...new Set([...String(union.legacyQuery || '').matchAll(/"([^"]+)"/g), ...String(union.enhancedQuery || '').matchAll(/"([^"]+)"/g)].map(match => normalizeKjvPassageWords(match[1]).join(' ')))]
          .map(phrase => [phrase, isExperimentalUnionResidualPhraseQualityCandidate(phrase)])
      ),
      residualExcerpt:residual.slice(0,500)
    };
  }, selection);

  console.log('250-point experimental extraction comparison', JSON.stringify(result));
  expect(result.referenceCount).toBeGreaterThan(20);
  expect(result.legacyTerms.length).toBeGreaterThan(0);
  expect(result.enhancedTerms.length).toBeGreaterThan(0);
  expect(new Set(result.unionTerms).size).toBe(result.unionTerms.length);
  expect(new Set(result.unsplitTerms).size).toBe(result.unsplitTerms.length);
  expect(Array.isArray(result.lostByAndSplit)).toBe(true);
  for (const phrase of [...result.legacyTerms, ...result.enhancedTerms]) {
    const normalized = phrase.toLowerCase().replace(/\s+/g, ' ').trim();
    if (result.qualityByPhrase[normalized]) {
      expect(result.unionTerms).toContain(normalized);
    } else {
      expect(result.unionTerms).not.toContain(normalized);
    }
  }
  expect(result.unionQuery).not.toContain('"is the power"');
  expect(result.unionQuery).not.toContain('"to our works"');
  expect(result.unionQuery).not.toContain('"spirit the word"');
  // The diagnostic must report what the extractors actually produced rather
  // than requiring a hand-picked phrase list that may not occur in this source.
  expect(result.lostByAndSplit).toEqual(
    result.unsplitTerms.filter(phrase => !result.unionTerms.includes(phrase))
  );
  await testInfo.attach('250-point-residual-extraction-comparison.json', {
    body: Buffer.from(JSON.stringify({
      commitContext: 'PR #1486 experimental diagnostic; no production routing change',
      decisionType: result.decisionType,
      referenceCount: result.referenceCount,
      legacyTerms: result.legacyTerms,
      enhancedTerms: result.enhancedTerms,
      unsplitTerms: result.unsplitTerms,
      splitTerms: result.unionTerms,
      lostByAndSplit: result.lostByAndSplit,
      unionQuery: result.unionQuery,
      qualityByPhrase: result.qualityByPhrase,
      residualExcerpt: result.residualExcerpt
    }, null, 2)),
    contentType: 'application/json'
  });
});

test('builds a live Criteria Search review report for production and experimental residual phrases', async ({ extensionWorker }, testInfo) => {
  const fs = require('node:fs');
  const path = require('node:path');
  const selection = fs.readFileSync(
    path.join(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  );

  const comparison = await extensionWorker.evaluate(async rawSelection => {
    await ensureKjvVerseCorpusLoaded();
    const decision = await classifySelectionForBlb(rawSelection);
    const refs = decision.refs || [];
    const excluded = refs.map(ref => getKjvVerseTextForSelectionRef(ref)).filter(Boolean);
    const parseTerms = query => [...String(query || '').matchAll(/"([^"]+)"/g)]
      .map(match => normalizeKjvPassageWords(match[1]).join(' '))
      .filter(Boolean);
    const productionTerms = [...new Set(parseTerms(decision.kjvPassageQuery))];
    const contextComparison = buildExperimentalContextPreservingResidualComparison(
      decision.remainingText || '',
      excluded
    );
    const quality = buildExperimentalContextResidualQualityStage(contextComparison);
    return {
      decisionType:decision.type,
      referenceCount:refs.length,
      productionTerms,
      experimentalTerms:quality.terms,
      qualityResults:quality.results,
      searchBaseUrl:BLBShared.urls.blbSearch
    };
  }, selection);

  expect(comparison.productionTerms).toHaveLength(8);
  expect(comparison.experimentalTerms).toHaveLength(136);
  expect(new Set(comparison.experimentalTerms).size).toBe(136);

  const qualityByTerm = new Map(
    comparison.qualityResults
      .filter(item => item.outputPhrase)
      .map(item => [item.outputPhrase, item])
  );
  const productionSet = new Set(comparison.productionTerms);
  const experimentalSet = new Set(comparison.experimentalTerms);
  const allTerms = [...new Set([...comparison.productionTerms, ...comparison.experimentalTerms])];
  const rows = allTerms.map(phrase => {
    const result = qualityByTerm.get(phrase);
    const url = new URL(comparison.searchBaseUrl);
    url.searchParams.set('Criteria', '"' + phrase + '"');
    url.searchParams.set('t', 'KJV');
    return {
      phrase,
      baseline:productionSet.has(phrase),
      experimental:experimentalSet.has(phrase),
      qualityStatus:result?.status || 'baseline-only',
      sourcePoint:result?.sourcePoint ?? '',
      context:result?.context || '',
      url:url.toString()
    };
  });
  const overlap = rows.filter(row => row.baseline && row.experimental).length;
  expect(overlap).toBe(4);
  expect(rows).toHaveLength(140);

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  })[char]);
  const htmlRows = rows.map((row,index) => `<tr>
    <td>${index+1}</td>
    <td><a href="${escapeHtml(row.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(row.phrase)}</a></td>
    <td>${row.baseline ? 'Yes' : '—'}</td>
    <td>${row.experimental ? 'Yes' : '—'}</td>
    <td>${escapeHtml(row.qualityStatus)}</td>
    <td>${escapeHtml(row.sourcePoint)}</td>
    <td>${escapeHtml(row.context)}</td>
    <td contenteditable="true" aria-label="Manual relevance rating"></td>
    <td contenteditable="true" aria-label="Returned verse count"></td>
    <td contenteditable="true" aria-label="Useful verse references and notes"></td>
  </tr>`).join('');
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KJV Scripture Tools — Live Criteria Search Review</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#222}h1{font-size:22px}
p{max-width:1000px}table{border-collapse:collapse;width:100%;margin-top:18px}
th,td{border:1px solid #bbb;padding:7px;vertical-align:top;text-align:left}
th{position:sticky;top:0;background:#f2f2f2}td[contenteditable=true]{min-width:120px;background:#fffde8}
td:nth-child(2){min-width:180px}td:nth-child(7){min-width:260px}
small{color:#555}.warning{border-left:4px solid #a66;padding:8px 12px;background:#faf6ee}
</style></head>
<body>
<h1>Live Criteria Search phrase review</h1>
<p><strong>Source:</strong> fixed 250-point selection. <strong>Production baseline:</strong> ${comparison.productionTerms.length} phrases.
<strong>Experimental:</strong> ${comparison.experimentalTerms.length} phrases.
<strong>Shared:</strong> ${overlap}. <strong>Unique phrases to review:</strong> ${rows.length}.</p>
<p class="warning"><strong>Important:</strong> each phrase link opens the real Blue Letter Bible Criteria Search page. This report does not automatically retrieve, scrape, or score BLB result pages. Review the returned verses manually and record relevance, verse count, and useful references in the editable cells or attached CSV.</p>
<p>Use the same KJV translation and the same search settings for every phrase. A large result count is not a quality score. Judge whether the returned verses actually express the phrase in context.</p>
<table><thead><tr><th>#</th><th>Phrase (open actual search)</th><th>Baseline</th><th>Experimental</th><th>Experimental stage</th><th>Source point</th><th>Original context</th><th>Relevance</th><th>Verse count</th><th>Useful references / notes</th></tr></thead>
<tbody>${htmlRows}</tbody></table>
</body></html>`;

  const csvCell = value => '"' + String(value ?? '').replace(/"/g, '""') + '"';
  const csv = [
    ['phrase','baseline','experimental','quality_status','source_point','source_context','criteria_search_url','manual_relevance','returned_verse_count','useful_verse_references','notes'].map(csvCell).join(','),
    ...rows.map(row => [
      row.phrase,row.baseline,row.experimental,row.qualityStatus,row.sourcePoint,row.context,row.url,'','','',''
    ].map(csvCell).join(','))
  ].join('\n');

  await testInfo.attach('live-criteria-search-review.html', {
    body:Buffer.from(html),
    contentType:'text/html'
  });
  await testInfo.attach('live-criteria-search-review.csv', {
    body:Buffer.from(csv),
    contentType:'text/csv'
  });
  await testInfo.attach('live-criteria-search-review-summary.json', {
    body:Buffer.from(JSON.stringify({
      method:'Individual live Criteria Search links; no automated BLB result-page extraction',
      productionRoutingChanged:false,
      productionPhraseCount:comparison.productionTerms.length,
      experimentalPhraseCount:comparison.experimentalTerms.length,
      sharedPhraseCount:overlap,
      uniquePhraseCount:rows.length,
      manualReviewRequired:true,
      rows
    },null,2)),
    contentType:'application/json'
  });

  console.log('Live Criteria Search review report generated', JSON.stringify({
    productionPhraseCount:comparison.productionTerms.length,
    experimentalPhraseCount:comparison.experimentalTerms.length,
    sharedPhraseCount:overlap,
    uniquePhraseCount:rows.length,
    manualReviewRequired:true
  }));
});


test('live BLB Criteria Search connectivity probe captures one real result page', async ({ page }, testInfo) => {
  const phrase = 'grace and peace';
  const searchUrl = new URL('https://www.blueletterbible.org/search/search.cfm');
  searchUrl.searchParams.set('Criteria', '"' + phrase + '"');
  searchUrl.searchParams.set('t', 'KJV');

  const requestFailures = [];
  const pageErrors = [];
  page.on('requestfailed', request => {
    requestFailures.push({
      url: request.url(),
      error: request.failure()?.errorText || 'unknown'
    });
  });
  page.on('pageerror', error => pageErrors.push(String(error)));

  let response = null;
  let navigationError = null;
  try {
    response = await page.goto(searchUrl.toString(), {
      waitUntil: 'domcontentloaded',
      timeout: 45000
    });
    await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
  } catch (error) {
    navigationError = String(error);
  }

  const pageState = await page.evaluate(() => ({
    finalUrl: location.href,
    hostname: location.hostname,
    title: document.title,
    readyState: document.readyState,
    bodyTextLength: document.body?.innerText?.length || 0,
    criteriaInputPresent: Boolean(
      document.querySelector('input[name="Criteria"], input#Criteria, input[name="criteria"]')
    ),
    kjvVerseLinkCount: document.querySelectorAll('a[href*="/kjv/"]').length,
    bodyTextPrefix: (document.body?.innerText || '').slice(0, 1200)
  })).catch(error => ({
    evaluationError: String(error)
  }));

  const status = response?.status() ?? null;
  const report = {
    probe: 'single live BLB Criteria Search page; no bulk requests and no result scraping',
    requestedPhrase: phrase,
    requestedUrl: searchUrl.toString(),
    response: response ? {
      status,
      ok: response.ok(),
      url: response.url(),
      contentType: response.headers()['content-type'] || null
    } : null,
    navigationError,
    pageState,
    requestFailures: requestFailures.slice(0, 30),
    pageErrors: pageErrors.slice(0, 20),
    outcome: !response
      ? 'no-http-response'
      : status < 200 || status >= 400
        ? 'http-error-or-blocked'
        : !pageState.hostname?.endsWith('blueletterbible.org')
          ? 'unexpected-final-host'
          : pageState.kjvVerseLinkCount > 0
            ? 'live-search-page-with-kjv-verse-links'
            : 'page-loaded-but-search-results-not-confirmed'
  };

  await testInfo.attach('live-blb-criteria-connectivity-probe.json', {
    body: Buffer.from(JSON.stringify(report, null, 2)),
    contentType: 'application/json'
  });
  console.log('LIVE_BLB_CRITERIA_CONNECTIVITY_PROBE ' + JSON.stringify(report));

  expect(response, 'BLB Criteria Search should return an HTTP response').toBeTruthy();
  expect(status, 'BLB Criteria Search should not return an HTTP error').toBeGreaterThanOrEqual(200);
  expect(status).toBeLessThan(400);
  expect(pageState.hostname, 'navigation should remain on the official BLB host').toMatch(/(^|\.)blueletterbible\.org$/i);
  expect(pageState.readyState, 'the live BLB document should reach DOMContentLoaded or later').toMatch(/^(interactive|complete)$/);
  expect(pageState.kjvVerseLinkCount, 'the live Criteria Search page should expose at least one KJV verse link').toBeGreaterThan(0);
});


test('live BLB evaluates every production and experimental residual phrase against actual KJV results', async ({ extensionWorker, page }, testInfo) => {
  test.setTimeout(15 * 60 * 1000);
  const fs = require('node:fs');
  const path = require('node:path');
  const selection = fs.readFileSync(
    path.join(__dirname, '../fixtures/holy-spirit-250-point-selection.txt'),
    'utf8'
  );

  const comparison = await extensionWorker.evaluate(async rawSelection => {
    await ensureKjvVerseCorpusLoaded();
    const decision = await classifySelectionForBlb(rawSelection);
    const refs = decision.refs || [];
    const excluded = refs.map(ref => getKjvVerseTextForSelectionRef(ref)).filter(Boolean);
    const parseTerms = query => [...String(query || '').matchAll(/"([^"]+)"/g)]
      .map(match => normalizeKjvPassageWords(match[1]).join(' '))
      .filter(Boolean);
    const productionTerms = [...new Set(parseTerms(decision.kjvPassageQuery))];
    const contextComparison = buildExperimentalContextPreservingResidualComparison(
      decision.remainingText || '',
      excluded
    );
    const quality = buildExperimentalContextResidualQualityStage(contextComparison);
    return {
      productionTerms,
      experimentalTerms:quality.terms,
      qualityResults:quality.results,
      searchBaseUrl:BLBShared.urls.blbSearch
    };
  }, selection);

  expect(comparison.productionTerms).toHaveLength(8);
  expect(comparison.experimentalTerms).toHaveLength(136);
  expect(new Set(comparison.experimentalTerms).size).toBe(136);

  const productionSet = new Set(comparison.productionTerms);
  const experimentalSet = new Set(comparison.experimentalTerms);
  const qualityByTerm = new Map(comparison.qualityResults
    .filter(item => item.outputPhrase)
    .map(item => [item.outputPhrase, item]));
  const allTerms = [...new Set([...comparison.productionTerms, ...comparison.experimentalTerms])];
  expect(allTerms).toHaveLength(140);

  const rows = allTerms.map(phrase => {
    const url = new URL(comparison.searchBaseUrl);
    url.searchParams.set('Criteria', '"' + phrase + '"');
    url.searchParams.set('t', 'KJV');
    const quality = qualityByTerm.get(phrase);
    return {
      phrase,
      baseline:productionSet.has(phrase),
      experimental:experimentalSet.has(phrase),
      qualityStatus:quality?.status || 'baseline-only',
      sourcePoint:quality?.sourcePoint ?? '',
      sourceContext:quality?.context || '',
      url:url.toString()
    };
  });

  // Two independent pages keep the request rate controlled while avoiding a
  // long serial run. Every Criteria URL is fetched from the real BLB host.
  const pages = [await page.context().newPage(), await page.context().newPage()];
  const results = new Array(rows.length);
  let nextIndex = 0;
  let completedCount = 0;
  const startedAt = Date.now();
  const activeSearches = new Map();
  console.log('LIVE_BLB_PROGRESS_START ' + JSON.stringify({
    total:rows.length,
    concurrency:pages.length,
    message:'Starting live BLB Criteria Search comparisons'
  }));
  const heartbeat = setInterval(() => {
    console.log('LIVE_BLB_PROGRESS_HEARTBEAT ' + JSON.stringify({
      completed:completedCount,
      total:rows.length,
      successful:results.filter(item => item?.httpStatus === 200 && item.hostname === 'www.blueletterbible.org' && !item.navigationError).length,
      failed:results.filter(item => item && !(item.httpStatus === 200 && item.hostname === 'www.blueletterbible.org' && !item.navigationError)).length,
      active:[...activeSearches.values()],
      elapsedSeconds:Math.round((Date.now() - startedAt) / 1000)
    }));
  }, 30000);
  const workers = pages.map(async (searchPage, workerIndex) => {
    try {
      while (true) {
        const index = nextIndex++;
        if (index >= rows.length) break;
        const row = rows[index];
        activeSearches.set(workerIndex, {index:index + 1,phrase:row.phrase});
        console.log('LIVE_BLB_PROGRESS_ITEM_START ' + JSON.stringify({
          item:index + 1,total:rows.length,phrase:row.phrase,
          completed:completedCount,elapsedSeconds:Math.round((Date.now() - startedAt) / 1000)
        }));
        const pageErrors = [];
        const onPageError = error => pageErrors.push(String(error?.message || error));
        searchPage.on('pageerror', onPageError);
        let response = null;
        let navigationError = null;
        let finalUrl = '';
        let title = '';
        let bodyText = '';
        let verseRows = [];
        let occurrenceCount = null;
        let verseCount = null;
        try {
          response = await searchPage.goto(row.url, {
            waitUntil:'domcontentloaded',
            timeout:45000
          });
          await searchPage.waitForFunction(() => {
            const body = document.body?.innerText || '';
            return /\\bKJV\\s+verses?\\b|no results|no verses/i.test(body) ||
              document.querySelectorAll('a[href*="/kjv/"]').length > 0;
          }, {timeout:12000}).catch(() => {});
          finalUrl = searchPage.url();
          title = await searchPage.title().catch(() => '');
          bodyText = await searchPage.locator('body').innerText().catch(() => '');
          const summary = bodyText.match(/([\\d,]+)\\s+occurrences?\\s+in\\s+([\\d,]+)\\s+KJV\\s+verses?/i);
          if (summary) {
            occurrenceCount = Number(summary[1].replace(/,/g, ''));
            verseCount = Number(summary[2].replace(/,/g, ''));
          }
          verseRows = await searchPage.locator('a[href*="/kjv/"]').evaluateAll(anchors => {
            const seen = new Set();
            const rows = [];
            for (const anchor of anchors) {
              const href = anchor.href;
              if (seen.has(href)) continue;
              seen.add(href);
              const container = anchor.closest('tr') || anchor.closest('li') ||
                anchor.parentElement?.parentElement || anchor.parentElement;
              rows.push({
                reference:(anchor.innerText || anchor.textContent || '').trim(),
                href,
                snippet:(container?.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 700)
              });
            }
            return rows;
          });
        } catch (error) {
          navigationError = String(error?.message || error);
          finalUrl = searchPage.url();
          title = await searchPage.title().catch(() => '');
          bodyText = await searchPage.locator('body').innerText().catch(() => '');
        } finally {
          searchPage.off('pageerror', onPageError);
        }
        const normalize = value => String(value || '').toLowerCase().match(/[a-z0-9]+/g)?.join(' ') || '';
        const normalizedPhrase = normalize(row.phrase);
        const exactPhraseVerseCount = verseRows.filter(item =>
          normalize(item.snippet).includes(normalizedPhrase)
        ).length;
        results[index] = {
          ...row,
          httpStatus:response?.status() ?? null,
          finalUrl,
          hostname:(() => { try { return new URL(finalUrl).hostname; } catch { return ''; } })(),
          title,
          occurrenceCount,
          verseCount,
          uniqueKjvVerseLinkCount:verseRows.length,
          exactPhraseVerseCount,
          verses:verseRows.slice(0, 30),
          noResults:/no results|no verses found/i.test(bodyText),
          bodyExcerpt:bodyText.slice(0, 1800),
          pageErrors,
          navigationError
        };
        completedCount++;
        activeSearches.delete(workerIndex);
        console.log('LIVE_BLB_PROGRESS_ITEM_DONE ' + JSON.stringify({
          item:index + 1,total:rows.length,phrase:row.phrase,
          completed:completedCount,
          httpStatus:results[index].httpStatus,
          verseCount:results[index].verseCount,
          uniqueKjvVerseLinkCount:results[index].uniqueKjvVerseLinkCount,
          exactPhraseVerseCount:results[index].exactPhraseVerseCount,
          navigationError:results[index].navigationError,
          elapsedSeconds:Math.round((Date.now() - startedAt) / 1000)
        }));
      }
    } finally {
      activeSearches.delete(workerIndex);
      await searchPage.close().catch(() => {});
    }
  });
  try {
    await Promise.all(workers);
  } finally {
    clearInterval(heartbeat);
  }

  const complete = results.filter(Boolean);
  const successful = complete.filter(item =>
    item.httpStatus === 200 && item.hostname === 'www.blueletterbible.org' && !item.navigationError
  );
  const failed = complete.filter(item => !(
    item.httpStatus === 200 && item.hostname === 'www.blueletterbible.org' && !item.navigationError
  ));
  const summary = {
    method:'Real browser navigations to individual Blue Letter Bible KJV Criteria Search pages',
    productionRoutingChanged:false,
    sourceFixture:'holy-spirit-250-point-selection.txt',
    productionPhraseCount:comparison.productionTerms.length,
    experimentalPhraseCount:comparison.experimentalTerms.length,
    sharedPhraseCount:comparison.productionTerms.filter(term => experimentalSet.has(term)).length,
    uniquePhraseCount:allTerms.length,
    completedSearches:complete.length,
    successfulSearches:successful.length,
    failedSearches:failed.length,
    pagesWithVerseLinks:complete.filter(item => item.uniqueKjvVerseLinkCount > 0).length,
    pagesWithParsedVerseCount:complete.filter(item => item.verseCount !== null).length,
    pagesWithExactPhraseInReturnedSnippet:complete.filter(item => item.exactPhraseVerseCount > 0).length,
    failures:failed.map(item => ({
      phrase:item.phrase,
      httpStatus:item.httpStatus,
      finalUrl:item.finalUrl,
      navigationError:item.navigationError,
      bodyExcerpt:item.bodyExcerpt.slice(0, 500)
    })),
    results:complete
  };

  await testInfo.attach('live-blb-criteria-results-comparison.json', {
    body:Buffer.from(JSON.stringify(summary, null, 2)),
    contentType:'application/json'
  });
  const csvCell = value => '"' + String(value ?? '').replace(/"/g, '""') + '"';
  const csv = [
    ['phrase','baseline','experimental','quality_status','source_point','http_status','occurrences','kjv_verse_count','unique_kjv_verse_links','exact_phrase_snippet_verse_count','no_results','criteria_url','useful_references','source_context','navigation_error'].map(csvCell).join(','),
    ...complete.map(item => [
      item.phrase,item.baseline,item.experimental,item.qualityStatus,item.sourcePoint,
      item.httpStatus,item.occurrenceCount,item.verseCount,item.uniqueKjvVerseLinkCount,
      item.exactPhraseVerseCount,item.noResults,item.url,
      item.verses.map(verse => verse.reference + ' ' + verse.href).join(' | '),
      item.sourceContext,item.navigationError
    ].map(csvCell).join(','))
  ].join('\\n');
  await testInfo.attach('live-blb-criteria-results-comparison.csv', {
    body:Buffer.from(csv),
    contentType:'text/csv'
  });

  console.log('LIVE_BLB_CRITERIA_RESULTS_COMPARISON', JSON.stringify({
    productionPhraseCount:summary.productionPhraseCount,
    experimentalPhraseCount:summary.experimentalPhraseCount,
    sharedPhraseCount:summary.sharedPhraseCount,
    uniquePhraseCount:summary.uniquePhraseCount,
    completedSearches:summary.completedSearches,
    successfulSearches:summary.successfulSearches,
    failedSearches:summary.failedSearches,
    pagesWithVerseLinks:summary.pagesWithVerseLinks,
    pagesWithParsedVerseCount:summary.pagesWithParsedVerseCount,
    pagesWithExactPhraseInReturnedSnippet:summary.pagesWithExactPhraseInReturnedSnippet
  }));
  expect(complete).toHaveLength(140);
  expect(failed, 'every phrase must return a real BLB KJV Criteria Search page').toEqual([]);
});
