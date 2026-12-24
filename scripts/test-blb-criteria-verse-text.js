'use strict';

const assert = require('node:assert/strict');
const {
  extractVerseTextSegments,
  countExactPhraseVerseMatches
} = require('./lib/blb-criteria-verse-text');

const singleVerseBody = [
  'PRIMARY RESULTS',
  'WORD SEARCH:',
  'we are buried with him by baptism into death',
  'occurs 1 time in 1 verse in the KJV.',
  'TOOLS',
  'Rom 6:4',
  'Therefore we are buried with him by baptism into death: that like as Christ was raised up from the dead.',
  'Sponsors',
  'PARTNER WITH THE BLB   (DISCLAIMER)'
].join('\n');

const single = extractVerseTextSegments(singleVerseBody, ['Rom 6:4']);
assert.equal(single.length, 1);
assert.match(single[0].verseText, /we are buried with him by baptism into death/i);
assert.equal(countExactPhraseVerseMatches(single, 'we are buried with him by baptism into death'), 1);

const twoVerseBody = [
  'PRIMARY RESULTS',
  'WORD SEARCH:',
  'put on the new man',
  'occurs 2 times in 2 verses in the KJV.',
  'TOOLS',
  'Eph 4:24',
  'And that ye put on the new man, which after God is created in righteousness and true holiness.',
  'TOOLS',
  'Col 3:10',
  'And have put on the new man, which is renewed in knowledge after the image of him that created him:',
  'Sponsors'
].join('\n');

const two = extractVerseTextSegments(twoVerseBody, ['Eph 4:24', 'Col 3:10']);
assert.equal(two.length, 2);
assert.equal(countExactPhraseVerseMatches(two, 'put on the new man'), 2);

const oneOfTwo = extractVerseTextSegments(twoVerseBody, ['Eph 4:24', 'Col 3:10'])
  .map(row => ({ ...row, verseText: row.reference === 'Eph 4:24' ? row.verseText : 'No matching words here.' }));
assert.equal(countExactPhraseVerseMatches(oneOfTwo, 'put on the new man'), 1);

const queryTitleOnly = [
  'PRIMARY RESULTS',
  'WORD SEARCH:',
  'phrase appears only in query title',
  'occurs 1 time in 1 verse in the KJV.',
  'TOOLS',
  'Rom 1:1',
  'Paul, a servant of Jesus Christ, called to be an apostle, separated unto the gospel of God,'
].join('\n');
const titleOnly = extractVerseTextSegments(queryTitleOnly, ['Rom 1:1']);
assert.equal(countExactPhraseVerseMatches(titleOnly, 'phrase appears only in query title'), 0);

const noResult = extractVerseTextSegments('PRIMARY RESULTS\nNo results found.', ['Rom 1:1']);
assert.equal(countExactPhraseVerseMatches(noResult, 'anything'), 0);

console.log('BLB verse-body phrase extraction tests passed.');
