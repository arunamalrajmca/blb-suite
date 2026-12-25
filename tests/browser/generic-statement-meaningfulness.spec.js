const { test, expect } = require('./fixtures');
const { installGenericClauseExtractionResearch } = require('../fixtures/generic-clause-extraction-research');

const makeEvaluator = () => new Function('selectionText', `
  const installGenericClauseExtractionResearch = ${installGenericClauseExtractionResearch.toString()};
  installGenericClauseExtractionResearch();
  return (async () => {
    await ensureKjvVerseCorpusLoaded();
    return discoverGenericClauseCandidates(selectionText);
  })();
`);

test('short grammatical clauses can produce exact KJV Criteria queries', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'God is love.');
  const candidate = result.candidates.find(item => item.criteriaQuery === '"god is love"');

  expect(result.units).toEqual(['God is love']);
  expect(result.unitEvaluations[0].evaluations[0].grammaticality.accepted).toBe(true);
  expect(candidate).toBeTruthy();
  expect(candidate.wordCount).toBe(3);
  expect(candidate.criteriaQuery).toBe('"god is love"');
  expect(candidate.matchingVerses.map(item => item.id)).toEqual(
    expect.arrayContaining(['62:4:8','62:4:16'])
  );
  expect(candidate.matchingVerses).toHaveLength(2);
});

test('grammatical acceptance is independent of word count and semantic completeness', async ({ extensionWorker }) => {
  const short = await extensionWorker.evaluate(makeEvaluator(), 'God is love.');
  const longer = await extensionWorker.evaluate(makeEvaluator(), 'For God so loved the world.');
  const shortAssessment = short.unitEvaluations[0].evaluations[0].grammaticality;
  const longAssessment = longer.unitEvaluations[0].evaluations[0].grammaticality;

  expect(shortAssessment.accepted).toBe(true);
  expect(shortAssessment.wordCount).toBe(3);
  expect(longAssessment.accepted).toBe(true);
  expect(longer.candidates.some(item => item.criteriaQuery === '"for god so loved the world"')).toBe(true);
});

test('a grammatical clause is not rejected merely because it feels semantically incomplete', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'God is.');
  const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;

  expect(assessment.accepted).toBe(true);
  expect(assessment.form).toBe('clause');
});

test('grammatical fragments and dependent clauses are accepted without semantic-completeness requirements', async ({ extensionWorker }) => {
  const cases = [
    ['God is.', 'clause'],
    ['The faithful servant of God.', 'noun-phrase'],
    ['The man who walked away.', 'relative-clause-phrase'],
    ['Because God is love.', 'clause'],
    ['Although the Lord is faithful.', 'clause'],
    ['That God is love.', 'clause'],
    ['The blue house sings loudly.', 'clause'],
    ['By grace are ye saved.', 'clause']
  ];
  for (const [selection, expectedForm] of cases) {
    const result = await extensionWorker.evaluate(makeEvaluator(), selection);
    expect(result.unitEvaluations[0].evaluations[0].grammaticality, selection).toMatchObject({
      accepted: true,
      form: expectedForm
    });
  }
});

test('an introductory content-clause that is not mislabeled as a relative clause', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'That God is love.');
  expect(result.unitEvaluations[0].evaluations[0].grammaticality).toMatchObject({
    accepted: true,
    form: 'clause'
  });
});

test('a stranded preposition in a grammatical relative construction is not rejected by a suffix blacklist', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'The man I spoke to.');
  expect(result.unitEvaluations[0].evaluations[0].grammaticality.accepted).toBe(true);
});

test('unmistakably dangling coordinators and determiners are rejected', async ({ extensionWorker }) => {
  for (const selection of ['God is love and.', 'The faithful servant of the.']) {
    const result = await extensionWorker.evaluate(makeEvaluator(), selection);
    expect(result.unitEvaluations[0].evaluations[0].grammaticality).toMatchObject({
      accepted: false,
      reason: 'dangling-structural-word'
    });
  }
});

test('a grammatical construction without a sufficiently distinctive KJV match is not forced into a Criteria query', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'The committee reviewed the archive.');
  const assessment = result.unitEvaluations[0].evaluations[0];

  expect(assessment.grammaticality.accepted).toBe(true);
  expect(assessment.searchability.searchable).toBe(false);
  expect(result.candidates).toEqual([]);
  expect(result.reviewQueue).toEqual([]);
});

test('long selections can contain multiple grammatical constructions without a length ceiling', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(),
    'An unrelated introduction describes the historical setting. God is love. For God so loved the world. A final sentence discusses the publication history.');

  expect(result.units).toHaveLength(4);
  expect(result.candidates.some(item => item.criteriaQuery === '"god is love"')).toBe(true);
  expect(result.candidates.some(item => item.criteriaQuery === '"for god so loved the world"')).toBe(true);
  expect(result.candidates.every(item => item.reviewStatus === 'PENDING')).toBe(true);
});
test('dependent clauses are accepted as grammatical constructions without requiring independent meaning', async ({ extensionWorker }) => {
  const cases = ['Because God is love.', 'Although the Lord is faithful.', 'That God is love.'];
  for (const input of cases) {
    const result = await extensionWorker.evaluate(makeEvaluator(), input);
    const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;
    expect(assessment.accepted, input).toBe(true);
  }
});

test('a dependent introduction with a main clause remains grammatically acceptable', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'Because God is love, we rejoice.');
  const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;

  expect(assessment.accepted).toBe(true);
  expect(assessment.form).toBe('clause');
});

test('questions and recognizable imperatives are assessed as grammatical forms', async ({ extensionWorker }) => {
  const question = await extensionWorker.evaluate(makeEvaluator(), 'Who is the King?');
  const imperative = await extensionWorker.evaluate(makeEvaluator(), 'Rejoice in the Lord.');

  expect(question.unitEvaluations[0].evaluations[0].grammaticality.accepted).toBe(true);
  expect(imperative.unitEvaluations[0].evaluations[0].grammaticality.accepted).toBe(true);
  expect(imperative.unitEvaluations[0].evaluations[0].grammaticality.predicateType).toBe('imperative');
});

test('a grammatically structured noun phrase is accepted without a finite predicate', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'The faithful servant of God.');
  const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;

  expect(assessment.accepted).toBe(true);
  expect(assessment.form).toBe('noun-phrase');
});
test('inverted predicates and yes-no questions retain grammatical structure', async ({ extensionWorker }) => {
  const inverted = await extensionWorker.evaluate(makeEvaluator(), 'By grace are ye saved.');
  const question = await extensionWorker.evaluate(makeEvaluator(), 'Is God love?');
  const invertedAssessment = inverted.unitEvaluations[0].evaluations[0].grammaticality;
  const questionAssessment = question.unitEvaluations[0].evaluations[0].grammaticality;

  expect(invertedAssessment.accepted).toBe(true);
  expect(questionAssessment.accepted).toBe(true);
});

test('a prepositional phrase alone is not mistaken for the subject of an inverted clause', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'By grace are saved.');
  const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;

  expect(assessment.accepted).toBe(false);
  expect(assessment.reason).toBe('invalid-clause-subject-order');
});

test('a relative-clause phrase is accepted without requiring an independent main clause', async ({ extensionWorker }) => {
  const fragment = await extensionWorker.evaluate(makeEvaluator(), 'The man who walked away.');
  const complete = await extensionWorker.evaluate(makeEvaluator(), 'The man who walked away is wise.');
  const fragmentAssessment = fragment.unitEvaluations[0].evaluations[0].grammaticality;
  const completeAssessment = complete.unitEvaluations[0].evaluations[0].grammaticality;

  expect(fragmentAssessment.accepted).toBe(true);
  expect(fragmentAssessment.form).toBe('relative-clause-phrase');
  expect(fragment.candidates).toEqual([]);
  expect(completeAssessment.accepted).toBe(true);
  expect(completeAssessment.form).toBe('clause');
});

test('malformed lexical-predicate and auxiliary order is rejected', async ({ extensionWorker }) => {
  for (const input of ['God love is.', 'Love God is.']) {
    const result = await extensionWorker.evaluate(makeEvaluator(), input);
    const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;
    expect(assessment.accepted, input).toBe(false);
    expect(assessment.reason).toBe('malformed-predicate-order');
  }
});

test('grammatical but semantically unusual clauses are not rejected for lacking sensible meaning', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'The blue house sings loudly.');
  const assessment = result.unitEvaluations[0].evaluations[0].grammaticality;

  expect(assessment.accepted).toBe(true);
  expect(assessment.form).toBe('clause');
});
