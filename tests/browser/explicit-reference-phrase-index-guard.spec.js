const { test, expect } = require('./fixtures');

test('explicit-reference residual prose defers the phrase index while ordinary phrase search loads it', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const explicitReferenceResidual = await classifySelectionForBlb(
      'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.'
    );
    const afterExplicitReferenceResidual = {
      phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX,
      referenceCount: Array.isArray(explicitReferenceResidual.refs)
        ? explicitReferenceResidual.refs.length
        : 0,
      type: explicitReferenceResidual.type,
      query: explicitReferenceResidual.kjvPassageQuery
    };

    const ordinaryPhrase = await classifySelectionForBlb('good conscience');
    return {
      afterExplicitReferenceResidual,
      afterOrdinaryPhrase: {
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX,
        type: ordinaryPhrase.type,
        query: ordinaryPhrase.kjvPassageQuery
      }
    };
  });

  expect(result.afterExplicitReferenceResidual.phraseIndexLoaded).toBe(false);
  expect(result.afterExplicitReferenceResidual.referenceCount).toBe(2);
  expect(result.afterExplicitReferenceResidual.type).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.afterExplicitReferenceResidual.query).toContain('free gift');
  expect(result.afterOrdinaryPhrase.phraseIndexLoaded).toBe(true);
  expect(result.afterOrdinaryPhrase.type).toBe('KJV_PASSAGE');
  expect(result.afterOrdinaryPhrase.query).toContain('good conscience');
});
