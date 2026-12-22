const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const exactKjvFollowUps = [
  { sourcePoint:29, originalPhrase:'we cry Abba, Father', phrase:'we cry abba father', expectedCorpusVerse:[45,8,15], expected:'Rom 8:15' },
  { sourcePoint:41, originalPhrase:'and perfect will of god', phrase:'perfect will of god', expectedCorpusVerse:[45,12,2], expected:'Rom 12:2' },
  { sourcePoint:160, originalPhrase:'and the power of his resurrection', phrase:'the power of his resurrection', expectedCorpusVerse:[50,3,10], expected:'Phl 3:10' },
  { sourcePoint:160, originalPhrase:'and the fellowship of his sufferings', phrase:'the fellowship of his sufferings', expectedCorpusVerse:[50,3,10], expected:'Phl 3:10' },
  { sourcePoint:169, originalPhrase:'and increasing in the knowledge of god', phrase:'increasing in the knowledge of god', expectedCorpusVerse:[51,1,10], expected:'Col 1:10' },
  { sourcePoint:187, originalPhrase:'with grace seasoned', phrase:'with grace seasoned', expectedCorpusVerse:[51,4,6], expected:'Col 4:6' },
  { sourcePoint:188, originalPhrase:'and patience of hope', phrase:'patience of hope', expectedCorpusVerse:[52,1,3], expected:'1Th 1:3' },
  { sourcePoint:230, originalPhrase:'and of a sound mind', phrase:'of a sound mind', expectedCorpusVerse:[55,1,7], expected:'2Ti 1:7' },
  { sourcePoint:3, originalPhrase:'his eternal power and godhead', phrase:'his eternal power', expectedCorpusVerse:[45,1,20], expected:'Rom 1:20' },
  { sourcePoint:128, originalPhrase:'rooted and grounded in love', phrase:'grounded in love', expectedCorpusVerse:[49,3,17], expected:'Eph 3:17' },
  { sourcePoint:152, originalPhrase:'unto the glory and praise of god', phrase:'unto the glory', expectedCorpusVerse:[50,1,11], expected:'Phl 1:11' },
  { sourcePoint:152, originalPhrase:'unto the glory and praise of god', phrase:'praise of god', expectedCorpusVerse:[50,1,11], expected:'Phl 1:11' },
  { sourcePoint:250, originalPhrase:'discerner of the thoughts and intents of the heart', phrase:'discerner of the thoughts', expectedCorpusVerse:[58,4,12], expected:'Heb 4:12' },
  { sourcePoint:250, originalPhrase:'discerner of the thoughts and intents of the heart', phrase:'intents of the heart', expectedCorpusVerse:[58,4,12], expected:'Heb 4:12' },
  { sourcePoint:151, originalPhrase:'be sincere and without offence', phrase:'be sincere', expectedCorpusVerse:[50,1,10], expected:'Phl 1:10' },
  { sourcePoint:151, originalPhrase:'be sincere and without offence', phrase:'without offence', expectedCorpusVerse:[50,1,10], expected:'Phl 1:10' },
  { sourcePoint:157, originalPhrase:'be blameless and harmless', phrase:'be blameless', expectedCorpusVerse:[50,2,15], expected:'Phl 2:15' },
  { sourcePoint:197, originalPhrase:'good word and work', phrase:'good word', expectedCorpusVerse:[53,2,17], expected:'2Th 2:17' },
  { sourcePoint:209, originalPhrase:'everlasting consolation and good hope', phrase:'everlasting consolation', expectedCorpusVerse:[53,2,16], expected:'2Th 2:16' },
  { sourcePoint:209, originalPhrase:'everlasting consolation and good hope', phrase:'good hope', expectedCorpusVerse:[53,2,16], expected:'2Th 2:16' },
  { sourcePoint:20, originalPhrase:'the law of sin and death', phrase:'the law of sin', expectedCorpusVerse:[45,8,2], expected:'Rom 8:2' },
  { sourcePoint:52, originalPhrase:'joy and peace in believing', phrase:'peace in believing', expectedCorpusVerse:[45,15,13], expected:'Rom 15:13' },
  { sourcePoint:151, originalPhrase:'be sincere and without offence till the day of christ', phrase:'without offence till the day of christ', expectedCorpusVerse:[50,1,10], expected:'Phl 1:10' },
  { sourcePoint:152, originalPhrase:'which are by jesus christ unto the glory and praise of god', phrase:'which are by jesus christ', expectedCorpusVerse:[50,1,11], expected:'Phl 1:11' },
  { sourcePoint:157, originalPhrase:'be blameless and harmless the sons of god', phrase:'the sons of god', expectedCorpusVerse:[50,2,15], expected:'Phl 2:15' },
  { sourcePoint:175, originalPhrase:'holy and unblameable and unreproveable in his sight', phrase:'unreproveable in his sight', expectedCorpusVerse:[51,1,22], expected:'Col 1:22' },
  { sourcePoint:197, originalPhrase:'in every good word and work', phrase:'in every good word', expectedCorpusVerse:[53,2,17], expected:'2Th 2:17' },
  { sourcePoint:209, originalPhrase:'everlasting consolation and good hope through grace', phrase:'good hope through grace', expectedCorpusVerse:[53,2,16], expected:'2Th 2:16' }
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
  const outputDir = path.join(process.cwd(), 'artifacts', 'holy-spirit-and-filtered-follow-up');
  fs.mkdirSync(outputDir, { recursive:true });
  fs.appendFileSync(path.join(outputDir, 'results.jsonl'), JSON.stringify(result) + '\n');
  console.log('HOLY_SPIRIT_AND_FILTERED_PHRASE_RESULT ' + JSON.stringify(result));
  expect(expectedFound, 'BLB results must include ' + item.expected).toBeTruthy();
  return result;
}

for (const item of exactKjvFollowUps) {
  test('Exact KJV phrase follow-up — point ' + item.sourcePoint + ' — ' + item.phrase, async ({ page }) => {
    test.setTimeout(120000);
    console.log('HOLY_SPIRIT_EXACT_REJECTED_PHRASE_START ' + JSON.stringify(item));
    await searchExactKjvPhrase(page, item);
  });
}
