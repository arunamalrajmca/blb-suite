'use strict';

const STOP_HEADINGS = new Set([
  'sponsors',
  'partner with the blb disclaimer',
  'search results in other versions',
  'search results by book',
  'blb searches',
  'multi verse retrieval',
  'lets connect'
]);

function normalizePhraseText(value) {
  return String(value || '').toLowerCase().match(/[a-z0-9]+/g)?.join(' ') || '';
}

function normalizeReference(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function extractVerseTextSegments(bodyText, references) {
  const lines = String(bodyText || '').split(/\r?\n/).map(line => line.trim());
  const summaryIndex = lines.findIndex(line =>
    /^(?:occurs?\s+)?[\d,]+\s+(?:occurrences?|times?)\s+in\s+[\d,]+\s+verses?\s+in\s+the\s+kjv[.,]?$/i.test(line)
  );
  const primaryIndex = lines.findIndex(line => /^primary results$/i.test(line));
  const searchStart = summaryIndex >= 0 ? summaryIndex + 1 : Math.max(0, primaryIndex + 1);
  const referenceIndexes = references.map(reference => {
    const target = normalizeReference(reference);
    for (let index = searchStart; index < lines.length; index += 1) {
      if (normalizeReference(lines[index]) === target) return index;
    }
    return -1;
  });

  return references.map((reference, position) => {
    const headerIndex = referenceIndexes[position];
    if (headerIndex < 0) return { reference, verseText: '' };

    let endIndex = lines.length;
    for (let index = 0; index < referenceIndexes.length; index += 1) {
      if (referenceIndexes[index] > headerIndex && referenceIndexes[index] < endIndex) {
        endIndex = referenceIndexes[index];
      }
    }
    for (let index = headerIndex + 1; index < endIndex; index += 1) {
      if (STOP_HEADINGS.has(normalizePhraseText(lines[index]))) {
        endIndex = index;
        break;
      }
    }

    const verseText = lines.slice(headerIndex + 1, endIndex)
      .filter(line => line && !/^tools$/i.test(line))
      .join(' ')
      .trim();
    return { reference, verseText };
  });
}

function countExactPhraseVerseMatches(verseRows, phrase) {
  const normalizedPhrase = normalizePhraseText(phrase);
  if (!normalizedPhrase) return 0;
  return (verseRows || []).filter(row =>
    normalizePhraseText(row.verseText).includes(normalizedPhrase)
  ).length;
}

module.exports = {
  normalizePhraseText,
  extractVerseTextSegments,
  countExactPhraseVerseMatches
};
