'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function profileOutput({
  traversalCalls = 10,
  traversalNodes = 200,
  bindingAnalysisCalls = 5,
  findings = 4,
  flowEdges = 3,
  propertyReadCandidates = 10,
  containerReadCandidates = 20,
  propertyReadEdges = 2,
  containerReadEdges = 3,
  traversalNodeCount = 20,
  containedReferenceCalls = 10
} = {}) {
  const semanticFiles = [{
    file: 'scripts/main.js',
    functions: 2,
    findings,
    findingCategories: { callbacks: 2, mutation: 2 },
    findingKinds: { 'callback-registration': 2, 'member-assignment': 2 },
    findingDigest: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    flowEdges,
    flowEdgeKinds: { 'callback-registration': 2, 'identifier-alias': 1 },
    propertyReadCandidates,
    containerReadCandidates,
    propertyReadEdges,
    containerReadEdges,
    astTraversals: [{
      caller: 'at analyzeFileWithTraversalProfile (audit.js:100:3)',
      phaseName: 'async-iterable-source-registration',
      nodes: traversalNodeCount,
      metrics: { 'addContainedReferences(array)': containedReferenceCalls }
    }]
  }];
  return [
    'Runtime-flow reachability audit',
    'Files analyzed: 2',
    'Runtime-flow findings: 4',
    'Explicit runtime-flow edges: 3',
    'Complete graph-edge digest: bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    'Complete dynamic-site digest: cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    'Complete uncertainty-observation digest: dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
    'Slowest runtime-flow files: [{"file":"scripts/main.js","durationMs":12.3}]',
    'Unified analyzer traversal/binding profile: ' + JSON.stringify({
      traversalCalls, traversalNodes, traversalDurationMs: 4.2,
      bindingAnalysisCalls, bindingAnalysisDurationMs: 1.1
    }),
    'Runtime-flow phase profile: ' + JSON.stringify({
      durationMs: 90.1,
      filesAnalyzed: 2,
      slowestFiles: [{ file: 'scripts/main.js', durationMs: 12.3, flowEdges: 3, findings: 4 }],
      semanticFiles
    }),
    'Runtime-flow AST traversal callsite profile: ' + JSON.stringify([
      { caller: 'at alpha (audit.js:10:2)', phaseName: 'async-iterable-source-registration', traversals: 2, nodes: 20, durationMs: 4.5, maxDurationMs: 3.2, maxFile: 'a.js', files: 1 },
      { caller: 'at beta (audit.js:20:2)', phaseName: null, traversals: 1, nodes: 10, durationMs: 2.5, maxDurationMs: 1.7, maxFile: 'b.js', files: 1 }
    ]),
    'Runtime-flow AST traversal subphase profile: ' + JSON.stringify([
      { operation: 'addContainedReferences(array)', calls: 10, durationMs: 4.5, maxDurationMs: 3.2, maxFile: 'a.js', maxLine: 10 },
      { operation: 'addObjectPropertySlots(array)', calls: 5, durationMs: 2.5, maxDurationMs: 1.7, maxFile: 'b.js', maxLine: 20 }
    ]),
    'Uncertainty observations by kind: {"unresolved-computed-property":592}'
  ].join('\n');
}

test('AST concurrency equivalence ignores timing changes but retains semantic profile counters', async () => {
  const { normalizeAnalysisOutput } = await import('./verify-ast-audit-concurrency-equivalence.mjs');
  const first = profileOutput();
  const second = first
    .replace('"traversalDurationMs":4.2', '"traversalDurationMs":55.1')
    .replace('"bindingAnalysisDurationMs":1.1', '"bindingAnalysisDurationMs":9.9')
    .replace('"durationMs":90.1', '"durationMs":400.7')
    .replace('"durationMs":12.3', '"durationMs":99.8')
    .replace('"durationMs":4.5', '"durationMs":84.1')
    .replace('"maxDurationMs":3.2', '"maxDurationMs":70.2')
    .replace('"maxFile":"a.js"', '"maxFile":"other.js"')
    .replace('"maxLine":10', '"maxLine":999');
  assert.equal(normalizeAnalysisOutput(first), normalizeAnalysisOutput(second));
  assert.match(normalizeAnalysisOutput(first), /"traversalCalls":10/);
  assert.match(normalizeAnalysisOutput(first), /"traversalNodes":200/);
  assert.match(normalizeAnalysisOutput(first), /"bindingAnalysisCalls":5/);
  assert.match(normalizeAnalysisOutput(first), /"propertyReadCandidates":10/);
  assert.match(normalizeAnalysisOutput(first), /"containerReadCandidates":20/);
  assert.match(normalizeAnalysisOutput(first), /"flowEdges":3/);
  assert.match(normalizeAnalysisOutput(first), /"findings":4/);
});

test('AST concurrency equivalence detects changes to unified and per-file semantic counters', async () => {
  const { normalizeAnalysisOutput } = await import('./verify-ast-audit-concurrency-equivalence.mjs');
  const baseline = profileOutput();
  const mutations = [
    ['"traversalCalls":10', '"traversalCalls":11'],
    ['"traversalNodes":200', '"traversalNodes":201'],
    ['"bindingAnalysisCalls":5', '"bindingAnalysisCalls":6'],
    ['"functions":2', '"functions":3'],
    ['"findings":4,"findingCategories"', '"findings":5,"findingCategories"'],
    ['"flowEdges":3,"flowEdgeKinds"', '"flowEdges":4,"flowEdgeKinds"'],
    ['"propertyReadCandidates":10', '"propertyReadCandidates":11'],
    ['"containerReadCandidates":20', '"containerReadCandidates":21'],
    ['"propertyReadEdges":2', '"propertyReadEdges":3'],
    ['"containerReadEdges":3', '"containerReadEdges":4'],
    ['"nodes":20', '"nodes":21'],
    ['"addContainedReferences(array)":10', '"addContainedReferences(array)":11'],
    ['"callback-registration":2', '"callback-registration":3'],
    ['"findingDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"', '"findingDigest":"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"']
  ];
  for (const [before, after] of mutations) {
    assert.notEqual(
      normalizeAnalysisOutput(baseline),
      normalizeAnalysisOutput(baseline.replace(before, after)),
      'semantic change was ignored: ' + before
    );
  }
  for (const [label, before, after] of [
    ['Complete graph-edge digest', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'],
    ['Complete dynamic-site digest', 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc', 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'],
    ['Complete uncertainty-observation digest', 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee']
  ]) {
    assert.notEqual(
      normalizeAnalysisOutput(baseline),
      normalizeAnalysisOutput(baseline.replace(label + ': ' + before, label + ': ' + after)),
      'semantic digest change was ignored: ' + label
    );
  }
});

test('AST concurrency equivalence still detects substantive top-level audit-output changes', async () => {
  const { normalizeAnalysisOutput } = await import('./verify-ast-audit-concurrency-equivalence.mjs');
  const baseline = normalizeAnalysisOutput('Files analyzed: 192\nRuntime-flow findings: 57224');
  const changed = normalizeAnalysisOutput('Files analyzed: 192\nRuntime-flow findings: 57225');
  assert.notEqual(baseline, changed);
});
