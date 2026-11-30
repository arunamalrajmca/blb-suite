'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { discover } = require('./ast-executable-source-coverage-audit');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-executable-roots-'));
  const extension = path.join(root, 'extension');
  fs.mkdirSync(extension, { recursive: true });
  return {
    root,
    write(relative, content) {
      const filename = path.join(root, relative);
      fs.mkdirSync(path.dirname(filename), { recursive: true });
      fs.writeFileSync(filename, content);
    },
    cleanup() { fs.rmSync(root, { recursive: true, force: true }); }
  };
}

test('accounts for manifest worker, content scripts, HTML scripts, and static worker imports', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' },
      content_scripts: [{ js: ['content.js', 'shared.js'] }]
    }));
    f.write('extension/background.js', 'importScripts("./worker-dependency.js");');
    f.write('extension/worker-dependency.js', 'self.ready = true;');
    f.write('extension/content.js', 'window.contentReady = true;');
    f.write('extension/shared.js', 'window.sharedReady = true;');
    f.write('extension/popup.html', '<script src="popup.js"></script>');
    f.write('extension/popup.js', 'window.popupReady = true;');

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const file of [
      'extension/background.js',
      'extension/worker-dependency.js',
      'extension/content.js',
      'extension/shared.js',
      'extension/popup.js'
    ]) {
      assert.equal(byFile.get(file).classification, 'statically-rooted-or-imported', file);
    }
    assert.equal(result.summary.unaccountedFor, 0);
  } finally {
    f.cleanup();
  }
});

test('traces alternative runtime content-script file lists returned by selector functions', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const CORE_FILES = ['content.js'];",
      "const REDIRECT_FILES = ['redirect-a.js', 'redirect-b.js'];",
      'function contentScriptFilesForTab(tab) {',
      '  if (tab.redirect) return [...CORE_FILES, ...REDIRECT_FILES];',
      '  return [...CORE_FILES];',
      '}'
    ].join('\n'));
    for (const name of ['content.js', 'redirect-a.js', 'redirect-b.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['content.js', 'redirect-a.js', 'redirect-b.js']) {
      assert.equal(byFile.get('extension/' + name).classification, 'statically-rooted-or-imported');
      assert.ok(byFile.get('extension/' + name).roots.some(root => root.kind === 'runtime-content-script-selection'));
    }
  } finally {
    f.cleanup();
  }
});

test('propagates static content-script arrays through registration helper parameters', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const CORE_FILES = ['core.js'];",
      "const REDIRECT_FILES = ['redirect.js'];",
      'function contentScriptFilesForTab(tab) { return [...CORE_FILES, ...REDIRECT_FILES]; }',
      'async function registerRuntimeContentScriptForPattern(tab, files = CORE_FILES) {',
      '  await chrome.scripting.registerContentScripts([{ id: "runtime", matches: ["https://example.test/*"], js: files }]);',
      '}',
      'async function ensureRuntimeContentScriptRegistered(tab, files) {',
      '  return registerRuntimeContentScriptForPattern(tab, files);',
      '}',
      'async function activate(tab) {',
      '  const files = contentScriptFilesForTab(tab);',
      '  return ensureRuntimeContentScriptRegistered(tab, files);',
      '}'
    ].join('\n'));
    for (const name of ['core.js', 'redirect.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['core.js', 'redirect.js']) {
      const entry = byFile.get('extension/' + name);
      assert.equal(entry.classification, 'statically-rooted-or-imported');
      assert.ok(entry.roots.some(root => root.kind === 'runtime-registered-js'));
    }
    assert.equal(result.dynamicSites.some(site =>
      site.api === 'registerContentScripts.js' && site.certainty === 'dynamic-registration-target'), false);
  } finally {
    f.cleanup();
  }
});

test('keeps inferred registration arrays isolated between same-named locals', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "function coreFiles() { return ['core.js']; }",
      "function redirectFiles() { return ['redirect.js']; }",
      "function registerCore() {",
      "  const files = coreFiles();",
      "  chrome.scripting.registerContentScripts([{ id: 'core', js: files }]);",
      "}",
      "function registerRedirect() {",
      "  const files = redirectFiles();",
      "  chrome.scripting.registerContentScripts([{ id: 'redirect', js: files }]);",
      "}"
    ].join('\n'));
    f.write('extension/core.js', 'self.core = true;');
    f.write('extension/redirect.js', 'self.redirect = true;');

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['core.js', 'redirect.js']) {
      const entry = byFile.get('extension/' + name);
      assert.equal(entry.classification, 'statically-rooted-or-imported');
      assert.ok(entry.roots.some(root => root.kind === 'runtime-registered-js'));
    }
  } finally {
    f.cleanup();
  }
});

test('classifies fetched generated JavaScript payloads as packaged data resources', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "async function load() {",
      "  await fetchPackagedJsonAssignment('direct-data.js', 'const DATA = ', ';');",
      "}",
      "const fallbackAssignments = { 'compressed.json.gz': ['fallback-data.js', 'const FALLBACK = ', ';'] };"
    ].join('\n'));
    f.write('extension/direct-data.js', 'const DATA = [];');
    f.write('extension/fallback-data.js', 'const FALLBACK = [];');

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    assert.equal(byFile.get('extension/direct-data.js').classification, 'packaged-data-resource');
    assert.equal(byFile.get('extension/fallback-data.js').classification, 'packaged-data-resource');
    assert.equal(result.summary.packagedDataResources, 2);
    assert.equal(result.summary.unaccountedFor, 0);
  } finally {
    f.cleanup();
  }
});

test('reports JavaScript without a discovered execution root instead of calling it unused', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', 'self.ready = true;');
    f.write('extension/legacy-helper.js', 'function legacyHelper() {}');

    const result = discover(f.root);
    const orphan = result.entries.find(item => item.file === 'extension/legacy-helper.js');
    assert.ok(orphan);
    assert.equal(orphan.classification, 'unaccounted-for');
    assert.deepEqual(orphan.roots, []);
    assert.equal(result.summary.unaccountedFor, 1);
  } finally {
    f.cleanup();
  }
});

test('records dynamic registration and injection sites as unresolved ownership boundaries', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'chrome.scripting.registerContentScripts([]);',
      'chrome.scripting.executeScript({ target: { tabId: 1 }, func: () => true });'
    ].join('\n'));

    const result = discover(f.root);
    assert.deepEqual(result.dynamicSites.map(item => item.api), [
      'registerContentScripts',
      'executeScript.function-source',
      'executeScript'
    ]);
    assert.ok(result.dynamicSites.every(item => item.line > 0));
  } finally {
    f.cleanup();
  }
});

test('follows importScripts filenames iterated from a static array', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const startupFiles = ['first.js', 'second.js'];",
      'for (const scriptFile of startupFiles) {',
      '  importScripts(scriptFile);',
      '}'
    ].join('\n'));
    f.write('extension/first.js', 'self.first = true;');
    f.write('extension/second.js', 'self.second = true;');

    const result = discover(f.root);
    const rooted = new Set(result.entries.filter(item => item.roots.length).map(item => item.file));
    assert.ok(rooted.has('extension/first.js'));
    assert.ok(rooted.has('extension/second.js'));
    assert.equal(result.dynamicSites.some(item => item.api === 'importScripts' && item.certainty === 'dynamic-script-target'), false);
  } finally {
    f.cleanup();
  }
});

test('recognizes computed literal dynamic script API properties', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "chrome.scripting['registerContentScripts']([]);",
      "chrome.scripting['executeScript']({ target: { tabId: 1 }, func: () => true });"
    ].join('\n'));

    const result = discover(f.root);
    assert.deepEqual(result.dynamicSites.map(item => item.api), [
      'registerContentScripts',
      'executeScript.function-source',
      'executeScript'
    ]);
    assert.ok(result.dynamicSites.every(item => item.line > 0));
  } finally {
    f.cleanup();
  }
});

test('follows statically named ES module imports from an HTML entry point', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3 }));
    f.write('extension/options.html', '<script type="module" src="options.js"></script>');
    f.write('extension/options.js', 'import { start } from "./options-runtime.js"; start();');
    f.write('extension/options-runtime.js', 'export function start() {}');

    const result = discover(f.root);
    const files = new Set(result.entries.filter(item => item.roots.length).map(item => item.file));
    assert.ok(files.has('extension/options.js'));
    assert.ok(files.has('extension/options-runtime.js'));
  } finally {
    f.cleanup();
  }
});


test('follows literal and immutable string-alias dynamic imports while retaining reassigned targets as uncertain', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }));
    f.write('extension/background.js', [
      "const lazySpecifier = './lazy.js';",
      "const copiedSpecifier = lazySpecifier;",
      "const importPrefix = './composed-';",
      "const importSuffix = 'concat.js';",
      "import(importPrefix + importSuffix);",
      "import(`${importPrefix}${importSuffix}`);",
      "import(`${importPrefix}${runtimeSelectedSpecifier}`);",
      "import('./deep-' + ('a' + ('b' + ('c' + ('d' + ('e' + ('f' + ('g' + ('h' + '.js')))))))));",
      "import(flag ? './same-conditional.js' : './same-conditional.js');",
      "import(flag ? './conditional-a.js' : './conditional-b.js');",
      "const moduleUrl = new URL('./url-lazy.js', import.meta.url);",
      "const runtimeBase = chrome.runtime.getURL('/');",
      "const runtimeModuleUrl = new URL('runtime-lazy.js', runtimeBase);",
      "import('./direct.js');",
      "import(lazySpecifier);",
      "import(copiedSpecifier);",
      "import(moduleUrl);",
      "import(runtimeModuleUrl);",
      "import('./shadowed-url-loader.js');",
      "let destructuredSpecifier = './stale-destructured.js';",
      "[destructuredSpecifier] = getSpecifiers();",
      "import(destructuredSpecifier);",
      "let loopSpecifier = './stale-loop.js';",
      "for (loopSpecifier of getSpecifiers()) {}",
      "import(loopSpecifier);",
      "let updatedSpecifier = './stale-updated.js';",
      "updatedSpecifier++;",
      "import(updatedSpecifier);",
      "let destructuredUrl = new URL('./stale-url.js', import.meta.url);",
      "[destructuredUrl] = getUrls();",
      "import(destructuredUrl);",
      "const shadowableUrl = new URL('./shadowed-binding.js', import.meta.url);",
      "function loadShadowedBinding(shadowableUrl) { import(shadowableUrl); }",

      "let reassignedSpecifier = './stale.js';",
      "reassignedSpecifier = getModuleName();",
      "import(reassignedSpecifier);",
      "import(getModuleName());"
    ].join('\n'));
    for (const name of ['lazy.js', 'direct.js', 'composed-concat.js', 'same-conditional.js', 'url-lazy.js', 'runtime-lazy.js', 'shadowed-url.js', 'shadowed-url-loader.js', 'stale.js', 'stale-destructured.js', 'stale-loop.js', 'stale-updated.js', 'stale-url.js', 'shadowed-binding.js', 'deep-abcdefgh.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }
    f.write('extension/shadowed-url-loader.js', [
      "function loadWithShadowedUrl(URL) {",
      "  const shadowedUrl = new URL('./shadowed-url.js', import.meta.url);",
      "  import(shadowedUrl);",
      "}"
    ].join('\n'));
    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['lazy.js', 'direct.js', 'composed-concat.js', 'same-conditional.js', 'url-lazy.js', 'runtime-lazy.js']) {
      assert.equal(byFile.get('extension/' + name).classification, 'statically-rooted-or-imported');
      assert.ok(byFile.get('extension/' + name).roots.some(root =>
        ['static-dynamic-import', 'static-dynamic-import-url'].includes(root.kind)));
    }
    assert.equal(byFile.get('extension/stale.js').classification, 'unaccounted-for');
    assert.equal(byFile.get('extension/deep-abcdefgh.js').classification, 'unaccounted-for');
    assert.equal(result.dynamicSites.filter(item => item.api === 'dynamic-import' &&
      item.certainty === 'dynamic-module-target').length, 11,
    JSON.stringify(result.dynamicSites));
    assert.equal(byFile.get('extension/shadowed-url.js').classification, 'unaccounted-for');
    assert.equal(byFile.get('extension/shadowed-binding.js').classification, 'unaccounted-for');
    for (const name of ['stale-destructured.js', 'stale-loop.js', 'stale-updated.js', 'stale-url.js']) {
      assert.equal(byFile.get('extension/' + name).classification, 'unaccounted-for');
    }

  } finally { f.cleanup(); }
});

test('traces dynamic imports from directly exported and imported string constants through named re-exports', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/specifiers.js', [
      "const exportedSpecifier = './cross-module-export.js';",
      "const aliasedSpecifier = './cross-module-alias.js';",
      'export { exportedSpecifier, aliasedSpecifier as renamedSpecifier };'
    ].join('\n'));
    f.write('extension/barrel.js', [
      "export { exportedSpecifier as relayedSpecifier } from './specifiers.js';"
    ].join('\n'));
    f.write('extension/background.js', [
      "import { exportedSpecifier as importedSpecifier, renamedSpecifier } from './specifiers.js';",
      'import(importedSpecifier);',
      'import(renamedSpecifier);',
      "import { relayedSpecifier } from './barrel.js';",
      'import(relayedSpecifier);'
    ].join('\n'));
    for (const name of ['cross-module-export.js', 'cross-module-alias.js', 'cross-module-reexport.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['cross-module-export.js', 'cross-module-alias.js']) {
      assert.equal(byFile.get('extension/' + name).classification, 'statically-rooted-or-imported', name);
      assert.ok(byFile.get('extension/' + name).roots.some(root => root.kind === 'static-dynamic-import'), name);
    }
    assert.equal(byFile.get('extension/cross-module-reexport.js').classification, 'unaccounted-for');
    assert.ok(!result.dynamicSites.some(item => item.file === 'extension/background.js' &&
      item.api === 'dynamic-import' && item.certainty === 'dynamic-module-target'),
    JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});

test('discovers runtime registered scripts, executeScript files, and Worker targets', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }));
    f.write('extension/background.js', [
      "chrome.scripting.registerContentScripts([{ js: ['registered.js'] }]);",
      "chrome.scripting.executeScript({ target: { tabId: 1 }, files: ['injected.js'] });",
      "new Worker(new URL('./worker.js', import.meta.url));"
    ].join('\n'));
    for (const file of ['registered.js', 'injected.js', 'worker.js']) f.write('extension/' + file, 'self.loaded = true;');
    const result = discover(f.root);
    const rooted = new Set(result.entries.filter(item => item.roots.length).map(item => item.file));
    for (const file of ['registered.js', 'injected.js', 'worker.js']) assert.ok(rooted.has('extension/' + file), file);
  } finally { f.cleanup(); }
});

test('handles extension-root-relative and query-suffixed HTML script paths', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3 }));
    f.write('extension/popup.html', '<script src=/popup.js?v=2></script>');
    f.write('extension/popup.js', 'window.ready = true;');
    const result = discover(f.root);
    const popup = result.entries.find(item => item.file === 'extension/popup.js');
    assert.equal(popup.classification, 'statically-rooted-or-imported');
  } finally { f.cleanup(); }
});

test('tracks string-timer aliases and invalidates stale generated-source aliases', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }));
    f.write('extension/background.js', [
      'const source = "globalThis.timerGenerated = true";',
      'const sourceAlias = source;',
      'const schedule = setTimeout;',
      'schedule(sourceAlias, 0);',
      'let staleSource = source;',
      'staleSource = runtimeValue;',
      'schedule(staleSource, 0);',
      'function injectedFunction() {}',
      'let staleFunction = injectedFunction;',
      'staleFunction = runtimeFunction;',
      'chrome.scripting.executeScript({ target: { tabId: 1 }, func: staleFunction });'
    ].join('\n'));
    const result = discover(f.root);
    const sites = result.dynamicSites.filter(item => item.file === 'extension/background.js');
    assert.equal(sites.filter(item => item.api === 'string-timer-source-execution').length, 1);
    assert.equal(sites.filter(item => item.api === 'executeScript.function-source').length, 0);
  } finally {
    f.cleanup();
  }
});

test('tracks aliased executeScript function and string payloads plus Worklet module loads', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }));
    f.write('extension/worklet.js', 'registerProcessor("processor", class extends AudioWorkletProcessor {});');
    f.write('extension/background.js', [
      'function injectedFunction() { globalThis.injected = true; }',
      'const code = "globalThis.generated = true";',
      'const codeAlias = code;',
      'const execute = chrome.scripting.executeScript;',
      'execute({ target: { tabId: 1 }, func: injectedFunction, code: codeAlias });',
      'const moduleUrl = "./worklet.js";',
      'audioContext.audioWorklet.addModule(moduleUrl);'
    ].join('\n'));
    const result = discover(f.root);
    const sites = result.dynamicSites.filter(item => item.file === 'extension/background.js');
    assert.ok(sites.some(item => item.api === 'executeScript.function-source'));
    assert.ok(sites.some(item => item.api === 'executeScript.code-source'));
    assert.ok(sites.some(item => item.api === 'worklet.addModule' && item.certainty === 'resolved-worklet-module'));
    assert.ok(result.entries.some(item => item.file === 'extension/worklet.js'));
  } finally {
    f.cleanup();
  }
});

test('censuses generated source and runtime-injected script mechanisms', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "eval('self.evalSource = true');",
      "const compile = eval; compile('self.aliasEval = true');",
      "new Function('return true');",
      "const build = Function; build('return true');",
      "const Dynamic = (function () {}).constructor; new Dynamic('return true');",
      "setTimeout('self.timerSource = true', 0);",
      "const schedule = setTimeout; schedule('self.aliasTimer = true', 0);",
      "chrome.scripting.executeScript({ target: { tabId: 1 }, func: () => true });",
      "chrome.scripting.executeScript({ target: { tabId: 1 }, code: 'self.injected = true' });",
      "const script = document.createElement('script');",
      "script.textContent = 'self.domSource = true';",
      "document.documentElement.appendChild(script);",
      "const scriptAlias = script;",
      "scriptAlias.textContent = 'self.aliasDomSource = true';",
      "document.documentElement.appendChild(scriptAlias);",
      "let staleAlias = script;",
      "staleAlias = replacement;",
      "document.documentElement.appendChild(staleAlias);"
    ].join('\n'));

    const result = discover(f.root);
    const apis = result.dynamicSites.map(item => item.api);
    for (const api of [
      'eval-source-execution',
      'function-constructor-source',
      'indirect-constructor-source',
      'string-timer-source-execution',
      'executeScript.function-source',
      'executeScript.code-source',
      'dom-script-text-source',
      'dom-script-node-insertion'
    ]) assert.ok(apis.includes(api), api + ': ' + JSON.stringify(apis));
    assert.equal(apis.filter(api => api === 'dom-script-text-source').length, 2);
    assert.equal(apis.filter(api => api === 'dom-script-node-insertion').length, 2);
  } finally {
    f.cleanup();
  }
});

test('censuses Blob source and object-URL worker injection', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const sourceBlob = new Blob(['self.blobWorker = true'], { type: 'text/javascript' });",
      "const workerUrl = URL.createObjectURL(sourceBlob);",
      "const workerUrlAlias = workerUrl; new Worker(workerUrl); new Worker(workerUrlAlias);",
      "URL.createObjectURL(new Blob([generatedSource]));",
      "const BlobFactory = Blob; const makeObjectURL = URL.createObjectURL;",
      "const makeObjectURLAgain = makeObjectURL;",
      "makeObjectURL(new BlobFactory(['alias source']));",
      "new Worker(makeObjectURLAgain(new BlobFactory(['direct alias worker'])));",
      "const GlobalBlob = globalThis.Blob; const makeGlobalURL = window.URL.createObjectURL;",
      "const globalBlob = new GlobalBlob(['global-object alias source']);",
      "const globalWorkerUrl = makeGlobalURL(globalBlob); new Worker(globalWorkerUrl);",
      "globalThis.URL.createObjectURL(new globalThis.Blob(['direct global source']));",
      "const constructBlob = Reflect.construct; constructBlob(Blob, [['reflect construct source']]);",
      "const applyURL = Reflect.apply; applyURL(URL.createObjectURL, URL, [new Blob(['reflect apply source'])]);",
      "Reflect.construct.call(Reflect, Blob, [['reflect call construct source']]);",
      "Reflect.construct.apply(Reflect, [Blob, [['reflect apply construct source']]]);",
      "Reflect.apply.call(Reflect, URL.createObjectURL, URL, [new Blob(['reflect call url source'])]);",
      "Reflect.apply.apply(Reflect, [URL.createObjectURL, URL, [new Blob(['reflect apply url source'])]]);",
      "const boundConstructBlob = Reflect.construct.bind(Reflect); boundConstructBlob(Blob, [['bound reflect construct source']]);",
      "const boundApplyURL = Reflect.apply.bind(Reflect); boundApplyURL(URL.createObjectURL, URL, [new Blob(['bound reflect apply source'])]);"
    ].join('\n'));
    const result = discover(f.root);
    const apis = result.dynamicSites.map(item => item.api);
    assert.ok(apis.includes('blob-generated-source'), JSON.stringify(result.dynamicSites));
    assert.ok(apis.includes('blob-object-url'), JSON.stringify(result.dynamicSites));
    assert.ok(result.dynamicSites.some(item => item.api === 'blob-generated-source' &&
      item.certainty === 'statically-known-blob-source'));
    assert.ok(result.dynamicSites.some(item => item.api === 'blob-object-url' &&
      item.certainty === 'object-url-source-provenance-uncertain'));
    assert.equal(result.dynamicSites.filter(item => item.api === 'blob-object-url' &&
      item.certainty === 'object-url-for-inline-blob-source').length, 8,
      'direct and aliased createObjectURL calls with Blob constructors should both be identified');
    assert.equal(result.dynamicSites.filter(item => item.api === 'Worker' &&
      item.certainty === 'worker-source-from-blob-object-url').length, 4,
      'workers using stored aliases and direct object-URL expressions should retain source provenance');
  } finally {
    f.cleanup();
  }
});

test('does not classify shadowed Blob and URL names as global source-generation APIs', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'function local(Blob, URL, globalThis, Reflect) {',
      "  const payload = new Blob(['local data']);",
      "  Reflect.construct(Blob, [['shadowed reflect']]);",
      "  Reflect.apply(URL.createObjectURL, URL, [new Blob(['shadowed reflect url'])]);",
      '  URL.createObjectURL(payload);',
      "  new globalThis.Blob(['shadowed global object']);",
      "  globalThis.URL.createObjectURL(new globalThis.Blob(['shadowed URL']));",
      '  const BlobFactory = Blob;',
      '  const makeObjectURL = URL.createObjectURL;',
      "  new BlobFactory(['also local']);",
      '  makeObjectURL(payload);',
      '}'
    ].join('\n'));
    const result = discover(f.root);
    assert.equal(result.dynamicSites.filter(item => item.api === 'blob-generated-source').length, 0);
    assert.equal(result.dynamicSites.filter(item => item.api === 'blob-object-url').length, 0);
  } finally {
    f.cleanup();
  }
});

test('resolves explicit worker URL bases and keeps document-relative literals uncertain', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "new Worker(new URL('./worker.js', import.meta.url));",
      "const WorkerFactory = Worker; new WorkerFactory(chrome.runtime.getURL('worker-alias.js'));",
      "new Worker('./worker-literal.js');",
      "let StaleWorker = Worker; StaleWorker = unknownWorker; new StaleWorker('./worker-stale.js');",
      "new SharedWorker('data:text/javascript,globalThis.workerData = true');"
    ].join('\n'));
    f.write('extension/worker.js', 'self.workerLoaded = true;');
    f.write('extension/worker-alias.js', 'self.aliasWorkerLoaded = true;');
    f.write('extension/worker-literal.js', 'self.literalWorkerLoaded = true;');
    f.write('extension/worker-stale.js', 'self.staleWorkerLoaded = true;');
    const result = discover(f.root);
    const worker = result.entries.find(item => item.file === 'extension/worker.js');
    const aliasWorker = result.entries.find(item => item.file === 'extension/worker-alias.js');
    assert.equal(worker.classification, 'statically-rooted-or-imported');
    assert.equal(aliasWorker.classification, 'statically-rooted-or-imported');
    assert.notEqual(result.entries.find(item => item.file === 'extension/worker-literal.js').classification,
      'statically-rooted-or-imported', 'document-relative literal URLs do not establish extension-root provenance');
    assert.ok(result.dynamicSites.some(item => item.api === 'Worker' &&
      item.certainty === 'worker-script-literal-document-base-uncertain'));
    assert.notEqual(result.entries.find(item => item.file === 'extension/worker-stale.js').classification,
      'statically-rooted-or-imported', 'unknown reassignment must invalidate the constructor alias');
    assert.ok(result.dynamicSites.some(item => item.api === 'SharedWorker' &&
      item.certainty === 'worker-data-url-generated-source'));
  } finally {
    f.cleanup();
  }
});

test('retains parse failures as explicit uncertainty and unaccounted source inventory', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }));
    f.write('extension/background.js', 'self.ready = true;');
    f.write('extension/legacy.js', 'function ( {');
    const result = discover(f.root);
    const broken = result.entries.find(item => item.file === 'extension/legacy.js');
    assert.equal(broken.parseStatus, 'unparsed');
    assert.ok(result.dynamicSites.some(item => item.file === 'extension/legacy.js' && item.api === 'source-parse'));
  } finally { f.cleanup(); }
});


test('follows literal array and object aliases in importScripts and runtime registration APIs', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }));
    f.write('extension/background.js', [
      "const workerFiles = ['worker-dependency.js']; importScripts(...workerFiles);",
      "const registrations = [{ js: ['registered.js'] }]; chrome.scripting.registerContentScripts(registrations);",
      "const injection = { files: ['injected.js'] }; chrome.scripting.executeScript(1, injection);"
    ].join('\n'));
    for (const file of ['worker-dependency.js', 'registered.js', 'injected.js']) f.write('extension/' + file, 'self.loaded = true;');
    const result = discover(f.root);
    const rooted = new Set(result.entries.filter(item => item.roots.length).map(item => item.file));
    for (const file of ['worker-dependency.js', 'registered.js', 'injected.js']) assert.ok(rooted.has('extension/' + file), file);
  } finally { f.cleanup(); }
});


test('records document.write, insertAdjacentHTML, and innerHTML script injection boundaries', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3, action: { default_popup: 'popup.html' }
    }));
    f.write('extension/popup.html', '<script src="background.js"></script>');
    f.write('extension/background.js', [
      "document.write('<script src=\"legacy.js\"></script>');",
      "container.insertAdjacentHTML('beforeend', '<script src=\"another.js\"></script>');",
      "container.innerHTML = markup;"
    ].join('\n'));
    f.write('extension/legacy.js', 'globalThis.legacyLoaded = true;');
    f.write('extension/another.js', 'globalThis.anotherLoaded = true;');
    const result = discover(f.root);
    const injection = result.dynamicSites.filter(item => item.api.startsWith('dynamic-html-'));
    assert.equal(injection.length, 3);
    assert.ok(injection.some(item => item.targets.includes('legacy.js')));
    assert.ok(injection.some(item => item.targets.includes('another.js')));
    assert.ok(injection.some(item => item.certainty === 'dynamic-markup-or-script-target'));
    assert.equal(result.entries.find(item => item.file === 'extension/legacy.js').classification,
      'statically-rooted-or-imported');
    assert.equal(result.entries.find(item => item.file === 'extension/another.js').classification,
      'unaccounted-for');
  } finally { f.cleanup(); }
});


test('includes internal symlinked JavaScript roots and reports external symlink boundaries', () => {
  const f = fixture();
  try {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-extension-source-'));
    fs.writeFileSync(path.join(outside, 'external.js'), 'self.external = true;');
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }));
    f.write('extension/background.js', "importScripts('internal.js', 'external.js');");
    f.write('extension/internal-target.js', 'self.internal = true;');
    fs.symlinkSync(path.join(f.root, 'extension/internal-target.js'), path.join(f.root, 'extension/internal.js'));
    fs.symlinkSync(path.join(outside, 'external.js'), path.join(f.root, 'extension/external.js'));
    const result = discover(f.root);
    const internal = result.entries.find(item => item.file === 'extension/internal.js');
    assert.equal(internal.classification, 'statically-rooted-or-imported');
    const target = result.entries.find(item => item.file === 'extension/internal-target.js');
    assert.equal(target.classification, 'statically-rooted-or-imported');
    assert.ok(result.dynamicSites.some(item => item.api === 'extension-source-symlink' && item.certainty === 'symlink-outside-extension-root'));
    fs.rmSync(outside, { recursive: true, force: true });
  } finally { f.cleanup(); }
});


test('includes legacy manifest background script arrays as execution roots', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 2,
      background: { scripts: ['legacy-background.js'] }
    }));
    f.write('extension/legacy-background.js', 'self.legacyWorker = true;');
    const result = discover(f.root);
    const legacy = result.entries.find(item => item.file === 'extension/legacy-background.js');
    assert.equal(legacy.classification, 'statically-rooted-or-imported');
  } finally { f.cleanup(); }
});


test('records service-worker and user-script registration as runtime ownership boundaries', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }));
    f.write('extension/background.js', [
      "navigator.serviceWorker.register('./page-worker.js');",
      "chrome.userScripts.register([{ id: 'user-script', js: [{ file: 'user-script.js' }] }]);"
    ].join('\n'));
    f.write('extension/page-worker.js', '');
    f.write('extension/user-script.js', '');
    const result = discover(f.root);
    assert.ok(result.dynamicSites.some(item => item.api === 'serviceWorker.register' && item.target === './page-worker.js'));
    assert.ok(result.dynamicSites.some(item => item.api === 'userScripts.register'));
    const userScript = result.entries.find(item => item.file === 'extension/user-script.js');
    assert.equal(userScript.classification, 'statically-rooted-or-imported');
  } finally { f.cleanup(); }
});


test('reports inline HTML executable sources outside the JavaScript file inventory', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3 }));
    f.write('extension/page.html', [
      '<script>window.inlineScript = true;</script>',
      '<script type=\"importmap\">{\"imports\":{}}</script>',
      '<script type=\"application/ld+json\">{\"name\":\"metadata\"}</script>',
      '<button onclick=\"runAction()\">Run</button>',
      '<a href=\"javascript:runAction()\">Run</a>',
      '<iframe srcdoc=\"inline document\"></iframe>'
    ].join('\n'));
    const result = discover(f.root);
    const apis = result.dynamicSites.map(item => item.api);
    assert.ok(apis.includes('html-inline-script'));
    assert.ok(apis.includes('html-import-map'));
    assert.ok(apis.includes('html-inline-event-handler'));
    assert.ok(apis.includes('html-javascript-url'));
    assert.ok(apis.includes('html-srcdoc'));
    assert.equal(apis.filter(api => api === 'html-inline-script').length, 1);
  } finally { f.cleanup(); }
});


test('follows aliases to importScripts and Chrome script injection APIs', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }));
    f.write('extension/background.js', [
      "const loadScripts = importScripts; loadScripts('worker-alias.js');",
      "const inject = chrome.scripting.executeScript; inject({ files: ['injected-alias.js'] });",
      "const register = chrome.scripting.registerContentScripts; register([{ js: ['registered-alias.js'] }]);",
      "const getURL = chrome.runtime.getURL; new Worker(new URL('worker-runtime-url.js', getURL('/')));"
    ].join('\n'));
    for (const file of ['worker-alias.js', 'injected-alias.js', 'registered-alias.js', 'worker-runtime-url.js']) f.write('extension/' + file, '');
    const result = discover(f.root);
    const rooted = new Set(result.entries.filter(item => item.roots.length).map(item => item.file));
    for (const file of ['worker-alias.js', 'injected-alias.js', 'registered-alias.js', 'worker-runtime-url.js']) assert.ok(rooted.has('extension/' + file), file);
  } finally { f.cleanup(); }
});


test('invalidates stale importScripts aliases while retaining proven loader roots', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'const loadScripts = importScripts; loadScripts(\'./loaded.js\');',
      'let staleLoader = importScripts; staleLoader = unknownLoader; staleLoader(\'./stale.js\');'
    ].join('\n'));
    f.write('extension/loaded.js', 'self.loaded = true;');
    f.write('extension/stale.js', 'self.stale = true;');
    const result = discover(f.root);
    assert.equal(result.entries.find(item => item.file === 'extension/loaded.js').classification,
      'statically-rooted-or-imported');
    assert.notEqual(result.entries.find(item => item.file === 'extension/stale.js').classification,
      'statically-rooted-or-imported', 'unknown loader reassignment must not preserve the old alias');
  } finally {
    f.cleanup();
  }
});


test('follows escaped and aliased worker URL values only with explicit extension bases', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const pathAlias = './nested%20worker.js';",
      "const extensionBase = chrome.runtime.getURL('/');",
      "const workerUrl = new URL(pathAlias, extensionBase);",
      "const copiedUrl = workerUrl;",
      "const WorkerAlias = Worker;",
      "new WorkerAlias(copiedUrl);"
    ].join('\n'));
    f.write('extension/nested worker.js', 'self.workerLoaded = true;');
    const result = discover(f.root);
    const entry = result.entries.find(item => item.file === 'extension/nested worker.js');
    assert.equal(entry.classification, 'statically-rooted-or-imported', JSON.stringify(entry));
  } finally {
    f.cleanup();
  }
});


test('tracks bound eval and Function source aliases through copied bindings and invocation', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const boundEval = eval.bind(null);",
      "const evalAlias = boundEval;",
      "evalAlias('self.boundEvalSource = true');",
      "const boundFunction = Function.bind(null, 'return true');",
      "boundFunction();",
      "const computedBoundEval = eval['bind'](null);",
      "computedBoundEval('self.computedBoundEvalSource = true');",
      "const globalBoundFunction = globalThis.Function['bind'](null, 'return true');",
      "globalBoundFunction();",
      "const ShadowFunction = function () {};",
      "const notNativeBoundFunction = ShadowFunction['bind'](null);",
      "notNativeBoundFunction();"
    ].join('\n'));
    const result = discover(f.root);
    const sites = result.dynamicSites.filter(item => item.file === 'extension/background.js');
    assert.ok(sites.some(item => item.api === 'eval-source-execution' &&
      item.certainty === 'possible-aliased-runtime-generated-source'), JSON.stringify(sites));
    assert.ok(sites.some(item => item.api === 'function-constructor-source' &&
      item.certainty === 'aliased-runtime-generated-source'), JSON.stringify(sites));
    assert.equal(sites.filter(item => item.api === 'function-constructor-source').length, 2,
      'only the two proven bound Function aliases should be reported');
  } finally {
    f.cleanup();
  }
});


test('censuses global-object eval and Function calls without promoting shadowed roots', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "globalThis.eval('self.globalEvalSource = true');",
      "window.Function('return true');",
      "const host = globalThis; host.eval('self.aliasGlobalEvalSource = true');",
      "host.Function('return true');",
      "importScripts('shadowed-codegen.js');"
    ].join('\n'));
    f.write('extension/shadowed-codegen.js', [
      'function shadowed(globalThis, window) {',
      "  globalThis.eval('not-host-eval');",
      "  window.Function('not-host-function');",
      '}'
    ].join('\n'));
    const result = discover(f.root);
    const sites = result.dynamicSites.filter(item =>
      ['eval-source-execution', 'function-constructor-source'].includes(item.api));
    assert.equal(sites.filter(item => item.file === 'extension/background.js' &&
      item.certainty === 'global-object-runtime-generated-source').length, 4, JSON.stringify(sites));
    assert.equal(sites.filter(item => item.file === 'extension/shadowed-codegen.js' &&
      item.certainty === 'global-object-runtime-generated-source').length, 0, JSON.stringify(sites));
  } finally {
    f.cleanup();
  }
});


test('censuses inline bound Reflect constructor and apply source calls', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "Reflect.construct.bind(Reflect)(Blob, [['inline bound construct source']]);",
      "Reflect.apply.bind(Reflect)(URL.createObjectURL, URL, [new Blob(['inline bound apply source'])]);"
    ].join('\n'));
    const result = discover(f.root);
    assert.equal(result.dynamicSites.filter(item => item.api === 'blob-generated-source' &&
      item.certainty === 'reflective-Blob-construction-source').length, 1, JSON.stringify(result.dynamicSites));
    assert.equal(result.dynamicSites.filter(item => item.api === 'blob-object-url' &&
      item.certainty === 'object-url-for-inline-blob-source').length, 1, JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});


test('tracks bound createObjectURL aliases and inline bound worker source calls', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const boundURL = URL.createObjectURL.bind(URL);",
      "const sourceURL = boundURL(new Blob(['bound alias source']));",
      'new Worker(sourceURL);',
      "const inlineURL = URL.createObjectURL.bind(URL)(new Blob(['inline bound source']));",
      'new Worker(inlineURL);',
      "new Worker(URL.createObjectURL.bind(URL)(new Blob(['nested inline bound source'])));"
    ].join('\n'));
    const result = discover(f.root);
    assert.equal(result.dynamicSites.filter(item => item.api === 'blob-object-url' &&
      item.certainty === 'object-url-for-inline-blob-source').length, 3, JSON.stringify(result.dynamicSites));
    assert.equal(result.dynamicSites.filter(item => item.api === 'Worker' &&
      item.certainty === 'worker-source-from-blob-object-url').length, 3, JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});


test('retains uncertain Blob provenance when an indirect source factory feeds object-URL workers', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'function makeBlob() { return new Blob([runtimePayload], { type: "text/javascript" }); }',
      'const sourceBlob = makeBlob();',
      'const sourceURL = URL.createObjectURL(sourceBlob);',
      'new Worker(sourceURL);'
    ].join('\n'));
    const result = discover(f.root);
    assert.ok(result.dynamicSites.some(item => item.api === 'blob-generated-source' &&
      item.certainty === 'blob-source-alias-or-runtime-content'), JSON.stringify(result.dynamicSites));
    assert.ok(result.dynamicSites.some(item => item.api === 'blob-object-url' &&
      item.certainty === 'object-url-source-provenance-uncertain'), JSON.stringify(result.dynamicSites));
    assert.ok(result.dynamicSites.some(item => item.api === 'Worker' &&
      item.certainty === 'worker-source-from-blob-object-url'), JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});


test('reconciles injected script, service-worker, and worklet entrypoint boundaries', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const script = document.createElement('script');",
      "script.src = './injected-root.js';",
      "document.documentElement.appendChild(script);",
      "const secondScript = document.createElement('script');",
      "secondScript.setAttribute('src', './set-attribute-root.js');",
      "document.documentElement.appendChild(secondScript);",
      "const moduleUrl = new URL('./worklet-root.js', import.meta.url);",
      "audioContext.audioWorklet.addModule(moduleUrl);",
      "navigator.serviceWorker.register('./page-service-worker.js');",
      "navigator.serviceWorker.register(new URL('./explicit-page-service-worker.js', import.meta.url));"
    ].join('\n'));
    for (const name of ['injected-root.js', 'set-attribute-root.js', 'worklet-root.js']) {
      f.write('extension/' + name, 'self.entrypointLoaded = true;');
    }
    f.write('extension/page-service-worker.js', 'self.serviceWorkerRoot = true;');
    f.write('extension/explicit-page-service-worker.js', 'self.explicitServiceWorkerRoot = true;');

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['injected-root.js', 'set-attribute-root.js', 'worklet-root.js']) {
      assert.equal(byFile.get('extension/' + name).classification, 'statically-rooted-or-imported', name);
    }
    assert.ok(result.dynamicSites.some(item =>
      item.api === 'serviceWorker.register' &&
      item.certainty === 'runtime-document-base-or-dynamic-target'));
    assert.equal(byFile.get('extension/page-service-worker.js').classification, 'unaccounted-for',
      'document-relative service-worker registration must not be assigned an extension root');
    assert.equal(byFile.get('extension/explicit-page-service-worker.js').classification, 'statically-rooted-or-imported');
    assert.ok(result.dynamicSites.some(item => item.api === 'serviceWorker.register' &&
      item.certainty === 'resolved-service-worker-target' && item.target === './explicit-page-service-worker.js'));
    assert.equal(result.summary.unaccountedFor, 1);
  } finally {
    f.cleanup();
  }
});


test('reconciles manifest HTML pages, runtime worker roots, and packaged JavaScript data in one census', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' },
      action: { default_popup: 'popup.html' },
      options_ui: { page: 'options.html', open_in_tab: true },
      devtools_page: 'devtools.html',
      side_panel: { default_path: 'sidepanel.html' },
      chrome_url_overrides: { newtab: 'newtab.html' },
      content_scripts: [{ matches: ['https://example.test/*'], js: ['content.js'] }]
    }));
    f.write('extension/background.js', [
      "importScripts('./workers/imported.js');",
      "new Worker(chrome.runtime.getURL('workers/worker.js'));",
      "navigator.serviceWorker.register(new URL('workers/service-worker.js', chrome.runtime.getURL('/')));",
      "audioContext.audioWorklet.addModule(new URL('workers/worklet.js', chrome.runtime.getURL('/')));",
      "async function fetchPackagedJsonAssignment(filename) { return fetch(chrome.runtime.getURL(filename)); }",
      "const fallbackAssignments = { 'words.json.gz': ['data/words-fallback.js', 'const WORDS = ', ';'] };",
      "async function loadWords() { return fetchPackagedJsonAssignment('data/words.js'); }"
    ].join('\n'));
    f.write('extension/content.js', 'globalThis.contentRoot = true;');
    f.write('extension/workers/imported.js', 'globalThis.importedRoot = true;');
    f.write('extension/workers/worker.js', 'self.workerRoot = true;');
    f.write('extension/workers/service-worker.js', 'self.serviceWorkerRoot = true;');
    f.write('extension/workers/worklet.js', 'registerProcessor("fixture", class extends AudioWorkletProcessor {});');
    f.write('extension/data/words.js', 'const WORDS = [];');
    f.write('extension/data/words-fallback.js', 'const WORDS = [];');
    for (const [page, script] of [
      ['popup.html', 'popup.js'],
      ['options.html', 'options.js'],
      ['devtools.html', 'devtools.js'],
      ['sidepanel.html', 'sidepanel.js'],
      ['newtab.html', 'newtab.js']
    ]) {
      f.write('extension/' + page, '<script src="' + script + '"></script>');
      f.write('extension/' + script, 'globalThis.' + script.replace('.js', '') + ' = true;');
    }

    const result = discover(f.root);
    assert.ok(result.summary.parsedFiles > 0);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const file of [
      'extension/background.js', 'extension/content.js',
      'extension/workers/imported.js', 'extension/workers/worker.js',
      'extension/workers/service-worker.js', 'extension/workers/worklet.js',
      'extension/popup.js', 'extension/options.js', 'extension/devtools.js',
      'extension/sidepanel.js', 'extension/newtab.js'
    ]) {
      assert.equal(byFile.get(file).classification, 'statically-rooted-or-imported', file);
    }
    assert.equal(byFile.get('extension/data/words.js').classification, 'packaged-data-resource');
    assert.equal(byFile.get('extension/data/words-fallback.js').classification, 'packaged-data-resource');
    assert.equal(result.summary.unaccountedFor, 0, JSON.stringify(result.summary));
  } finally {
    f.cleanup();
  }
});


test('invalidates copied worker URL provenance after unknown reassignment', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const extensionBase = chrome.runtime.getURL('/');",
      "const originalUrl = new URL('./stale-worker.js', extensionBase);",
      'let workerAlias = originalUrl;',
      'workerAlias = runtimeWorkerUrl;',
      'new Worker(workerAlias);',
      "const safeUrl = new URL('./safe-worker.js', extensionBase);",
      'new Worker(safeUrl);'
    ].join('\n'));
    f.write('extension/stale-worker.js', 'self.staleWorker = true;');
    f.write('extension/safe-worker.js', 'self.safeWorker = true;');

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    assert.equal(byFile.get('extension/stale-worker.js').classification, 'unaccounted-for');
    assert.equal(byFile.get('extension/safe-worker.js').classification, 'statically-rooted-or-imported');
    assert.ok(result.dynamicSites.some(item =>
      item.api === 'Worker' && item.certainty === 'worker-target-runtime-base-uncertain'),
      JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});


test('invalidates reassigned runtime URL bases and executeScript loader aliases', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const extensionBase = chrome.runtime.getURL('/');",
      'let baseAlias = extensionBase;',
      'baseAlias = document.baseURI;',
      "const staleBaseUrl = new URL('./stale-base-worker.js', baseAlias);",
      'new Worker(staleBaseUrl);',
      "const safeBase = chrome.runtime.getURL('/');",
      "const safeBaseUrl = new URL('./safe-base-worker.js', safeBase);",
      'new Worker(safeBaseUrl);',
      'const executeApi = chrome.scripting.executeScript;',
      'let executeAlias = executeApi;',
      "executeAlias({ target: { tabId: 1 }, files: ['known-injected.js'] });",
      'executeAlias = unknownExecuteScript;',
      "executeAlias({ target: { tabId: 1 }, files: ['stale-injected.js'] });"
    ].join('\n'));
    for (const file of [
      'stale-base-worker.js', 'safe-base-worker.js',
      'known-injected.js', 'stale-injected.js'
    ]) f.write('extension/' + file, 'self.root = true;');

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    assert.equal(byFile.get('extension/stale-base-worker.js').classification, 'unaccounted-for');
    assert.equal(byFile.get('extension/safe-base-worker.js').classification, 'statically-rooted-or-imported');
    assert.equal(byFile.get('extension/known-injected.js').classification, 'statically-rooted-or-imported');
    assert.equal(byFile.get('extension/stale-injected.js').classification, 'unaccounted-for');
    assert.ok(result.dynamicSites.some(item =>
      item.api === 'runtime-loader-alias' && item.expression === 'executeAlias' &&
      item.certainty === 'reassigned-loader-alias-target'), JSON.stringify(result.dynamicSites));
    assert.ok(result.dynamicSites.some(item =>
      item.api === 'Worker' && item.certainty === 'worker-target-runtime-base-uncertain'),
      JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});


test('keeps bound importScripts aliases and their targets visible in the source census', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'const boundLoader = importScripts.bind(self);',
      "boundLoader('bound-loaded.js');",
      'const loaderReceiverAlias = self;',
      'const aliasBoundLoader = importScripts.bind(loaderReceiverAlias);',
      "aliasBoundLoader('alias-bound-loaded.js');",
      'const unknownBoundLoader = importScripts.bind(unknownReceiver);',
      "unknownBoundLoader('unknown-bound-target.js');"
    ].join('\n'));
    f.write('extension/bound-loaded.js', 'self.boundLoaded = true;');
    f.write('extension/alias-bound-loaded.js', 'self.aliasBoundLoaded = true;');
    f.write('extension/unknown-bound-target.js', 'self.unknownBound = true;');

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    assert.equal(byFile.get('extension/bound-loaded.js').classification, 'statically-rooted-or-imported');
    assert.equal(byFile.get('extension/alias-bound-loaded.js').classification, 'statically-rooted-or-imported');
    assert.equal(byFile.get('extension/unknown-bound-target.js').classification, 'unaccounted-for');
    assert.ok(result.dynamicSites.some(item =>
      item.api === 'runtime-loader-alias' && item.certainty === 'bound-loader-target-uncertain'),
      JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});


test('follows importScripts invoked through unshadowed global-object paths and aliases', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "globalThis.importScripts('global-this.js');",
      "self.importScripts('self.js');",
      "window.importScripts('window.js');",
      'const loadScripts = globalThis.importScripts;',
      "loadScripts('aliased.js');"
    ].join('\n'));
    for (const name of ['global-this.js', 'self.js', 'window.js', 'aliased.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['global-this.js', 'self.js', 'window.js', 'aliased.js']) {
      const entry = byFile.get('extension/' + name);
      assert.equal(entry.classification, 'statically-rooted-or-imported', name);
      assert.ok(entry.roots.some(root => root.kind === 'static-importScripts'), name);
    }
    assert.equal(result.dynamicSites.some(item => item.api === 'importScripts' &&
      item.certainty === 'dynamic-script-target'), false);
  } finally {
    f.cleanup();
  }
});

test('retains explicit uncertainty for imported loader aliases through re-export barrels', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'main.js', type: 'module' }
    }));
    f.write('extension/main.js', [
      "import { loadScripts as runScripts } from './barrel.js';",
      "import * as loaderModule from './barrel.js';",
      "runScripts('named-import-target.js');",
      "loaderModule.loadScripts('namespace-import-target.js');"
    ].join('\n'));
    f.write('extension/barrel.js', "export { loadScripts } from './loader.js';");
    f.write('extension/loader.js', 'export const loadScripts = globalThis.importScripts;');
    f.write('extension/named-import-target.js', 'self.loaded = true;');
    f.write('extension/namespace-import-target.js', 'self.loaded = true;');

    const result = discover(f.root);
    const findings = result.dynamicSites.filter(item =>
      item.file === 'extension/main.js' && item.api === 'runtime-loader-import-alias');
    assert.ok(findings.some(item => item.expression === 'runScripts' &&
      item.certainty === 'cross-module-loader-identity-unresolved'), JSON.stringify(findings));
    assert.ok(findings.some(item => item.expression === 'loaderModule.loadScripts' &&
      item.certainty === 'cross-module-loader-identity-unresolved'), JSON.stringify(findings));
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    assert.equal(byFile.get('extension/named-import-target.js').classification, 'unaccounted-for');
    assert.equal(byFile.get('extension/namespace-import-target.js').classification, 'unaccounted-for');
  } finally {
    f.cleanup();
  }
});


test('traces bound global-object importScripts aliases with a proven global receiver', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'const loadScripts = globalThis.importScripts.bind(globalThis);',
      "loadScripts('bound-global.js');",
      'const loadSelfScripts = self.importScripts.bind(self);',
      "loadSelfScripts('bound-self.js');"
    ].join('\n'));
    for (const name of ['bound-global.js', 'bound-self.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['bound-global.js', 'bound-self.js']) {
      const entry = byFile.get('extension/' + name);
      assert.equal(entry.classification, 'statically-rooted-or-imported', name);
      assert.ok(entry.roots.some(root => root.kind === 'static-importScripts'), name);
    }
    assert.equal(result.dynamicSites.some(item => item.api === 'runtime-loader-alias' &&
      item.certainty === 'bound-loader-target-uncertain'), false);
  } finally {
    f.cleanup();
  }
});

test('traces Reflect.get loader aliases and preserves dynamic-key uncertainty', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const reflectedLoader = Reflect.get(globalThis, 'importScripts');",
      "reflectedLoader('reflect-get-alias.js');",
      "Reflect.get(self, 'importScripts')('reflect-get-direct.js');",
      'const uncertainReflectLoader = Reflect.get(globalThis, loaderPropertyKey);',
      "uncertainReflectLoader('reflect-get-unknown.js');",
      "Reflect.get(globalThis, dynamicLoaderKey)('reflect-get-direct-unknown.js');"
    ].join('\n'));
    for (const name of ['reflect-get-alias.js', 'reflect-get-direct.js', 'reflect-get-unknown.js', 'reflect-get-direct-unknown.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['reflect-get-alias.js', 'reflect-get-direct.js']) {
      assert.equal(byFile.get('extension/' + name).classification, 'statically-rooted-or-imported', name);
    }
    assert.equal(byFile.get('extension/reflect-get-unknown.js').classification, 'unaccounted-for');
    assert.equal(byFile.get('extension/reflect-get-direct-unknown.js').classification, 'unaccounted-for');
    assert.ok(result.dynamicSites.some(item => item.api === 'runtime-loader-reflective-access' &&
      item.certainty === 'dynamic-reflective-loader-target'), JSON.stringify(result.dynamicSites));
    assert.ok(result.dynamicSites.some(item => item.api === 'runtime-loader-alias' &&
      item.expression === 'uncertainReflectLoader' && item.certainty === 'bound-loader-target-uncertain'),
      JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});


test('traces literal targets passed through global-object importScripts call and apply', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "globalThis.importScripts.call(globalThis, 'call-target.js');",
      "self.importScripts.apply(self, ['apply-target.js']);",
      "Reflect.apply(globalThis.importScripts, globalThis, ['reflect-apply-target.js']);",
      'const applyLoader = Reflect.apply;',
      "applyLoader(self.importScripts, self, ['reflect-alias-target.js']);"
    ].join('\n'));
    for (const name of ['call-target.js', 'apply-target.js', 'reflect-apply-target.js', 'reflect-alias-target.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['call-target.js', 'apply-target.js', 'reflect-apply-target.js', 'reflect-alias-target.js']) {
      const entry = byFile.get('extension/' + name);
      assert.equal(entry.classification, 'statically-rooted-or-imported', name);
      assert.ok(entry.roots.some(root => root.kind === 'static-importScripts'), name);
    }
    assert.equal(result.dynamicSites.some(item => item.api === 'importScripts.call' ||
      item.api === 'importScripts.apply' || item.api === 'importScripts.reflect-apply'), false);
  } finally {
    f.cleanup();
  }
});

test('retains uncertainty for loader aliases assigned through conditional branches', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'let loader = globalThis.importScripts;',
      'if (shouldUseCustomLoader) loader = customLoader;',
      "loader('conditional-branch-target.js');",
      "Reflect.apply(loader, self, ['conditional-reflect-target.js']);",
      'let branchOnlyLoader;',
      'if (shouldUseNativeLoader) branchOnlyLoader = globalThis.importScripts;',
      "branchOnlyLoader('branch-only-target.js');"
    ].join('\n'));
    for (const name of ['conditional-branch-target.js', 'branch-only-target.js', 'conditional-reflect-target.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    for (const name of ['conditional-branch-target.js', 'branch-only-target.js', 'conditional-reflect-target.js']) {
      const entry = result.entries.find(item => item.file === 'extension/' + name);
      assert.equal(entry.classification, 'unaccounted-for', name);
    }
    assert.ok(result.dynamicSites.some(item => item.api === 'runtime-loader-alias' &&
      item.expression === 'loader' && item.certainty === 'reassigned-loader-alias-target'),
      JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});


test('preserves a loader call before a closure write and marks later calls uncertain', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'let loader = globalThis.importScripts;',
      "loader('before-closure-write.js');",
      'function replaceLoader() { loader = customLoader; }',
      "loader('after-closure-write.js');"
    ].join('\n'));
    f.write('extension/before-closure-write.js', 'self.loaded = true;');
    f.write('extension/after-closure-write.js', 'self.loaded = true;');

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    assert.equal(byFile.get('extension/before-closure-write.js').classification,
      'statically-rooted-or-imported');
    assert.equal(byFile.get('extension/after-closure-write.js').classification, 'unaccounted-for');
    assert.ok(result.dynamicSites.some(item => item.api === 'runtime-loader-alias' &&
      item.expression === 'loader' && item.certainty === 'reassigned-loader-alias-target'),
      JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});


test('retains uncertainty when a proven loader alias is reassigned before reflective invocation', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'let loadScripts = globalThis.importScripts;',
      'loadScripts = chooseLoader();',
      "loadScripts.call(self, 'unknown-target.js');"
    ].join('\n'));
    f.write('extension/unknown-target.js', 'self.loaded = true;');

    const result = discover(f.root);
    assert.ok(result.dynamicSites.some(item => item.api === 'runtime-loader-alias' &&
      item.expression === 'loadScripts' && item.certainty === 'reassigned-loader-alias-target'),
      JSON.stringify(result.dynamicSites));
    const entry = result.entries.find(item => item.file === 'extension/unknown-target.js');
    assert.equal(entry.classification, 'unaccounted-for');
  } finally {
    f.cleanup();
  }
});

test('traces computed-literal global importScripts paths and aliases', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "globalThis['importScripts']('computed-direct.js');",
      "const loadScripts = self['importScripts'];",
      "loadScripts('computed-alias.js');",
      "const boundScripts = self['importScripts']['bind'](self);",
      "boundScripts('computed-bound.js');"
    ].join('\n'));
    for (const name of ['computed-direct.js', 'computed-alias.js', 'computed-bound.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['computed-direct.js', 'computed-alias.js', 'computed-bound.js']) {
      const entry = byFile.get('extension/' + name);
      assert.equal(entry.classification, 'statically-rooted-or-imported', name);
      assert.ok(entry.roots.some(root => root.kind === 'static-importScripts'), name);
    }
  } finally {
    f.cleanup();
  }
});

test('traces loader filenames destructured from a static array', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const [firstFile, secondFile, ...remainingFiles] = ['destructured-a.js', 'destructured-b.js', 'destructured-c.js'];",
      'importScripts(firstFile, secondFile, ...remainingFiles);'
    ].join('\n'));
    for (const name of ['destructured-a.js', 'destructured-b.js', 'destructured-c.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['destructured-a.js', 'destructured-b.js', 'destructured-c.js']) {
      const entry = byFile.get('extension/' + name);
      assert.equal(entry.classification, 'statically-rooted-or-imported', name);
      assert.ok(entry.roots.some(root => root.kind === 'static-importScripts'), name);
    }
    assert.equal(result.dynamicSites.some(item => item.api === 'importScripts' &&
      item.certainty === 'dynamic-script-target'), false);
  } finally {
    f.cleanup();
  }
});

test('traces importScripts extracted through object destructuring from a global object', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'const { importScripts: loadScripts } = globalThis;',
      "loadScripts('object-destructured.js', 'shadow-object.js');"
    ].join('\n'));
    f.write('extension/object-destructured.js', 'self.loaded = true;');
    f.write('extension/shadow-object.js', [
      'const globalThis = { importScripts() {} };',
      'const { importScripts: fakeLoad } = globalThis;',
      "fakeLoad('not-a-loader-root.js');"
    ].join('\n'));
    f.write('extension/not-a-loader-root.js', 'self.loaded = true;');

    const result = discover(f.root);
    const entry = result.entries.find(item => item.file === 'extension/object-destructured.js');
    assert.equal(entry.classification, 'statically-rooted-or-imported');
    assert.ok(entry.roots.some(root => root.kind === 'static-importScripts'));
    const shadowed = result.entries.find(item => item.file === 'extension/not-a-loader-root.js');
    assert.equal(shadowed.classification, 'unaccounted-for');
  } finally {
    f.cleanup();
  }
});

test('traces statically known Set iterables used as loader filename sources', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "const scriptFiles = new Set(['set-a.js', 'set-b.js']);",
      'importScripts(...scriptFiles);',
      "importScripts(...new Set(['set-inline.js']));",
      "const [setFirst, ...setRest] = new Set(['set-destructured-a.js', 'set-destructured-b.js']);",
      'importScripts(setFirst, ...setRest);',
      "const arrayFromSet = Array.from(new Set(['array-from-a.js', 'array-from-b.js']));",
      'importScripts(...arrayFromSet);'
    ].join('\n'));
    for (const name of ['set-a.js', 'set-b.js', 'set-inline.js',
      'set-destructured-a.js', 'set-destructured-b.js', 'array-from-a.js', 'array-from-b.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['set-a.js', 'set-b.js', 'set-inline.js',
      'set-destructured-a.js', 'set-destructured-b.js', 'array-from-a.js', 'array-from-b.js']) {
      const entry = byFile.get('extension/' + name);
      assert.equal(entry.classification, 'statically-rooted-or-imported', name);
      assert.ok(entry.roots.some(root => root.kind === 'static-importScripts'), name);
    }
  } finally {
    f.cleanup();
  }
});



test('preserves Reflect.apply loader identity before reassignment and uncertainty after it', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'let loader = globalThis.importScripts;',
      "Reflect.apply(loader, self, ['before-reassignment.js']);",
      'const applyAlias = Reflect.apply;',
      "applyAlias(loader, self, ['before-alias-reassignment.js']);",
      'loader = chooseLoader();',
      "Reflect.apply(loader, self, ['after-reassignment.js']);",
      "applyAlias(loader, self, ['after-alias-reassignment.js']);"
    ].join('\n'));
    for (const name of ['before-reassignment.js', 'before-alias-reassignment.js',
      'after-reassignment.js', 'after-alias-reassignment.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['before-reassignment.js', 'before-alias-reassignment.js']) {
      assert.equal(byFile.get('extension/' + name).classification, 'statically-rooted-or-imported', name);
    }
    for (const name of ['after-reassignment.js', 'after-alias-reassignment.js']) {
      assert.equal(byFile.get('extension/' + name).classification, 'unaccounted-for', name);
    }
    assert.ok(result.dynamicSites.some(item => item.api === 'runtime-loader-alias' &&
      item.expression === 'loader' && item.certainty === 'reassigned-loader-alias-target'),
      JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});

test('retains uncertainty for proxy and reflective mutation of global loader properties', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'const host = globalThis;',
      "Object.defineProperty(host, 'importScripts', { get() { return replacementLoader; } });",
      "Reflect.set(host, dynamicLoaderKey, replacementLoader);",
      'Object.setPrototypeOf(host, replacementPrototype);',
      'const proxiedHost = new Proxy(host, { get(target, key) { return target[key]; } });',
      'host[anotherDynamicKey] = replacementLoader;'
    ].join('\n'));

    const result = discover(f.root);
    const sites = result.dynamicSites.filter(item => item.file === 'extension/background.js');
    assert.ok(sites.some(item => item.api === 'global-loader-property-mutation' &&
      item.target === 'globalThis.importScripts' &&
      item.certainty === 'global-loader-property-may-be-mutated'), JSON.stringify(sites));
    assert.ok(sites.some(item => item.api === 'global-loader-property-mutation' &&
      item.certainty === 'global-object-property-or-prototype-may-be-mutated'), JSON.stringify(sites));
    assert.ok(sites.some(item => item.api === 'global-object-proxy' &&
      item.certainty === 'global-loader-property-access-may-be-trapped'), JSON.stringify(sites));
    assert.ok(sites.some(item => item.api === 'global-loader-property-assignment' &&
      item.certainty === 'dynamic-global-property-reassignment'), JSON.stringify(sites));
  } finally {
    f.cleanup();
  }
});


test('does not classify shadowed Proxy and Reflect as native global mutation paths', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'const Proxy = function () {};',
      'const Reflect = { set() {} };',
      'const host = {};',
      'new Proxy(host, {});',
      "Reflect.set(host, 'importScripts', replacementLoader);"
    ].join('\n'));

    const result = discover(f.root);
    assert.equal(result.dynamicSites.some(item =>
      ['global-object-proxy', 'global-loader-property-mutation'].includes(item.api)), false,
      JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});


test('does not treat a shadowed Set constructor as a native static iterable', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'const Set = class { constructor(values) { this.values = values; } };',
      "const names = new Set(['shadowed-set.js']);",
      'importScripts(...names);'
    ].join('\n'));
    f.write('extension/shadowed-set.js', 'self.loaded = true;');

    const result = discover(f.root);
    const entry = result.entries.find(item => item.file === 'extension/shadowed-set.js');
    assert.equal(entry.classification, 'unaccounted-for');
  } finally {
    f.cleanup();
  }
});

test('traces statically bounded generator iterables and preserves unknown yields', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "function* knownScripts() { yield 'generator-a.js'; yield `generator-b.js`; }",
      'importScripts(...knownScripts());',
      'const [firstGeneratorFile, ...remainingGeneratorFiles] = knownScripts();',
      'importScripts(firstGeneratorFile, ...remainingGeneratorFiles);',
      "for (const setFile of new Set(['set-loop-a.js', 'set-loop-b.js'])) importScripts(setFile);",
      "async function* asyncScripts() { yield 'async-generator.js'; }",
      'async function loadAsyncScripts() { for await (const asyncFile of asyncScripts()) importScripts(asyncFile); }',
      'function* uncertainScripts() { yield runtimeSelectedScript; }',
      'importScripts(...uncertainScripts());'
    ].join('\n'));
    for (const name of ['generator-a.js', 'generator-b.js', 'set-loop-a.js', 'set-loop-b.js', 'async-generator.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['generator-a.js', 'generator-b.js', 'set-loop-a.js', 'set-loop-b.js', 'async-generator.js']) {
      assert.equal(byFile.get('extension/' + name).classification, 'statically-rooted-or-imported', name);
      assert.ok(byFile.get('extension/' + name).roots.some(root => root.kind === 'static-importScripts'), name);
    }
    assert.ok(result.dynamicSites.some(item => item.api === 'importScripts' &&
      item.certainty === 'dynamic-script-target'), JSON.stringify(result.dynamicSites));
  } finally {
    f.cleanup();
  }
});


test('retains uncertainty for reassigned loader aliases passed to Reflect.apply', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'let loader = globalThis.importScripts;',
      'loader = chooseLoader();',
      "Reflect.apply(loader, self, ['unknown-reflect-target.js']);"
    ].join('\n'));
    f.write('extension/unknown-reflect-target.js', 'self.loaded = true;');

    const result = discover(f.root);
    assert.ok(result.dynamicSites.some(item => item.api === 'runtime-loader-alias' &&
      item.expression === 'loader' && item.certainty === 'reassigned-loader-alias-target'),
      JSON.stringify(result.dynamicSites));
    const entry = result.entries.find(item => item.file === 'extension/unknown-reflect-target.js');
    assert.equal(entry.classification, 'unaccounted-for');
  } finally {
    f.cleanup();
  }
});

test('does not treat a shadowed Reflect.apply as a native reflective loader', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'const Reflect = { apply() {}, get() { return customGetter; } };',
      'const applyAlias = Reflect.apply;',
      "applyAlias(globalThis.importScripts, self, ['not-reflect-loader.js']);",
      "const getAlias = Reflect.get;",
      "const reflectedLoader = getAlias(globalThis, 'importScripts');",
      "reflectedLoader('not-reflect-get-loader.js');"
    ].join('\n'));
    f.write('extension/not-reflect-loader.js', 'self.loaded = true;');
    f.write('extension/not-reflect-get-loader.js', 'self.loaded = true;');

    const result = discover(f.root);
    for (const name of ['not-reflect-loader.js', 'not-reflect-get-loader.js']) {
      const entry = result.entries.find(item => item.file === 'extension/' + name);
      assert.equal(entry.classification, 'unaccounted-for', name);
    }
    assert.equal(result.dynamicSites.some(item => item.api === 'importScripts.reflect-apply'), false);
  } finally {
    f.cleanup();
  }
});

test('does not treat shadowed global-object importScripts paths as extension loaders', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      'const self = { importScripts() {} };',
      "self.importScripts('not-a-root.js');",
      'const loadScripts = self.importScripts;',
      "loadScripts('also-not-a-root.js');"
    ].join('\n'));
    f.write('extension/not-a-root.js', 'self.notRoot = true;');
    f.write('extension/also-not-a-root.js', 'self.alsoNotRoot = true;');

    const result = discover(f.root);
    const entry = result.entries.find(item => item.file === 'extension/not-a-root.js');
    assert.equal(entry.classification, 'unaccounted-for');
  } finally {
    f.cleanup();
  }
});


test('traces dynamic imports through named re-export barrels and export-star chains while retaining cycles and ambiguity', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/specifiers.js', [
      "export const directSpecifier = './reexport-direct.js';",
      "export const starSpecifier = './reexport-star.js';",
      "export const cycleSpecifier = './reexport-cycle.js';",
      "export const conflictSpecifier = './reexport-conflict-a.js';"
    ].join('\n'));
    f.write('extension/named-barrel.js', [
      "export { directSpecifier as relayedSpecifier } from './specifiers.js';"
    ].join('\n'));
    f.write('extension/star-barrel.js', [
      "export * from './named-barrel.js';",
      "export { starSpecifier } from './specifiers.js';"
    ].join('\n'));
    f.write('extension/cycle-a.js', [
      "export { cycleSpecifier } from './specifiers.js';",
      "export * from './cycle-b.js';"
    ].join('\n'));
    f.write('extension/cycle-b.js', [
      "export * from './cycle-a.js';"
    ].join('\n'));
    f.write('extension/conflict-source-a.js', [
      "export const conflictSpecifier = './reexport-conflict-a.js';"
    ].join('\n'));
    f.write('extension/conflict-source-b.js', [
      "export const conflictSpecifier = './reexport-conflict-b.js';"
    ].join('\n'));
    f.write('extension/conflict-barrel.js', [
      "export * from './conflict-source-a.js';",
      "export * from './conflict-source-b.js';"
    ].join('\n'));
    f.write('extension/background.js', [
      "import { relayedSpecifier } from './named-barrel.js';",
      "import { starSpecifier } from './star-barrel.js';",
      "import { cycleSpecifier } from './cycle-a.js';",
      "import { conflictSpecifier } from './conflict-barrel.js';",
      "import(relayedSpecifier);",
      "import(starSpecifier);",
      "import(cycleSpecifier);",
      "import(conflictSpecifier);"
    ].join('\n'));
    for (const name of ['reexport-direct.js', 'reexport-star.js',
      'reexport-cycle.js', 'reexport-conflict-a.js', 'reexport-conflict-b.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['reexport-direct.js', 'reexport-star.js', 'reexport-cycle.js']) {
      assert.equal(byFile.get('extension/' + name).classification,
        'statically-rooted-or-imported', name);
    }
    for (const name of ['reexport-conflict-a.js', 'reexport-conflict-b.js']) {
      assert.equal(byFile.get('extension/' + name).classification, 'unaccounted-for', name);
    }
    assert.ok(result.dynamicSites.some(item => item.file === 'extension/background.js' &&
      item.api === 'dynamic-import' && item.certainty === 'dynamic-module-target'));
  } finally {
    f.cleanup();
  }
});


test('traces dynamic imports through static object-literal config properties and computed literal keys', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "import(({ worker: './config-property.js' }).worker);",
      "import(({ ['computed-worker']: './computed-config-property.js' })['computed-worker']);"
    ].join('\n'));
    f.write('extension/config-property.js', 'self.loaded = true;');
    f.write('extension/computed-config-property.js', 'self.loaded = true;');

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['config-property.js', 'computed-config-property.js']) {
      assert.equal(byFile.get('extension/' + name).classification,
        'statically-rooted-or-imported', name);
    }
    assert.equal(result.dynamicSites.filter(item => item.file === 'extension/background.js' &&
      item.api === 'dynamic-import').length, 0);
  } finally {
    f.cleanup();
  }
});


test('does not flatten namespace re-exports into named string exports', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/namespace-source.js',
      "export const hiddenSpecifier = './namespace-hidden.js';");
    f.write('extension/namespace-barrel.js',
      "export * as hiddenNamespace from './namespace-source.js';");
    f.write('extension/background.js', [
      "import { hiddenSpecifier } from './namespace-barrel.js';",
      'import(hiddenSpecifier);'
    ].join('\n'));
    f.write('extension/namespace-hidden.js', 'self.loaded = true;');

    const result = discover(f.root);
    const entry = result.entries.find(item =>
      item.file === 'extension/namespace-hidden.js');
    assert.equal(entry.classification, 'unaccounted-for');
    assert.ok(result.dynamicSites.some(item =>
      item.file === 'extension/background.js' &&
      item.api === 'dynamic-import' &&
      item.certainty === 'dynamic-module-target'));
  } finally {
    f.cleanup();
  }
});


test('retains uncertainty when object literal spreads or unknown computed keys can override a property', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "import(({ worker: './spread-override.js', ...dynamicConfig }).worker);",
      "import(({ worker: './computed-override.js', [runtimeKey]: './maybe-override.js' }).worker);"
    ].join('\n'));
    for (const name of ['spread-override.js', 'computed-override.js', 'maybe-override.js']) {
      f.write('extension/' + name, 'self.loaded = true;');
    }

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['spread-override.js', 'computed-override.js', 'maybe-override.js']) {
      assert.equal(byFile.get('extension/' + name).classification, 'unaccounted-for', name);
    }
    assert.equal(result.dynamicSites.filter(item =>
      item.file === 'extension/background.js' &&
      item.api === 'dynamic-import' &&
      item.certainty === 'dynamic-module-target').length, 2);
  } finally {
    f.cleanup();
  }
});


test('traces dynamic imports through static URL objects based on import.meta.url', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "import(new URL('./url-object-import.js', import.meta.url));",
      "import(new URL('bare-relative-url-import.js', import.meta.url));",
      "function unrelatedShadow(URL) { return URL; }",
      "import(new URL('./url-href-import.js', import.meta.url).href);",
      "const staticRequest = './url-aliased-request.js';",
      "import(new URL(staticRequest, import.meta.url).href);",
      "import(new URL('./runtime-url-import.js', chrome.runtime.getURL('')));",
      "import(new URL('./runtime-url-href-import.js', browser.runtime.getURL('')).href);",
      "import('./shadowed-url-module.js');"
    ].join('\n'));
    f.write('extension/shadowed-url-module.js', [
      "function shadowed(URL) { import(new URL('./shadowed-url-import.js', import.meta.url).href); }",
      "function shadowedChrome(chrome) { import(new URL('./shadowed-runtime-url-import.js', chrome.runtime.getURL(''))); }"
    ].join('\n'));
    for (const name of [
      'url-object-import.js', 'bare-relative-url-import.js', 'url-href-import.js', 'url-aliased-request.js',
      'runtime-url-import.js', 'runtime-url-href-import.js',
      'shadowed-url-import.js', 'shadowed-runtime-url-import.js'
    ]) f.write('extension/' + name, 'self.loaded = true;');

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of [
      'url-object-import.js', 'url-href-import.js', 'url-aliased-request.js',
      'runtime-url-import.js', 'runtime-url-href-import.js'
    ]) {
      assert.equal(byFile.get('extension/' + name).classification,
        'statically-rooted-or-imported', name);
      assert.ok(byFile.get('extension/' + name).roots.some(root =>
        root.kind === 'static-dynamic-import-url'), name);
    }
    assert.equal(byFile.get('extension/shadowed-url-import.js').classification,
      'unaccounted-for');
    assert.equal(byFile.get('extension/shadowed-runtime-url-import.js').classification,
      'unaccounted-for');
    assert.ok(result.dynamicSites.some(item =>
      item.file === 'extension/shadowed-url-module.js' &&
      item.api === 'dynamic-import' &&
      item.certainty === 'dynamic-module-target'));
  } finally {
    f.cleanup();
  }
});

test('resolves dynamic import module paths with query/hash suffixes and directory index files', () => {
  const f = fixture();
  try {
    f.write('extension/manifest.json', JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }));
    f.write('extension/background.js', [
      "import('./query-target.js?version=2#module');",
      "import('./folder-target?mode=compact');"
    ].join('\n'));
    f.write('extension/query-target.js', 'self.loaded = true;');
    f.write('extension/folder-target/index.js', 'self.loaded = true;');

    const result = discover(f.root);
    const byFile = new Map(result.entries.map(item => [item.file, item]));
    for (const name of ['query-target.js', 'folder-target/index.js']) {
      assert.equal(byFile.get('extension/' + name).classification,
        'statically-rooted-or-imported', name);
    }
    assert.equal(result.dynamicSites.filter(item =>
      item.file === 'extension/background.js' &&
      item.api === 'dynamic-import' &&
      item.certainty === 'dynamic-module-target').length, 0);
  } finally {
    f.cleanup();
  }
});
