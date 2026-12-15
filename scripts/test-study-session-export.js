const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'extension', 'study-session-export.js'), 'utf8');
const context = { Map, Set, String, Number, Array, RegExp, btoa: value => Buffer.from(value, 'binary').toString('base64') };
vm.createContext(context);
vm.runInContext(source, context);

const helpers = context.BLBStudySessionExport.createStudySessionExportHelpers({
  studyBookCanonicalKey(value) {
    const normalized = String(value || '').trim().toLowerCase();
    if (normalized === 'psalm' || normalized === 'psalms') return 'psalms';
    return normalized;
  },
  studyBookDisplayName(value) {
    const normalized = String(value || '').trim().toLowerCase();
    if (normalized === 'psalm' || normalized === 'psalms') return 'Psalms';
    if (normalized === 'john') return 'John';
    return normalized ? normalized[0].toUpperCase() + normalized.slice(1) : '';
  },
  sortStudyRefs(refs) {
    return [...refs].sort((a, b) =>
      (a.bookNumber - b.bookNumber) || (a.chapter - b.chapter) ||
      ((a.from == null ? 0 : a.from) - (b.from == null ? 0 : b.from)) ||
      ((a.to == null ? 0 : a.to) - (b.to == null ? 0 : b.to)) ||
      String(a.version || 'kjv').localeCompare(String(b.version || 'kjv'))
    );
  }
});

// Session metadata with embedded newlines or record markers must not create
// phantom sessions or overwrite the original date/title.
const metadataContent = helpers.studySessionText({
  title:'Grace\nDATE: forged\nSESSION: injected', date:'legacy\nSESSION: injected',
  refs:[], strongs:['H430', 'G3056'], searchTerms:[], notes:[]
});
const metadataPdf = Buffer.from(helpers.buildStudySessionsPdf(metadataContent), 'base64').toString('binary');
assert.ok(metadataPdf.includes('Grace DATE: forged SESSION: injected'), 'embedded title lines must remain within one title');
assert.ok(metadataPdf.includes('Date legacy SESSION: injected'), 'embedded date lines must remain within one date');
assert.ok(metadataPdf.includes('H430') && metadataPdf.includes('G3056'), 'Strong\'s values must still render');

assert.equal(helpers.displayStudyDate('2026-10-27'), '10/27/2026');
assert.equal(helpers.displayStudyDate('legacy-date'), 'legacy-date');
assert.equal(helpers.parseStudyFilter(' Topic: Grace ', 'topic'), 'Grace');
assert.equal(helpers.parseStudyFilter('date: 2026-10-27', 'date'), '2026-10-27');
assert.equal(helpers.parseStudyFilter('other: Grace', 'topic'), '');

const sessions = [
  { title: 'Grace', date: '2026-10-27' },
  { title: 'grace', date: '2026-10-28' },
  { title: 'Prayer', date: '2026-10-27' },
  { title: 'Grace', date: '2026-10-28' }
];
assert.deepEqual(Array.from(helpers.filterStudySessions(sessions, 'topic: GRACE')), [sessions[0], sessions[1], sessions[3]]);
assert.deepEqual(Array.from(helpers.filterStudySessions(sessions, 'date: 2026-10-27')), [sessions[0], sessions[2]]);
assert.deepEqual(Array.from(helpers.studySessionTopics([
  { title: ' Grace ' }, { title: 'grace' }, { title: 'Uncategorized' }, { title: '' }, { title: 'Prayer' }
])), ['Grace', 'Prayer']);

const exported = helpers.studySessionText({
  title: 'Grace', date: '2026-10-27',
  refs: [
    { book: 'Psalm', bookNumber: 19, chapter: 12, from: 6, to: 7, text: 'Psalm 12:6-7' },
    { book: 'Psalms', bookNumber: 19, chapter: 12, from: 6, to: 7, text: 'Psalms 12:6-7' },
    { book: 'John', bookNumber: 43, chapter: 3, from: 16, to: 16, version: 'kjv', text: 'John 3:16' },
    { book: 'John', bookNumber: 43, chapter: 3, from: 16, to: 16, version: 'asv', text: 'John 3:16 ASV' }
  ],
  strongs: ['H430'], searchTerms: ['grace', 'mercy'], notes: ['Jesus', 'Jesus Christ', 'Prayer']
});
assert.match(exported, /DATE_JSON: "10\/27\/2026"/);
assert.equal((exported.match(/BOOK: Psalms/g) || []).length, 1, 'Psalm/Psalms aliases should share one book group');
assert.match(exported, /REFS: 12:6-7 \(KJV\)/);
assert.match(exported, /BOOK: John\nREFS: 3:16 \(ASV\), 3:16 \(KJV\)/);
assert.equal((exported.match(/3:16/g) || []).length, 2, 'the same reference in different Bible versions must remain distinct');
assert.equal((exported.match(/12:6-7/g) || []).length, 1, 'duplicate references should be removed');
assert.match(exported, /STRONG_JSON: \"H430\"/);
assert.match(exported, /SEARCH_TERM_JSON: "grace"/);
assert.match(exported, /NOTE_JSON: "Jesus Christ"/);
assert.match(exported, /NOTE_JSON: "Prayer"/);

// Values containing separators, quotes, backslashes, or line breaks must not
// be split into unrelated records or silently truncated during PDF parsing.
const specialSearchTerm = 'grace | mercy, "faith"\ncontinued';
const specialNote = 'First paragraph\nSecond paragraph with NOTE: text and \\ path';
const specialContent = helpers.studySessionText({
  title:'Round Trip', date:'2026-10-27', refs:[], strongs:[],
  searchTerms:[specialSearchTerm], notes:[specialNote]
});
const specialPdf = Buffer.from(helpers.buildStudySessionsPdf(specialContent), 'base64').toString('binary');
assert.ok(specialPdf.includes('grace | mercy, "faith" continued'), 'search-term delimiters and embedded newlines must remain text');
assert.ok(specialPdf.includes('First paragraph Second paragraph with NOTE: text and \\\\ path'), 'multiline notes and marker-like text must survive parsing');
assert.doesNotMatch(exported, /NOTE: Jesus\n/);
assert.doesNotMatch(exported, /REFS: Psalm 12:6-7/);

const pdf = helpers.buildStudySessionsPdf(['TITLE: Grace', exported].join('\n'));
assert.match(pdf, /^[A-Za-z0-9+/]+=*$/, 'PDF builder should return base64 data');
assert.ok(Buffer.from(pdf, 'base64').subarray(0, 8).toString('ascii').startsWith('%PDF-'), 'decoded export should be a PDF');
const decodedPdf = Buffer.from(pdf, 'base64').toString('binary');
assert.ok(decodedPdf.includes('3:16 \\(ASV\\)'), 'the PDF should visibly identify the ASV reference');
assert.ok(decodedPdf.includes('3:16 \\(KJV\\)'), 'the PDF should visibly identify the KJV reference');


// A single imported/legacy note can be longer than one PDF page. Its wrapped
// lines must continue on later pages instead of being drawn below the footer.
const longNote = Array.from({length:180}, (_,i) => `LongNoteSegment${i}`).join(' ');
const longNotePdf = Buffer.from(helpers.buildStudySessionsPdf(
  helpers.studySessionText({title:'Long Note',date:'2026-10-27',refs:[],strongs:[],searchTerms:[],notes:[longNote]})
), 'base64').toString('binary');
const notePages = [...longNotePdf.matchAll(/<< \/Length \d+ >>\nstream\n([\s\S]*?)\nendstream/g)]
  .map(match => match[1])
  .filter(stream => stream.includes('LongNoteSegment'));
assert.ok(notePages.length >= 2, 'a long note should continue across PDF pages');

// Every generated page, including continuation pages, must include the footer.
// Page numbers are document-wide and continue across topic boundaries.
const multiTopicContent = [
  helpers.studySessionText({title:'First Topic',date:'2026-10-27',refs:[],strongs:[],searchTerms:[],notes:[longNote]}),
  helpers.studySessionText({title:'Second Topic',date:'2026-10-28',refs:[],strongs:[],searchTerms:[],notes:['Short note']})
].join('\n');
const multiTopicPdf = Buffer.from(helpers.buildStudySessionsPdf(multiTopicContent), 'base64').toString('binary');
const multiTopicPages = [...multiTopicPdf.matchAll(/<< \/Length \d+ >>\nstream\n([\s\S]*?)\nendstream/g)]
  .map(match => match[1]);
assert.ok(multiTopicPages.length >= 3, 'the multi-topic fixture should span multiple pages');
assert.ok(multiTopicPages.some(stream => stream.includes('Tj\n0 Tw\nET')), 'justified text must restore normal word spacing after drawing');
for (let i = 0; i < multiTopicPages.length; i++) {
  assert.ok(multiTopicPages[i].includes('(KJV SCRIPTURE TOOLS - BIBLE STUDY) Tj'), `page ${i+1} must include the footer`);
  assert.ok(multiTopicPages[i].includes('BT\n0 Tw\n/F3 8 Tf'), `page ${i+1} must reset word spacing before footer text`);
  assert.ok(multiTopicPages[i].includes(`507 41 Td\n(${i+1}) Tj`), `page ${i+1} must use its document-wide page number`);
}


// Search-term history is uncapped; a long imported list must continue across pages.
const longSearchTerms = Array.from({length:180}, (_,i) => `SearchTermSegment${i}`);
const longSearchPdf = Buffer.from(helpers.buildStudySessionsPdf(
  helpers.studySessionText({title:'Long Search Terms',date:'2026-10-27',refs:[],strongs:[],searchTerms:longSearchTerms,notes:[]})
), 'base64').toString('binary');
const searchTermPages = [...longSearchPdf.matchAll(/<< \/Length \d+ >>\nstream\n([\s\S]*?)\nendstream/g)]
  .map(match => match[1])
  .filter(stream => stream.includes('SearchTermSegment'));
assert.ok(searchTermPages.length >= 2, 'long search-term history should continue across PDF pages');

// One book with an oversized imported reference list must split its table row
// across pages instead of drawing the complete row below the printable area.
const manyBookRefs = Array.from({length:1200}, (_,i) => ({
  book:'John', bookNumber:43, chapter:3, from:i+1, to:i+1, version:'kjv'
}));
const longReferencesPdf = Buffer.from(helpers.buildStudySessionsPdf(
  helpers.studySessionText({title:'Long References',date:'2026-10-27',refs:manyBookRefs,strongs:[],searchTerms:[],notes:[]})
), 'base64').toString('binary');
const referencePages = [...longReferencesPdf.matchAll(/<< \/Length \d+ >>\nstream\n([\s\S]*?)\nendstream/g)]
  .map(match => match[1])
  .filter(stream => stream.includes('(3:'));
assert.ok(referencePages.length >= 2, 'a single book with a long reference list should continue across PDF pages');
assert.ok(longReferencesPdf.includes('3:1200'), 'the final reference should not be dropped while paginating');

// Very large Strong's lists must paginate within the printable page area.
const manyStrongs = Array.from({length:1200}, (_,i) => `G${i+1}`);
const longStrongsPdf = Buffer.from(helpers.buildStudySessionsPdf(
  helpers.studySessionText({title:'Long Strong\'s List',date:'2026-10-27',refs:[],strongs:manyStrongs,searchTerms:[],notes:[]})
), 'base64').toString('binary');
const strongsPages = [...longStrongsPdf.matchAll(/<< \/Length \d+ >>\nstream\n([\s\S]*?)\nendstream/g)]
  .map(match => match[1])
  .filter(stream => stream.includes('G - Greek'));
assert.ok(strongsPages.length >= 2, 'a long Strong\'s list should continue across PDF pages');
assert.ok(longStrongsPdf.includes('G1200'), 'the final Strong\'s number should be retained');


// Long unbroken imported words must wrap instead of exceeding the printable width.
const longToken = 'W'.repeat(2000);
const longTokenPdf = Buffer.from(helpers.buildStudySessionsPdf(
  helpers.studySessionText({title:'Long Token',date:'2026-10-27',refs:[],strongs:[],searchTerms:[],notes:[longToken]})
), 'base64').toString('binary');
const tokenLines = [...longTokenPdf.matchAll(/\((W+)\) Tj/g)].map(match => match[1]);
assert.ok(tokenLines.length > 1, 'a long unbroken note should wrap across multiple rendered lines');
assert.ok(tokenLines.every(line => line.length < 120), 'unbroken note lines should stay within the printable text width');

// Long topic titles and legacy date strings must wrap inside the page header.
const longHeaderTitle = 'T'.repeat(180);
const longHeaderDate = 'D'.repeat(180);
const longHeaderPdf = Buffer.from(helpers.buildStudySessionsPdf(
  helpers.studySessionText({title:longHeaderTitle,date:longHeaderDate,refs:[],strongs:[],searchTerms:[],notes:[]})
), 'base64').toString('binary');
const headerTitleLines = [...longHeaderPdf.matchAll(/\((T+)\) Tj/g)].map(match => match[1]);
const headerDateLines = [...longHeaderPdf.matchAll(/\((?:Date  )?(D+)\) Tj/g)].map(match => match[1]);
assert.ok(headerTitleLines.length > 1, 'long topic titles should wrap in the PDF page header');
assert.equal(headerTitleLines.join(''), longHeaderTitle, 'wrapping should preserve the complete topic title');
assert.ok(headerTitleLines.every(line => line.length < 80), 'topic title lines should stay within the printable width');
assert.ok(headerDateLines.length > 1, 'long legacy date strings should wrap in the PDF page header');

// Older intermediate records remain readable after the JSON-record migration.
const legacyPdf = Buffer.from(helpers.buildStudySessionsPdf([
  'SESSION: Legacy topic', 'DATE: 10/27/2026', 'BOOK: John', 'REFS: 3:16',
  'STRONGS: H430, G3056', 'SEARCH_TERMS: grace | mercy', 'NOTES:', 'NOTE: Legacy note'
].join('\n')), 'base64').toString('binary');
assert.ok(legacyPdf.includes('Legacy topic') && legacyPdf.includes('10/27/2026'), 'legacy session/date records should remain readable');
assert.ok(legacyPdf.includes('H430') && legacyPdf.includes('G3056'), 'legacy Strong\'s records should remain readable');
assert.ok(legacyPdf.includes('grace, mercy') && legacyPdf.includes('Legacy note'), 'legacy search terms and notes should remain readable');

console.log('PASS: Study Sessions formatting, filtering, aliases, duplicate references, notes, and PDF contracts');