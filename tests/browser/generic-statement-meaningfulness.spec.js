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

test('short complete statements are meaningful and can produce exact KJV Criteria queries', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'God is love.');
  const candidate = result.candidates.find(item => item.criteriaQuery === '"god is love"');

  expect(result.units).toEqual(['God is love']);
  expect(result.unitEvaluations[0].evaluations[0].meaningfulness.accepted).toBe(true);
  expect(candidate).toBeTruthy();
  expect(candidate.wordCount).toBe(3);
  expect(candidate.criteriaQuery).toBe('"god is love"');
  expect(candidate.matchingVerses.map(item => item.id)).toEqual(
    expect.arrayContaining(['62:4:8','62:4:16'])
  );
  expect(candidate.matchingVerses).toHaveLength(2);
});

test('statement meaningfulness is not determined by a minimum word count', async ({ extensionWorker }) => {
  const short = await extensionWorker.evaluate(makeEvaluator(), 'God is love.');
  const longer = await extensionWorker.evaluate(makeEvaluator(), 'For God so loved the world.');
  const shortAssessment = short.unitEvaluations[0].evaluations[0].meaningfulness;
  const longAssessment = longer.unitEvaluations[0].evaluations[0].meaningfulness;

  expect(shortAssessment.accepted).toBe(true);
  expect(shortAssessment.wordCount).toBe(3);
  expect(longAssessment.accepted).toBe(true);
  expect(longer.candidates.some(item => item.criteriaQuery === '"for god so loved the world"')).toBe(true);
});

test('grammatical fragments are not treated as complete statements merely because they are short', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'God is.');
  const assessment = result.unitEvaluations[0].evaluations[0].meaningfulness;

  expect(assessment.accepted).toBe(false);
  expect(assessment.reason).toBe('incomplete-ending');
  expect(result.candidates).toEqual([]);
});

test('a meaningful statement without a sufficiently distinctive KJV match is not forced into a Criteria query', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'The committee reviewed the archive.');
  const assessment = result.unitEvaluations[0].evaluations[0];

  expect(assessment.meaningfulness.accepted).toBe(true);
  expect(assessment.searchability.searchable).toBe(false);
  expect(result.candidates).toEqual([]);
  expect(result.reviewQueue).toEqual([]);
});

test('long selections can contain multiple independently meaningful statements without a length ceiling', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(),
    'An unrelated introduction describes the historical setting. God is love. For God so loved the world. A final sentence discusses the publication history.');

  expect(result.units).toHaveLength(4);
  expect(result.candidates.some(item => item.criteriaQuery === '"god is love"')).toBe(true);
  expect(result.candidates.some(item => item.criteriaQuery === '"for god so loved the world"')).toBe(true);
  expect(result.candidates.every(item => item.reviewStatus === 'PENDING')).toBe(true);
});
test('dependent clauses are not accepted as standalone meaningful statements', async ({ extensionWorker }) => {
  const cases = ['Because God is love.', 'Although the Lord is faithful.', 'That God is love.'];
  for (const input of cases) {
    const result = await extensionWorker.evaluate(makeEvaluator(), input);
    const assessment = result.unitEvaluations[0].evaluations[0].meaningfulness;
    expect(assessment.accepted, input).toBe(false);
    expect(result.candidates, input).toEqual([]);
  }
});

test('a dependent introduction with a complete main clause remains meaningful', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'Because God is love, we rejoice.');
  const assessment = result.unitEvaluations[0].evaluations[0].meaningfulness;

  expect(assessment.accepted).toBe(true);
  expect(assessment.predicateType).toBe('main-clause-after-dependent-introduction');
});

test('questions and recognizable imperatives are assessed as complete thoughts', async ({ extensionWorker }) => {
  const question = await extensionWorker.evaluate(makeEvaluator(), 'Who is the King?');
  const imperative = await extensionWorker.evaluate(makeEvaluator(), 'Rejoice in the Lord.');

  expect(question.unitEvaluations[0].evaluations[0].meaningfulness.accepted).toBe(true);
  expect(imperative.unitEvaluations[0].evaluations[0].meaningfulness.accepted).toBe(true);
  expect(imperative.unitEvaluations[0].evaluations[0].meaningfulness.predicateType).toBe('imperative');
});

test('a fragment with a subject but no finite predicate is not accepted', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'The faithful servant of God.');
  const assessment = result.unitEvaluations[0].evaluations[0].meaningfulness;

  expect(assessment.accepted).toBe(false);
  expect(assessment.reason).toBe('no-finite-predicate');
});
test('inverted predicates and yes-no questions retain their grammatical subject', async ({ extensionWorker }) => {
  const inverted = await extensionWorker.evaluate(makeEvaluator(), 'By grace are ye saved.');
  const question = await extensionWorker.evaluate(makeEvaluator(), 'Is God love?');
  const invertedAssessment = inverted.unitEvaluations[0].evaluations[0].meaningfulness;
  const questionAssessment = question.unitEvaluations[0].evaluations[0].meaningfulness;

  expect(invertedAssessment.accepted).toBe(true);
  expect(questionAssessment.accepted).toBe(true);
});

test('a prepositional phrase alone is not mistaken for the subject of an inverted predicate', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(makeEvaluator(), 'By grace are saved.');
  const assessment = result.unitEvaluations[0].evaluations[0].meaningfulness;

  expect(assessment.accepted).toBe(false);
  expect(assessment.reason).toBe('no-subject-for-predicate');
});

test('a relative clause inside a noun phrase does not make the selection an independent statement', async ({ extensionWorker }) => {
  const fragment = await extensionWorker.evaluate(makeEvaluator(), 'The man who walked away.');
  const complete = await extensionWorker.evaluate(makeEvaluator(), 'The man who walked away is wise.');
  const fragmentAssessment = fragment.unitEvaluations[0].evaluations[0].meaningfulness;
  const completeAssessment = complete.unitEvaluations[0].evaluations[0].meaningfulness;

  expect(fragmentAssessment.accepted).toBe(false);
  expect(fragmentAssessment.reason).toBe('relative-clause-without-independent-main-predicate');
  expect(fragment.candidates).toEqual([]);
  expect(completeAssessment.accepted).toBe(true);
});
