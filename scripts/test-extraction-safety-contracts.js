#!/usr/bin/env node
/**
 * Extraction safety: manifest load order, file existence, and module registration.
 * Keep this structural so future extractions can move implementation without
 * freezing unrelated function names or source layout.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const extension = path.join(root, 'extension');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const manifest = JSON.parse(read('extension/manifest.json'));

function position(list, name, description) {
  const index = list.indexOf(name);
  assert.notEqual(index, -1, description + ': missing ' + name);
  return index;
}
function before(list, earlier, later, description) {
  assert.ok(position(list, earlier, description) < position(list, later, description),
    description + ': ' + earlier + ' must load before ' + later);
}

try {
  assert.equal(manifest.minimum_chrome_version, '106',
    'Chrome 106 is required for document-scoped scripting injection');
  console.log('PASS: manifest minimum matches the document-scoped scripting API requirement');

  const runtimeBackground = read('extension/background.js');
  const bundleStart = runtimeBackground.indexOf('const BLB_CONTENT_SCRIPT_FILES = [');
  const bundleEnd = runtimeBackground.indexOf('\n];', bundleStart);
  assert.ok(bundleStart >= 0 && bundleEnd > bundleStart,
    'background must declare the ordered runtime content-script bundle');
  const scripts = [...runtimeBackground.slice(bundleStart, bundleEnd).matchAll(/'([^']+\.js)'/g)]
    .map(match => match[1]);
  assert.deepEqual((manifest.content_scripts || []).map(entry => ({
    matches:entry.matches, js:entry.js, run_at:entry.run_at
  })), [{
    matches:[
      'https://www.blueletterbible.org/tools/MultiVerse.cfm*',
      'https://blueletterbible.org/tools/MultiVerse.cfm*'
    ],
    js:['multiverse-tool-view.js','multiverse-default-tool-view-entry.js'],
    run_at:'document_start'
  }], 'manifest must retain only the passive exact-route MultiVerse entry, not the full bundle');
  assert.ok((manifest.host_permissions || []).includes('file:///*'),
    'manifest must declare file-scheme access for local-file registration');
  assert.equal(scripts.length, 22, 'runtime content-script bundle must contain exactly 22 files');
  assert.equal(new Set(scripts).size, scripts.length, 'runtime content-script list must not contain duplicates');
  for (const file of scripts) {
    assert.ok(fs.existsSync(path.join(extension, file)), 'runtime content script must exist: ' + file);
  }
  console.log('PASS: all 22 runtime content scripts exist and are listed once');

  assert.ok(runtimeBackground.includes("runAt:'document_start'"),
    'runtime registration must retain document_start injection');
  assert.ok(runtimeBackground.includes('persistAcrossSessions:true'),
    'runtime registration must persist across browser sessions');
  assert.ok(runtimeBackground.includes('isLocalFileSchemeAccessAllowed()'),
    'local-file registration must honor the browser file-access setting');
  assert.ok(runtimeBackground.includes('ensureLocalFileContentScriptInTab'),
    'already-open local files must use the current-tab activation path');
  const orderedDependencies = [
    'regex-patterns.js',
    'kjv-corpus-word-index.js',
    'books.js',
    'book-aliases.js',
    'reference-core.js',
    'source-page-collector-sites.js',
    'source-bible-redirect.js',
    'multiverse-copy.js',
    'study-reference-capture.js',
    'criteria-search-navigation.js',
    'blb-auto-hyperlinker.js',
    'blb-passive-new-tab-targets.js',
    'blb-draggable-button.js',
    'blb-parse-popup.js',
    'blb-verse-link-navigation.js',
    'blb-page-selection-button.js',
    'multiverse-handoff.js',
    'multiverse-tool-view.js',
    'content.js'
  ];
  for (let i = 1; i < orderedDependencies.length; i++) {
    before(scripts, orderedDependencies[i - 1], orderedDependencies[i], 'runtime content-script dependency order');
  }
  before(scripts, 'books.js', 'reference-core.js', 'book data must precede shared resolver');
  before(scripts, 'reference-core.js', 'kings-bible-collector.js', 'shared resolver must precede collectors');
  before(scripts, 'reference-core.js', 'webster-collector.js', 'shared resolver must precede collectors');
  before(scripts, 'reference-core.js', 'source-page-collector.js', 'shared resolver must precede collectors');
  before(scripts, 'reference-core.js', 'content.js', 'shared resolver must precede content runtime');
  console.log('PASS: runtime content-script bootstrap and extracted feature load order are preserved');

  const worker = manifest.background && manifest.background.service_worker;
  assert.ok(worker, 'manifest service worker entry must exist');
  assert.ok(fs.existsSync(path.join(extension, worker)), 'manifest service worker file must exist: ' + worker);
  const background = read(path.join('extension', worker));
  const importArray = background.match(/const BLB_BACKGROUND_STARTUP_IMPORTS = \[([\s\S]*?)\];/);
  assert.ok(importArray, 'service worker must declare its shared startup dependencies');
  assert.ok(background.includes('importScripts(scriptFile)'), 'service worker must import each declared dependency individually');
  const importedFiles = [...importArray[1].matchAll(/['"]([^'"]+\.js)['"]/g)].map(value => value[1]);
  assert.ok(importedFiles.length > 0, 'service worker importScripts must contain JavaScript paths');
  for (const file of importedFiles) {
    assert.ok(fs.existsSync(path.join(extension, file)), 'service-worker dependency must exist: ' + file);
  }
  before(importedFiles, 'regex-patterns.js', 'books.js', 'service-worker bootstrap order');
  before(importedFiles, 'books.js', 'reference-core.js', 'service-worker shared resolver order');
  console.log('PASS: service-worker imports resolve to existing files in dependency order');

  // Extracted modules must expose their documented global registration objects
  // before content.js executes. Check the global API rather than internal bodies.
  const moduleContracts = [
    ['extension/selection-text-helpers.js', 'global.BLBSelectionTextHelpers ='],
    ['extension/omnibox-search-helpers.js', 'global.BLBOmniboxSearchHelpers ='],
    ['extension/kings-bible-collector.js', 'globalThis.BLBKingsBibleCollector ='],
    ['extension/webster-collector.js', 'globalThis.BLBWebsterCollectorModule ='],
    ['extension/source-page-collector.js', 'globalThis.BLBSourcePageCollectorModule ='],
    ['extension/source-bible-redirect.js', 'global.BLBSourceBibleRedirectModule ='],
    ['extension/multiverse-copy.js', 'root.BLBMultiVerseCopyModule ='],
    ['extension/study-reference-capture.js', 'global.BLBStudyReferenceCaptureModule ='],
    ['extension/criteria-search-navigation.js', 'global.BLBCriteriaSearchNavigationModule ='],
    ['extension/blb-auto-hyperlinker.js', 'global.BLBAutoHyperlinkerModule ='],
    ['extension/blb-passive-new-tab-targets.js', 'global.BLBPassiveNewTabTargetsModule ='],
    ['extension/blb-draggable-button.js', 'global.BLBDraggableButtonModule ='],
    ['extension/blb-parse-popup.js', 'global.BLBParsePopupModule ='],
    ['extension/blb-verse-link-navigation.js', 'global.BLBVerseLinkNavigationModule ='],
    ['extension/blb-page-selection-button.js', 'global.BLBPageSelectionButtonModule ='],
    ['extension/multiverse-handoff.js', 'global.BLBMultiVerseHandoffModule ='],
    ['extension/multiverse-tool-view.js', 'global.BLBMultiVerseToolViewModule =']
  ];
  for (const [file, contract] of moduleContracts) {
    assert.ok(fs.existsSync(path.join(root, file)), 'expected extracted module exists: ' + file);
    assert.ok(read(file).includes(contract), 'module must register its global API: ' + file);
  }
  console.log('PASS: extracted content modules register explicit global APIs');

  const validator = read('scripts/validate-build.js');
  assert.ok(!(manifest.optional_host_permissions || []).includes('https://chatgpt.com/*'),
    'removed Ask AI feature must not restore ChatGPT optional host access');
  assert.doesNotMatch(validator, /https:\/\/chatgpt\.com\/\*/,
    'build validator must not require ChatGPT optional access after Ask AI removal');
  assert.doesNotMatch(validator, /Ask AI requests ChatGPT access/,
    'build validator comments must not describe the removed Ask AI feature');
  console.log('PASS: build-validator host-permission expectations match the removed Ask AI feature');

  console.log('All extraction safety contracts passed.');
} catch (error) {
  console.error('FAIL: extraction safety contracts:', error.stack || error.message);
  process.exitCode = 1;
}
