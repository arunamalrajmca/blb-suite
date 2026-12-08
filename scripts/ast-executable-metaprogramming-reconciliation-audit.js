'use strict';

// Reconcile extension executable-source inventory with the repository-wide
// metaprogramming census. This reports coverage and uncertainty; it never
// treats an unaccounted source file as unused or unreachable.
const path = require('node:path');
const executableCoverage = require('./ast-executable-source-coverage-audit');
const metaprogramming = require('./ast-runtime-metaprogramming-uncertainty-audit');

function normalizeFile(file) {
  return String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function reconcile(executable, census) {
  const executableEntries = executable.entries || [];
  const censusFiles = new Set((census.sourceFiles || []).map(normalizeFile));
  const censusErrors = (census.parseErrors || []).map(item => ({
    ...item,
    file: normalizeFile(item.file)
  }));
  const extensionFiles = new Set(executableEntries.map(item => normalizeFile(item.file)));
  // Include census-only extension paths too: those are precisely the files
  // whose parse failures must remain visible when inventory coverage differs.
  const censusExtensionErrors = censusErrors.filter(item => item.file.startsWith('extension/'));
  const executableParseErrors = (executable.dynamicSites || []).filter(item =>
    item.api === 'source-parse' || item.certainty === 'unparsed-source'
  );
  // Attribute every extension observation, including observations for files
  // missing from the executable inventory; do not hide cross-inventory gaps.
  const observations = (census.observations || []).filter(item =>
    normalizeFile(item.file).startsWith('extension/')
  );
  const symlinkRecords = (executable.dynamicSites || [])
    .filter(item => item.api === 'extension-source-symlink')
    .map(item => ({ ...item, file: normalizeFile(item.file) }));
  const symlinkByPath = new Map(symlinkRecords.map(item => [item.file, item]));
  const censusExtensionFiles = new Set((census.sourceFiles || [])
    .map(normalizeFile)
    .filter(file => file.startsWith('extension/')));
  const symlinkPathDiscrepancies = [...new Set([
    ...executableEntries.map(item => normalizeFile(item.file)),
    ...censusExtensionFiles
  ])].filter(file => symlinkByPath.has(file) &&
    extensionFiles.has(file) !== censusExtensionFiles.has(file))
    .map(file => ({
      file,
      executableInventory: extensionFiles.has(file),
      metaprogrammingCensus: censusExtensionFiles.has(file),
      certainty: symlinkByPath.get(file).certainty,
      target: symlinkByPath.get(file).target || null
    }));
  const discrepantSymlinkPaths = new Set(symlinkPathDiscrepancies.map(item => item.file));
  const missingFromCensus = executableEntries
    .filter(item => !censusFiles.has(normalizeFile(item.file)) &&
      !discrepantSymlinkPaths.has(normalizeFile(item.file)))
    .map(item => normalizeFile(item.file));
  const missingFromExecutableInventory = [...censusExtensionFiles]
    .filter(file => !extensionFiles.has(file) && !discrepantSymlinkPaths.has(file));
  const entriesByFile = new Map(executableEntries.map(item =>
    [normalizeFile(item.file), item]));
  const unaccountedExecutableFiles = executableEntries
    .filter(item => item.classification === 'unaccounted-for')
    .map(item => normalizeFile(item.file));
  const observationCountsByFile = {};
  const observationCountsByKind = {};
  for (const item of observations) {
    const file = normalizeFile(item.file);
    observationCountsByFile[file] = (observationCountsByFile[file] || 0) + 1;
    observationCountsByKind[item.kind] = (observationCountsByKind[item.kind] || 0) + 1;
  }
  const parseFailures = new Map();
  for (const item of censusExtensionErrors) {
    if (!parseFailures.has(item.file)) parseFailures.set(item.file, []);
    parseFailures.get(item.file).push(item.error);
  }
  for (const item of executableParseErrors) {
    const file = normalizeFile(item.file);
    if (!parseFailures.has(file)) parseFailures.set(file, []);
    parseFailures.get(file).push(item.detail || item.certainty || 'executable-source parse failure');
  }
  const parseFailureFiles = [...parseFailures.keys()].sort();
  const filesWithObservations = Object.keys(observationCountsByFile).sort();
  const executableUnparsed = executableEntries
    .filter(item => item.parseStatus === 'unparsed')
    .map(item => normalizeFile(item.file));
  return {
    summary: {
      executableJavaScriptFiles: executableEntries.length,
      metaprogrammingCensusFiles: censusFiles.size,
      executableFilesMissingFromCensus: missingFromCensus.length,
      extensionFilesMissingFromExecutableInventory: missingFromExecutableInventory.length,
      symlinkPathDiscrepancies: symlinkPathDiscrepancies.length,
      extensionParseFailureFiles: parseFailureFiles.length,
      executableUnparsedFiles: executableUnparsed.length,
      unaccountedExecutableFiles: unaccountedExecutableFiles.length,
      extensionFilesWithMetaprogrammingObservations: filesWithObservations.length,
      extensionMetaprogrammingObservations: observations.length
    },
    missingFromCensus,
    missingFromExecutableInventory,
    symlinkPathDiscrepancies,
    parseFailures: parseFailureFiles.map(file => ({ file, errors: parseFailures.get(file) })),
    executableUnparsed,
    unaccountedExecutableFiles,
    filesWithObservations: filesWithObservations.map(file => ({
      file,
      count: observationCountsByFile[file],
      executableClassification: entriesByFile.get(file)?.classification || 'missing-executable-entry'
    })),
    observationCountsByKind
  };
}

function run(root = path.resolve(__dirname, '..')) {
  const executable = executableCoverage.discover(root);
  const census = metaprogramming.analyze(root);
  const result = reconcile(executable, census);
  console.log('Executable-source / metaprogramming reconciliation (inventory, not dead-code proof)');
  for (const [key, value] of Object.entries(result.summary)) console.log(key + ': ' + value);
  console.log('Metaprogramming observations by kind: ' + JSON.stringify(result.observationCountsByKind));
  for (const item of result.filesWithObservations) {
    console.log('OBSERVATION-FILE ' + item.file + ' [' + item.executableClassification +
      '] observations=' + item.count);
  }
  for (const item of result.missingFromCensus) console.log('CENSUS-COVERAGE-GAP ' + item);
  for (const item of result.symlinkPathDiscrepancies) {
    console.log('SYMLINK-INVENTORY-DIFFERENCE ' + item.file +
      ' — executable=' + item.executableInventory +
      ' metaprogramming=' + item.metaprogrammingCensus +
      ' [' + item.certainty + ']' + (item.target ? ' ' + item.target : ''));
  }
  for (const item of result.missingFromExecutableInventory) console.log('EXECUTABLE-INVENTORY-GAP ' + item);
  for (const item of result.parseFailures) console.log('PARSE-FAILURE ' + item.file + ' — ' + item.errors.join('; '));
  for (const item of result.unaccountedExecutableFiles) {
    console.log('UNACCOUNTED-EXECUTABLE ' + item + ' — ownership review required; not classified as unused');
  }
  return result;
}

if (require.main === module) {
  try { run(process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '..')); }
  catch (error) { console.error('Executable-source reconciliation failed:', error.stack || error.message); process.exitCode = 1; }
}

module.exports = { normalizeFile, reconcile, run };
