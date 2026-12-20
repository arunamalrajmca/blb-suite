const { test, expect } = require('./fixtures');

const graceLifeSelection = 'The Exercise of Godliness\n\nScripture tells us to “exercise thyself unto godliness” (1 Timothy 4:7). This isn’t a passive suggestion—it’s an active command. Godliness requires work, effort, and intentionality. Just as someone committed to physical fitness doesn’t accidentally stumble into peak condition, believers don’t accidentally grow in spiritual maturity.\n\nThe Apostle Paul instructs us to “work out your own salvation with fear and trembling” (Philippians 2:12). This isn’t about earning salvation—that’s a free gift of God’s grace—but about taking the life Christ has placed within us and manifesting it outwardly through our actions, attitudes, and relationships.';

async function captureSelectionDestinations(extensionWorker, selection) {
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

function criteriaQueryFromUrl(url) {
  const parsed = new URL(url);
  return parsed.searchParams.get('Criteria') || '';
}

test('Grace Life actual Criteria destination matches the classifier query', async ({ extensionWorker }) => {
  const result = await captureSelectionDestinations(extensionWorker, graceLifeSelection);
  expect(result.decisionType).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/1ti/4/7/'),
    expect.stringContaining('/kjv/phl/2/12/')
  ]));

  const criteria = result.destinations.find(item => item.url.includes('Criteria='));
  expect(criteria).toBeTruthy();
  const actualQuery = criteriaQueryFromUrl(criteria.url);
  expect(actualQuery).not.toMatch(/\\+\\+\\+|\\(\\s*\\)/);
  expect(actualQuery).toBe(result.classifierQuery);
});

test('ambiguous residual wording keeps one complete Criteria destination beside explicit MultiVerse refs', async ({ extensionWorker }) => {
  const selection = 'Romans 3:23, John 3:16, and the Lord Jesus Christ';
  const result = await captureSelectionDestinations(extensionWorker, selection);
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.destinations.filter(item => item.url.includes('Criteria='))).toHaveLength(1);
  const actualQuery = criteriaQueryFromUrl(result.destinations.find(item => item.url.includes('Criteria=')).url);
  expect(actualQuery).not.toBe('');
  expect(actualQuery).toBe(result.classifierQuery);
  expect(actualQuery).not.toMatch(/\\+\\+\\+|\\(\\s*\\)/);
});
