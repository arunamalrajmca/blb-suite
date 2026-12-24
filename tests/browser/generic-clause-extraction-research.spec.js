const { test, expect } = require('./fixtures');
const { installGenericClauseExtractionResearch } = require('../fixtures/generic-clause-extraction-research');

test('generic clause research compares whole-selection and context-unit extraction', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async installer => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    installer();
    return compareGenericClauseExtraction(
      'An unrelated article discusses a difficult question. The just shall live by faith.\n\nReaders may also consider that he gave his only begotten Son.'
    );
  }, installGenericClauseExtractionResearch);

  expect(result.units.length).toBeGreaterThan(1);
  expect(result.candidates.length).toBeGreaterThan(0);
  expect(result.candidates.every(item => item.reviewStatus === 'PENDING')).toBe(true);
  expect(result.candidates.every(item => item.provenance.length > 0)).toBe(true);
  expect(result.reviewQueue).toHaveLength(result.candidates.length);
  expect(result.candidates.some(item => item.phrase.includes('live by faith'))).toBe(true);
  expect(result.candidates.some(item => item.phrase.includes('only begotten son'))).toBe(true);
});

test('generic clause research preserves conjunctions and source context', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async installer => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    installer();
    return compareGenericClauseExtraction(
      'The article explains that grace and peace are central themes. The just shall live by faith.'
    );
  }, installGenericClauseExtractionResearch);

  expect(result.source).toContain('grace and peace');
  expect(result.units.some(unit => unit.includes('grace and peace'))).toBe(true);
  expect(result.candidates.every(item => item.sourceExcerpt.length > 0)).toBe(true);
  expect(result.candidates.some(item => item.provenance.includes('whole-enhanced'))).toBe(true);
});

test('generic clause research returns an empty review queue for unrelated prose', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async installer => {
    await ensureKjvVerseCorpusLoaded();
    await ensureKjvPhraseIndexLoaded();
    installer();
    return compareGenericClauseExtraction(
      'This article compares publishing methods, archival systems, and modern research workflows.'
    );
  }, installGenericClauseExtractionResearch);

  expect(result.candidates).toEqual([]);
  expect(result.reviewQueue).toEqual([]);
});
