const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const final126AndFreeFollowUps = [
  { sourcePoint:125, originalPhrase:'boldness and access with confidence', phrase:'access with confidence', expectedCorpusVerse:[49,3,12], expected:'Eph 3:12' },
  { sourcePoint:133, originalPhrase:'he gave some, apostles; and some, prophets', phrase:'he gave some apostles', expectedCorpusVerse:[49,4,11], expected:'Eph 4:11' },
  { sourcePoint:191, originalPhrase:'our gospel came not unto you in word only, but also in power, and in the Holy Ghost', phrase:'in the holy ghost', expectedCorpusVerse:[52,1,5], expected:'1Th 1:5' },
  { sourcePoint:244, originalPhrase:'teaching us that, denying ungodliness and worldly lusts', phrase:'teaching us that denying ungodliness', expectedCorpusVerse:[56,2,12], expected:'Tit 2:12' },
  { sourcePoint:112, originalPhrase:'spirit of wisdom and revelation in the knowledge of him', phrase:'revelation in the knowledge of him', expectedCorpusVerse:[49,1,17], expected:'Eph 1:17' },
  { sourcePoint:157, originalPhrase:'blameless and harmless, the sons of god, in the midst of a crooked and perverse nation', phrase:'in the midst of a crooked', expectedCorpusVerse:[50,2,15], expected:'Phl 2:15' },
  { sourcePoint:190, originalPhrase:'brought life and immortality to light through the gospel', phrase:'immortality to light through the gospel', expectedCorpusVerse:[55,1,10], expected:'2Ti 1:10' }
];

const corpusSource = fs.readFileSync(path.join(process.cwd(), 'extension', 'kjv-corpus-verses.js'), 'utf8');
const corpusVerses = [...corpusSource.matchAll(/\[(\d+),(\d+),(\d+),"([^"]*)"\]/g)].map(match => ({
  book:Number(match[1]), chapter:Number(match[2]), verse:Number(match[3]), text:match[4]
}));

async function searchExactKjvPhrase(page, item) {
  expect(item.phrase.split(/\s+/)).not.toContain('and');
  const expectedVerse = corpusVerses.find(verse =>
    verse.book === item.expectedCorpusVerse[0] &&
    verse.chapter === item.expectedCorpusVerse[1] &&
    verse.verse === item.expectedCorpusVerse[2]
  );
  expect(expectedVerse, 'expected KJV corpus verse must exist').toBeTruthy();
  expect(expectedVerse.text, 'AND-filtered phrase must occur contiguously in the punctuation-normalized KJV verse').toContain(item.phrase);
  const url = new URL('https://www.blueletterbible.org/search/search.cfm');
  url.searchParams.set('Criteria', item.phrase);
  expect(url.pathname).toBe('/search/search.cfm');
  expect(url.searchParams.get('Criteria')).toBe(item.phrase);
  expect(url.href).not.toContain('\\');

  let response = null;
  let navigationError = '';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      response = await page.goto(url.toString(), { waitUntil:'commit', timeout:60000 });
      navigationError = '';
      break;
    } catch (error) {
      navigationError = String(error?.message || error);
      if (attempt === 1) await page.waitForTimeout(3000);
    }
  }
  expect(navigationError, 'BLB navigation must succeed').toBe('');

  const normalize = value => String(value || '').trim().replace(/\s+/g,' ').toLowerCase();
  const expected = normalize(item.phrase);
  const deadline = Date.now() + 35000;
  let resultFrame = null;
  let body = '';
  while (Date.now() < deadline && !resultFrame) {
    for (const frame of page.frames()) {
      let parsed;
      try { parsed = new URL(frame.url()); } catch { continue; }
      if (!/(^|\.)blueletterbible\.org$/i.test(parsed.hostname) ||
          !/\/search\/search\.cfm$/i.test(parsed.pathname) ||
          normalize(parsed.searchParams.get('Criteria')) !== expected) continue;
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
  expect(resultFrame, 'matching BLB Criteria result frame must render').toBeTruthy();

  const summary = body.match(/occurs?\s+([\d,]+)\s+times?\s+in\s+([\d,]+)\s+verses?/i);
  expect(summary, 'BLB must show an occurrence/verse summary').toBeTruthy();
  const reportedVerseCount = Number(summary[2].replace(/,/g,''));
  const refs = await resultFrame.locator('#wordsTbody > div[id^="bVerse_"] a[href^="/kjv/"]').evaluateAll(anchors =>
    anchors.map(anchor => (anchor.innerText || anchor.textContent || '').replace(/\s+/g,' ').trim())
  );
  const normalizedRefs = refs.map(value => value.toLowerCase().replace(/\s+/g,' ').trim());
  const expectedNormalized = item.expected.toLowerCase();
  const expectedFound = normalizedRefs.some(value => value === expectedNormalized);
  const result = {
    sourcePoint:item.sourcePoint,
    originalPhrase:item.originalPhrase,
    phrase:item.phrase,
    expectedReference:item.expected,
    actualUrl:resultFrame.url(),
    httpStatus:response?.status() ?? null,
    reportedVerseCount,
    capturedReferences:refs,
    expectedReferenceFound:expectedFound
  };
  await test.info().attach('source-point-' + item.sourcePoint + '-' + item.phrase.replace(/[^a-z0-9]+/gi,'-') + '.json', {
    body:Buffer.from(JSON.stringify(result,null,2)),
    contentType:'application/json'
  });
  const outputDir = path.join(process.cwd(), 'artifacts', 'final126-and-free-follow-up');
  fs.mkdirSync(outputDir, { recursive:true });
  fs.appendFileSync(path.join(outputDir, 'results.jsonl'), JSON.stringify(result) + '\n');
  console.log('HOLY_SPIRIT_FINAL126_AND_FREE_RESULT ' + JSON.stringify(result));
  expect(expectedFound, 'BLB results must include ' + item.expected).toBeTruthy();
  return result;
}


for (const item of final126AndFreeFollowUps) {
  test('Final 126 and-free follow-up — point ' + item.sourcePoint + ' — ' + item.phrase, async ({ page }) => {
    test.setTimeout(120000);
    console.log('HOLY_SPIRIT_FINAL126_AND_FREE_START ' + JSON.stringify(item));
    await searchExactKjvPhrase(page, item);
  });
}
