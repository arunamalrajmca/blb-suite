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

const { test, expect } = require('./fixtures');

test('source point 007 alternate anchor — live exact-phrase BLB Criteria Search', async ({ extensionWorker, page }, testInfo) => {
  test.setTimeout(90_000);

  const searchBaseUrl = await extensionWorker.evaluate(() => BLBShared.urls.blbSearch);
  const searchUrl = new URL(searchBaseUrl);
  const exactCriteria = '"which is given unto us"';
  searchUrl.searchParams.set('Criteria', exactCriteria);
  searchUrl.searchParams.set('t', 'KJV');

  const response = await page.goto(searchUrl.toString(), {
    waitUntil: 'commit',
    timeout: 30_000
  }).catch(error => {
    testInfo.attach('point-007-navigation-error.txt', {
      body: String(error?.message || error),
      contentType: 'text/plain'
    }).catch(() => {});
    throw error;
  });

  const expectedUrl = new URL(searchUrl.toString());
  const isExpectedFrame = frame => {
    try {
      const current = new URL(frame.url());
      return current.hostname.toLowerCase() === expectedUrl.hostname.toLowerCase() &&
        current.pathname === '/search/search.cfm' &&
        String(current.searchParams.get('Criteria') || '').trim().toLowerCase() === exactCriteria.toLowerCase() &&
        String(current.searchParams.get('t') || 'KJV').toUpperCase() === 'KJV';
    } catch {
      return false;
    }
  };

  let resultFrame = null;
  let body = '';
  const deadline = Date.now() + 35_000;
  while (Date.now() < deadline && !resultFrame) {
    for (const frame of page.frames()) {
      if (!isExpectedFrame(frame)) continue;
      const candidate = await frame.locator('body').innerText().catch(() => '');
      if (/occurs?\s+[\d,]+\s+times?\s+in\s+[\d,]+\s+verses?/i.test(candidate) ||
          /no results|no verses found|no matches/i.test(candidate)) {
        resultFrame = frame;
        body = candidate;
        break;
      }
    }
    if (!resultFrame) await page.waitForTimeout(300);
  }

  const summary = body.match(/occurs?\s+([\d,]+)\s+times?\s+in\s+([\d,]+)\s+verses?/i);
  const references = resultFrame
    ? await resultFrame.locator('#wordsTbody > div[id^="bVerse_"] a[href^="/kjv/"]').evaluateAll(anchors =>
        anchors.map(anchor => ({
          text: String(anchor.innerText || anchor.textContent || '').replace(/\s+/g, ' ').trim(),
          href: anchor.getAttribute('href') || ''
        })).filter(item => /^\/kjv\/(?!lexicon\/)[a-z0-9]{2,5}\/\d+\/\d+(?:-\d+)?(?:\/s_\d+)?\/?$/i.test(item.href))
      )
    : [];

  const result = {
    phrase: exactCriteria,
    httpStatus: response?.status() ?? null,
    finalUrl: resultFrame?.url() || page.url(),
    resultFrameFound: Boolean(resultFrame),
    occurrenceCount: summary ? Number(summary[1].replace(/,/g, '')) : null,
    verseCount: summary ? Number(summary[2].replace(/,/g, '')) : null,
    references,
    bodyExcerpt: body.slice(0, 5000)
  };

  await testInfo.attach('source-point-007-exact-phrase-result.json', {
    body: Buffer.from(JSON.stringify(result, null, 2)),
    contentType: 'application/json'
  });

  expect(response?.status(), 'BLB Criteria Search should return HTTP success').toBeGreaterThanOrEqual(200);
  expect(response?.status(), 'BLB Criteria Search should return HTTP success').toBeLessThan(400);
  expect(resultFrame, 'the requested exact-phrase result frame should render').toBeTruthy();
  expect(summary, 'BLB should report exact-phrase occurrence and verse counts').toBeTruthy();
  expect(references.some(item => /\/kjv\/rom\/5\/5(?:\/|$)/i.test(item.href)),
    'the exact KJV anchor should return Romans 5:5').toBe(true);
});
