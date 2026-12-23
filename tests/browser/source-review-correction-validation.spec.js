const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');
const inventory = require('../fixtures/source-review-correction-validation.js');

const allAnchors = inventory.cases.flatMap(item =>
  (item.anchors || []).map(anchor => ({ point:item.point, ...anchor }))
);

const KJV_BOOK_NUMBERS = {
  '1 Corinthians':46,
  Romans:45,
  Colossians:51,
  Ephesians:49,
  Galatians:48,
  Philippians:50,
  '2 Thessalonians':53
};
const corpusSource = fs.readFileSync(
  path.join(__dirname, '../../extension/kjv-corpus-verses.js'),
  'utf8'
);
const corpusAssignment = 'const KJV_CORPUS_VERSES = ';
const corpusStart = corpusSource.indexOf(corpusAssignment);
const corpusEnd = corpusSource.lastIndexOf('];') + 1;
if (corpusStart < 0 || corpusEnd <= corpusStart) {
  throw new Error('Could not locate the normalized KJV verse corpus assignment');
}
const corpusEntries = JSON.parse(corpusSource.slice(
  corpusStart + corpusAssignment.length,
  corpusEnd
));
const corpusByReference = new Map(corpusEntries.map(entry => [
  entry[0] + ':' + entry[1] + ':' + entry[2],
  entry[3]
]));

function normalizeKjvWords(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
}

function hasStandaloneAnd(value) {
  return /(^|\s)and(\s|$)/i.test(String(value || ''));
}

function criteriaFromUrl(value) {
  try {
    return new URL(value).searchParams.get('Criteria');
  } catch {
    return null;
  }
}

function normalizedCriteria(value) {
  const query = String(value || '');
  const unquoted = query.startsWith('"') && query.endsWith('"')
    ? query.slice(1, -1)
    : query;
  return unquoted.toLowerCase();
}

const BOOK_SLUGS = {
  '1 Corinthians':'1co',
  Romans:'rom',
  Colossians:'col',
  Ephesians:'eph',
  Galatians:'gal',
  Philippians:'phl',
  '2 Thessalonians':'2th'
};

function expectedVersePaths(references) {
  return references.map(reference => {
    const match = String(reference).match(/^(.+) (\d+):(\d+)$/);
    if (!match || !BOOK_SLUGS[match[1]]) return null;
    return '/kjv/' + BOOK_SLUGS[match[1]] + '/' + match[2] + '/' + match[3] + '/';
  }).filter(Boolean);
}
async function captureSelectionRoute(extensionWorker, selectionText) {
  return extensionWorker.evaluate(async text => {
    await ensureKjvVerseCorpusLoaded();
    const decision = await classifySelectionForBlb(text);
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];

    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({ url, activeIfNew, activateExisting });
      return { ok:true };
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return { ok:true };
    };

    try {
      await openSelectedPdfBibleRefs(text, {
        activeIfNew:true,
        activateExisting:true
      });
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
  }, selectionText);
}

test('source-context inventory accounts for all 134 unchanged points and every proposed disposition', async () => {
  expect(inventory.reviewedUnchangedPoints).toHaveLength(134);
  expect(new Set(inventory.reviewedUnchangedPoints).size).toBe(134);
  expect(inventory.additionalReviewPoints).toHaveLength(95);
  expect(new Set(inventory.additionalReviewPoints).size).toBe(95);
  const reviewedPointSet = new Set(inventory.reviewedUnchangedPoints);
  for (const point of inventory.additionalReviewPoints) {
    expect(reviewedPointSet.has(point),
      'additional review point ' + point + ' must belong to the reviewed unchanged-point baseline').toBeTruthy();
  }
  expect(inventory.cases.length).toBeGreaterThanOrEqual(20);
  expect(new Set(inventory.cases.map(item => item.point)).size).toBe(inventory.cases.length);

  const requiredProposalPoints = [
    10, 11, 12, 13, 25, 33, 34, 36, 51, 64, 89, 98, 103, 118,
    123, 126, 147, 152, 163, 173, 174, 193, 196, 249
  ];
  for (const point of requiredProposalPoints) {
    expect(inventory.cases.some(item => item.point === point),
      'source point ' + point + ' must have an explicit validation disposition').toBeTruthy();
  }

  for (const item of inventory.cases) {
    if (item.action === 'no-search' || item.action === 'hold') {
      expect(item.anchors || [], 'point ' + item.point + ' must not invent a search anchor').toHaveLength(0);
    }
    for (const anchor of item.anchors || []) {
      expect(anchor.phrase.trim(), 'point ' + item.point + ' has a blank phrase').not.toBe('');
      expect(hasStandaloneAnd(anchor.phrase),
        'point ' + item.point + ' must not use standalone "and" as a searchable connector: ' + anchor.phrase).toBeFalsy();
      expect(anchor.refs.length,
        'point ' + item.point + ' anchor needs an expected KJV reference').toBeGreaterThan(0);
    }
  }

  const point173 = inventory.cases.find(item => item.point === 173);
  expect(point173.pendingAnchors).toHaveLength(0);
  const live173 = point173.anchors.find(anchor => anchor.phrase === 'by him were all things created');
  expect(live173).toBeTruthy();
  expect(live173.liveBlb.status).toBe('unique-single-result');
  expect(live173.liveBlb.returnedReferences).toEqual(['Col 1:16']);
  expect(inventory.liveValidationSummary).toMatchObject({
    searches:19,
    successful:19,
    failed:0,
    uniqueSingleResultSearches:15,
    multipleResultSingleExactMatchSearches:1,
    ambiguousMultipleExactPhraseSearches:3,
    uniqueDirectOpeningCandidates:16
  });

  for (const point of [33,147,196]) {
    const item = inventory.cases.find(entry => entry.point === point);
    const ambiguous = (item.anchors || []).filter(anchor =>
      anchor.liveBlb && anchor.liveBlb.exactPhraseVerseCount > 1
    );
    expect(ambiguous.length, 'point ' + point + ' must preserve ambiguous BLB results').toBeGreaterThan(0);
  }
  const liveAnchors = allAnchors.filter(anchor => anchor.liveBlb);
  // 19 original batch anchors plus the separately tracked point 33 follow-up.
  expect(liveAnchors).toHaveLength(20);
  expect(liveAnchors.filter(anchor => anchor.point === 33 &&
    anchor.phrase === 'the Spirit itself maketh intercession')).toHaveLength(1);
  for (const anchor of liveAnchors) {
    expect(anchor.sourceContext,
      'point ' + anchor.point + ' must distinguish BLB search success from source-context support').toBeTruthy();
    expect(anchor.sourceContext.assessment).not.toBe('');
    expect(anchor.sourceContext.reason).not.toBe('');
    expect(anchor.sourceContext.recommendedDisposition).not.toBe('');
  }
  expect(inventory.sourceContextReconciliation.reviewedLiveSearchCandidates).toBe(19);
  expect(inventory.sourceContextReconciliation.pointsRequiringSourceCorrection).toEqual(
    expect.arrayContaining([12,13,33,34,36,64,98,103,118,123,147,152,163,173,196])
  );
  expect(inventory.notes.frozenQueryInventory).toBe('historical 120-query baseline preserved; current controlling inventory is the separate 114-entry record');
  expect(inventory.notes.liveBlbStatus).toContain('point 25\'s earlier phrase contains');
});

test('every accepted anchor is an exact continuous phrase in its cited local KJV verse', async () => {
  const checks = allAnchors.map(row => {
    const phraseWords = normalizeKjvWords(row.phrase);
    const references = row.refs.map(reference => {
      const referenceText = String(reference).trim();
      const separator = referenceText.lastIndexOf(' ');
      const bookName = separator > 0 ? referenceText.slice(0, separator) : '';
      const numericParts = separator > 0 ? referenceText.slice(separator + 1).split(':') : [];
      const bookNumber = KJV_BOOK_NUMBERS[bookName];
      const chapter = Number(numericParts[0]);
      const verse = Number(numericParts[1]);
      const key = bookNumber && Number.isInteger(chapter) && Number.isInteger(verse)
        ? bookNumber + ':' + chapter + ':' + verse
        : '';
      const verseText = key ? corpusByReference.get(key) : null;
      const verseWords = normalizeKjvWords(verseText || '');
      let foundInCitedVerse = false;
      for (let start = 0; start <= verseWords.length - phraseWords.length; start++) {
        if (phraseWords.every((word,index) => verseWords[start + index] === word)) {
          foundInCitedVerse = true;
          break;
        }
      }
      return {
        reference,
        bookResolved:Boolean(bookNumber),
        foundInCitedVerse,
        verseTextCount:verseText ? 1 : 0
      };
    });
    return {point:row.point,phrase:row.phrase,phraseWords,references};
  });

  expect(checks).toHaveLength(allAnchors.length);
  for (const check of checks) {
    expect(check.phraseWords.length,
      'point ' + check.point + ' phrase did not normalize: ' + check.phrase).toBeGreaterThanOrEqual(3);
    for (const ref of check.references) {
      expect(ref.bookResolved,
        'point ' + check.point + ' could not resolve the Bible book in ' + ref.reference).toBeTruthy();
      expect(ref.verseTextCount,
        'point ' + check.point + ' could not read the KJV corpus verse for ' + ref.reference).toBeGreaterThan(0);
      expect(ref.foundInCitedVerse,
        'point ' + check.point + ' phrase is not continuous KJV wording in ' + ref.reference + ': ' + check.phrase).toBeTruthy();
    }
  }
});

test('each actionable KJV anchor routes to one direct verse or its exact Criteria query, never MultiVerse', async ({ extensionWorker }) => {
  test.setTimeout(5 * 60 * 1000);
  const failures = [];

  for (let index = 0; index < allAnchors.length; index++) {
    const anchor = allAnchors[index];
    const route = await captureSelectionRoute(extensionWorker, anchor.phrase);
    const criteriaDestinations = route.destinations
      .map(item => ({...item, criteria:criteriaFromUrl(item.url)}))
      .filter(item => item.criteria !== null);
    const directDestinations = route.destinations.filter(item =>
      /\/kjv\/[a-z0-9]+\/\d+\/\d+(?:\/|$)/i.test(item.url)
    );
    const expectedPaths = expectedVersePaths(anchor.refs);
    const directDestinationMatchesExpectedVerse = directDestinations.length === 1 &&
      expectedPaths.includes(new URL(directDestinations[0].url).pathname);

    const isUniqueExactPhraseMatch = anchor.liveBlb &&
      anchor.liveBlb.exactPhraseVerseCount === 1;
    const isAmbiguousExactPhraseMatch = anchor.liveBlb &&
      anchor.liveBlb.exactPhraseVerseCount > 1;
    const valid = route.multiVerseCalls.length === 0 &&
      route.destinations.length === 1 &&
      (isUniqueExactPhraseMatch
        ? directDestinationMatchesExpectedVerse
        : isAmbiguousExactPhraseMatch
          ? criteriaDestinations.length === 1 &&
            normalizedCriteria(criteriaDestinations[0].criteria) === anchor.phrase.toLowerCase()
          : criteriaDestinations.length === 1
            ? normalizedCriteria(criteriaDestinations[0].criteria) === anchor.phrase.toLowerCase()
            : directDestinationMatchesExpectedVerse);

    if (!valid) {
      failures.push({
        point:anchor.point,
        phrase:anchor.phrase,
        decisionType:route.decisionType,
        classifierQuery:route.classifierQuery,
        destinations:route.destinations,
        multiVerseCalls:route.multiVerseCalls.length
      });
    }
  }

  expect(failures, JSON.stringify(failures, null, 2)).toEqual([]);
});

test('point 25 historical BLB evidence is retained but excluded from current searchable anchors', async () => {
  const point = inventory.cases.find(item => item.point === 25);
  expect(point.status).toBe('historical-manual-evidence-no-and-hold');
  expect(point.action).toBe('hold');
  expect(point.anchors).toHaveLength(0);
  expect(point.historicalManualEvidence).toEqual({
    phrase:'spiritually minded is life and peace',
    refs:['Romans 8:6'],
    evidence:'user-manual-BLB-verification',
    searchableUnderCurrentRule:false
  });
  expect(allAnchors.some(anchor => anchor.phrase === point.historicalManualEvidence.phrase)).toBeFalsy();
});

test('manually verified omitted anchors remain mapped to their confirmed single verses', async ({ extensionWorker }) => {
  const confirmed = inventory.cases
    .filter(item => item.status === 'manually-verified')
    .flatMap(item => item.anchors.map(anchor => ({
      point:item.point,
      phrase:anchor.phrase,
      reference:anchor.refs[0],
      expectedPath:anchor.expectedPath
    })));

  expect(confirmed).toEqual(expect.arrayContaining([
    {point:10,phrase:'baptized into Jesus Christ',reference:'Romans 6:3',expectedPath:'/kjv/rom/6/3/'},
    {point:51,phrase:'comfort of the scriptures',reference:'Romans 15:4',expectedPath:'/kjv/rom/15/4/'}
  ]));

  const routes = [];
  for (const item of confirmed) {
    routes.push({
      point:item.point,
      phrase:item.phrase,
      expectedPath:item.expectedPath,
      route:await captureSelectionRoute(extensionWorker,item.phrase)
    });
  }

  for (const item of routes) {
    expect(item.route.multiVerseCalls, 'point ' + item.point + ' must not open MultiVerse').toHaveLength(0);
    expect(item.route.destinations, 'point ' + item.point + ' must open a destination').toHaveLength(1);
    expect(criteriaFromUrl(item.route.destinations[0].url),
      'point ' + item.point + ' has a manually confirmed single-verse result and must open directly').toBeNull();
    expect(item.route.destinations[0].url).toContain(item.expectedPath);
  }
});
