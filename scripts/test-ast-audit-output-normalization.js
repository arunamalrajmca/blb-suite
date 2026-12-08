'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('AST concurrency equivalence ignores only wall-clock profile diagnostics', async () => {
  const { normalizeAnalysisOutput } = await import('./verify-ast-audit-concurrency-equivalence.mjs');
  const first = [
    'Runtime-flow reachability audit',
    'Files analyzed: 192',
    'Runtime-flow findings: 57224',
    'Explicit runtime-flow edges: 38589',
    'Slowest runtime-flow files: [{"file":"a.js","durationMs":12.3}]',
    'Unified analyzer traversal/binding profile: {"traversalCalls":10,"traversalDurationMs":4.2}',
    'Runtime-flow phase profile: {"durationMs":90.1,"filesAnalyzed":192}',
    'Runtime-flow AST traversal callsite profile: [{"caller":"at alpha (audit.js:10:2)","phaseName":"async-iterable-source-registration","traversals":2,"durationMs":4.5,"maxDurationMs":3.2,"maxFile":"a.js","files":10},{"caller":"at beta (audit.js:20:2)","phaseName":null,"traversals":1,"durationMs":2.5,"maxDurationMs":1.7,"maxFile":"b.js","files":5}]',
    'Runtime-flow AST traversal subphase profile: [{"operation":"addContainedReferences(array)","calls":10,"durationMs":4.5,"maxDurationMs":3.2,"maxFile":"a.js","maxLine":10},{"operation":"addObjectPropertySlots(array)","calls":5,"durationMs":2.5,"maxDurationMs":1.7,"maxFile":"b.js","maxLine":20}]',
    'Uncertainty observations by kind: {"unresolved-computed-property":592}'
  ].join('\n');
  const second = [
    'Runtime-flow reachability audit',
    'Files analyzed: 192',
    'Runtime-flow findings: 57224',
    'Explicit runtime-flow edges: 38589',
    'Slowest runtime-flow files: [{"file":"b.js","durationMs":99.8}]',
    'Unified analyzer traversal/binding profile: {"traversalCalls":10,"traversalDurationMs":55.1}',
    'Runtime-flow phase profile: {"durationMs":400.7,"filesAnalyzed":192}',
    'Runtime-flow AST traversal callsite profile: [{"caller":"at beta (audit.js:20:2)","phaseName":null,"traversals":1,"durationMs":12.5,"maxDurationMs":8.7,"maxFile":"b.js","files":5},{"caller":"at alpha (audit.js:10:2)","phaseName":"async-iterable-source-registration","traversals":2,"durationMs":84.1,"maxDurationMs":70.2,"maxFile":"a.js","files":10}]',
    'Runtime-flow AST traversal subphase profile: [{"operation":"addObjectPropertySlots(array)","calls":5,"durationMs":25.5,"maxDurationMs":17.7,"maxFile":"b.js","maxLine":20},{"operation":"addContainedReferences(array)","calls":10,"durationMs":84.1,"maxDurationMs":70.2,"maxFile":"a.js","maxLine":10}]',
    'Uncertainty observations by kind: {"unresolved-computed-property":592}'
  ].join('\n');

  assert.equal(normalizeAnalysisOutput(first), normalizeAnalysisOutput(second));
  assert.match(normalizeAnalysisOutput(first), /Runtime-flow findings: 57224/);
  assert.match(normalizeAnalysisOutput(first), /Uncertainty observations by kind/);
  const changedTraversalCount = second.replace('"traversals":2', '"traversals":3');
  assert.notEqual(normalizeAnalysisOutput(first), normalizeAnalysisOutput(changedTraversalCount));
  const changedSubphaseCount = second.replace('"calls":10', '"calls":11');
  assert.notEqual(normalizeAnalysisOutput(first), normalizeAnalysisOutput(changedSubphaseCount));
});

test('AST concurrency equivalence still detects substantive audit-output changes', async () => {
  const { normalizeAnalysisOutput } = await import('./verify-ast-audit-concurrency-equivalence.mjs');
  const baseline = normalizeAnalysisOutput('Files analyzed: 192\nRuntime-flow findings: 57224');
  const changed = normalizeAnalysisOutput('Files analyzed: 192\nRuntime-flow findings: 57225');
  assert.notEqual(baseline, changed);
});
