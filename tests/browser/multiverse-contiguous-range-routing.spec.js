const { test, expect } = require('./fixtures');

test('MultiVerse redirects adjacent same-chapter ranges to the normal chapter range view', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({ masterEnabled: true });

  const result = await extensionWorker.evaluate(async () => openBlbMultiVerseRefs([
    { book: 'John', bookNumber: 43, chapter: 3, from: 16, to: 17, version: 'kjv' },
    { book: 'John', bookNumber: 43, chapter: 3, from: 18, to: 20, version: 'kjv' }
  ], true));

  expect(result.ok).toBe(true);
  expect(result.chapterRange).toBe(true);
  expect(result.count).toBe(5);
  expect(result.batchCount).toBe(1);
  expect(result.url).toBe('https://www.blueletterbible.org/kjv/jhn/3/16-20/');
  expect(result.tabIds).toHaveLength(1);
});

test('MultiVerse redirects overlapping same-chapter ranges after deduplication', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({ masterEnabled: true });

  const result = await extensionWorker.evaluate(async () => openBlbMultiVerseRefs([
    { book: 'John', bookNumber: 43, chapter: 3, from: 16, to: 18, version: 'kjv' },
    { book: 'John', bookNumber: 43, chapter: 3, from: 18, to: 20, version: 'kjv' }
  ], true));

  expect(result.ok).toBe(true);
  expect(result.chapterRange).toBe(true);
  expect(result.count).toBe(5);
  expect(result.url).toBe('https://www.blueletterbible.org/kjv/jhn/3/16-20/');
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
  expect(result.destinations.filter(item => /\\/kjv\\/act\\/20\\/9\\/$/.test(item.url))).toHaveLength(1);
});
