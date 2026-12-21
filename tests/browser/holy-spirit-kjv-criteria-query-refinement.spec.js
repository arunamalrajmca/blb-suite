const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const OUTPUT_DIR = path.join(ROOT, 'test-results');
const JSONL_PATH = path.join(OUTPUT_DIR, 'holy-spirit-kjv-criteria-refinement.jsonl');
const REPORT_PATH = path.join(OUTPUT_DIR, 'holy-spirit-kjv-criteria-refinement.json');

// Candidate searches use concise KJV wording from the cited passages.
// These are retrieval candidates, not doctrinal conclusions.
const CASES = [
  { point: 10, query: 'baptized into Jesus Christ', refs: ['Romans 6:3'], reason: 'Exact KJV phrase in the cited verse.' },
  { point: 14, query: 'raised up Jesus from the dead', refs: ['Romans 8:11'], reason: 'KJV wording connecting the indwelling Spirit with resurrection.' },
  { point: 16, query: 'old man is crucified', refs: ['Romans 6:6'], reason: 'Exact KJV wording.' },
  { point: 25, query: 'Spirit is life', refs: ['Romans 8:10'], reason: 'Exact KJV wording in one cited passage.' },
  { point: 43, query: 'higher powers', refs: ['Romans 13:1-7'], reason: 'Distinctive KJV wording in the cited instruction.' },
  { point: 51, query: 'comfort of the scriptures', refs: ['Romans 15:4'], reason: 'Exact KJV wording.' },
  { point: 62, query: 'raised up the Lord', refs: ['1 Corinthians 6:14', '2 Corinthians 4:14'], reason: 'KJV wording in the primary cited passage; second reference to be checked separately.' },
  { point: 68, query: 'pray with the spirit', refs: ['1 Corinthians 14:15', 'Ephesians 6:18'], reason: 'Exact KJV wording in the primary cited passage.' },
  { point: 110, query: 'spiritual blessings', refs: ['Ephesians 1:3', 'Ephesians 1:13'], reason: 'Distinctive KJV wording; do not infer the Spirit is the means in verse 3.' },
  { point: 120, query: 'holy temple in the Lord', refs: ['Ephesians 2:21-22'], reason: 'KJV wording in the cited passage.' },
  { point: 128, query: 'rooted and grounded in love', refs: ['Ephesians 3:16-18', 'Colossians 2:7'], reason: 'KJV wording in the cited prayer.' },
  { point: 131, query: 'exceeding abundantly above', refs: ['Ephesians 3:20'], reason: 'Exact KJV wording.' },
  { point: 135, query: 'edifying of itself in love', refs: ['Ephesians 4:16'], reason: 'KJV wording in the cited passage.' },
  { point: 136, query: 'put off the old man', refs: ['Ephesians 4:22-24', 'Colossians 3:8-10'], reason: 'KJV wording in the primary cited instruction.' },
  { point: 143, query: 'strong in the Lord', refs: ['Ephesians 6:10', 'Philippians 4:13'], reason: 'Exact KJV wording in the primary cited passage.' },
  { point: 156, query: 'mind be in you', refs: ['Philippians 2:5', '1 Thessalonians 5:13'], reason: 'KJV wording from Philippians 2:5.' },
  { point: 173, query: 'by him all things consist', refs: ['Colossians 1:16-17', 'Job 26:13', 'Genesis 1:2', 'Luke 1:35'], reason: 'Exact KJV wording in Colossians 1:17.' },
  { point: 175, query: 'holy and unblameable', refs: ['Colossians 1:22', '1 Thessalonians 3:13'], reason: 'KJV wording in the primary cited passage.' },
  { point: 185, query: 'mystery of Christ', refs: ['Colossians 4:3-4', '1 Thessalonians 1:8'], reason: 'Distinctive KJV wording in the primary cited passage.' },
  { point: 187, query: 'speech be alway with grace', refs: ['Colossians 4:6', 'Ephesians 4:15', 'Titus 3:2'], reason: 'KJV wording in the primary cited instruction.' },
  { point: 190, query: 'life and immortality', refs: ['2 Timothy 1:10', '1 Thessalonians 1:5'], reason: 'Exact KJV wording in the primary cited passage.' },
  { point: 229, query: 'stir up the gift', refs: ['2 Timothy 1:6'], reason: 'KJV wording; corrected reference.' },
  { point: 239, query: 'perilous times shall come', refs: ['2 Timothy 3:1-14', '2 Timothy 4:1-5'], reason: 'Exact KJV wording in the primary cited passage.' },
  { point: 250, query: 'thoughts and intents of the heart', refs: ['Hebrews 4:12'], reason: 'Exact KJV wording for the discerner image; other images need separate queries.' }
];

fs.mkdirSync(OUTPUT_DIR, { recursive: true });
if (!fs.existsSync(JSONL_PATH)) fs.writeFileSync(JSONL_PATH, '');

function passageLinks(frame) {
  return frame.locator('a[href]').evaluateAll(anchors => anchors.map(anchor => {
    const url = new URL(anchor.href, location.href);
    return {
      text: (anchor.innerText || anchor.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 240),
      href: url.href,
      isKjvPassage: /(^|\.)blueletterbible\.org$/i.test(url.hostname) &&
        /^\/kjv\/[a-z0-9]{2,5}\/\d+\/\d+(?:-\d+)?\/?$/i.test(url.pathname)
    };
  })).then(rows => rows.filter(row => row.isKjvPassage));
}

for (const item of CASES) {
  test('Criteria Search point ' + item.point + ': ' + item.query, async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    const startedAt = Date.now();
    const ajaxResponses = [];
    const failedRequests = [];
    const responseTasks = [];

    page.on('response', response => {
      const url = response.url();
      if (/mSearchTabs\.cfc|search.*result|criteria/i.test(url)) {
        responseTasks.push((async () => {
          let body = '';
          try { body = await response.text(); } catch (error) { body = '[response body unavailable: ' + String(error) + ']'; }
          ajaxResponses.push({
            url,
            status: response.status(),
            contentType: response.headers()['content-type'] || '',
            body: body.slice(0, 50000)
          });
        })());
      }
    });
    page.on('requestfailed', request => {
      if (/mSearchTabs\.cfc|search.*result|criteria/i.test(request.url())) {
        failedRequests.push({ url: request.url(), error: request.failure()?.errorText || '' });
      }
    });

    const searchUrl = 'https://www.blueletterbible.org/search/search.cfm?Criteria=' +
      encodeURIComponent(item.query) + '&t=KJV#s=s_primary_58_1';
    let navigationError = '';
    try {
      await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(10000);
    } catch (error) {
      navigationError = String(error?.stack || error);
    }
    await Promise.allSettled(responseTasks);

    const frames = [];
    for (const frame of page.frames()) {
      try {
        frames.push({
          url: frame.url(),
          title: await frame.title().catch(() => ''),
          bodyText: (await frame.locator('body').innerText({ timeout: 3000 }).catch(() => '')).slice(0, 12000),
          passageLinks: await passageLinks(frame).catch(() => [])
        });
      } catch (error) {
        frames.push({ url: frame.url(), error: String(error) });
      }
    }
    const pageText = (await page.locator('body').innerText().catch(() => '')).slice(0, 30000);
    const pageLinks = await passageLinks(page.mainFrame()).catch(() => []);
    const noResultsText = /no results|0 results|no verses found|no matches/i.test(pageText) ||
      ajaxResponses.some(item => /no results|0 results|no verses found|no matches/i.test(item.body));
    const ajaxPassageLinks = ajaxResponses.flatMap(response => passageLinksFromHtml(response.body, response.url));\n    const allPassageLinks = [...pageLinks, ...frames.flatMap(frame => frame.passageLinks || []), ...ajaxPassageLinks];
    const result = {
      point: item.point,
      query: item.query,
      citedReferences: item.refs,
      rationale: item.reason,
      searchUrl,
      finalUrl: page.url(),
      title: await page.title().catch(() => ''),
      navigationError,
      status: navigationError ? 'NAVIGATION_ERROR' :
        allPassageLinks.length ? 'PASSAGE_LINKS_CAPTURED' :
        noResultsText ? 'ZERO_RESULTS_CONFIRMED' :
        ajaxResponses.length ? 'AJAX_CAPTURED_NO_PASSAGE_LINKS' : 'SEARCH_PAGE_ONLY',
      pageText,
      pagePassageLinks: pageLinks,
      frames,
      ajaxResponses,
      failedRequests,
      durationMs: Date.now() - startedAt
    };

    fs.appendFileSync(JSONL_PATH, JSON.stringify(result) + '\n');
    const existing = fs.readFileSync(JSONL_PATH, 'utf8').split(/\r?\n/).filter(Boolean)
      .map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
    const latest = new Map();
    for (const row of existing) latest.set(row.point, row);
    const results = Array.from(latest.values()).sort((a, b) => a.point - b.point);
    const report = {
      test: '24-point-kjv-criteria-search-query-refinement',
      diagnosticOnly: true,
      total: CASES.length,
      processed: results.length,
      zeroResults: results.filter(row => row.status === 'ZERO_RESULTS_CONFIRMED').length,
      passageLinksCaptured: results.filter(row => row.status === 'PASSAGE_LINKS_CAPTURED').length,
      ajaxCapturedNoPassageLinks: results.filter(row => row.status === 'AJAX_CAPTURED_NO_PASSAGE_LINKS').length,
      searchPageOnly: results.filter(row => row.status === 'SEARCH_PAGE_ONLY').length,
      navigationErrors: results.filter(row => row.status === 'NAVIGATION_ERROR').length,
      results
    };
    const temp = REPORT_PATH + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(report, null, 2));
    fs.renameSync(temp, REPORT_PATH);

    process.stdout.write('[KJV CRITERIA ' + item.point + '/' + CASES.length + '] ' +
      result.status + ' — ' + item.query + '\n');
    await testInfo.attach('point-' + item.point + '-criteria-search.json', {
      body: JSON.stringify(result, null, 2),
      contentType: 'application/json'
    });
    expect(new URL(page.url()).hostname).toMatch(/(^|\.)blueletterbible\.org$/i);
  });
}
