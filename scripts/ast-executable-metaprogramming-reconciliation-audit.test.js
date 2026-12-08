'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeFile, reconcile } = require('./ast-executable-metaprogramming-reconciliation-audit');

test('normalizes platform separators and leading relative prefixes', () => {
  assert.equal(normalizeFile('.\\extension\\worker.js'), 'extension/worker.js');
  assert.equal(normalizeFile('./extension/worker.js'), 'extension/worker.js');
});

test('reconciles extension source coverage and keeps observation counts attached to exact files', () => {
  const result = reconcile({
    entries: [
      { file: 'extension/background.js', parseStatus: 'parsed', classification: 'statically-rooted-or-imported' },
      { file: 'extension/data.js', parseStatus: 'parsed', classification: 'packaged-data-resource' },
      { file: 'extension/orphan.js', parseStatus: 'parsed', classification: 'unaccounted-for' }
    ],
    dynamicSites: []
  }, {
    sourceFiles: ['extension/background.js', 'extension/data.js', 'extension/orphan.js', 'tests/helper.js'],
    observations: [
      { file: 'extension/background.js', kind: 'computed-property-name' },
      { file: 'extension/background.js', kind: 'prototype-mutation' },
      { file: 'tests/helper.js', kind: 'callback-contract' }
    ],
    parseErrors: []
  });

  assert.deepEqual(result.summary, {
    executableJavaScriptFiles: 3,
    metaprogrammingCensusFiles: 4,
    executableFilesMissingFromCensus: 0,
    extensionFilesMissingFromExecutableInventory: 0,
    symlinkPathDiscrepancies: 0,
    extensionParseFailureFiles: 0,
    executableUnparsedFiles: 0,
    unaccountedExecutableFiles: 1,
    extensionFilesWithMetaprogrammingObservations: 1,
    extensionMetaprogrammingObservations: 2
  });
  assert.deepEqual(result.observationCountsByKind, {
    'computed-property-name': 1,
    'prototype-mutation': 1
  });
  assert.deepEqual(result.filesWithObservations, [{
    file: 'extension/background.js',
    count: 2,
    executableClassification: 'statically-rooted-or-imported'
  }]);
  assert.deepEqual(result.unaccountedExecutableFiles, ['extension/orphan.js']);
});

test('reports inventory gaps and parse failures without suppressing unresolved files', () => {
  const result = reconcile({
    entries: [
      { file: 'extension/unparsed.js', parseStatus: 'unparsed', classification: 'unaccounted-for' },
      { file: 'extension/not-in-census.js', parseStatus: 'parsed', classification: 'unaccounted-for' }
    ],
    dynamicSites: [{
      file: 'extension/unparsed.js',
      api: 'source-parse',
      certainty: 'unparsed-source',
      detail: 'unexpected token'
    }]
  }, {
    sourceFiles: ['extension/unparsed.js', 'extension/not-in-executable.js'],
    observations: [],
    parseErrors: [{ file: 'extension/unparsed.js', error: 'unexpected token in census' }]
  });

  assert.deepEqual(result.missingFromCensus, ['extension/not-in-census.js']);
  assert.deepEqual(result.missingFromExecutableInventory, ['extension/not-in-executable.js']);
  assert.deepEqual(result.executableUnparsed, ['extension/unparsed.js']);
  assert.deepEqual(result.parseFailures, [{
    file: 'extension/unparsed.js',
    errors: ['unexpected token in census', 'unexpected token']
  }]);
  assert.deepEqual(result.unaccountedExecutableFiles,
    ['extension/unparsed.js', 'extension/not-in-census.js']);
});

test('retains parse failures and observations for extension files missing from executable inventory', () => {
  const result = reconcile({ entries: [], dynamicSites: [] }, {
    sourceFiles: ['extension/missed.js'],
    observations: [{ file: 'extension/missed.js', kind: 'computed-property-name' }],
    parseErrors: [{ file: 'extension/missed.js', error: 'unexpected token' }]
  });

  assert.deepEqual(result.missingFromExecutableInventory, ['extension/missed.js']);
  assert.deepEqual(result.parseFailures, [{ file: 'extension/missed.js', errors: ['unexpected token'] }]);
  assert.deepEqual(result.filesWithObservations, [{
    file: 'extension/missed.js', count: 1, executableClassification: 'missing-executable-entry'
  }]);
});

test('does not turn an empty uncertainty census into a claim of no dynamic behavior', () => {
  const result = reconcile({
    entries: [{ file: 'extension/worker.js', parseStatus: 'parsed', classification: 'statically-rooted-or-imported' }],
    dynamicSites: [{
      file: 'extension/worker.js',
      api: 'importScripts',
      certainty: 'dynamic-script-target'
    }]
  }, {
    sourceFiles: ['extension/worker.js'],
    observations: [],
    parseErrors: []
  });

  assert.equal(result.summary.extensionMetaprogrammingObservations, 0);
  assert.equal(result.summary.executableJavaScriptFiles, 1);
  assert.equal(result.summary.executableFilesMissingFromCensus, 0);
});

test('separates symlink root-boundary differences from genuine inventory gaps', () => {
  const result = reconcile({
    entries: [
      { file: 'extension/linked-dist-worker.js', parseStatus: 'parsed', classification: 'statically-rooted-or-imported' }
    ],
    dynamicSites: [
      {
        file: 'extension/linked-dist-worker.js',
        api: 'extension-source-symlink',
        certainty: 'internal-file-symlink',
        target: 'extension/dist/worker.js'
      },
      {
        file: 'extension/external-link.js',
        api: 'extension-source-symlink',
        certainty: 'symlink-outside-extension-root',
        target: 'tests/shared-worker.js'
      }
    ]
  }, {
    sourceFiles: ['extension/external-link.js'],
    observations: [],
    parseErrors: []
  });

  assert.deepEqual(result.symlinkPathDiscrepancies, [
    {
      file: 'extension/linked-dist-worker.js',
      executableInventory: true,
      metaprogrammingCensus: false,
      certainty: 'internal-file-symlink',
      target: 'extension/dist/worker.js'
    },
    {
      file: 'extension/external-link.js',
      executableInventory: false,
      metaprogrammingCensus: true,
      certainty: 'symlink-outside-extension-root',
      target: 'tests/shared-worker.js'
    }
  ]);
  assert.deepEqual(result.missingFromCensus, []);
  assert.deepEqual(result.missingFromExecutableInventory, []);
  assert.equal(result.summary.symlinkPathDiscrepancies, 2);
});
