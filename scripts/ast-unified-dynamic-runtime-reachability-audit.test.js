'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { analyze } = require('./ast-unified-dynamic-runtime-reachability-audit');

function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unified-runtime-graph-'));
  for (const [name, source] of Object.entries(files)) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source);
  }
  return root;
}
function run(files) {
  const root = fixture(files);
  try { return analyze(root); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
}
function edge(result, kind, from, to) {
  return result.edges.some(item => item.kind === kind && item.from === from && item.to === to);
}


test('resolves named callback owners passed through a same-module registration wrapper', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/source-a.js': 'globalThis.fromA = true;',
    'extension/source-b.js': 'globalThis.fromB = true;',
    'scripts/main.js': [
      'function onMessage(message) { return message; }',
      'function register(callback) { chrome.runtime.onMessage.addListener(callback); }',
      'register(onMessage);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' && item.expression === 'chrome.runtime.onMessage.addListener'
  );
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-interprocedural-callback-argument', JSON.stringify(registration));
  assert.ok(registration.callbackTarget.endsWith('::onMessage@1:9'), registration.callbackTarget);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});


test('propagates callback owners through multiple wrapper parameters and local aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(message) { return message; }',
      'function registerInner(callback) { chrome.runtime.onMessage.addListener(callback); }',
      'function registerMiddle(handler) { const forwarded = handler; registerInner(forwarded); }',
      'function registerOuter(callback) { registerMiddle(callback); }',
      'registerOuter(onMessage);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item => item.kind === 'external-callback-registration');
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-interprocedural-callback-argument');
  assert.ok(registration.callbackTarget.endsWith('::onMessage@1:9'), registration.callbackTarget);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('retains unknown external callers for exported callback-parameter functions', () => {
  const result = run({
    'package.json': JSON.stringify({
      main: 'scripts/main.js',
      scripts: { audit: 'node scripts/main.js' }
    }),
    'scripts/main.js': [
      "export function installListener(handler) {",
      "  self.addEventListener('message', handler);",
      "}",
      "function localHandler() {}",
      "installListener(localHandler);"
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'scripts/main.js' &&
    item.kind === 'external-callback-registration'
  );
  assert.ok(site, JSON.stringify(result.dynamicSites));
  assert.equal(site.certainty, 'partially-resolved-interprocedural-callback-arguments');
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/main.js' &&
    item.kind === 'unresolved-external-callback-owner' &&
    item.line === site.line
  ), JSON.stringify(result.uncertainty));
  assert.ok(site.callbackTargets.some(target => target.includes('localHandler')));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('retains unknown callers for callback-taking functions returned by exported factories', () => {
  const result = run({
    'package.json': JSON.stringify({
      main: 'scripts/main.js',
      scripts: { audit: 'node scripts/main.js' }
    }),
    'scripts/main.js': [
      'function register(handler) {',
      '  chrome.runtime.onMessage.addListener(handler);',
      '}',
      'export function makeRegistrar() { return register; }',
      'function localHandler(message) { return message; }',
      'register(localHandler);'
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener');
  assert.ok(registration, JSON.stringify(result.dynamicSites));
  assert.equal(registration.certainty, 'partially-resolved-interprocedural-callback-arguments',
    JSON.stringify(registration));
  assert.ok(registration.callbackTargets.some(target => target.includes('localHandler')),
    JSON.stringify(registration));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner' &&
    item.registrationApi === 'chrome.runtime.onMessage.addListener').length, 1,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps nested callback wrappers uncertain when an intermediate parameter has no known caller', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function registerInner(callback) { chrome.runtime.onMessage.addListener(callback); }',
      'function registerOuter(handler) { registerInner(handler); }'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item => item.kind === 'external-callback-registration');
  assert.ok(registration);
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 1);
  const summary = result.uncertaintySummary.unresolvedExternalCallbackSites;
  assert.equal(summary.total, 1);
  assert.equal(summary.samples.length, 1);
  assert.equal(summary.samples[0].file, 'scripts/main.js');
  assert.equal(summary.samples[0].line, 1);
  assert.equal(summary.samples[0].registrationApi, 'chrome.runtime.onMessage.addListener');
});


test('retains every known callback owner passed through a shared helper', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function firstHandler() {}',
      'function secondHandler() {}',
      'function register(callback) { chrome.runtime.onMessage.addListener(callback); }',
      'register(firstHandler);',
      'register(secondHandler);'
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener'
  );
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-multiple-interprocedural-callback-arguments');
  assert.equal(registration.callbackTargets.length, 2);
  assert.ok(registration.callbackTargets.some(target => target.includes('::firstHandler@')));
  assert.ok(registration.callbackTargets.some(target => target.includes('::secondHandler@')));
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('retains every known handleEvent owner forwarded through a listener helper', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function register(listener) { document.addEventListener("ready", listener); }',
      'register({ handleEvent() {} });',
      'register({ handleEvent() {} });'
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'document.addEventListener'
  );
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-multiple-object-event-handler-bindings');
  assert.equal(registration.callbackTargets.length, 2);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('recognizes Promise executor and resolver callbacks as known external owners', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'new Promise((resolve, reject) => {',
      '  setTimeout(resolve, 0);',
      '  setTimeout(reject, 0);',
      '});'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item => item.kind === 'external-callback-registration');
  assert.ok(registrations.some(item => item.expression === 'Promise' && item.certainty === 'resolved-inline-callback'));
  assert.equal(registrations.filter(item => item.certainty === 'resolved-promise-resolver').length, 2);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('does not treat chrome.tabs.update options as an optional callback', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function update(tabId, properties, callback) {',
      '  chrome.tabs.update(tabId, properties);',
      '  chrome.tabs.update(tabId, properties, callback);',
      '}'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.expression === 'chrome.tabs.update'
  );
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].certainty, 'unresolved-callback-owner');
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner' && item.expression === 'chrome.tabs.update'
  ).length, 1);
});

test('caps unresolved external callback owner samples without truncating totals', () => {
  const registrations = Array.from({length:45}, (_, index) =>
    `chrome.runtime.onMessage.addListener(handler${index});`
  ).join('\n');
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': registrations
  });
  const summary = result.uncertaintySummary.unresolvedExternalCallbackSites;
  assert.equal(summary.total, 45);
  assert.equal(summary.samples.length, 40);
  assert.equal(summary.samples[0].line, 1);
  assert.equal(summary.samples[39].line, 40);
});



test('resolves callback owners passed through object-literal method wrappers', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(message) { return message; }',
      'const registrar = { register(callback) { chrome.runtime.onMessage.addListener(callback); } };',
      'registrar.register(onMessage);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item => item.kind === 'external-callback-registration');
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-interprocedural-callback-argument');
  assert.match(registration.callbackTarget, /scripts\/main\.js::onMessage@1:/);
  assert.equal(registration.callbackTarget, registration.resolved);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('resolves callback owners passed through aliased object-literal method wrappers', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(message) { return message; }',
      'const registrar = { register: callback => chrome.runtime.onMessage.addListener(callback) };',
      'const alias = registrar;',
      'alias.register(onMessage);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item => item.kind === 'external-callback-registration');
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-interprocedural-callback-argument');
  assert.match(registration.callbackTarget, /scripts\/main\.js::onMessage@1:/);
  assert.equal(registration.callbackTarget, registration.resolved);
});


test('resolves callback owners through cyclic wrapper forwarding without losing known roots', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(message) { return message; }',
      'function registerFirst(callback) { registerSecond(callback); }',
      'function registerSecond(callback) { registerFirst(callback); chrome.runtime.onMessage.addListener(callback); }',
      'registerFirst(onMessage);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item => item.kind === 'external-callback-registration');
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-interprocedural-callback-argument');
  assert.match(registration.callbackTarget, /::onMessage@1:/);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('resolves callback wrappers declared as arrow-function variables', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(message) { return message; }',
      'const register = callback => chrome.runtime.onMessage.addListener(callback);',
      'register(onMessage);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item => item.kind === 'external-callback-registration');
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-interprocedural-callback-argument');
  assert.match(registration.callbackTarget, /::onMessage@1:/);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('resolves callback owners through an imported registration wrapper', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/registrar.js': 'export function register(callback) { chrome.runtime.onMessage.addListener(callback); }',
    'scripts/main.js': "import { register } from './registrar.js'; function onMessage(message) { return message; } register(onMessage);"
  });
  const registration = result.dynamicSites.find(item =>
    item.file === 'scripts/registrar.js' && item.kind === 'external-callback-registration'
  );
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-interprocedural-callback-argument');
  assert.ok(registration.callbackTarget.endsWith('::onMessage@1:52'), registration.callbackTarget);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});


test('resolves callback wrappers imported through a named re-export alias', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/registrar.js': 'export function register(callback) { chrome.runtime.onMessage.addListener(callback); }',
    'scripts/barrel.js': "export { register as subscribe } from './registrar.js';",
    'scripts/main.js': "import { subscribe } from './barrel.js'; function onMessage(message) { return message; } subscribe(onMessage);"
  });
  const registration = result.dynamicSites.find(item =>
    item.file === 'scripts/registrar.js' && item.kind === 'external-callback-registration'
  );
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-interprocedural-callback-argument');
  assert.match(registration.callbackTarget, /::onMessage@1:/);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
  assert.ok(edge(result, 'function-call', 'scripts/main.js', 'scripts/registrar.js'));
});

test('resolves callback wrappers imported through an export-star barrel', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/registrar.js': 'export function register(callback) { chrome.runtime.onMessage.addListener(callback); }',
    'scripts/barrel.js': "export * from './registrar.js';",
    'scripts/main.js': "import { register } from './barrel.js'; function onMessage(message) { return message; } register(onMessage);"
  });
  const registration = result.dynamicSites.find(item =>
    item.file === 'scripts/registrar.js' && item.kind === 'external-callback-registration'
  );
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-interprocedural-callback-argument');
  assert.match(registration.callbackTarget, /::onMessage@1:/);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});


test('does not expose a default callback wrapper through export-star', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/registrar.js': 'export default function register(callback) { chrome.runtime.onMessage.addListener(callback); }',
    'scripts/barrel.js': "export * from './registrar.js';",
    'scripts/main.js': "import register from './barrel.js'; function onMessage(message) { return message; } register(onMessage);"
  });
  const registration = result.dynamicSites.find(item =>
    item.file === 'scripts/registrar.js' && item.kind === 'external-callback-registration'
  );
  assert.ok(registration);
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 1);
});

test('keeps known callback owners while marking another callsite uncertain', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(message) {}',
      'function register(callback) { chrome.runtime.onMessage.addListener(callback); }',
      'register(onMessage); register(getRuntimeCallback());'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item => item.kind === 'external-callback-registration');
  assert.ok(registration);
  assert.equal(registration.certainty, 'partially-resolved-interprocedural-callback-arguments');
  assert.equal(registration.callbackTargets.length, 1);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 1);
});

test('resolves every known callback owner when callsites disagree on the owner', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function first(message) {}',
      'function second(message) {}',
      'function register(callback) { chrome.runtime.onMessage.addListener(callback); }',
      'register(first); register(second);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item => item.kind === 'external-callback-registration');
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-multiple-interprocedural-callback-arguments');
  assert.equal(registration.callbackTargets.length, 2);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('resolves dynamic import, importScripts, executeScript files, and registered content scripts', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "const plugin = './plugins/' + 'alpha.js'; import(plugin); importScripts('./worker-extra.js');",
    'scripts/plugins/alpha.js': 'export const active = true;',
    'scripts/worker-extra.js': 'self.ready = true;',
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background/worker.js' },
      content_scripts: [{ matches: ['https://example.com/*'], js: ['content.js'] }]
    }),
    'extension/background/worker.js': "chrome.scripting.executeScript({ target: { tabId: 1 }, files: ['scripts/injected.js'] }); chrome.scripting.registerContentScripts([{ id: 'late', js: [{ file: 'scripts/registered.js' }] }]); const script = document.createElement('script'); script.src = 'scripts/dom-injected.js'; document.head.appendChild(script);",
    'extension/content.js': 'void 0;',
    'extension/scripts/injected.js': 'void 0;',
    'extension/scripts/registered.js': 'void 0;',
    'extension/scripts/dom-injected.js': 'void 0;'
  });
  assert.equal(result.parseErrors.length, 0);
  assert.ok(result.roots.includes('scripts/main.js'));
  assert.ok(result.roots.includes('extension/background/worker.js'));
  assert.ok(result.roots.includes('extension/content.js'));
  assert.ok(edge(result, 'dynamic-import', 'scripts/main.js', 'scripts/plugins/alpha.js'));
  assert.ok(edge(result, 'importScripts', 'scripts/main.js', 'scripts/worker-extra.js'));
  assert.ok(edge(result, 'chrome.scripting.executeScript.files', 'extension/background/worker.js', 'extension/scripts/injected.js'));
  assert.ok(edge(result, 'chrome.scripting.registerContentScripts', 'extension/background/worker.js', 'extension/scripts/registered.js'));
  assert.ok(edge(result, 'dom-script-src-injection', 'extension/background/worker.js', 'extension/scripts/dom-injected.js'));
});


test('includes extension HTML script entrypoints and packaged data fallback dependencies', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': 'module.exports = true;',
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' },
      options_page: 'Tutorial.html'
    }),
    'extension/background.js': "async function fetchPackagedJsonAssignment(filename) { return fetch(chrome.runtime.getURL(filename)); } const fallbackAssignments = { 'corpus.json.gz': ['corpus-fallback.js', 'const CORPUS = ', ';'] }; async function loadWords() { return fetchPackagedJsonAssignment('words-fallback.js'); }",
    'extension/Tutorial.html': '<script src="Tutorial.js"></script>',
    'extension/Tutorial.js': 'globalThis.guide = true;',
    'extension/multiverse-post.html': '<script src="multiverse-post.js"></script>',
    'extension/multiverse-post.js': 'globalThis.handoff = true;',
    'extension/words-fallback.js': 'const WORDS = [];',
    'extension/corpus-fallback.js': 'const CORPUS = [];'
  });
  assert.ok(result.roots.includes('extension/Tutorial.js'));
  assert.ok(result.roots.includes('extension/multiverse-post.js'));
  assert.ok(edge(result, 'packaged-data-fetch', 'extension/background.js', 'extension/words-fallback.js'));
  assert.ok(edge(result, 'packaged-data-fallback', 'extension/background.js', 'extension/corpus-fallback.js'));
  assert.ok(result.reachable.includes('extension/Tutorial.js'));
  assert.ok(result.reachable.includes('extension/multiverse-post.js'));
  assert.ok(result.reachable.includes('extension/words-fallback.js'));
  assert.ok(result.reachable.includes('extension/corpus-fallback.js'));
});


test('discovers Playwright specs and GitHub Actions Node commands as execution roots', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { test: 'playwright test' } }),
    'playwright.config.js': "module.exports = { testDir: './tests/browser', reporter: [['./tests/browser/progress-reporter.js']] };",
    'tests/browser/example.spec.js': 'test("example", async () => {});',
    'tests/browser/progress-reporter.js': 'module.exports = class Reporter {};',
    'tests/selector/contract.test.mjs': 'export const ready = true;',
    'scripts/test-sample.js': 'module.exports = true;',
    '.github/workflows/ci.yml': "jobs:\n  checks:\n    steps:\n      - run: node --test scripts/ci-check.test.js\n      - run: node --test tests/selector/*.test.mjs\n      - run: node regression-suite/tests/run-regression.mjs extension\n      - run: for test_file in scripts/test-*.js; do node \"$test_file\"; done",
    'scripts/ci-check.test.js': "require('./ci-helper.js');",
    'scripts/ci-helper.js': 'module.exports = true;',
    'regression-suite/tests/run-regression.mjs': 'export const ready = true;'
  });
  assert.ok(result.roots.includes('playwright.config.js'));
  assert.ok(result.roots.includes('tests/browser/example.spec.js'));
  assert.ok(result.roots.includes('tests/browser/progress-reporter.js'));
  assert.ok(result.roots.includes('tests/selector/contract.test.mjs'));
  assert.ok(result.roots.includes('scripts/test-sample.js'));
  assert.ok(result.roots.includes('scripts/ci-check.test.js'));
  assert.ok(result.roots.includes('regression-suite/tests/run-regression.mjs'));
  assert.ok(edge(result, 'commonjs-require', 'scripts/ci-check.test.js', 'scripts/ci-helper.js'));
});


test('discovers nested composite-action Node commands as execution roots', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { test: 'playwright test' } }),
    '.github/actions/audit/action.yml': [
      'name: Audit action',
      'runs:',
      '  using: composite',
      '  steps:',
      '    - shell: bash',
      '      run: node scripts/action-audit.js'
    ].join('\n'),
    '.github/actions/nested/verify/action.yaml': [
      'name: Nested verify action',
      'runs:',
      '  using: composite',
      '  steps:',
      '    - shell: bash',
      '      run: node scripts/action-verify.mjs'
    ].join('\n'),
    'scripts/action-audit.js': "const helper = require('./action-helper.js'); helper.run();",
    'scripts/action-helper.js': 'exports.run = () => true;',
    'scripts/action-verify.mjs': 'export const verified = true;'
  });
  assert.ok(result.roots.includes('scripts/action-audit.js'));
  assert.ok(result.roots.includes('scripts/action-verify.mjs'));
  assert.ok(edge(result, 'commonjs-require', 'scripts/action-audit.js', 'scripts/action-helper.js'));
});

test('discovers direct Node entrypoints outside conventional script folders and after shell separators', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'echo begin; node tools/package-audit.js' } }),
    '.github/workflows/tools.yml': [
      'jobs:',
      '  check:',
      '    steps:',
      '      - working-directory: tools',
      '        run: node --test workflow-audit.test.mjs'
    ].join('\n'),
    '.github/actions/tools/action.yml': [
      'name: Tools action',
      'runs:',
      '  using: composite',
      '  steps:',
      '    - shell: bash',
      '      run: node ./tools/action-audit.js'
    ].join('\n'),
    'tools/package-audit.js': "require('./shared.js');",
    'tools/shared.js': 'module.exports = true;',
    'tools/workflow-audit.test.mjs': 'export const workflowTest = true;',
    'tools/action-audit.js': 'export const actionAudit = true;'
  });
  assert.ok(result.roots.includes('tools/package-audit.js'));
  assert.ok(result.roots.includes('tools/workflow-audit.test.mjs'));
  assert.ok(result.roots.includes('tools/action-audit.js'));
  assert.ok(edge(result, 'commonjs-require', 'tools/package-audit.js', 'tools/shared.js'));
});

test('expands question-mark workflow Node entrypoint globs', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { test: 'playwright test' } }),
    '.github/workflows/ci.yml': 'steps:\n  - run: node --test scripts/check?.test.mjs\n',
    'scripts/check1.test.mjs': 'export const one = true;',
    'scripts/check2.test.mjs': 'export const two = true;',
    'scripts/check-extra.test.mjs': 'export const extra = true;'
  });
  assert.ok(result.roots.includes('scripts/check1.test.mjs'));
  assert.ok(result.roots.includes('scripts/check2.test.mjs'));
  assert.equal(result.roots.includes('scripts/check-extra.test.mjs'), false);
});

test('expands package-script Node test globs into unified execution roots', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { test: 'node --test scripts/*.test.js' } }),
    'scripts/alpha.test.js': "require('./helper.js');",
    'scripts/beta.test.js': 'module.exports = true;',
    'scripts/helper.js': 'module.exports = true;'
  });
  assert.ok(result.roots.includes('scripts/alpha.test.js'));
  assert.ok(result.roots.includes('scripts/beta.test.js'));
  assert.ok(edge(result, 'commonjs-require', 'scripts/alpha.test.js', 'scripts/helper.js'));
});

test('resolves service-worker global content-script arrays referenced by browser test injections', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { test: 'playwright test' } }),
    'playwright.config.js': "module.exports = { testDir: './tests/browser' };",
    'extension/manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }),
    'extension/background.js': "const BLB_CONTENT_SCRIPT_FILES = ['content.js', 'collector.js']; const SCRIPT_TAGGER_CONTENT_SCRIPT_FILES = ['tagger.js'];",
    'extension/content.js': 'globalThis.content = true;',
    'extension/collector.js': 'globalThis.collector = true;',
    'extension/tagger.js': 'globalThis.tagger = true;',
    'tests/browser/injection.spec.js': "async function reinject(worker, id) { await worker.evaluate(async tabId => { await chrome.scripting.executeScript({ target: { tabId }, files: BLB_CONTENT_SCRIPT_FILES }); }, id); }"
  });
  assert.ok(edge(result, 'chrome.scripting.executeScript.files', 'tests/browser/injection.spec.js', 'extension/content.js'));
  assert.ok(edge(result, 'chrome.scripting.executeScript.files', 'tests/browser/injection.spec.js', 'extension/collector.js'));
  assert.equal(result.uncertainty.filter(item => item.kind === 'chrome.scripting.executeScript.files').length, 0);
});

test('propagates imported function calls and object/callback parameter bindings across modules', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import { service } from './service.js'; import { invoke } from './helper.js'; invoke(service, () => service.start()); setTimeout(() => service.start(), 1);",
    'scripts/helper.js': 'export function invoke(target, callback) { target.start(); callback(); }',
    'scripts/service.js': 'export const service = { start() {} };'
  });
  assert.ok(edge(result, 'static-import', 'scripts/main.js', 'scripts/helper.js'));
  assert.ok(edge(result, 'function-call', 'scripts/main.js', 'scripts/helper.js'));
  assert.ok(result.edges.some(item => item.kind === 'cross-module-binding-import' && item.file === 'scripts/main.js' && item.detail === 'service'));
  assert.ok(result.dynamicSites.some(item => item.kind === 'cross-module-property-read' && item.expression === 'service[start]' && item.certainty === 'resolved-property-key'));
  assert.ok(result.edges.some(item => item.kind === 'function-argument' && item.file === 'scripts/main.js'));
  assert.ok(result.edges.some(item => item.kind === 'runtime-flow:callback-registration'));
  assert.ok(result.edges.some(item => item.kind === 'runtime-flow:closure-capture'));
  assert.ok(result.dynamicSites.some(item => item.kind === 'callback-argument' && item.certainty === 'resolved-inline-callback'));
});


test('propagates object identity returned by an imported helper into the caller', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/service.js': 'export const service = { start() {} };',
    'scripts/helper.js': "import { service } from './service.js'; export function getService() { return service; }",
    'scripts/main.js': "import { getService } from './helper.js'; const result = getService(); result.start();"
  });
  assert.ok(edge(result, 'function-call', 'scripts/main.js', 'scripts/helper.js'));
  assert.ok(edge(result, 'cross-module-function-return', 'scripts/helper.js', 'scripts/main.js'));
  assert.ok(result.edges.some(item => item.kind === 'cross-module-binding-import' && item.file === 'scripts/helper.js'));
});

test('connects container writes to reads and records constant computed property keys', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "const registry = new Map(); const handler = () => run(); registry.set('ready', handler); const selected = registry.get('ready'); const key = 'start'; service[key]();"
  });
  assert.ok(result.edges.some(item => item.kind === 'container-store'));
  assert.ok(result.edges.some(item => item.kind === 'container-read'));
  assert.ok(result.dynamicSites.some(item => item.kind === 'constant-computed-property' && item.expression === 'start'));
});

test('keeps shadowed constants distinct and does not falsely resolve a dynamic import', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "const plugin = './plugins/known.js'; function load() { const plugin = process.env.PLUGIN; return import(plugin); }",
    'scripts/plugins/known.js': 'export default true;'
  });
  const site = result.dynamicSites.find(item => item.kind === 'dynamic-import');
  assert.ok(site);
  assert.equal(site.resolved, null);
  assert.equal(site.certainty, 'unresolved-dynamic-import');
  assert.deepEqual(site.affectedRoots, ['scripts/main.js']);
});

test('scopes unresolved dynamic uncertainty to roots that can reach its source', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { first: 'node scripts/first.js', second: 'node scripts/second.js' } }),
    'scripts/first.js': "import('./plugins/' + process.env.PLUGIN);",
    'scripts/second.js': 'module.exports = true;',
    'scripts/plugins/known.js': 'module.exports = true;',
    'scripts/other/unused.js': 'module.exports = false;'
  });
  const site = result.uncertainty.find(item => item.kind === 'dynamic-import');
  assert.ok(site);
  assert.deepEqual(site.affectedRoots, ['scripts/first.js']);
  assert.equal(result.unresolvedByRoot['scripts/second.js'].length, 0);
  assert.ok(result.uncertainFiles.some(item => item.file === 'scripts/plugins/known.js' && item.affectedRoots.includes('scripts/first.js')));
  assert.ok(!result.definiteUnreachable.includes('scripts/plugins/known.js'));
  assert.ok(result.definiteUnreachable.includes('scripts/other/unused.js'), 'unrelated folders remain definite inventory rather than inheriting another root\'s uncertainty');
});

test('keeps unresolved computed properties uncertain rather than attributing arbitrary owners', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': 'const key = getRuntimeKey(); service[key]();'
  });
  assert.ok(result.uncertainty.some(item => item.kind === 'unresolved-computed-property'));
  assert.ok(result.uncertainty.some(item => item.affectedRoots.includes('scripts/main.js')));
});

test('does not claim unreachable files are deletion candidates', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': 'module.exports = true;',
    'scripts/unreferenced.js': 'module.exports = false;'
  });
  assert.ok(result.definiteUnreachable.includes('scripts/unreferenced.js'));
  // The field is explicitly an inventory only; unresolved behavior never
  // changes this into a deletion recommendation.
  assert.ok(!Object.keys(result).some(key => /deleteCandidates/i.test(key)));
});


test('reports uncertainty observations grouped by kind, affected root, and source file', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import('./plugins/' + process.env.PLUGIN); const key = getKey(); service[key]();",
    'scripts/plugins/known.js': 'module.exports = true;'
  });
  const kindTotal = Object.values(result.uncertaintySummary.byKind).reduce((sum, count) => sum + count, 0);
  assert.equal(kindTotal, result.uncertainty.length);
  assert.ok(result.uncertaintySummary.byKind['dynamic-import'] >= 1);
  assert.ok(result.uncertaintySummary.byKind['unresolved-computed-property'] >= 1);
  assert.ok(result.uncertaintySummary.byAffectedRoot['scripts/main.js']);
  assert.ok(result.uncertaintySummary.topFiles.some(item => item.file === 'scripts/main.js'));
  assert.ok(result.uncertaintySummary.computedPropertyRoles.call >= 1);
  assert.ok(result.uncertaintySummary.topComputedPropertyKeys.some(item => item.expression === 'key'));
  assert.equal(result.uncertaintySummary.computedPropertyCallSites.length, 1);
  assert.ok(result.uncertaintySummary.unresolvedLoaderSites.some(item =>
    item.kind === 'dynamic-import' && item.affectedRoots.includes('scripts/main.js')
  ));
});



test('classifies computed properties that flow into indirect calls, constructors, and callbacks', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "const handler = registry[getHandlerKey()]; const alias = handler; alias(); const Constructor = constructors[getConstructorKey()]; new Constructor(); const callback = callbacks[getCallbackKey()]; setTimeout(callback, 1);"
  });
  const roles = result.uncertainty.filter(item => item.kind === 'unresolved-computed-property').map(item => item.accessRole);
  assert.ok(roles.includes('indirect-call'), JSON.stringify(roles));
  assert.ok(roles.includes('indirect-construct'), JSON.stringify(roles));
  assert.ok(roles.includes('indirect-callback'), JSON.stringify(roles));
  assert.equal(result.uncertaintySummary.computedPropertyCallSites.length, 3);
});

test('resolves importScripts loop targets from a constant array', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "const files = ['./one.js', './two.js']; for (const file of files) { importScripts(file); }",
    'scripts/one.js': 'self.one = true;',
    'scripts/two.js': 'self.two = true;'
  });
  assert.ok(edge(result, 'importScripts', 'scripts/main.js', 'scripts/one.js'));
  assert.ok(edge(result, 'importScripts', 'scripts/main.js', 'scripts/two.js'));
  assert.equal(result.uncertainty.filter(item => item.kind === 'importScripts').length, 0);
});


test('function array summaries exclude nested returns and reject mixed dynamic return paths', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "function contentFiles(flag) { function unrelated() { return ['not-injected.js']; } if (flag) return ['one.js']; return ['two.js']; } chrome.scripting.executeScript({ target: { tabId: 1 }, files: contentFiles(true) }); function uncertainFiles(flag) { if (flag) return ['known.js']; return getRuntimeFiles(); } chrome.scripting.executeScript({ target: { tabId: 1 }, files: uncertainFiles(true) });",
    'extension/one.js': 'globalThis.one = true;',
    'extension/two.js': 'globalThis.two = true;',
    'extension/not-injected.js': 'globalThis.unrelated = true;',
    'extension/known.js': 'globalThis.known = true;'
  });
  assert.ok(edge(result, 'chrome.scripting.executeScript.files', 'scripts/main.js', 'extension/one.js'));
  assert.ok(edge(result, 'chrome.scripting.executeScript.files', 'scripts/main.js', 'extension/two.js'));
  assert.ok(!edge(result, 'chrome.scripting.executeScript.files', 'scripts/main.js', 'extension/not-injected.js'));
  assert.equal(result.uncertainty.filter(item => item.kind === 'chrome.scripting.executeScript.files').length, 1);
  assert.ok(!result.functionArraySummaries.some(item => item.name === 'uncertainFiles'));
});


test('resolves aliased chrome.scripting loader namespaces and preserves dynamic targets', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': 'module.exports = true;',
    'extension/manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }),
    'extension/background.js': [
      'const scripting = chrome.scripting;',
      'const scriptingAlias = scripting;',
      "scriptingAlias.executeScript({ target: { tabId: 1 }, files: ['scripts/injected.js'] });",
      "scripting.registerContentScripts([{ id: 'late', js: [{ file: 'scripts/registered.js' }] }]);",
      'const lateOptions = getRuntimeRegistrationOptions();',
      'scriptingAlias.registerContentScripts(lateOptions);'
    ].join(' '),
    'extension/scripts/injected.js': 'globalThis.injected = true;',
    'extension/scripts/registered.js': 'globalThis.registered = true;',
    'extension/scripts/late.js': 'globalThis.late = true;'
  });
  assert.ok(edge(result, 'chrome.scripting.executeScript.files', 'extension/background.js', 'extension/scripts/injected.js'));
  assert.ok(edge(result, 'chrome.scripting.registerContentScripts', 'extension/background.js', 'extension/scripts/registered.js'));
  const unresolved = result.uncertainty.filter(item => item.kind === 'chrome.scripting.registerContentScripts');
  assert.equal(unresolved.length, 1);
  assert.ok(unresolved[0].affectedRoots.includes('extension/background.js'));
  assert.ok(result.uncertainFiles.some(item =>
    item.file === 'extension/scripts/late.js' &&
    item.affectedRoots.includes('extension/background.js')
  ));
});


test('resolves destructured and directly aliased chrome.scripting loader methods', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': 'module.exports = true;',
    'extension/manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }),
    'extension/background.js': [
      'const { executeScript: inject, registerContentScripts: register } = chrome.scripting;',
      "inject({ target: { tabId: 1 }, files: ['scripts/destructured.js'] });",
      "const registerAlias = chrome.scripting.registerContentScripts;",
      "registerAlias([{ id: 'alias', js: [{ file: 'scripts/aliased.js' }] }]);"
    ].join(' '),
    'extension/scripts/destructured.js': 'globalThis.destructured = true;',
    'extension/scripts/aliased.js': 'globalThis.aliased = true;'
  });
  assert.ok(edge(result, 'chrome.scripting.executeScript.files', 'extension/background.js', 'extension/scripts/destructured.js'));
  assert.ok(edge(result, 'chrome.scripting.registerContentScripts', 'extension/background.js', 'extension/scripts/aliased.js'));
});


test('resolves Worker and SharedWorker entrypoints, including constructor aliases and URL literals', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "new Worker('./worker.js');",
      "const WorkerAlias = Worker; new WorkerAlias(new URL('./module-worker.js', import.meta.url), { type: 'module' });",
      "new SharedWorker('./shared-worker.js');",
      "const SharedWorkerAlias = SharedWorker; new SharedWorkerAlias('./shared-alias-worker.js');",
      "const GlobalSharedWorkerAlias = globalThis.SharedWorker; new GlobalSharedWorkerAlias('./global-shared-worker.js');",
      "new window.Worker('./window-worker.js');",
      "const GlobalWorkerAlias = globalThis.Worker; new GlobalWorkerAlias('./global-worker.js');"
    ].join(' '),
    'scripts/worker.js': 'self.onmessage = () => {};',
    'scripts/module-worker.js': 'importScripts("./worker-dependency.js");',
    'scripts/shared-worker.js': 'onconnect = () => {};',
    'scripts/shared-alias-worker.js': 'onconnect = () => {};',
    'scripts/global-shared-worker.js': 'onconnect = () => {};',
    'scripts/window-worker.js': 'self.windowWorker = true;',
    'scripts/global-worker.js': 'self.globalWorker = true;',
    'scripts/worker-dependency.js': 'self.dependency = true;'
  });
  assert.ok(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/worker.js'));
  assert.ok(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/module-worker.js'));
  assert.ok(edge(result, 'shared-worker-constructor', 'scripts/main.js', 'scripts/shared-worker.js'));
  assert.ok(edge(result, 'shared-worker-constructor', 'scripts/main.js', 'scripts/shared-alias-worker.js'));
  assert.ok(edge(result, 'shared-worker-constructor', 'scripts/main.js', 'scripts/global-shared-worker.js'));
  assert.ok(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/window-worker.js'));
  assert.ok(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/global-worker.js'));
  assert.ok(edge(result, 'importScripts', 'scripts/module-worker.js', 'scripts/worker-dependency.js'));
});

test('does not resolve Worker, ServiceWorker, or Worklet URL entrypoints through a shadowed URL constructor', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function install(URL) {',
      "  new Worker(new URL('./shadowed-worker.js', import.meta.url), { type: 'module' });",
      "  navigator.serviceWorker.register(new URL('./shadowed-service-worker.js', import.meta.url));",
      "  audioContext.audioWorklet.addModule(new URL('./shadowed-worklet.js', import.meta.url));",
      '}'
    ].join(' '),
    'scripts/shadowed-worker.js': 'self.onmessage = () => {};',
    'scripts/shadowed-service-worker.js': 'self.addEventListener("fetch", () => {});',
    'scripts/shadowed-worklet.js': 'registerProcessor("shadowed", class {});'
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/shadowed-worker.js'), false);
  assert.equal(edge(result, 'service-worker-register', 'scripts/main.js', 'scripts/shadowed-service-worker.js'), false);
  assert.equal(edge(result, 'worklet-module', 'scripts/main.js', 'scripts/shadowed-worklet.js'), false);
  for (const kind of ['worker-constructor', 'service-worker-register', 'worklet-module']) {
    assert.ok(result.uncertainty.some(item =>
      item.kind === kind && item.file === 'scripts/main.js' &&
      item.certainty.startsWith('unresolved-')
    ), JSON.stringify(result.uncertainty));
  }
});

test('resolves ServiceWorker registration and Worklet module loaders', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "navigator.serviceWorker.register('./service-worker.js');",
      "audioContext.audioWorklet.addModule('./audio-processor.js');",
      "CSS.paintWorklet.addModule(new URL('./paint-worklet.js', import.meta.url));",
      "CSS.layoutWorklet.addModule('./layout-worklet.js');",
      "const serviceWorkerContainer = navigator.serviceWorker;",
      "const serviceWorkerAlias = serviceWorkerContainer; serviceWorkerAlias.register('./aliased-service-worker.js');",
      "const audioWorklet = audioContext.audioWorklet;",
      "const audioWorkletAlias = audioWorklet; audioWorkletAlias.addModule('./aliased-audio-processor.js');",
      "let assignedServiceWorker; assignedServiceWorker = navigator.serviceWorker; assignedServiceWorker.register('./assigned-service-worker.js');",
      "let assignedAudioWorklet; assignedAudioWorklet = audioContext.audioWorklet; assignedAudioWorklet.addModule('./assigned-audio-processor.js');",
      "let AssignedWorker; AssignedWorker = window.Worker; new AssignedWorker('./assigned-window-worker.js');"
    ].join(' '),
    'scripts/service-worker.js': 'self.addEventListener("fetch", () => {});',
    'scripts/audio-processor.js': 'class Processor extends AudioWorkletProcessor {};',
    'scripts/paint-worklet.js': 'registerPaint("sample", class {});',
    'scripts/layout-worklet.js': 'registerLayout("sample", class {});',
    'scripts/aliased-service-worker.js': 'self.addEventListener("fetch", () => {});',
    'scripts/aliased-audio-processor.js': 'registerProcessor("aliased", class {});',
    'scripts/assigned-service-worker.js': 'self.addEventListener("fetch", () => {});',
    'scripts/assigned-audio-processor.js': 'registerProcessor("assigned", class {});',
    'scripts/assigned-window-worker.js': 'self.onmessage = () => {};'
  });
  assert.equal(result.parseErrors.length, 0);
  assert.ok(edge(result, 'service-worker-register', 'scripts/main.js', 'scripts/service-worker.js'));
  assert.ok(edge(result, 'worklet-module', 'scripts/main.js', 'scripts/audio-processor.js'));
  assert.ok(edge(result, 'worklet-module', 'scripts/main.js', 'scripts/paint-worklet.js'));
  assert.ok(edge(result, 'worklet-module', 'scripts/main.js', 'scripts/layout-worklet.js'));
  assert.ok(edge(result, 'service-worker-register', 'scripts/main.js', 'scripts/aliased-service-worker.js'));
  assert.ok(edge(result, 'worklet-module', 'scripts/main.js', 'scripts/aliased-audio-processor.js'));
  assert.equal(edge(result, 'service-worker-register', 'scripts/main.js', 'scripts/assigned-service-worker.js'), false);
  assert.equal(edge(result, 'worklet-module', 'scripts/main.js', 'scripts/assigned-audio-processor.js'), false);
  assert.equal(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/assigned-window-worker.js'), false);
  assert.equal(result.uncertainty.filter(item =>
    ['service-worker-register', 'worklet-module'].includes(item.kind) &&
    item.file === 'scripts/main.js' && item.certainty.startsWith('unresolved-')
  ).length, 2, JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'worker-constructor' && item.file === 'scripts/main.js' &&
    item.certainty === 'unresolved-worker-target'), JSON.stringify(result.uncertainty));
});


test('keeps dynamic ServiceWorker and Worklet loader targets explicitly uncertain', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "navigator.serviceWorker.register(getWorkerScript());",
      "audioContext.audioWorklet.addModule(resolveProcessor());",
      "navigator.serviceWorker.register(new URL('./other-service-worker.js', location.href));",
      "audioContext.audioWorklet.addModule(new URL('./other-processor.js', location.href));"
    ].join(' '),
    'scripts/service-worker.js': 'self.addEventListener("fetch", () => {});',
    'scripts/processor.js': 'registerProcessor("sample", class {});',
    'scripts/other-service-worker.js': 'self.addEventListener("fetch", () => {});',
    'scripts/other-processor.js': 'registerProcessor("other", class {});'
  });
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'service-worker-register' && item.affectedRoots.includes('scripts/main.js')
  ));
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'worklet-module' && item.affectedRoots.includes('scripts/main.js')
  ));
  assert.equal(edge(result, 'service-worker-register', 'scripts/main.js', 'scripts/service-worker.js'), false);
  assert.equal(edge(result, 'worklet-module', 'scripts/main.js', 'scripts/processor.js'), false);
  assert.equal(edge(result, 'service-worker-register', 'scripts/main.js', 'scripts/other-service-worker.js'), false);
  assert.equal(edge(result, 'worklet-module', 'scripts/main.js', 'scripts/other-processor.js'), false);
});


test('tracks DOM script injection through aliased document and createElement bindings', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const doc = document;',
      'const create = doc.createElement;',
      "const script = create('script');",
      "script.src = './injected.js';",
      'const alias = script;',
      "alias.setAttribute('src', './also-injected.js');",
      'const append = doc.head.appendChild;',
      'append(alias);'
    ].join(' '),
    'extension/injected.js': 'globalThis.injected = true;',
    'extension/also-injected.js': 'globalThis.alsoInjected = true;'
  });
  assert.ok(edge(result, 'dom-script-src-injection', 'scripts/main.js', 'extension/injected.js'));
  assert.ok(edge(result, 'dom-script-setAttribute-injection', 'scripts/main.js', 'extension/also-injected.js'));
  assert.ok(result.dynamicSites.some(item => item.kind === 'dom-script-append' && item.expression === 'alias'));
});


test('does not classify shadowed ServiceWorker, URL, or Blob bindings as native loaders', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function install(navigator, URL, Blob) {',
      "  navigator.serviceWorker.register('./shadowed-service-worker.js');",
      "  new Worker(URL.createObjectURL(new Blob(['self.onmessage = () => {};'], { type: 'text/javascript' })));",
      '}',
      "function shadowedWorker(Worker) { new Worker('./shadowed-worker.js'); }",
      "function shadowedWindow(window) { new window.Worker('./shadowed-window-worker.js'); }"
    ].join(' '),
    'scripts/shadowed-service-worker.js': 'self.addEventListener("fetch", () => {});'
  });
  assert.equal(result.dynamicSites.filter(item => item.kind === 'service-worker-register').length, 0);
  assert.equal(result.uncertainty.filter(item => item.kind === 'generated-worker-source').length, 0);
  assert.ok(result.uncertainty.some(item => item.kind === 'worker-constructor'));
  assert.equal(result.dynamicSites.filter(item => item.kind === 'worker-constructor').length, 1);
  assert.equal(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/shadowed-worker.js'), false);
});


test('records generated inline-script and Blob-worker source as scoped uncertainty', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const script = document.createElement('script');",
      "script.textContent = 'globalThis.inlineGenerated = true;';",
      "document.head.appendChild(script);",
      "document.write('<script>globalThis.documentWritten = true;<\\/script>');",
      "new Worker(URL.createObjectURL(new Blob(['self.onmessage = () => {};'], { type: 'text/javascript' })));"
    ].join(' '),
    'scripts/inline-dependency.js': 'globalThis.inlineDependency = true;'
  });
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'dom-script-inline-source' && item.affectedRoots.includes('scripts/main.js')
  ));
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'document-write-script-injection' && item.affectedRoots.includes('scripts/main.js')
  ));
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'generated-worker-source' && item.affectedRoots.includes('scripts/main.js')
  ));
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'worker-constructor' && item.affectedRoots.includes('scripts/main.js')
  ));
  assert.ok(result.uncertaintySummary.generatedSourceBoundaries.some(item =>
    item.kind === 'generated-worker-source' && item.file === 'scripts/main.js'
  ));
});


test('classifies data-URL and Blob-backed worker, worklet, and script sources as generated boundaries', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const script = document.createElement('script');",
      "script.src = 'data:text/javascript,globalThis.dataScript = true';",
      'document.head.appendChild(script);',
      "new Worker('data:text/javascript,self.onmessage = () => {}');",
      'audioContext.audioWorklet.addModule(\'data:text/javascript,registerProcessor("data", class {})\');',
      'audioContext.audioWorklet.addModule(URL.createObjectURL(new Blob([\'registerProcessor("blob", class {})\'], { type: \'text/javascript\' })));'
    ].join(' ')
  });
  for (const kind of ['generated-script-source', 'generated-worker-source', 'generated-worklet-source']) {
    assert.ok(result.uncertainty.some(item =>
      item.kind === kind && item.affectedRoots.includes('scripts/main.js')
    ), JSON.stringify(result.uncertainty));
  }
  assert.ok(result.dynamicSites.some(item =>
    item.kind === 'dom-script-src-injection' && item.certainty === 'unresolved-dom-script-injection'
  ));
  assert.ok(result.dynamicSites.some(item =>
    item.kind === 'worker-constructor' && item.certainty === 'unresolved-worker-target'
  ));
  assert.ok(result.dynamicSites.filter(item =>
    item.kind === 'worklet-module' && item.certainty === 'unresolved-worklet-module'
  ).length >= 2);
  assert.ok(result.uncertainty.filter(item =>
    item.kind === 'generated-worklet-source' && item.affectedRoots.includes('scripts/main.js')
  ).length >= 2);
  assert.ok(result.uncertaintySummary.workerWorkletSites.some(item =>
    item.kind === 'worklet-module' && item.file === 'scripts/main.js'
  ));
  assert.ok(result.uncertaintySummary.workerWorkletSites.some(item =>
    item.kind === 'worker-constructor' && item.file === 'scripts/main.js'
  ));
});

test('tracks message-driven worker script loading as scoped uncertainty', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "const WorkerAlias = Worker; const worker = new WorkerAlias('./message-worker.js'); worker.postMessage('./plugins/runtime.js');",
    'scripts/message-worker.js': 'self.onmessage = event => importScripts(event.data);',
    'scripts/plugins/runtime.js': 'self.runtime = true;'
  });
  assert.ok(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/message-worker.js'));
  const dynamic = result.uncertainty.find(item =>
    item.file === 'scripts/message-worker.js' && item.kind === 'importScripts'
  );
  assert.ok(dynamic);
  assert.ok(dynamic.affectedRoots.includes('scripts/main.js'));
  assert.ok(result.uncertainFiles.some(item =>
    item.file === 'scripts/plugins/runtime.js' && item.affectedRoots.includes('scripts/main.js')
  ));
});

test('keeps immutable importScripts aliases as unresolved message-driven loader boundaries', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "new Worker('./alias-worker.js');",
    'scripts/alias-worker.js': [
      'const loadScripts = importScripts;',
      'self.onmessage = event => loadScripts(event.data);'
    ].join(' '),
    'scripts/plugins/runtime.js': 'self.runtime = true;'
  });
  assert.ok(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/alias-worker.js'));
  const dynamic = result.dynamicSites.find(item =>
    item.file === 'scripts/alias-worker.js' && item.kind === 'importScripts'
  );
  assert.ok(dynamic, JSON.stringify(result.dynamicSites));
  assert.equal(dynamic.certainty, 'unresolved-aliased-importScripts');
  assert.equal(dynamic.resolved, null);
  assert.ok(result.uncertainFiles.some(item =>
    item.file === 'scripts/plugins/runtime.js' && item.affectedRoots.includes('scripts/main.js')
  ));
  assert.equal(edge(result, 'importScripts', 'scripts/alias-worker.js', 'scripts/plugins/runtime.js'), false);
});

test('resolves only static local paths through immutable nested importScripts aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "new Worker('./alias-worker.js');",
    'scripts/alias-worker.js': [
      'const firstLoader = importScripts;',
      'const nestedLoader = firstLoader;',
      "const localPath = './plugins/static-import.js';",
      "nestedLoader(localPath);",
      'self.onmessage = event => nestedLoader(event.data);'
    ].join('\n'),
    'scripts/plugins/static-import.js': 'self.staticImport = true;'
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'scripts/alias-worker.js' && item.kind === 'importScripts'
  );
  assert.equal(sites.length, 2, JSON.stringify(result.dynamicSites));
  const staticSite = sites.find(item => item.expression === './plugins/static-import.js');
  const opaqueSite = sites.find(item => item.expression === null);
  assert.ok(staticSite, JSON.stringify(sites));
  assert.equal(staticSite.certainty, 'resolved-local');
  assert.ok(edge(result, 'importScripts', 'scripts/alias-worker.js', 'scripts/plugins/static-import.js'));
  assert.ok(opaqueSite, JSON.stringify(sites));
  assert.equal(opaqueSite.certainty, 'unresolved-aliased-importScripts');
  assert.equal(opaqueSite.resolved, null);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps mutable and reassigned importScripts aliases unresolved for message payloads', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const first = new Worker('./mutable-worker.js');",
      "first.postMessage('./plugins/runtime.js');",
      "const second = new Worker('./assigned-worker.js');",
      "second.postMessage('./plugins/runtime.js');"
    ].join(' '),
    'scripts/mutable-worker.js': [
      'let loadScripts = importScripts;',
      'loadScripts = maybeReplace(loadScripts);',
      'self.onmessage = event => loadScripts(event.data);'
    ].join(' '),
    'scripts/assigned-worker.js': [
      'let loadScripts;',
      'loadScripts = importScripts;',
      'self.onmessage = event => loadScripts(event.data);'
    ].join(' '),
    'scripts/plugins/runtime.js': 'self.runtime = true;'
  });
  for (const file of ['scripts/mutable-worker.js', 'scripts/assigned-worker.js']) {
    const dynamic = result.dynamicSites.find(item =>
      item.file === file && item.kind === 'importScripts'
    );
    assert.ok(dynamic, JSON.stringify(result.dynamicSites));
    assert.equal(dynamic.certainty, 'unresolved-mutable-aliased-importScripts');
    assert.equal(dynamic.resolved, null);
  }
  assert.ok(result.uncertainFiles.some(item =>
    item.file === 'scripts/plugins/runtime.js' &&
    item.affectedRoots.includes('scripts/main.js')
  ));
  assert.equal(edge(result, 'importScripts', 'scripts/mutable-worker.js', 'scripts/plugins/runtime.js'), false);
  assert.equal(edge(result, 'importScripts', 'scripts/assigned-worker.js', 'scripts/plugins/runtime.js'), false);
});

test('keeps message-derived nested Worker and SharedWorker targets unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const worker = new Worker('./message-router.js');",
      "worker.postMessage('./plugins/nested-worker.js');"
    ].join(' '),
    'scripts/message-router.js': [
      'self.onmessage = event => {',
      '  new Worker(event.data);',
      '  new SharedWorker(event.data);',
      '};'
    ].join(' '),
    'scripts/plugins/nested-worker.js': 'self.nested = true;'
  });
  const nestedSites = result.dynamicSites.filter(item =>
    item.file === 'scripts/message-router.js' &&
    ['worker-constructor', 'shared-worker-constructor'].includes(item.kind)
  );
  const dedicated = nestedSites.filter(item => item.kind === 'worker-constructor');
  const shared = nestedSites.filter(item => item.kind === 'shared-worker-constructor');
  assert.equal(dedicated.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(shared.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(dedicated.every(site => site.resolved === null &&
    site.certainty === 'unresolved-worker-target'), JSON.stringify(dedicated));
  assert.ok(shared.every(site => site.resolved === null &&
    site.certainty === 'unresolved-shared-worker-target'), JSON.stringify(shared));
  assert.equal(edge(result, 'worker-constructor', 'scripts/message-router.js', 'scripts/plugins/nested-worker.js'), false);
  assert.ok(result.uncertainFiles.some(item =>
    item.file === 'scripts/plugins/nested-worker.js' && item.affectedRoots.includes('scripts/main.js')
  ));
});

test('keeps unresolved worker URLs explicitly uncertain within the creating root', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "const path = getWorkerPath(); new Worker(path);",
    'scripts/plugins/runtime-worker.js': 'self.runtime = true;'
  });
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'worker-constructor' && item.affectedRoots.includes('scripts/main.js')
  ));
  assert.ok(result.uncertainFiles.some(item =>
    item.file === 'scripts/plugins/runtime-worker.js' && item.affectedRoots.includes('scripts/main.js')
  ));
});


test('keeps registration options passed through a cross-module wrapper explicitly uncertain', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }),
    'extension/background.js': "import { install } from './registration.js'; install(buildEntries());",
    'extension/registration.js': "export function install(entries) { chrome.scripting.registerContentScripts(entries); }",
    'extension/scripts/runtime.js': 'globalThis.runtime = true;'
  });
  const unknown = result.uncertainty.find(item =>
    item.file === 'extension/registration.js' && item.kind === 'chrome.scripting.registerContentScripts'
  );
  assert.ok(unknown);
  assert.ok(unknown.affectedRoots.includes('extension/background.js'));
  assert.ok(result.uncertainFiles.some(item =>
    item.file === 'extension/scripts/runtime.js' && item.affectedRoots.includes('extension/background.js')
  ));
  assert.ok(!edge(result, 'chrome.scripting.registerContentScripts', 'extension/registration.js', 'extension/scripts/runtime.js'));
});

test('resolves callback ownership through a two-module forwarding chain and re-export barrel', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/registrar.js': 'export function attach(handler) { chrome.runtime.onMessage.addListener(handler); }',
    'scripts/forwarder.js': "import { attach } from './registrar.js'; export function forward(callback) { attach(callback); }",
    'scripts/barrel.js': "export { forward as register } from './forwarder.js';",
    'scripts/main.js': "import { register } from './barrel.js'; function onMessage(message) { return message; } register(onMessage);"
  });
  const registration = result.dynamicSites.find(item =>
    item.file === 'scripts/registrar.js' && item.kind === 'external-callback-registration'
  );
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-interprocedural-callback-argument');
  assert.match(registration.callbackTarget, /::onMessage@1:/);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('does not treat executeScript inline func bodies as unresolved file targets', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "chrome.scripting.executeScript({ target: { tabId: 1 }, func: () => document.title });"
  });
  assert.ok(result.dynamicSites.some(item => item.kind === 'chrome.scripting.executeScript.func'));
  assert.equal(result.uncertainty.filter(item => item.kind === 'chrome.scripting.executeScript').length, 0);
});


test('resolves executeScript file lists returned by bounded helper functions', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "function contentFiles() { return ['one.js', 'two.js']; } chrome.scripting.executeScript({ target: { tabId: 1 }, files: contentFiles() });",
    'extension/one.js': 'globalThis.one = true;',
    'extension/two.js': 'globalThis.two = true;'
  });
  assert.ok(edge(result, 'chrome.scripting.executeScript.files', 'scripts/main.js', 'extension/one.js'),
    JSON.stringify({ functionArraySummaries: result.functionArraySummaries.filter(item => item.file === 'scripts/main.js'), uncertainty: result.uncertainty, injectionSites: result.dynamicSites.filter(item => item.kind.includes('executeScript')) }));
  assert.ok(edge(result, 'chrome.scripting.executeScript.files', 'scripts/main.js', 'extension/two.js'));
  assert.equal(result.uncertainty.filter(item => item.kind === 'chrome.scripting.executeScript').length, 0);
  assert.equal(result.uncertainty.filter(item => item.kind === 'chrome.scripting.executeScript.files').length, 0);
});


test('resolves registered content-script files through aliases and bounded helper arrays', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': 'module.exports = true;',
    'extension/manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }),
    'extension/background.js': "function registeredFiles() { return ['scripts/first.js', 'scripts/second.js']; } const firstList = registeredFiles(); const aliasList = firstList; chrome.scripting.registerContentScripts([{ id: 'late', js: aliasList }]);",
    'extension/scripts/first.js': 'globalThis.first = true;',
    'extension/scripts/second.js': 'globalThis.second = true;'
  });
  assert.ok(edge(result, 'chrome.scripting.registerContentScripts', 'extension/background.js', 'extension/scripts/first.js'));
  assert.ok(edge(result, 'chrome.scripting.registerContentScripts', 'extension/background.js', 'extension/scripts/second.js'));
  assert.equal(result.uncertainty.filter(item => item.kind === 'chrome.scripting.registerContentScripts').length, 0);
});

test('keeps indirect registered-content-script options explicitly uncertain', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': 'module.exports = true;',
    'extension/manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }),
    'extension/background.js': [
      "function buildRegistrations() { return [{ id: 'late', matches: ['https://example.com/*'], js: ['scripts/late.js'] }]; }",
      'const registrations = buildRegistrations();',
      'chrome.scripting.registerContentScripts(registrations);',
      'chrome.scripting.registerContentScripts(buildRegistrations());',
      'chrome.scripting.registerContentScripts([{ ...getRegistrationOptions() }]);'
    ].join(' '),
    'extension/scripts/late.js': 'globalThis.late = true;'
  });
  const unknown = result.uncertainty.filter(item => item.kind === 'chrome.scripting.registerContentScripts');
  assert.equal(unknown.length, 3, JSON.stringify(unknown));
  assert.ok(unknown.every(item => item.file === 'extension/background.js'));
  assert.ok(unknown.every(item => item.affectedRoots.includes('extension/background.js')));
  assert.ok(result.uncertainFiles.some(item =>
    item.file === 'extension/scripts/late.js' &&
    item.affectedRoots.includes('extension/background.js')
  ));
});



test('tracks dynamic execution boundaries as scoped uncertainty', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "eval(sourceText);",
      "const Generated = Function('return function generated() {}')();",
      "setTimeout('runPlugin()', 10);",
      "const vm = require('node:vm'); vm.runInNewContext(sourceText, sandbox);"
    ].join(' '),
    'scripts/plugin.js': 'module.exports = true;'
  });
  const boundaries = result.uncertainty.filter(item =>
    ['unresolved-dynamic-execution', 'string-timer-execution'].includes(item.kind)
  );
  assert.ok(boundaries.some(item => item.executionBoundary === 'direct-eval'));
  assert.ok(boundaries.some(item => item.executionBoundary === 'function-constructor'));
  assert.ok(boundaries.some(item => item.executionBoundary === 'string-timer'));
  assert.ok(boundaries.some(item => item.executionBoundary === 'node-vm'));
  assert.ok(boundaries.every(item => item.affectedRoots.includes('scripts/main.js')));
  assert.equal(result.uncertaintySummary.executionBoundaryCounts['direct-eval'], 1);
  assert.equal(result.uncertaintySummary.executionBoundaryCounts['function-constructor'], 1);
  assert.equal(result.uncertaintySummary.executionBoundaryCounts['string-timer'], 1);
  assert.equal(result.uncertaintySummary.executionBoundaryCounts['node-vm'], 1);
  assert.equal(result.uncertaintySummary.executionSourceArgumentFormCounts['identifier-reference'], 2);
  const vmBoundary = result.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.executionBoundary === 'node-vm');
  const evalBoundary = result.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.executionBoundary === 'direct-eval');
  assert.equal(vmBoundary.sourceArgumentForm, 'identifier-reference');
  assert.equal(vmBoundary.sourceConstructionForm, 'unresolved-binding');
  assert.equal(evalBoundary.sourceArgumentForm, 'identifier-reference');
  assert.equal(evalBoundary.sourceConstructionForm, 'unresolved-binding');
  assert.equal(result.uncertaintySummary.executionSourceConstructionFormCounts['unresolved-binding'], 2);
  assert.equal(result.uncertaintySummary.dynamicExecutionBoundaries.length, 4);
});

test('classifies dynamic execution provenance without suppressing test or non-test uncertainty', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node tests/harness/main.js' } }),
    'tests/harness/main.js': "eval(testSource);",
    'scripts/test-helper.js': "new Function('return 1')();",
    'extension/background.js': "eval(runtimeSource);"
  });
  const boundaries = result.uncertaintySummary.dynamicExecutionBoundaries;
  assert.equal(boundaries.length, 3, JSON.stringify(boundaries));
  assert.equal(boundaries.filter(item => item.sourceContext === 'test-source').length, 2);
  assert.equal(boundaries.filter(item => item.sourceContext === 'non-test-source').length, 1);
  const evalBoundaries = boundaries.filter(item => item.executionBoundary === 'direct-eval');
  const functionBoundaries = boundaries.filter(item => item.executionBoundary === 'function-constructor');
  assert.equal(evalBoundaries.length, 2);
  assert.ok(evalBoundaries.every(item => item.sourceArgumentForm === 'identifier-reference' &&
    item.sourceConstructionForm === 'unresolved-binding'));
  assert.equal(functionBoundaries.length, 1);
  assert.equal(functionBoundaries[0].sourceArgumentForm, 'literal');
  assert.equal(functionBoundaries[0].sourceConstructionForm, 'literal-source');
  assert.equal(result.uncertaintySummary.executionSourceArgumentFormCounts['identifier-reference'], 2);
  assert.equal(result.uncertaintySummary.executionSourceArgumentFormCounts.literal, 1);
  assert.equal(result.uncertaintySummary.executionSourceContextCounts['test-source'], 2);
  assert.equal(result.uncertaintySummary.executionSourceContextCounts['non-test-source'], 1);
  assert.ok(boundaries.some(item => item.file === 'extension/background.js' &&
    item.sourceContext === 'non-test-source'));
  assert.equal(result.uncertainty.filter(item =>
    ['unresolved-dynamic-execution', 'string-timer-execution'].includes(item.kind)).length, 3);
});

test('records framework callback ownership and resolves named and inline callbacks', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(message) { return message; }',
      'chrome.runtime.onMessage.addListener(onMessage);',
      'document.addEventListener("click", event => event.preventDefault());',
      'Promise.resolve().then(onMessage);'
    ].join(' ')
  });
  const registrations = result.dynamicSites.filter(item => item.kind === 'external-callback-registration');
  assert.equal(registrations.length, 3, JSON.stringify(result.dynamicSites));
  assert.ok(registrations.some(item => item.callback === 'onMessage' && item.certainty === 'resolved-function-binding'));
  assert.ok(registrations.some(item => item.callback === '[inline callback]' && item.certainty === 'resolved-inline-callback'));
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('recognizes native scheduler callbacks but not shadowed scheduler names', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onDeferred() { return 1; }',
      'function onFrame() { return 2; }',
      'queueMicrotask(onDeferred);',
      'window.requestAnimationFrame(onFrame);'
    ].join(' '),
    // Keep the shadowed declaration in a distinct module: a top-level
    // function declaration is hoisted and shadows the name throughout its
    // own source file, including calls textually before the declaration.
    'scripts/shadowed-scheduler.js': [
      'function queueMicrotask(callback) { customInvoke(callback); }',
      'queueMicrotask(function locallyOwned() {});'
    ].join(' ')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration');
  assert.ok(registrations.some(item =>
    item.expression === 'queueMicrotask' && item.callback === 'onDeferred' &&
    item.certainty === 'resolved-function-binding'));
  assert.ok(registrations.some(item =>
    item.expression === 'window.requestAnimationFrame' && item.callback === 'onFrame' &&
    item.certainty === 'resolved-function-binding'));
  assert.equal(registrations.filter(item => item.expression === 'queueMicrotask').length, 1);
});

test('keeps unresolved callback ownership explicit instead of silently assuming a callback target', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': 'eventBus.on("message", registry[getCallbackKey()]);'
  });
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'unresolved-external-callback-owner' &&
    item.registrationApi.includes('eventBus.on')
  ));
});


test('tracks aliased global eval, reassigned Function constructors, and imported or destructured Node vm execution', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const evaluate = globalThis.eval; evaluate(sourceText);',
      'let compile; compile = Function; compile(\"return 1\")();',
      "const { runInNewContext: runVm } = require('node:vm'); runVm(sourceText, sandbox);",
      "import { Script as VmScript } from 'node:vm'; new VmScript(sourceText);",
      "window.setTimeout('runGenerated()', 1)"
    ].join(' ')
  });
  const boundaries = result.uncertainty.filter(item =>
    ['unresolved-dynamic-execution', 'string-timer-execution'].includes(item.kind)
  );
  assert.ok(boundaries.some(item => item.executionBoundary === 'aliased-eval'));
  assert.ok(boundaries.some(item => item.executionBoundary === 'function-constructor'));
  assert.ok(boundaries.some(item => item.executionBoundary === 'node-vm'));
  assert.ok(boundaries.some(item => item.executionBoundary === 'string-timer'));
});

test('covers Chrome and browser callback APIs beyond the common method-name allowlist', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onBookmarkTree(nodes) { return nodes.length; }',
      'function onToken(token) { return token; }',
      'function onMessage(response) { return response; }',
      'chrome.bookmarks.getTree(onBookmarkTree);',
      'chrome.identity.getAuthToken({ interactive: false }, onToken);',
      'browser.runtime.sendMessage({ type: "ping" }, onMessage);'
    ].join(' ')
  });
  const registrations = result.dynamicSites.filter(item => item.kind === 'external-callback-registration');
  for (const [expression, callback] of [
    ['chrome.bookmarks.getTree', 'onBookmarkTree'],
    ['chrome.identity.getAuthToken', 'onToken'],
    ['browser.runtime.sendMessage', 'onMessage']
  ]) {
    assert.ok(registrations.some(item =>
      item.expression === expression && item.callback === callback &&
      item.certainty === 'resolved-function-binding'),
    'expected callback ownership for ' + expression);
  }
});

test('traces aliased and destructured extension API callback roots', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onTabs(tabs) { return tabs.length; }',
      'function onTree(nodes) { return nodes.length; }',
      'const queryTabs = chrome.tabs.query;',
      'queryTabs({}, onTabs);',
      'const tabs = chrome.tabs;',
      'tabs.query({}, onTabs);',
      'const { getTree } = chrome.bookmarks;',
      'getTree(onTree);'
    ].join(' ')
  });
  const registrations = result.dynamicSites.filter(item => item.kind === 'external-callback-registration');
  assert.ok(registrations.some(item =>
    item.expression === 'chrome.tabs.query' && item.callback === 'onTabs' &&
    item.certainty === 'resolved-function-binding'));
  assert.ok(registrations.some(item =>
    item.expression === 'chrome.bookmarks.getTree' && item.callback === 'onTree' &&
    item.certainty === 'resolved-function-binding'));
});

test('records observer constructors, event-property handlers, and browser API callback ownership', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onResize(entries) { return entries.length; }',
      'const observer = new ResizeObserver(onResize);',
      'window.onmessage = event => event.data;',
      'function onTabs(tabs) { return tabs.length; }',
      'chrome.tabs.query({}, onTabs);'
    ].join(' ')
  });
  const registrations = result.dynamicSites.filter(item => item.kind === 'external-callback-registration');
  assert.ok(registrations.some(item => item.expression === 'ResizeObserver' && item.certainty === 'resolved-function-binding'));
  assert.ok(registrations.some(item => item.expression === 'window.onmessage' && item.certainty === 'resolved-inline-callback'));
  assert.ok(registrations.some(item => item.expression === 'chrome.tabs.query' && item.certainty === 'resolved-function-binding'));
});


test('traces aliased observer constructors and object-based event listener handlers', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onResize(entries) { return entries.length; }',
      'const BaseObserver = ResizeObserver;',
      'const Observer = BaseObserver;',
      'new Observer(onResize);',
      'document.addEventListener("click", { handleEvent(event) { return event.type; } });',
      'document.addEventListener("keydown", { handleEvent: function(event) { return event.key; } });'
    ].join(' ')
  });
  const registrations = result.dynamicSites.filter(item => item.kind === 'external-callback-registration');
  assert.ok(registrations.some(item =>
    item.expression === 'Observer' && item.callback === 'onResize' &&
    item.certainty === 'resolved-function-binding'));
  assert.equal(registrations.filter(item =>
    item.certainty === 'resolved-object-event-handler').length, 2);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('resolves named and helper-passed object event listener handlers', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const namedListener = { handleEvent(event) { return event.type; } };',
      'document.addEventListener("click", namedListener);',
      'const delegatedListener = { handleEvent(event) { return event.key; } };',
      'function installListener(listener) { document.addEventListener("keydown", listener); }',
      'installListener(delegatedListener);'
    ].join(' ')
  });
  const registrations = result.dynamicSites.filter(item => item.kind === 'external-callback-registration');
  assert.equal(registrations.filter(item =>
    item.certainty === 'resolved-object-event-handler-binding').length, 2);
  assert.ok(registrations.every(item => item.callbackTarget?.includes('function@')));
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('resolves bound handleEvent method callbacks without losing their object owner', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const boundListener = { handleEvent(event) { return event.type; } };',
      'document.addEventListener("click", boundListener.handleEvent.bind(boundListener));'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' && item.expression === 'document.addEventListener');
  assert.ok(registration);
  assert.equal(registration.callback, '[bound handleEvent listener]');
  assert.equal(registration.certainty, 'resolved-bound-object-event-handler');
  assert.ok(registration.callbackTarget?.includes('function@'));
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('keeps bound handleEvent callbacks unresolved when their listener object is reassigned', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let listener = { handleEvent(event) { return event.type; } };',
      'listener = replacement;',
      'document.addEventListener("click", listener.handleEvent.bind(listener));'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' && item.expression === 'document.addEventListener');
  assert.ok(registration);
  assert.notEqual(registration.certainty, 'resolved-bound-object-event-handler');
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 1);
});

test('keeps helper listener parameters partially resolved when another caller is unknown', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const knownListener = { handleEvent(event) { return event.type; } };',
      'function installListener(listener) { document.addEventListener("click", listener); }',
      'installListener(knownListener);',
      'installListener(runtimeValue);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' && item.expression === 'document.addEventListener');
  assert.ok(registration);
  assert.equal(registration.certainty, 'partially-resolved-object-event-handler-bindings');
  assert.equal(registration.callbackTargets.length, 1);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 1);
});

test('keeps reassigned named listener objects unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let listener = { handleEvent(event) { return event.type; } };',
      'listener = replacement;',
      'document.addEventListener("click", listener);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' && item.expression === 'document.addEventListener');
  assert.ok(registration);
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 1);
});

test('resolves delegated event handlers, both Promise handlers, and React hook callbacks', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function handleClick(event) { return event.type; }',
      'function onFulfilled(value) { return value; }',
      'function onRejected(error) { throw error; }',
      "jQuery(document).on('click', '.button', handleClick);",
      'Promise.resolve().then(onFulfilled, onRejected);',
      'useEffect(() => { initialize(); }, []);'
    ].join(' ')
  });
  const registrations = result.dynamicSites.filter(item => item.kind === 'external-callback-registration');
  assert.ok(registrations.some(item => item.callback === 'handleClick' && item.certainty === 'resolved-function-binding'));
  assert.ok(registrations.some(item => item.callback === 'onFulfilled' && item.certainty === 'resolved-function-binding'));
  assert.ok(registrations.some(item => item.callback === 'onRejected' && item.certainty === 'resolved-function-binding'));
  assert.ok(registrations.some(item => item.certainty === 'resolved-inline-callback'));
});


test('reports Node module compilation and WebAssembly execution as dynamic-code boundaries', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "module._compile(sourceText, filename);",
      "WebAssembly.compile(binaryBytes);",
      "new WebAssembly.Module(binaryBytes);"
    ].join(' ')
  });
  const boundaries = result.uncertainty.map(item => item.executionBoundary);
  assert.ok(boundaries.includes('node-module-compile'));
  assert.ok(boundaries.includes('wasm-module-execution'));
});


test('tracks aliased and destructured string timer execution', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const delay = window.setTimeout; delay(\"runGenerated()\", 1);',
      'const { setInterval: repeat } = globalThis; repeat(\"runGenerated()\", 1);'
    ].join(' ')
  });
  assert.ok(result.uncertainty.filter(item => item.executionBoundary === 'string-timer').length >= 2);
});


test('detects Node vm execution when required inline rather than bound to a namespace', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('vm').runInThisContext(sourceText); new (require('node:vm').Script)(sourceText);"
  });
  assert.ok(result.uncertainty.some(item => item.executionBoundary === 'node-vm'));
});

test('tracks Proxy and Reflect aliases as root-scoped metaprogramming uncertainty', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const makeProxy = Proxy;',
      'const reflection = Reflect;',
      'const proxy = new makeProxy(target, { get(object, key) { return object[key]; }, ownKeys(object) { return Reflect.ownKeys(object); } });',
      'reflection.get(proxy, runtimeKey);',
      'reflection.set(proxy, runtimeKey, handler);'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  assert.ok(result.uncertainty.some(item => item.kind === 'proxy-construction'));
  assert.ok(result.uncertainty.some(item => item.kind === 'reflective-property-operation'));
  for (const item of result.uncertainty.filter(item =>
    ['proxy-construction', 'reflective-property-operation'].includes(item.kind))) {
    assert.deepEqual(item.affectedRoots, ['scripts/main.js']);
  }
});

test('reports reflective property enumeration and prototype/descriptor mutation APIs', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const objectApi = Object;',
      'objectApi.getOwnPropertyDescriptors(target);',
      'objectApi.getOwnPropertyDescriptor(target, runtimeKey);',
      'objectApi.getPrototypeOf(target);',
      'objectApi.hasOwn(target, runtimeKey);',
      'Reflect.getPrototypeOf(target);',
      'objectApi.defineProperty(target, runtimeKey, descriptor);',
      'Reflect.setPrototypeOf(target, proto);',
      'target.__proto__ = proto;',
      'Widget.prototype.run = handler;'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  assert.ok(result.uncertainty.some(item => item.kind === 'reflective-property-enumeration'));
  assert.ok(result.uncertainty.some(item => item.kind === 'prototype-or-descriptor-mutation'));
  assert.ok(result.uncertainty.some(item => item.kind === 'prototype-property-mutation'));
});

test('does not misclassify shadowed Proxy, Reflect, or Object bindings as global metaprogramming APIs', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function ordinary(Proxy, Reflect, Object) {',
      '  new Proxy(target, handler);',
      '  Reflect.get(target, key);',
      '  Object.defineProperty(target, key, descriptor);',
      '}',
      'ordinary(localProxy, localReflect, localObject);'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  assert.equal(result.uncertainty.filter(item =>
    ['proxy-construction', 'reflective-property-operation', 'prototype-or-descriptor-mutation'].includes(item.kind)).length, 0);
});

test('tracks destructured and direct aliases of Reflect and Object methods plus Proxy.revocable', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const { get: read, set: write, ownKeys: keys } = Reflect;',
      'const define = Object.defineProperty;',
      'const { getOwnPropertyDescriptors: descriptors } = Object;',
      'const revokeFactory = Proxy.revocable;',
      'read(target, runtimeKey);',
      'write(target, runtimeKey, value);',
      'keys(target);',
      'define(target, runtimeKey, descriptor);',
      'descriptors(target);',
      'revokeFactory(target, handler);',
      'const globalRead = globalThis.Reflect.get;',
      'globalRead(target, runtimeKey);'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  const kinds = result.uncertainty.map(item => item.kind);
  assert.ok(kinds.includes('reflective-property-operation'));
  assert.ok(kinds.includes('reflective-property-enumeration'));
  assert.ok(kinds.includes('prototype-or-descriptor-mutation'));
  assert.ok(kinds.includes('proxy-construction'));
  assert.ok(result.uncertainty.every(item => item.affectedRoots.includes('scripts/main.js')));
});

test('does not treat shadowed reflection namespaces as global APIs when destructured', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function ordinary(Reflect, Object) {',
      '  const { get } = Reflect;',
      '  const { defineProperty } = Object;',
      '  get(target, key);',
      '  defineProperty(target, key, descriptor);',
      '}',
      'ordinary(localReflect, localObject);'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  assert.equal(result.uncertainty.filter(item =>
    ['reflective-property-operation', 'reflective-property-enumeration', 'prototype-or-descriptor-mutation'].includes(item.kind)).length, 0);
});

test('propagates chained reflection-method and revocable-proxy aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const reflection = Reflect;',
      'const firstRead = reflection.get;',
      'const read = firstRead;',
      'const objectApi = Object;',
      'const firstDefine = objectApi.defineProperty;',
      'const define = firstDefine;',
      'const revocable = Proxy.revocable;',
      'const createRevocable = revocable;',
      'read(target, key);',
      'define(target, key, descriptor);',
      'createRevocable(target, handler);'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  const kinds = result.uncertainty.map(item => item.kind);
  assert.ok(kinds.includes('reflective-property-operation'));
  assert.ok(kinds.includes('prototype-or-descriptor-mutation'));
  assert.ok(kinds.includes('proxy-construction'));
  assert.ok(result.uncertainty.every(item => item.affectedRoots.includes('scripts/main.js')));
});

test('tracks destructured Proxy.revocable aliases without misclassifying shadowed Proxy', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const { revocable: createRevocable } = Proxy;',
      'createRevocable(target, handler);',
      'function local(Proxy) { const { revocable } = Proxy; revocable(target, handler); }'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  const proxies = result.uncertainty.filter(item => item.kind === 'proxy-construction');
  assert.equal(proxies.length, 1);
  assert.deepEqual(proxies[0].affectedRoots, ['scripts/main.js']);
});

test('tracks assignment-based aliases of reflection APIs and Proxy constructors', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let reflection;',
      'reflection = Reflect;',
      'let read;',
      'read = reflection.get;',
      'let objectApi;',
      'objectApi = Object;',
      'let define;',
      'define = objectApi.defineProperty;',
      'let createProxy;',
      'createProxy = Proxy;',
      'new createProxy(target, handler);',
      'read(target, runtimeKey);',
      'define(target, runtimeKey, descriptor);'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  const kinds = result.uncertainty.map(item => item.kind);
  assert.ok(kinds.includes('proxy-construction'));
  assert.ok(kinds.includes('reflective-property-operation'));
  assert.ok(kinds.includes('prototype-or-descriptor-mutation'));
  assert.ok(result.uncertainty.every(item => item.affectedRoots.includes('scripts/main.js')));
});

test('does not promote aliases copied from locally shadowed Proxy, Reflect, or Object parameters', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function ordinary(Proxy, Reflect, Object) {',
      '  const makeProxy = Proxy;',
      '  const reflection = Reflect;',
      '  const objectApi = Object;',
      '  new makeProxy(target, handler);',
      '  reflection.get(target, key);',
      '  objectApi.defineProperty(target, key, descriptor);',
      '}',
      'ordinary(localProxy, localReflect, localObject);'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  assert.equal(result.uncertainty.filter(item =>
    ['proxy-construction', 'reflective-property-operation', 'prototype-or-descriptor-mutation'].includes(item.kind)).length, 0);
});

test('tracks namespace aliases through qualified globalThis, window, and self references', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const reflection = globalThis.Reflect;',
      'const objectApi = window.Object;',
      'const anotherReflection = self.Reflect;',
      'reflection.get(target, key);',
      'objectApi.defineProperty(target, key, descriptor);',
      'objectApi.keys(target);',
      'anotherReflection.ownKeys(target);'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  assert.ok(result.uncertainty.some(item => item.kind === 'reflective-property-operation'));
  assert.ok(result.uncertainty.some(item => item.kind === 'reflective-property-enumeration'));
  assert.ok(result.uncertainty.some(item => item.kind === 'prototype-or-descriptor-mutation'));
  assert.ok(result.uncertainty.every(item => item.affectedRoots.includes('scripts/main.js')));
});

test('keeps assignment-based reflection aliases scoped to their lexical bindings', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let globalReflection;',
      'globalReflection = Reflect;',
      'let globalRead;',
      'globalRead = globalReflection.get;',
      'globalRead(target, runtimeKey);',
      'function local(Reflect, Object, Proxy) {',
      '  let localReflection;',
      '  localReflection = Reflect;',
      '  let localDefine;',
      '  localDefine = Object.defineProperty;',
      '  let localProxy;',
      '  localProxy = Proxy;',
      '  localReflection.get(target, key);',
      '  localDefine(target, key, descriptor);',
      '  new localProxy(target, handler);',
      '}',
      'local(fakeReflect, fakeObject, fakeProxy);'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  const metaSites = result.uncertainty.filter(item =>
    ['proxy-construction', 'reflective-property-operation', 'prototype-or-descriptor-mutation'].includes(item.kind));
  assert.equal(metaSites.length, 1);
  assert.equal(metaSites[0].kind, 'reflective-property-operation');
  assert.deepEqual(metaSites[0].affectedRoots, ['scripts/main.js']);
});


test('reports dynamic computed API names on Reflect, Object, and Proxy namespaces', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const reflection = Reflect;',
      'const objectApi = globalThis.Object;',
      'const proxyApi = self.Proxy;',
      'const methodName = getMethodName();',
      'reflection[methodName](target, key);',
      'objectApi[methodName](target, descriptor);',
      'new proxyApi[methodName](target, handler);',
      'globalThis.Reflect[methodName](target, key);',
      'window.Object[methodName](target, descriptor);',
      'self.Proxy[methodName](target, handler);',
      'function local(Reflect) { Reflect[getMethodName()](target, key); }'
    ].join(' ')
  });
  assert.equal(result.parseErrors.length, 0);
  const dynamicNames = result.uncertainty.filter(item => item.kind === 'dynamic-reflective-api-name');
  assert.equal(dynamicNames.length, 6);
  assert.ok(dynamicNames.every(item => item.affectedRoots.includes('scripts/main.js')));
  assert.ok(dynamicNames.some(item => item.expression.includes('reflection[methodName]')));
  assert.ok(dynamicNames.some(item => item.expression.includes('objectApi[methodName]')));
  assert.ok(dynamicNames.some(item => item.expression.includes('proxyApi[methodName]')));
});


test('resolves callbacks returned by local higher-order factories at external registration sites', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(message) { return message; }',
      'function makeHandler() { return onMessage; }',
      'chrome.runtime.onMessage.addListener(makeHandler());'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener'
  );
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-factory-return', JSON.stringify(registration));
  assert.ok(registration.callbackTarget.endsWith('::onMessage@1:9'), registration.callbackTarget);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('resolves callbacks returned by imported factories across module boundaries', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { makeHandler } from './handlers.js';",
      'chrome.runtime.onMessage.addListener(makeHandler());'
    ].join(' '),
    'scripts/handlers.js': [
      'function onMessage(message) { return message; }',
      'export function makeHandler() { return onMessage; }'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener'
  );
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-factory-return', JSON.stringify(registration));
  assert.ok(registration.callbackTarget.startsWith('scripts/handlers.js::onMessage@'), registration.callbackTarget);
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('keeps callback factories uncertain when return paths produce different functions', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function first(message) { return message; }',
      'function second(message) { return message; }',
      'function makeHandler(flag) { if (flag) return first; return second; }',
      'chrome.runtime.onMessage.addListener(makeHandler(runtimeFlag));'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener'
  );
  assert.ok(registration);
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 1);
});


test('resolves indirect module.require loading while respecting lexical module shadowing', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const target = './feature.js';",
      'module.require(target);',
      'function isolated(module) { module.require("./not-a-real-local.js"); }'
    ].join(' '),
    'scripts/feature.js': 'module.exports = true;'
  });
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'scripts/feature.js'));
  assert.equal(result.dynamicSites.some(item =>
    item.kind === 'require' && item.expression === './not-a-real-local.js'
  ), false);
});


test('resolves immutable aliases of require and module.createRequire results', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { createRequire as makeRequire } from 'node:module';",
      "const localRequire = require;",
      "const load = localRequire;",
      "const requireFromHere = makeRequire(import.meta.url);",
      "load('./feature.js');",
      "requireFromHere('./other.js');"
    ].join(' '),
    'scripts/feature.js': 'module.exports = 1;',
    'scripts/other.js': 'module.exports = 2;'
  });
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'scripts/feature.js'));
  assert.ok(edge(result, 'commonjs-createRequire', 'scripts/main.js', 'scripts/other.js'));
});


test('honors package conditional-export key order for active conditions', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'fixture-suite', exports: {
      '.': { default: './src/default.js', import: './src/import.js', require: './src/require.js' }
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import('fixture-suite'); require('fixture-suite');",
    'src/default.js': 'export const selected = "default";',
    'src/import.js': 'export const selected = "import";',
    'src/require.js': 'module.exports = "require";'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/main.js', 'src/default.js'));
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'src/default.js'));
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'src/import.js'), false);
  assert.equal(edge(result, 'commonjs-require', 'scripts/main.js', 'src/require.js'), false);
});

test('continues to later conditions when a nested active condition has no matching key', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'fixture-suite', exports: {
      '.': {
        import: { browser: './src/browser.js' },
        default: './src/fallback.js'
      }
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import('fixture-suite');",
    'src/browser.js': 'export const browser = true;',
    'src/fallback.js': 'export const fallback = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/main.js', 'src/fallback.js'));
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'src/browser.js'), false);
});

test('does not fall through a selected null package export condition', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'fixture-suite', exports: {
      '.': { import: null, default: './src/fallback.js' }
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import('fixture-suite');",
    'src/fallback.js': 'export const fallback = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'src/fallback.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'dynamic-import' && item.expression === 'fixture-suite'
  ));
});

test('does not fall through a valid but missing package export array target', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'fixture-suite', exports: {
      '.': { import: ['./src/missing.js', './src/fallback.js'], require: './src/require.js' }
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import('fixture-suite'); require('fixture-suite');",
    'src/fallback.js': 'export const fallback = true;',
    'src/require.js': 'module.exports = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'src/fallback.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'dynamic-import' && item.expression === 'fixture-suite'));
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'src/require.js'));
});

test('falls through invalid package export array targets to a later valid target', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'fixture-suite', exports: {
      '.': ['../outside.js', './src/fallback.js']
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import('fixture-suite');",
    'outside.js': 'export const outside = true;',
    'src/fallback.js': 'export const fallback = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/main.js', 'src/fallback.js'));
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'outside.js'), false);
});

test('resolves package self-reference exports for import and require conditions', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'fixture-suite', exports: {
      '.': { import: './src/esm.js', require: './src/cjs.js' },
      './feature': './src/feature.js'
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import('fixture-suite');",
      "require('fixture-suite');",
      "import('fixture-suite/feature');"
    ].join(' '),
    'src/esm.js': 'export const mode = "esm";',
    'src/cjs.js': 'module.exports = "cjs";',
    'src/feature.js': 'export const feature = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/main.js', 'src/esm.js'));
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'src/cjs.js'));
  assert.ok(edge(result, 'dynamic-import', 'scripts/main.js', 'src/feature.js'));
});


test('resolves package self-reference in static imports and re-exports', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'fixture-suite', exports: {
      '.': { import: './src/index.js', require: './src/index.cjs' },
      './shared': './src/shared.js'
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import { value } from 'fixture-suite'; export { shared } from 'fixture-suite/shared';",
    'src/index.js': 'export const value = true;',
    'src/index.cjs': 'module.exports = true;',
    'src/shared.js': 'export const shared = true;'
  });
  assert.ok(edge(result, 'static-import', 'scripts/main.js', 'src/index.js'));
  assert.ok(edge(result, 're-export', 'scripts/main.js', 'src/shared.js'));
});

test('records unresolved static package imports as uncertainty rather than dropping them', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import 'dependency-not-present'; export * from 'another-missing-package';"
  });
  assert.equal(result.uncertainty.filter(item => item.certainty === 'unresolved-static-import').length, 2);
  assert.ok(result.uncertainty.some(item => item.expression === 'dependency-not-present'));
  assert.ok(result.uncertainty.some(item => item.expression === 'another-missing-package'));
});

test('recognizes active Node conditions while preserving manifest condition order', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'fixture-suite', exports: {
      '.': {
        'node-addons': './src/node-addons.js',
        import: './src/import.js',
        'module-sync': './src/module-sync.js',
        default: './src/default.js'
      }
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import('fixture-suite');",
    'src/node-addons.js': 'export const selected = "node-addons";',
    'src/import.js': 'export const selected = "import";',
    'src/module-sync.js': 'export const selected = "module-sync";',
    'src/default.js': 'export const selected = "default";'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/main.js', 'src/node-addons.js'));
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'src/import.js'), false);
});

test('rejects percent-encoded package-map traversal and separators', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'fixture-suite', exports: {
      './encoded-dot': './src/%2e%2e/outside.js',
      './encoded-separator': './src%2f..%2foutside.js'
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import('fixture-suite/encoded-dot');",
      "import('fixture-suite/encoded-separator');"
    ].join(' '),
    'outside.js': 'export const outside = true;',
    'src/outside.js': 'export const misleading = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'outside.js'), false);
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'src/outside.js'), false);
  assert.ok(result.uncertainty.some(item => item.expression === 'fixture-suite/encoded-dot'));
  assert.ok(result.uncertainty.some(item => item.expression === 'fixture-suite/encoded-separator'));
});

test('requires exact package-map target paths without extension or directory-index fallback', () => {
  const result = run({
    'package.json': JSON.stringify({
      name: 'app',
      type: 'module',
      exports: { '.': './entry' },
      scripts: { audit: 'node scripts/main.js' }
    }),
    'scripts/main.js': [
      "import 'app';",
      "import './consumer.js';"
    ].join(' '),
    'entry.js': 'module.exports = true;',
    'consumer.js': "import value from 'app';"
  });
  assert.equal(edge(result, 'static-import', 'scripts/main.js', 'entry.js'), false);
  assert.equal(edge(result, 'static-import', 'consumer.js', 'entry.js'), false);
});

test('uses exact-file relative resolution for ESM and extension probing for CommonJS', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import './dependency';",
      "import './folder';",
      "import('./dynamic');",
      "require('./dependency');",
      "require('./folder');"
    ].join(' '),
    'scripts/dependency.js': 'module.exports = true;',
    'scripts/dynamic.js': 'export const value = true;',
    'scripts/folder/index.js': 'module.exports = true;'
  });
  assert.equal(edge(result, 'static-import', 'scripts/main.js', 'scripts/dependency.js'), false);
  assert.equal(edge(result, 'static-import', 'scripts/main.js', 'scripts/folder/index.js'), false);
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'scripts/dynamic.js'), false);
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'scripts/dependency.js'));
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'scripts/folder/index.js'));
});

test('uses Node main rather than the bundler-specific module field for legacy packages', () => {
  const result = run({
    'package.json': JSON.stringify({
      name: 'fixture-suite',
      main: './src/main.js',
      module: './src/module.js',
      scripts: { audit: 'node scripts/main.js' }
    }),
    'scripts/main.js': "import('fixture-suite');",
    'src/main.js': 'module.exports = true;',
    'src/module.js': 'export const wrong = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/main.js', 'src/main.js'));
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'src/module.js'), false);
});

test('rejects dot segments and node_modules segments in package-map targets', () => {
  const result = run({
    'package.json': JSON.stringify({
      name: 'app',
      exports: {
        './dot': './features/./entry.js',
        './dependency': './node_modules/dep/index.js'
      },
      scripts: { audit: 'node scripts/main.js' }
    }),
    'scripts/main.js': [
      "require('app/dot');",
      "require('app/dependency');"
    ].join(' '),
    'features/entry.js': 'module.exports = true;',
    'node_modules/dep/index.js': 'module.exports = true;'
  });
  assert.equal(edge(result, 'commonjs-require', 'scripts/main.js', 'features/entry.js'), false);
  assert.equal(edge(result, 'commonjs-require', 'scripts/main.js', 'node_modules/dep/index.js'), false);
});

test('rejects encoded package-target separators even when the decoded path is contained', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'fixture-suite', exports: {
      './encoded-forward': './src%2fentry.js',
      './encoded-backward': './src%5Centry.js',
      './encoded-dot': './src/%2e/entry.js'
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import('fixture-suite/encoded-forward');",
      "import('fixture-suite/encoded-backward');",
      "import('fixture-suite/encoded-dot');"
    ].join(' '),
    'src/entry.js': 'export const entry = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'src/entry.js'), false);
  for (const expression of [
    'fixture-suite/encoded-forward',
    'fixture-suite/encoded-backward',
    'fixture-suite/encoded-dot'
  ]) assert.ok(result.uncertainty.some(item => item.expression === expression));
});

test('rejects package export targets that escape the package root', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import('../local-package');",
    'local-package/package.json': JSON.stringify({ exports: './..\\/outside.js' }),
    'outside.js': 'export const outside = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'outside.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'dynamic-import' && item.expression === '../local-package'
  ));
});

test('resolves CommonJS relative package directories while keeping ESM directory imports unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import('../local-package');",
      "require('../local-package');",
      "require('../legacy-package');",
      "import('external-dependency');"
    ].join(' '),
    'local-package/package.json': JSON.stringify({
      type: 'module',
      main: './lib/start.cjs',
      exports: { '.': './entry.mjs' }
    }),
    'local-package/entry.mjs': 'export const value = 1;',
    'local-package/lib/start.cjs': 'module.exports = 1;',
    'legacy-package/package.json': JSON.stringify({ main: 'lib/start.js' }),
    'legacy-package/lib/start.js': 'module.exports = 1;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'local-package/entry.mjs'), false);
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'local-package/lib/start.cjs'));
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'legacy-package/lib/start.js'));
  assert.ok(result.uncertainty.some(item => item.kind === 'dynamic-import' &&
    item.certainty === 'unresolved-dynamic-import' && item.expression === 'external-dependency'));
});

test('does not treat a shadowed importScripts function as the worker loader', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function importScripts(specifier) { return specifier; }',
      "importScripts('./not-a-worker-dependency.js');"
    ].join(' '),
    'scripts/not-a-worker-dependency.js': 'export const unrelated = true;'
  });
  assert.equal(edge(result, 'importScripts', 'scripts/main.js', 'scripts/not-a-worker-dependency.js'), false, JSON.stringify({ sites: result.dynamicSites.filter(site => site.kind === 'importScripts'), edges: result.edges.filter(item => item.kind === 'importScripts') }));
  assert.ok(result.dynamicSites.some(site =>
    site.kind === 'importScripts' && site.file === 'scripts/main.js' &&
    site.certainty === 'unresolved-shadowed-importScripts'
  ));
});

test('does not extension-probe ESM package subpaths without an exports map', () => {
  const result = run({
    'package.json': JSON.stringify({
      name: 'fixture-suite',
      scripts: { audit: 'node scripts/main.js' }
    }),
    'scripts/main.js': [
      "import('fixture-suite/feature');",
      "require('fixture-suite/feature');"
    ].join(' '),
    'feature.js': 'module.exports = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'feature.js'), false);
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'feature.js'));
});

test('does not resolve bare external package specifiers as sibling filesystem paths', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import('external-dependency'); require('external-dependency');",
    'scripts/external-dependency.js': 'export const misleading = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'scripts/external-dependency.js'), false);
  assert.equal(edge(result, 'commonjs-require', 'scripts/main.js', 'scripts/external-dependency.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'dynamic-import' && item.expression === 'external-dependency'
  ));
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'require' && item.expression === 'external-dependency'
  ));
});

test('keeps unknown and package require targets explicitly uncertain', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const load = require;',
      'load(runtimeSpecifier);',
      "load('external-package');"
    ].join(' ')
  });
  assert.ok(result.uncertainty.some(item => item.kind === 'require' && item.certainty === 'unresolved-dynamic-require'));
  assert.ok(result.uncertainty.some(item => item.kind === 'require' && item.certainty === 'unresolved-package-require'));
});

test('resolves package wildcard exports for import and require conditions', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'fixture-suite', exports: {
      './features/*': { import: './src/esm/*.js', require: './src/cjs/*.cjs' }
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import('fixture-suite/features/alpha');",
      "require('fixture-suite/features/beta');"
    ].join(' '),
    'src/esm/alpha.js': 'export const alpha = true;',
    'src/cjs/beta.cjs': 'module.exports = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/main.js', 'src/esm/alpha.js'));
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'src/cjs/beta.cjs'));
});

test('does not fall through an external package-import target in an array', () => {
  const result = run({
    'package.json': JSON.stringify({ imports: {
      '#internal': ['external-dependency', './src/fallback.js']
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import('#internal');",
    'src/fallback.js': 'export const fallback = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/main.js', 'src/fallback.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'dynamic-import' && item.expression === '#internal'
  ));
});

test('resolves package imports and self-references from the nearest nested package scope', () => {
  const result = run({
    'package.json': JSON.stringify({ name: 'root-suite', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import('../packages/feature/index.js');",
    'packages/feature/package.json': JSON.stringify({
      name: 'feature-package',
      imports: { '#internal/*': './src/*.js' },
      exports: { '.': './src/self.js' }
    }),
    'packages/feature/index.js': [
      "import('#internal/tool');",
      "import('feature-package');"
    ].join(' '),
    'packages/feature/src/tool.js': 'export const tool = true;',
    'packages/feature/src/self.js': 'export const self = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'packages/feature/index.js', 'packages/feature/src/tool.js'));
  assert.ok(edge(result, 'dynamic-import', 'packages/feature/index.js', 'packages/feature/src/self.js'));
  assert.equal(result.uncertainty.some(item =>
    item.file === 'packages/feature/index.js' && item.expression === '#internal/tool'
  ), false);
});

test('resolves local package imports aliases and keeps unknown aliases uncertain', () => {
  const result = run({
    'package.json': JSON.stringify({ imports: {
      '#internal/*': './src/internal/*.js',
      '#external': 'external-package'
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import('#internal/tools');",
      "import('#missing');",
      "import('#external');"
    ].join(' '),
    'src/internal/tools.js': 'export const tools = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/main.js', 'src/internal/tools.js'));
  assert.ok(result.uncertainty.some(item => item.expression === '#missing' && item.certainty === 'unresolved-dynamic-import'));
  assert.ok(result.uncertainty.some(item => item.expression === '#external' && item.certainty === 'unresolved-dynamic-import'));
});

test('resolves createRequire relative to the module that supplies its import.meta.url base', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "import './config/loader.js';",
    'scripts/config/loader.js': [
      "import { createRequire } from 'node:module';",
      'const loadFromConfig = createRequire(import.meta.url);',
      "loadFromConfig('./dependency.js');"
    ].join(' '),
    'scripts/config/dependency.js': 'module.exports = true;',
    'scripts/dependency.js': 'module.exports = false;'
  });
  assert.ok(edge(result, 'commonjs-createRequire', 'scripts/config/loader.js', 'scripts/config/dependency.js'));
  assert.equal(edge(result, 'commonjs-createRequire', 'scripts/config/loader.js', 'scripts/dependency.js'), false);
});

test('uses import.meta.url as the createRequire base and propagates base context through aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { createRequire as makeRequire } from 'node:module';",
      'const first = makeRequire(import.meta.url);',
      'const second = first;',
      "second('./dependency.js');"
    ].join(' '),
    'scripts/dependency.js': 'module.exports = true;'
  });
  assert.ok(edge(result, 'commonjs-createRequire', 'scripts/main.js', 'scripts/dependency.js'));
});

test('recognizes CommonJS and namespace forms of the Node createRequire API', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const direct = require('node:module').createRequire(import.meta.url);",
      "const { createRequire: destructured } = require('module');",
      'const fromDestructured = destructured(import.meta.url);',
      "import * as Module from 'node:module';",
      'const fromNamespace = Module.createRequire(import.meta.url);',
      "const CommonJSModule = require('module');",
      'const fromCommonJSNamespace = CommonJSModule.createRequire(import.meta.url);',
      "direct('./direct.js');",
      "fromDestructured('./destructured.js');",
      "fromNamespace('./namespace.js');",
      "fromCommonJSNamespace('./commonjs-namespace.js');"
    ].join(' '),
    'scripts/direct.js': 'module.exports = true;',
    'scripts/destructured.js': 'module.exports = true;',
    'scripts/namespace.js': 'module.exports = true;',
    'scripts/commonjs-namespace.js': 'module.exports = true;'
  });
  for (const target of ['direct.js', 'destructured.js', 'namespace.js', 'commonjs-namespace.js']) {
    assert.ok(edge(result, 'commonjs-createRequire', 'scripts/main.js', 'scripts/' + target));
  }
});

test('does not treat the nonexistent module.createRequire instance property as Node API', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const load = module.createRequire(import.meta.url);',
      "load('./not-loaded.js');"
    ].join(' '),
    'scripts/not-loaded.js': 'module.exports = true;'
  });
  assert.equal(edge(result, 'commonjs-createRequire', 'scripts/main.js', 'scripts/not-loaded.js'), false);
});

test('does not resolve createRequire relative imports when its base is unknown', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { createRequire } from 'node:module';",
      'const load = createRequire(runtimeBase);',
      "load('./maybe.js');"
    ].join(' '),
    'scripts/maybe.js': 'module.exports = true;'
  });
  assert.equal(edge(result, 'commonjs-createRequire', 'scripts/main.js', 'scripts/maybe.js'), false);
  assert.ok(result.uncertainty.some(item => item.certainty === 'unresolved-createRequire-base-context'));
});


test('resolves a local loader wrapper only when it directly forwards its sole argument to require', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function loadLocal(specifier) { return require(specifier); }',
      'const loadOther = name => require(name);',
      "loadLocal('./first.js');",
      "loadOther('./second.js');"
    ].join(' '),
    'scripts/first.js': 'module.exports = 1;',
    'scripts/second.js': 'module.exports = 2;'
  });
  assert.ok(edge(result, 'commonjs-require-wrapper', 'scripts/main.js', 'scripts/first.js'));
  assert.ok(edge(result, 'commonjs-require-wrapper', 'scripts/main.js', 'scripts/second.js'));
});

test('resolves createRequire-backed loader wrappers from their factory base', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { createRequire } from 'node:module';",
      'const configRequire = createRequire(import.meta.url);',
      'function loadFromConfig(specifier) { return configRequire(specifier); }',
      "loadFromConfig('./dependency.js');"
    ].join(' '),
    'scripts/dependency.js': 'module.exports = true;'
  });
  assert.ok(edge(result, 'commonjs-require-wrapper', 'scripts/main.js', 'scripts/dependency.js'));
});

test('invalidates unresolved name-based wrapper references after reassignment', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function loadLocal(specifier) { return require(specifier); }',
      'loadLocal = unrelated;',
      "loadLocal('./not-loaded.js');"
    ].join(' '),
    'scripts/not-loaded.js': 'module.exports = true;'
  });
  assert.equal(edge(result, 'commonjs-require-wrapper', 'scripts/main.js', 'scripts/not-loaded.js'), false);
});

test('keeps wrappers over unknown createRequire bases explicitly unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { createRequire } from 'node:module';",
      'const configRequire = createRequire(runtimeBase);',
      'function loadFromConfig(specifier) { return configRequire(specifier); }',
      "loadFromConfig('./maybe.js');"
    ].join(' '),
    'scripts/maybe.js': 'module.exports = true;'
  });
  assert.equal(edge(result, 'commonjs-require-wrapper', 'scripts/main.js', 'scripts/maybe.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.certainty === 'unresolved-createRequire-base-context'));
});

test('does not trust a CommonJS loader wrapper after its binding is reassigned', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function loadLocal(specifier) { return require(specifier); }',
      'loadLocal = unrelated;',
      "loadLocal('./not-loaded.js');"
    ].join(' '),
    'scripts/not-loaded.js': 'module.exports = true;'
  });
  assert.equal(edge(result, 'commonjs-require-wrapper', 'scripts/main.js', 'scripts/not-loaded.js'), false);
});

test('invalidates reassigned CommonJS loader aliases without invalidating captured aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const originalRequire = require;',
      'let mutableRequire = originalRequire;',
      'mutableRequire = customLoader;',
      "originalRequire('./valid.js');",
      "mutableRequire('./not-loaded.js');"
    ].join(' '),
    'scripts/valid.js': 'module.exports = true;',
    'scripts/not-loaded.js': 'module.exports = true;'
  });
  assert.ok(edge(result, 'commonjs-require', 'scripts/main.js', 'scripts/valid.js'));
  assert.equal(edge(result, 'commonjs-require', 'scripts/main.js', 'scripts/not-loaded.js'), false);
});

test('invalidates reassigned createRequire factories and result aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { createRequire } from 'node:module';",
      'let factory = createRequire;',
      'factory = customFactory;',
      'const invalidRequire = factory(import.meta.url);',
      "invalidRequire('./factory-target.js');",
      'function loadFromInvalidFactory(specifier) { return invalidRequire(specifier); }',
      "loadFromInvalidFactory('./factory-wrapper-target.js');",
      'const validRequire = createRequire(import.meta.url);',
      'let mutableRequire = validRequire;',
      'mutableRequire = customLoader;',
      "validRequire('./valid.js');",
      "mutableRequire('./result-target.js');"
    ].join(' '),
    'scripts/factory-target.js': 'module.exports = true;',
    'scripts/factory-wrapper-target.js': 'module.exports = true;',
    'scripts/valid.js': 'module.exports = true;',
    'scripts/result-target.js': 'module.exports = true;'
  });
  assert.equal(edge(result, 'commonjs-createRequire', 'scripts/main.js', 'scripts/factory-target.js'), false);
  assert.equal(edge(result, 'commonjs-require-wrapper', 'scripts/main.js', 'scripts/factory-wrapper-target.js'), false);
  assert.ok(edge(result, 'commonjs-createRequire', 'scripts/main.js', 'scripts/valid.js'));
  assert.equal(edge(result, 'commonjs-createRequire', 'scripts/main.js', 'scripts/result-target.js'), false);
});

test('recognizes wrappers forwarding through aliased CommonJS loader functions', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const requireAlias = require;',
      'const moduleRequireAlias = module.require;',
      'function loadAfterAlias(specifier) { return requireAlias(specifier); }',
      'const loadModuleAlias = name => moduleRequireAlias(name);',
      "loadAfterAlias('./first.js');",
      "loadModuleAlias('./second.js');"
    ].join(' '),
    'scripts/first.js': 'module.exports = 1;',
    'scripts/second.js': 'module.exports = 2;'
  });
  assert.ok(edge(result, 'commonjs-require-wrapper', 'scripts/main.js', 'scripts/first.js'));
  assert.ok(edge(result, 'commonjs-require-wrapper', 'scripts/main.js', 'scripts/second.js'));
});

test('keeps dynamic wrapper arguments uncertain and rejects wrappers with shadowed require', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function loadLocal(specifier) { return require(specifier); }',
      'function shadowed(specifier, require) { return require(specifier); }',
      'loadLocal(runtimeName);',
      "shadowed('./not-loaded.js', customLoader);"
    ].join(' '),
    'scripts/not-loaded.js': 'module.exports = true;'
  });
  assert.equal(edge(result, 'commonjs-require-wrapper', 'scripts/main.js', 'scripts/not-loaded.js'), false);
  assert.ok(result.uncertainty.some(item => item.kind === 'require-wrapper' &&
    item.certainty === 'unresolved-require-wrapper-argument'));
});

test('propagates a single static specifier argument into an imported dynamic-import function', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from './loader.js';",
      "load('./target.js');"
    ].join(' '),
    'scripts/loader.js': 'export function load(specifier) { return import(specifier); }',
    'scripts/target.js': 'export const loaded = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'));
  assert.equal(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import'
  ), false);
});

test('does not guess a dynamic-import target when imported function callsites disagree', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from './loader.js';",
      "load('./first.js');",
      "load('./second.js');"
    ].join(' '),
    'scripts/loader.js': 'export function load(specifier) { return import(specifier); }',
    'scripts/first.js': 'export const first = true;',
    'scripts/second.js': 'export const second = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/first.js'), false);
  assert.equal(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/second.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import' &&
    item.certainty === 'unresolved-dynamic-import'
  ));
});

test('keeps cross-module dynamic-import arguments uncertain when any callsite is unknown', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from './loader.js';",
      "load('./known.js');",
      'load(runtimeSpecifier);'
    ].join(' '),
    'scripts/loader.js': 'export function load(specifier) { return import(specifier); }',
    'scripts/known.js': 'export const known = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/known.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import' &&
    item.certainty === 'unresolved-dynamic-import'
  ));
});

test('resolves package self-reference export-star barrels for imported loader functions', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', name: 'fixture-suite', exports: {
      './loader': './scripts/loader.js',
      './bridge': './scripts/bridge.js'
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from 'fixture-suite/bridge';",
      "load('./target.js');"
    ].join(' '),
    'scripts/bridge.js': "export * from 'fixture-suite/loader';",
    'scripts/loader.js': 'export function load(specifier) { return import(specifier); }',
    'scripts/target.js': 'export const target = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'));
});

test('resolves package self-reference re-exports while building imported-function summaries', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', name: 'fixture-suite', exports: {
      './loader': './scripts/loader.js',
      './bridge': './scripts/bridge.js'
    }, scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from 'fixture-suite/bridge';",
      "load('./target.js');"
    ].join(' '),
    'scripts/bridge.js': "export { load } from 'fixture-suite/loader';",
    'scripts/loader.js': 'export function load(specifier) { return import(specifier); }',
    'scripts/target.js': 'export const target = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'));
});


test('does not propagate static imported arguments into reassigned dynamic-import parameters', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from './loader.js';",
      "load('./target.js');"
    ].join(' '),
    'scripts/loader.js': [
      'export function load(specifier) {',
      "  specifier = runtimeOverride || specifier;",
      '  return import(specifier);',
      '}'
    ].join(' '),
    'scripts/target.js': 'export const loaded = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import' &&
    item.certainty === 'unresolved-dynamic-import'
  ));
});

test('does not propagate static imported arguments when a dynamic-import parameter is incremented or updated', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from './loader.js';",
      "load('./target.js');"
    ].join(' '),
    'scripts/loader.js': [
      'export function load(specifier) {',
      '  specifier++;',
      '  return import(specifier);',
      '}'
    ].join(' '),
    'scripts/target.js': 'export const loaded = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import' &&
    item.certainty === 'unresolved-dynamic-import'
  ));
});


test('propagates imported dynamic-import arguments through a same-module wrapper', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from './loader.js';",
      'function wrapper(specifier) { return load(specifier); }',
      "wrapper('./target.js');"
    ].join('\n'),
    'scripts/loader.js': 'export function load(specifier) { return import(specifier); }',
    'scripts/target.js': 'export const loaded = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'));
  assert.equal(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import'
  ), false);
});

test('propagates imported dynamic-import arguments through multiple module wrapper layers', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { wrap } from './wrapper.js';",
      "wrap('./target.js');"
    ].join('\n'),
    'scripts/wrapper.js': [
      "import { load } from './loader.js';",
      'export function wrap(specifier) { return load(specifier); }'
    ].join('\n'),
    'scripts/loader.js': 'export function load(specifier) { return import(specifier); }',
    'scripts/target.js': 'export const loaded = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'));
  assert.equal(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import'
  ), false);
});

test('keeps imported dynamic-import arguments uncertain when an intermediate wrapper has an unknown callsite', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from './loader.js';",
      'function wrapper(specifier) { return load(specifier); }',
      "wrapper('./target.js');",
      'wrapper(runtimeSpecifier);'
    ].join('\n'),
    'scripts/loader.js': 'export function load(specifier) { return import(specifier); }',
    'scripts/target.js': 'export const loaded = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import' &&
    item.certainty === 'unresolved-dynamic-import'
  ));
});

test('does not propagate imported dynamic-import arguments when a nested closure can reassign the parameter', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from './loader.js';",
      "load('./target.js');"
    ].join('\n'),
    'scripts/loader.js': [
      'export function load(specifier) {',
      '  const replace = () => { specifier = runtimeOverride; };',
      '  replace();',
      '  return import(specifier);',
      '}'
    ].join('\n'),
    'scripts/target.js': 'export const loaded = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import' &&
    item.certainty === 'unresolved-dynamic-import'
  ));
});

test('does not propagate imported dynamic-import arguments when destructuring assigns to the parameter', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from './loader.js';",
      "load('./target.js');"
    ].join('\n'),
    'scripts/loader.js': [
      'export function load(specifier) {',
      '  ({ value: specifier } = runtimeOverride);',
      '  return import(specifier);',
      '}'
    ].join('\n'),
    'scripts/target.js': 'export const loaded = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import' &&
    item.certainty === 'unresolved-dynamic-import'
  ));
});

test('does not propagate imported dynamic-import arguments when a loop writes to the parameter', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from './loader.js';",
      "load('./target.js');"
    ].join('\n'),
    'scripts/loader.js': [
      'export function load(specifier) {',
      '  for (specifier of runtimeSpecifiers) {}',
      '  return import(specifier);',
      '}'
    ].join('\n'),
    'scripts/target.js': 'export const loaded = true;'
  });
  assert.equal(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import' &&
    item.certainty === 'unresolved-dynamic-import'
  ));
});

test('does not treat a shadowed nested parameter as reassignment of an imported loader parameter', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { load } from './loader.js';",
      "load('./target.js');"
    ].join('\n'),
    'scripts/loader.js': [
      'export function load(specifier) {',
      '  const replace = specifier => { specifier = runtimeOverride; };',
      '  return import(specifier);',
      '}'
    ].join('\n'),
    'scripts/target.js': 'export const loaded = true;'
  });
  assert.ok(edge(result, 'dynamic-import', 'scripts/loader.js', 'scripts/target.js'));
  assert.equal(result.uncertainty.some(item =>
    item.file === 'scripts/loader.js' && item.kind === 'dynamic-import'
  ), false);
});

test('resolves listener objects forwarded through multiple helper layers', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const listener = { handleEvent(event) { return event.type; } };',
      'function installAtFinalLayer(value) { document.addEventListener("click", value); }',
      'function forwardOneLayer(value) { installAtFinalLayer(value); }',
      'function forwardAnotherLayer(value) { forwardOneLayer(value); }',
      'forwardAnotherLayer(listener);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' && item.expression === 'document.addEventListener');
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-object-event-handler-binding');
  assert.ok(registration.callbackTarget?.includes('function@'));
  assert.equal(result.uncertainty.filter(item => item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('keeps reassigned listener helper parameters unresolved across forwarding', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const listener = { handleEvent(event) { return event.type; } };',
      'function install(value) { value = replacement; document.addEventListener("click", value); }',
      'install(listener);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' && item.expression === 'document.addEventListener');
  assert.ok(registration);
  // Reassignment invalidates the original listener-object binding. Do not
  // preserve a stale handleEvent target from the pre-assignment value.
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.ok(!registration.callbackTargets?.length);
  assert.ok(result.uncertainty.some(item => item.kind === 'unresolved-external-callback-owner'));
});

test('keeps multi-hop listener forwarding partially resolved when one caller is unknown', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const listener = { handleEvent(event) { return event.type; } };',
      'function install(value) { document.addEventListener("click", value); }',
      'function forward(value) { install(value); }',
      'forward(listener);',
      'forward(runtimeListener);'
    ].join(' ')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' && item.expression === 'document.addEventListener');
  assert.ok(registration);
  assert.equal(registration.certainty, 'partially-resolved-object-event-handler-bindings');
  assert.equal(registration.callbackTargets.length, 1);
  assert.ok(result.uncertainty.some(item => item.kind === 'unresolved-external-callback-owner'));
});

test('recognizes event callbacks installed through Object.defineProperty descriptors', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(event) { return event.data; }',
      'Object.defineProperty(window, "onmessage", { configurable: true, value: onMessage });'
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'Object.defineProperty');
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-function-binding');
  assert.ok(registration.callbackTarget.endsWith('::onMessage@1:9'));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('does not infer event callbacks from accessors or computed descriptor names', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(event) { return event.data; }',
      'Object.defineProperty(window, runtimeName, { get() { return onMessage; } });',
      'Object.defineProperty(window, "onmessage", { get() { return onMessage; } });'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'Object.defineProperty'), false);
});

test('recognizes lifecycle callbacks on locally registered custom elements', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'class ScripturePanel extends HTMLElement {',
      '  connectedCallback() { this.ready = true; }',
      '  disconnectedCallback() { this.ready = false; }',
      '  adoptedCallback() { this.adopted = true; }',
      '  attributeChangedCallback(name, oldValue, newValue) { this[name] = newValue; }',
      '}',
      'customElements.define("scripture-panel", ScripturePanel);'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' &&
    item.certainty === 'resolved-inline-callback' &&
    item.expression === 'customElements.define');
  assert.equal(registrations.length, 4, JSON.stringify(registrations));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('does not treat unregistered classes, non-elements, or shadowed HTMLElement as lifecycle roots', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'class UnregisteredPanel extends HTMLElement { connectedCallback() {} }',
      'class OrdinaryClass { connectedCallback() {} }',
      'function make(HTMLElement) {',
      '  class ShadowedPanel extends HTMLElement { connectedCallback() {} }',
      '  customElements.define("shadowed-panel", ShadowedPanel);',
      '}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'customElements.define'), false);
});

test('recognizes statically named event handlers installed through Reflect.set and Object.assign', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(event) { return event.data; }',
      'Reflect.set(window, "onmessage", onMessage);',
      'Object.assign(window, { onerror: onMessage });'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' &&
    (item.expression === 'Reflect.set' || item.expression === 'Object.assign'));
  assert.equal(registrations.length, 2, JSON.stringify(registrations));
  assert.ok(registrations.every(item => item.certainty === 'resolved-function-binding'));
  assert.ok(registrations.every(item => item.callbackTarget.endsWith('::onMessage@1:9')));
});

test('keeps dynamic Reflect.set event names outside resolved callback ownership', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMessage(event) { return event.data; }',
      'Reflect.set(window, eventName, onMessage);'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(item =>
    item.kind === 'external-callback-registration' && item.expression === 'Reflect.set'), false);
});

test('recognizes Vue Composition API lifecycle callback registrations', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'import { onMounted, onBeforeUnmount, onErrorCaptured } from "vue";',
      'function mounted() { return ready(); }',
      'onMounted(mounted);',
      'onBeforeUnmount(() => cleanup());',
      'onErrorCaptured((error, instance, info) => report(error));'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' &&
    ['onMounted', 'onBeforeUnmount', 'onErrorCaptured'].includes(item.expression));
  assert.equal(registrations.length, 3, JSON.stringify(result.dynamicSites));
  assert.ok(registrations.some(item =>
    item.expression === 'onMounted' &&
    item.callback === 'mounted' &&
    item.certainty === 'resolved-function-binding'));
  assert.equal(registrations.filter(item =>
    item.certainty === 'resolved-inline-callback').length, 2);
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('does not classify same-named local functions as Vue lifecycle registrations', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onMounted(callback) { return callback(); }',
      'onMounted(() => cleanup());'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(item =>
    item.kind === 'external-callback-registration' && item.expression === 'onMounted'), false);
});

test('resolves callbacks read from static object and array registries', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onReady() { return true; }',
      'const objectHandlers = { ready: onReady };',
      'const arrayHandlers = [onReady];',
      'setTimeout(objectHandlers.ready, 0);',
      'setTimeout(arrayHandlers[0], 0);'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.expression === 'setTimeout');
  assert.equal(registrations.length, 2);
  assert.ok(registrations.every(item => item.certainty === 'resolved-stored-callback-binding'));
  assert.ok(registrations.every(item => item.callbackTarget.endsWith('::onReady@1:9')));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('does not resolve callbacks from dynamically indexed or mutated registries', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onReady() { return true; }',
      'const handlers = [onReady];',
      'handlers.push(replacement);',
      'setTimeout(handlers[index], 0);',
      'setTimeout(handlers[0], 0);'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.expression === 'setTimeout');
  assert.equal(registrations.length, 2);
  assert.ok(registrations.every(item => item.certainty === 'unresolved-callback-owner'));
  assert.ok(result.uncertainty.some(item => item.kind === 'unresolved-external-callback-owner'));
});

test('recognizes native scheduler.postTask callbacks through global scheduler roots', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onReady() { return true; }',
      'scheduler.postTask(() => onReady());',
      'globalThis.scheduler.postTask(onReady);',
      'window.scheduler.postTask(onReady);'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.expression.endsWith('.postTask'));
  assert.equal(registrations.length, 3);
  assert.ok(registrations.every(item => item.certainty === 'resolved-inline-callback' ||
    item.certainty === 'resolved-function-binding' ||
    item.certainty === 'resolved-interprocedural-callback-argument'));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('does not treat shadowed or arbitrary postTask methods as native scheduler callbacks', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onReady() { return true; }',
      'const scheduler = { postTask(callback) { return callback; } };',
      'scheduler.postTask(onReady);',
      'function local(scheduler) { scheduler.postTask(onReady); }'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.expression.endsWith('.postTask')).length, 0);
});

test('produces deterministic reachability results when module discovery order changes', () => {
  const entries = [
    ['package.json', JSON.stringify({ scripts: { audit: 'node scripts/main.js' } })],
    ['scripts/main.js', [
      "import { forward } from './middle.js';",
      'function onReady() { return true; }',
      'forward(onReady);'
    ].join('\n')],
    ['scripts/middle.js', [
      "import { register } from './leaf.js';",
      'export function forward(handler) { register(handler); }'
    ].join('\n')],
    ['scripts/leaf.js', [
      'export function register(callback) {',
      "  globalThis.addEventListener('audit-ready', callback);",
      '}'
    ].join('\n')]
  ];
  const first = run(Object.fromEntries(entries));
  const second = run(Object.fromEntries([...entries].reverse()));
  const stableView = result => ({
    roots: result.roots,
    edges: result.edges,
    dynamicSites: result.dynamicSites,
    uncertainty: result.uncertainty,
    reachable: result.reachable,
    unresolvedByRoot: result.unresolvedByRoot,
    uncertainFiles: result.uncertainFiles,
    unreachableInventory: result.unreachableInventory,
    definiteUnreachable: result.definiteUnreachable
  });
  assert.deepEqual(stableView(first), stableView(second));
});

test('recognizes native Node setImmediate and process.nextTick callback roots', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onReady() { return true; }',
      'setImmediate(onReady);',
      'process.nextTick(() => onReady());',
      'globalThis.process.nextTick(onReady);'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' &&
    ['setImmediate', 'process.nextTick', 'globalThis.process.nextTick'].includes(item.expression));
  assert.equal(registrations.length, 3);
  assert.ok(registrations.every(item => item.certainty === 'resolved-inline-callback' ||
    item.certainty === 'resolved-function-binding'));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('does not treat shadowed setImmediate or process.nextTick methods as native roots', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function setImmediate(callback) { return callback; }',
      'const process = { nextTick(callback) { return callback; } };',
      'setImmediate(() => work());',
      'process.nextTick(() => work());',
      'function local(process) { process.nextTick(() => work()); }'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' &&
    ['setImmediate', 'process.nextTick'].includes(item.expression)).length, 0);
});


test('resolves callback ownership deterministically when declarations are reordered', () => {
  const packageJson = JSON.stringify({ scripts: { audit: 'node scripts/main.js' } });
  const beforeUse = [
    'function onMessage(message) { return message; }',
    'function register(callback) { chrome.runtime.onMessage.addListener(callback); }',
    'register(onMessage);'
  ].join('\n');
  const useBeforeDeclarations = [
    'register(onMessage);',
    'function register(callback) { chrome.runtime.onMessage.addListener(callback); }',
    'function onMessage(message) { return message; }'
  ].join('\n');
  const first = run({
    'package.json': packageJson,
    'scripts/main.js': beforeUse
  });
  const second = run({
    'package.json': packageJson,
    'scripts/main.js': useBeforeDeclarations
  });
  const summarize = result => ({
    reachable: [...result.reachable].sort(),
    registrations: result.dynamicSites
      .filter(item => item.kind === 'external-callback-registration')
      .map(item => ({
        expression: item.expression,
        certainty: item.certainty,
        callback: item.callback || null,
        callbackTarget: (item.callbackTarget || '').replace(/@\d+:\d+$/, '@<location>'),
        callbackTargets: (item.callbackTargets || [])
          .map(target => target.replace(/@\d+:\d+$/, '@<location>'))
          .sort()
      }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    uncertainty: result.uncertainty
      .map(item => ({ kind: item.kind, expression: item.expression || null }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  });
  assert.deepEqual(summarize(first), summarize(second));
  assert.equal(summarize(first).registrations.length, 1);
  assert.equal(summarize(first).registrations[0].certainty,
    'resolved-interprocedural-callback-argument');
});


test('resolves a uniquely assigned local DOM listener callback', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let startupListener = null;',
      'startupListener = () => initialize();',
      "document.addEventListener('DOMContentLoaded', startupListener);"
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'document.addEventListener');
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-function-binding');
  assert.match(registration.callbackTarget, /scripts\/main\.js::startupListener@/);
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('does not resolve a reassigned local DOM listener callback from a stale function value', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let startupListener = null;',
      'startupListener = () => initializeFirst();',
      'startupListener = runtimeListener;',
      "document.addEventListener('DOMContentLoaded', startupListener);"
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'document.addEventListener');
  assert.ok(registration);
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.equal(registration.callbackTarget, null);
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'unresolved-external-callback-owner' &&
    item.expression === 'document.addEventListener'));
});


test('recognizes Chrome runtime onMessage sendResponse as an external callback parameter', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {',
      '  Promise.resolve({ok:true}).then(sendResponse);',
      '});'
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression.includes('.then'));
  assert.ok(registration, JSON.stringify(result.dynamicSites));
  assert.equal(registration.certainty, 'resolved-external-api-callback-parameter');
  assert.equal(registration.callback, '[external API callback parameter]');
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('does not treat arbitrary sendResponse-named parameters as external callbacks', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function arbitraryHandler(message, sender, sendResponse) {',
      '  Promise.resolve({ok:true}).then(sendResponse);',
      '}'
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression.includes('.then'));
  assert.ok(registration);
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'unresolved-external-callback-owner' &&
    item.expression.includes('.then')));
});


test('does not grant runtime message callback contracts to a shadowed chrome namespace', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function install(chrome) {',
      '  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {',
      '    Promise.resolve({ok:true}).then(sendResponse);',
      '  });',
      '}'
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression.includes('.then'));
  assert.ok(registration);
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'unresolved-external-callback-owner'));
});


test('does not resolve assigned callback values before their assignment or across conditional blocks', () => {
  const beforeAssignment = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let startupListener = null;',
      "document.addEventListener('DOMContentLoaded', startupListener);",
      'startupListener = () => initialize();'
    ].join('\n')
  });
  const conditionalAssignment = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let startupListener = null;',
      'if (shouldInstall) { startupListener = () => initialize(); }',
      "document.addEventListener('DOMContentLoaded', startupListener);"
    ].join('\n')
  });
  const wrapperBeforeAssignment = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function register(callback) { document.addEventListener("DOMContentLoaded", callback); }',
      'let startupListener = null;',
      'register(startupListener);',
      'startupListener = () => initialize();'
    ].join('\n')
  });
  for (const result of [beforeAssignment, conditionalAssignment, wrapperBeforeAssignment]) {
    const registration = result.dynamicSites.find(item =>
      item.kind === 'external-callback-registration' &&
      item.expression === 'document.addEventListener');
    assert.ok(registration);
    assert.equal(registration.certainty, 'unresolved-callback-owner');
    assert.ok(result.uncertainty.some(item =>
      item.kind === 'unresolved-external-callback-owner'));
  }
});


test('resolves callback assignment with cleanup-only null reset outside the registration block', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let startupListener = null;',
      'function cleanup() {',
      "  document.removeEventListener('DOMContentLoaded', startupListener);",
      '  startupListener = null;',
      '}',
      'function initialize() {',
      '  startupListener = () => initializeReady();',
      "  document.addEventListener('DOMContentLoaded', startupListener);",
      '}',
      'initialize();'
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'document.addEventListener');
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-function-binding');
  assert.match(registration.callbackTarget, /scripts\/main\.js::startupListener@/);
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('does not resolve a callback cleared to null before its registration', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let startupListener = null;',
      'startupListener = () => initializeReady();',
      'startupListener = null;',
      "document.addEventListener('DOMContentLoaded', startupListener);"
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'document.addEventListener');
  assert.ok(registration);
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'unresolved-external-callback-owner'));
});


test('does not retain the Chrome sendResponse contract after its parameter is reassigned', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {',
      '  sendResponse = fallbackResponder;',
      '  Promise.resolve({ok:true}).then(sendResponse);',
      '});'
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression.includes('.then'));
  assert.ok(registration);
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'unresolved-external-callback-owner' &&
    item.expression.includes('.then')));
});


test('resolves bounded content-script arrays returned by a helper and forwarded through loader parameters', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      "const FULL_FILES = ['full-a.js', 'full-b.js'];",
      "const LIGHT_FILES = ['light.js'];",
      'function contentScriptFilesForTab(tab) {',
      '  if (tab) return [...FULL_FILES];',
      '  return LIGHT_FILES;',
      '}',
      'function registerRuntimeContentScriptForPattern(tab, files = FULL_FILES) {',
      '  Array.isArray(files);',
      '  JSON.stringify(files);',
      "  chrome.scripting.registerContentScripts([{ id: 'runtime', js: files }]);",
      '}',
      'function ensureRuntimeContentScriptRegistered(tab, files = FULL_FILES) {',
      '  return Promise.resolve().then(() => registerRuntimeContentScriptForPattern(tab, files));',
      '}',
      'function reconcile(tab) {',
      '  const files = contentScriptFilesForTab(tab);',
      '  return ensureRuntimeContentScriptRegistered(tab, files);',
      '}',
      'reconcile(true);',
      'reconcile(false);'
    ].join('\n'),
    'extension/full-a.js': 'globalThis.fullA = true;',
    'extension/full-b.js': 'globalThis.fullB = true;',
    'extension/light.js': 'globalThis.light = true;'
  });
  for (const target of ['full-a.js', 'full-b.js', 'light.js']) {
    assert.ok(edge(result, 'chrome.scripting.registerContentScripts',
      'extension/background.js', 'extension/' + target), target);
  }
  assert.equal(result.uncertainty.some(item =>
    item.kind === 'chrome.scripting.registerContentScripts'), false);
});

test('keeps array loader parameters uncertain when the callee mutates the file list', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      'function registerRuntime(files) {',
      "  files.push('injected.js');",
      "  chrome.scripting.registerContentScripts([{ id: 'runtime', js: files }]);",
      '}',
      "registerRuntime(['base.js']);"
    ].join('\n'),
    'extension/base.js': 'globalThis.base = true;',
    'extension/injected.js': 'globalThis.injected = true;'
  });
  assert.equal(edge(result, 'chrome.scripting.registerContentScripts',
    'extension/background.js', 'extension/base.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'chrome.scripting.registerContentScripts' &&
    item.certainty === 'unresolved-registered-script'));
});

test('keeps array loader parameters uncertain when a local alias mutates the file list', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      'function registerRuntime(files) {',
      '  const alias = files;',
      "  alias.push('injected.js');",
      "  chrome.scripting.registerContentScripts([{ id: 'runtime', js: files }]);",
      '}',
      "registerRuntime(['base.js']);"
    ].join('\n'),
    'extension/base.js': 'globalThis.base = true;',
    'extension/injected.js': 'globalThis.injected = true;'
  });
  assert.equal(edge(result, 'chrome.scripting.registerContentScripts',
    'extension/background.js', 'extension/base.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'chrome.scripting.registerContentScripts' &&
    item.certainty === 'unresolved-registered-script'));
});

test('propagates loader-array mutation uncertainty back through a known local wrapper', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      'function mutateFiles(files) {',
      "  files.push('injected.js');",
      '}',
      'function registerRuntime(files) {',
      '  mutateFiles(files);',
      "  chrome.scripting.registerContentScripts([{ id: 'runtime', js: files }]);",
      '}',
      "registerRuntime(['base.js']);"
    ].join('\n'),
    'extension/base.js': 'globalThis.base = true;',
    'extension/injected.js': 'globalThis.injected = true;'
  });
  assert.equal(edge(result, 'chrome.scripting.registerContentScripts',
    'extension/background.js', 'extension/base.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'chrome.scripting.registerContentScripts' &&
    item.certainty === 'unresolved-registered-script'));
});

test('keeps array loader parameters uncertain when any caller supplies an unknown file list', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      'function registerRuntime(files) {',
      "  chrome.scripting.registerContentScripts([{ id: 'runtime', js: files }]);",
      '}',
      "registerRuntime(['known.js']);",
      'registerRuntime(runtimeFiles);'
    ].join('\n'),
    'extension/known.js': 'globalThis.known = true;'
  });
  assert.equal(edge(result, 'chrome.scripting.registerContentScripts',
    'extension/background.js', 'extension/known.js'), false);
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'chrome.scripting.registerContentScripts' &&
    item.certainty === 'unresolved-registered-script'));
});


test('does not treat Playwright timeout configuration or listener removal as callback registration', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onFocusChanged() {}',
      'test.setTimeout(600000);',
      'chrome.windows.onFocusChanged.removeListener(onFocusChanged);',
      'setTimeout(onFocusChanged, 0);',
      'window.setTimeout(onFocusChanged, 0);'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration');
  assert.equal(registrations.some(item => item.expression === 'test.setTimeout'), false);
  assert.equal(registrations.some(item => item.expression.endsWith('.removeListener')), false);
  assert.equal(registrations.filter(item =>
    ['setTimeout', 'window.setTimeout'].includes(item.expression)).length, 2);
});

test('recognizes callable final arguments through Function.prototype.call but not data arguments', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onReady() { return true; }',
      'const defaults = { enabled: true };',
      "const scripts = [{ id: 'runtime', js: ['content.js'] }];",
      'chrome.storage.local.get.call(chrome.storage.local, defaults);',
      'chrome.scripting.registerContentScripts.call(chrome.scripting, scripts);',
      'chrome.tabs.query.call(chrome.tabs, {}, onReady);'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration');
  assert.equal(registrations.length, 1);
  assert.ok(registrations[0].expression.endsWith('.call'));
  assert.equal(registrations[0].certainty, 'resolved-function-binding');
  assert.match(registrations[0].callbackTarget, /scripts\/main\.js::onReady@/);
});

test('resolves a uniquely assigned globalThis callback property before listener registration', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'globalThis.capture = message => handleMessage(message);',
      'chrome.runtime.onMessage.addListener(globalThis.capture);'
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener');
  assert.ok(registration);
  assert.equal(registration.certainty, 'resolved-stored-global-callback-binding');
  assert.match(registration.callbackTarget, /scripts\/main\.js::function@1/);
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner').length, 0);
});

test('keeps global callback properties unresolved after multiple or unknown writes', () => {
  const multipleWrites = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'globalThis.capture = message => first(message);',
      'globalThis.capture = message => second(message);',
      'chrome.runtime.onMessage.addListener(globalThis.capture);'
    ].join('\n')
  });
  const dynamicMutation = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'globalThis.capture = message => first(message);',
      'globalThis[key] = replacement;',
      'chrome.runtime.onMessage.addListener(globalThis.capture);'
    ].join('\n')
  });
  for (const result of [multipleWrites, dynamicMutation]) {
    const registration = result.dynamicSites.find(item =>
      item.kind === 'external-callback-registration' &&
      item.expression === 'chrome.runtime.onMessage.addListener');
    assert.ok(registration);
    assert.equal(registration.certainty, 'unresolved-callback-owner');
    assert.ok(result.uncertainty.some(item =>
      item.kind === 'unresolved-external-callback-owner'));
  }
});

test('does not resolve global callback properties assigned after registration or from another block', () => {
  const afterRegistration = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'chrome.runtime.onMessage.addListener(globalThis.capture);',
      'globalThis.capture = message => handleMessage(message);'
    ].join('\n')
  });
  const conditionalWrite = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'if (enabled) { globalThis.capture = message => handleMessage(message); }',
      'chrome.runtime.onMessage.addListener(globalThis.capture);'
    ].join('\n')
  });
  for (const result of [afterRegistration, conditionalWrite]) {
    const registration = result.dynamicSites.find(item =>
      item.kind === 'external-callback-registration' &&
      item.expression === 'chrome.runtime.onMessage.addListener');
    assert.ok(registration);
    assert.equal(registration.certainty, 'unresolved-callback-owner');
    assert.ok(result.uncertainty.some(item =>
      item.kind === 'unresolved-external-callback-owner'));
  }
});


test('invalidates global callback-property ownership after reflective global mutation or shadowing', () => {
  const objectAssignMutation = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'globalThis.capture = message => first(message);',
      'Object.assign(globalThis, {capture: replacement});',
      'chrome.runtime.onMessage.addListener(globalThis.capture);'
    ].join('\n')
  });
  const shadowedGlobal = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function install(globalThis) {',
      '  globalThis.capture = message => first(message);',
      '  chrome.runtime.onMessage.addListener(globalThis.capture);',
      '}'
    ].join('\n')
  });
  for (const result of [objectAssignMutation, shadowedGlobal]) {
    const registration = result.dynamicSites.find(item =>
      item.kind === 'external-callback-registration' &&
      item.expression === 'chrome.runtime.onMessage.addListener');
    assert.ok(registration);
    assert.equal(registration.certainty, 'unresolved-callback-owner');
    assert.ok(result.uncertainty.some(item =>
      item.kind === 'unresolved-external-callback-owner'));
  }
});


test('does not infer callback ownership from data-only or shadowed Chrome API apply wrappers', () => {
  const dataOnly = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const args = [tabId, {type: "ping"}];',
      'chrome.tabs.sendMessage.apply(chrome.tabs, args);'
    ].join('\n')
  });
  const shadowed = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function forward(chrome, args) {',
      '  chrome.tabs.sendMessage.apply(chrome.tabs, args);',
      '}'
    ].join('\n')
  });
  for (const result of [dataOnly, shadowed]) {
    assert.equal(result.dynamicSites.filter(item =>
      item.kind === 'external-callback-registration' &&
      item.expression.includes('sendMessage')).length, 0);
  }
});

test('Reflect.set with a dynamic global property invalidates stored callback ownership', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'globalThis.capture = message => first(message);',
      'Reflect.set(globalThis, propertyName, replacement);',
      'chrome.runtime.onMessage.addListener(globalThis.capture);'
    ].join('\n')
  });
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener');
  assert.ok(registration);
  assert.equal(registration.certainty, 'unresolved-callback-owner');
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'unresolved-external-callback-owner'));
});


test('resolves repeated global callback property names when each write is unique within its registration block', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'extensionWorker.evaluate(() => {',
      '  globalThis.capture = message => first(message);',
      '  chrome.runtime.onMessage.addListener(globalThis.capture);',
      '});',
      'extensionWorker.evaluate(() => {',
      '  globalThis.capture = message => second(message);',
      '  chrome.runtime.onMessage.addListener(globalThis.capture);',
      '});'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener');
  assert.equal(registrations.length, 2);
  assert.ok(registrations.every(item =>
    item.certainty === 'resolved-stored-global-callback-binding'));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner').length, 0);
});


test('distinguishes statically owned Promise queue callbacks from opaque queue and custom-thenable forwarding', () => {
  const knownOwner = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const queue = Promise.resolve();',
      'function enqueue(operation) { return queue.then(operation, operation); }',
      'function work() { return true; }',
      'enqueue(work);'
    ].join('\n')
  });
  const knownRegistrations = knownOwner.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'queue.then');
  assert.equal(knownRegistrations.length, 2);
  assert.ok(knownRegistrations.every(item =>
    item.certainty.startsWith('resolved-') &&
    item.callbackTargets.length === 1 &&
    /::work@/.test(item.callbackTargets[0])));

  

  const opaqueBoundaries = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const queue = Promise.resolve();',
      'function enqueue(operation) { queue.then(operation, operation); }',
      'const gate = Promise.resolve();',
      'const trackedLock = { catch: (...args) => gate.catch(...args) };',
      'function waitForGate(callback) { trackedLock.catch(callback); }'
    ].join('\n')
  });
  const unresolved = opaqueBoundaries.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner');
  assert.ok(unresolved.some(item => item.expression === 'queue.then'));
  assert.ok(unresolved.some(item => item.expression === 'gate.catch'));
});



test('tracks mutable native Promise queues through chained catch reassignment without promoting thenables', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let queue = Promise.resolve();',
      'function enqueue(operation) {',
      '  const result = queue.then(operation, operation);',
      '  queue = result.catch(() => {});',
      '  return result;',
      '}',
      'function firstWork() {}',
      'function secondWork() {}',
      'enqueue(firstWork);',
      'enqueue(secondWork);'
    ].join('\n'),
    'scripts/opaque-queue.js': [
      'function createQueue(gate) {',
      '  let queue = gate;',
      '  return {',
      '    enqueue: operation => {',
      '      const result = queue.then(operation, operation);',
      '      queue = result.catch(() => {});',
      '      return result;',
      '    }',
      '  };',
      '}',
      'const manager = createQueue({ then(resolve) { resolve(); } });',
      'manager.enqueue(() => {});'
    ].join('\n')
  });
  const known = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' &&
    item.kind === 'external-callback-registration' &&
    item.expression === 'queue.then');
  assert.equal(known.length, 2, JSON.stringify(result.dynamicSites));
  const expectedTargets = known.length === 2
    ? known[0].callbackTargets.slice().sort() : [];
  assert.deepEqual(expectedTargets.map(target => target.split('::').pop().split('@')[0]),
    ['firstWork', 'secondWork']);
  assert.ok(known.every(item => item.certainty.startsWith('resolved-') &&
    item.callbackTargets.slice().sort().join('|') === expectedTargets.join('|')),
    JSON.stringify(known));
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/opaque-queue.js' &&
    item.kind === 'unresolved-external-callback-owner' &&
    item.expression === 'queue.then'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('recognizes native Promise returns from async functions and async IIFEs but not ordinary thenables', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'async function loadValue() { return { then(resolve) { resolve(true); } }; }',
      'const asyncArrow = async () => true;',
      'function maybeThenable() { return { then(resolve) { resolve(true); } }; }',
      'async function replacedAsync() { return true; }',
      'replacedAsync = function() { return { then(resolve) { resolve(true); } }; };',
      'function onReady() {}',
      'function onFailure() {}',
      'function onFinally() {}',
      'loadValue().then(onReady, onFailure);',
      'asyncArrow().catch(onFailure);',
      '(async () => true)().finally(onFinally);',
      'maybeThenable().then(onReady);',
      'replacedAsync().then(onReady);'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.file === 'scripts/main.js');
  const native = registrations.filter(item =>
    ['onReady', 'onFailure', 'onFinally'].includes(item.callback) && item.certainty.startsWith('resolved-'));
  assert.equal(native.length, 4, JSON.stringify(registrations));
  assert.ok(native.every(item => item.certainty.startsWith('resolved-') &&
    item.callbackTargets.length === 1), JSON.stringify(native));
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/main.js' && item.expression === '.then' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/main.js' && item.line === 13 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not trust an extensionWorker fixture that yields a page instead of a service worker', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ page }, use) => { await use(page); }',
      '});'
    ].join('\n'),
    'tests/browser/wrong-worker.spec.js': [
      'const { test } = require("./fixtures");',
      'function onEvaluated() {}',
      'test("wrong worker target", async ({ extensionWorker }) => {',
      '  extensionWorker.evaluate(() => true).then(onEvaluated);',
      '});'
    ].join('\n')
  });
  assert.ok(result.uncertainty.some(item =>
    item.file === 'tests/browser/wrong-worker.spec.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('recognizes the Playwright extensionWorker.evaluate Promise contract only in stable browser fixtures', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onEvaluated() {}',
      'function run(extensionWorker) { extensionWorker.evaluate(() => true).then(onEvaluated); }'
    ].join('\n'),
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n'),
    'tests/browser/worker-evaluate.spec.js': [
      'const { test } = require("./fixtures");',
      'function onEvaluated() {}',
      'function evaluatePage() { return true; }',
      'test("worker evaluation", async ({ extensionWorker }) => {',
      '  extensionWorker.evaluate(() => true).then(onEvaluated);',
      '  extensionWorker.evaluate(evaluatePage, {value:1}).catch(onEvaluated);',
      '});',
      'function runOther(otherWorker) { otherWorker.evaluate(() => true).then(onEvaluated); }'
    ].join('\n'),
    'tests/browser/worker-evaluate-unbound.spec.js': [
      'const { test } = require("./fixtures");',
      'function onEvaluated() {}',
      'function run(extensionWorker) { extensionWorker.evaluate(() => true).then(onEvaluated); }',
      'test("unbound worker", async () => {',
      '  const extensionWorker = makeUnknownWorker();',
      '  extensionWorker.evaluate(() => true).then(onEvaluated);',
      '});'
    ].join('\n'),
    'tests/browser/worker-evaluate-mutated.spec.js': [
      'function onEvaluated() {}',
      'function run(extensionWorker) {',
      '  extensionWorker.evaluate = function() { return {then() {}}; };',
      '  extensionWorker.evaluate(() => true).then(onEvaluated);',
      '}'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration');
  const browserCallbacks = registrations.filter(item =>
    item.file === 'tests/browser/worker-evaluate.spec.js' && item.callback === 'onEvaluated' && item.certainty.startsWith('resolved-'));
  assert.equal(browserCallbacks.length, 2, JSON.stringify(registrations));
  assert.ok(browserCallbacks.every(item => item.certainty.startsWith('resolved-')),
    JSON.stringify(browserCallbacks));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' && item.line === 2 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item => item.file === 'tests/browser/worker-evaluate-mutated.spec.js' &&
    item.line === 4 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item => item.file === 'tests/browser/worker-evaluate-unbound.spec.js' &&
    item.line === 6 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});



test('does not import test-realm callback declarations into serialized extensionWorker.evaluate callbacks', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }),
    'extension/background.js': [
      'function workerRealmFailure() {}',
      'function nestedWorkerOwners() { function nestedWorkerFailure() {} }'
    ].join('\n'),
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n'),
    'tests/browser/worker-evaluate-realm.spec.js': [
      'const { test } = require("./fixtures");',
      'function onWorkerFailure() {}',
      'function onInlineWorkerFailure() {}',
      'test("worker callback realm", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => Promise.resolve().catch(onWorkerFailure));',
      '  await extensionWorker.evaluate(() => Promise.resolve().catch(workerRealmFailure));',
      '  await extensionWorker.evaluate(() => Promise.resolve().catch(nestedWorkerFailure));',
      '  await extensionWorker.evaluate(() => {',
      '    function localWorkerFailure() {}',
      '    return Promise.resolve().catch(localWorkerFailure);',
      '  });',
      '});'
    ].join('\n')
  });
  const catches = result.dynamicSites.filter(item =>
    item.file === 'tests/browser/worker-evaluate-realm.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch');
  assert.equal(catches.length, 4, JSON.stringify(catches));
  const testRealmOwner = catches.find(item => item.callback === 'onWorkerFailure');
  const workerGlobalOwner = catches.find(item => item.callback === 'workerRealmFailure');
  const nestedWorkerOwner = catches.find(item => item.callback === 'nestedWorkerFailure');
  const workerLocalOwner = catches.find(item => item.callback === 'localWorkerFailure');
  assert.ok(testRealmOwner, JSON.stringify(catches));
  assert.equal(testRealmOwner.certainty, 'unresolved-callback-owner', JSON.stringify(testRealmOwner));
  assert.equal(testRealmOwner.callbackTargets.length, 0, JSON.stringify(testRealmOwner));
  assert.ok(workerGlobalOwner?.certainty.startsWith('resolved-'), JSON.stringify(workerGlobalOwner));
  assert.deepEqual(workerGlobalOwner.callbackTargets, [
    'extension/background.js::workerRealmFailure@1:9'
  ]);
  assert.equal(nestedWorkerOwner?.certainty, 'unresolved-callback-owner', JSON.stringify(nestedWorkerOwner));
  assert.equal(nestedWorkerOwner?.callbackTargets.length, 0, JSON.stringify(nestedWorkerOwner));
  assert.ok(workerLocalOwner?.certainty.startsWith('resolved-'), JSON.stringify(workerLocalOwner));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});



test('bridges only proven manifest-worker Promise Map values through serialized values-spread-map callbacks', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      'const runtimeContentScriptRegistrationLocks = new Map();',
      'const contentScriptInjectionLocks = new Map();',
      'function onWorkerFailure() {}',
      'function onInlineWorkerFailure() {}',
      'function onInjectionFailure() {}',
      'function onShadowFailure() {}',
      'function onEscapedFailure() {}',
      'function onQueued() {}',
      'function enqueueRegistration(key) {',
      '  const operation = Promise.resolve().then(onQueued);',
      '  runtimeContentScriptRegistrationLocks.set(key, operation);',
      '  return operation;',
      '}',
      'function clearRegistration(key) { runtimeContentScriptRegistrationLocks.delete(key); }',
      'function enqueueInjection(key) {',
      '  const operation = Promise.resolve().then(onQueued);',
      '  contentScriptInjectionLocks.set(key, operation);',
      '  return operation;',
      '}',
      'function clearInjection(key) { contentScriptInjectionLocks.delete(key); }'
    ].join('\n'),
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n'),
    'tests/browser/worker-promise-map.spec.js': [
      'const { test } = require("./fixtures");',
      'test("worker Map values", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    const pending = [...runtimeContentScriptRegistrationLocks.values()];',
      '    if (pending.length === 0) return;',
      '    return Promise.all(pending.map(operation => operation.catch(onWorkerFailure)));',
      '  });',
      '  await extensionWorker.evaluate(() => Promise.all([...runtimeContentScriptRegistrationLocks.values()].map(operation => operation.catch(onInlineWorkerFailure))));',
      '  await extensionWorker.evaluate(() => {',
      '    const trackedLock = { catch: callback => callback() };',
      '    const pending = [...runtimeContentScriptRegistrationLocks.values()];',
      '    return Promise.all(pending.map(operation => { operation = trackedLock; return operation.catch(onReassignedFailure); }));',
      '  });',
      '  await extensionWorker.evaluate(() => {',
      '    contentScriptInjectionLocks.set("custom", {catch: callback => callback()});',
      '    const pending = [...contentScriptInjectionLocks.values()];',
      '    return Promise.all(pending.map(operation => operation.catch(onInjectionFailure)));',
      '  });',
      '  await extensionWorker.evaluate(() => {',
      '    const runtimeContentScriptRegistrationLocks = new Map();',
      '    runtimeContentScriptRegistrationLocks.set("custom", {catch: callback => callback()});',
      '    const pending = [...runtimeContentScriptRegistrationLocks.values()];',
      '    return Promise.all(pending.map(operation => operation.catch(onShadowFailure)));',
      '  });',
      '  await extensionWorker.evaluate(() => {',
      '    const pending = [...runtimeContentScriptRegistrationLocks.values()];',
      '    consumePendingOperations(pending);',
      '    return Promise.all(pending.map(operation => operation.catch(onEscapedFailure)));',
      '  });',
      '});'
    ].join('\n')
  });
  const catches = result.dynamicSites.filter(item =>
    item.file === 'tests/browser/worker-promise-map.spec.js' &&
    item.kind === 'external-callback-registration');
  const registration = catches.find(item => item.callback === 'onWorkerFailure');
  const inlineRegistration = catches.find(item => item.callback === 'onInlineWorkerFailure');
  const reassignedParameter = catches.find(item => item.callback === 'onReassignedFailure');
  const injection = catches.find(item => item.callback === 'onInjectionFailure');
  const shadowed = catches.find(item => item.callback === 'onShadowFailure');
  const escaped = catches.find(item => item.callback === 'onEscapedFailure');
  assert.ok(registration, JSON.stringify(catches));
  assert.ok(registration.certainty.startsWith('resolved-'), JSON.stringify(registration));
  assert.ok(inlineRegistration?.certainty.startsWith('resolved-'), JSON.stringify(inlineRegistration));
  assert.equal(reassignedParameter?.certainty, 'unresolved-opaque-thenable-callback-owner',
    JSON.stringify(reassignedParameter));
  for (const item of [injection, shadowed, escaped]) {
    assert.ok(item, JSON.stringify(catches));
    assert.equal(item.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(item));
  }
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('proves serialized worker queue callbacks against the actual production background source', () => {
  const productionBackground = fs.readFileSync(
    path.join(__dirname, '../extension/background.js'),
    'utf8'
  );
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': productionBackground,
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n'),
    'tests/browser/worker-reconciliation-queue-production.spec.js': [
      'const { test } = require("./fixtures");',
      'test("production worker queue snapshot", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(async () => {',
      '    const onProductionQueueFailure = error => { throw error; };',
      '    const reconciliation = runtimeContentScriptReconciliationQueue;',
      '    await Promise.all([',
      '      reconciliation.catch(onProductionQueueFailure),',
      '      reconcileRuntimeContentScriptRegistrations().catch(onProductionQueueFailure)',
      '    ]);',
      '    if (reconciliation === runtimeContentScriptReconciliationQueue) return;',
      '  });',
      '});'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'tests/browser/worker-reconciliation-queue-production.spec.js' &&
    item.kind === 'external-callback-registration' &&
    item.callback === 'onProductionQueueFailure'
  );
  assert.equal(sites.length, 2, JSON.stringify(sites));
  assert.ok(sites.every(site => site.certainty.startsWith('resolved-')), JSON.stringify(sites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('bridges only the exact manifest-worker reconciliation Promise queue into serialized evaluate callbacks', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      'let runtimeContentScriptReconciliationQueue = Promise.resolve();',
      'function reconcileRuntimeContentScriptRegistrationsNow() {}',
      'function onReconciliationFailure() {}',
      'function reconcileRuntimeContentScriptRegistrations() {',
      '  const operation = runtimeContentScriptReconciliationQueue.catch(() => {}).then(() => reconcileRuntimeContentScriptRegistrationsNow());',
      '  runtimeContentScriptReconciliationQueue = operation.then(() => undefined, () => undefined);',
      '  return operation;',
      '}'
    ].join('\n'),
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n'),
    'tests/browser/worker-reconciliation-queue.spec.js': [
      'const { test } = require("./fixtures");',
      'test("worker queue snapshot", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(async () => {',
      '    const reconciliation = runtimeContentScriptReconciliationQueue;',
      '    const pending = [...runtimeContentScriptRegistrationLocks.values()];',
      '    await Promise.all([reconciliation.catch(onReconciliationFailure), reconcileRuntimeContentScriptRegistrations().catch(onReconciliationFailure), ...pending.map(operation => operation.catch(() => {}))]);',
      '    if (reconciliation === runtimeContentScriptReconciliationQueue && pending.length === 0) return;',
      '  });',
      '});'
    ].join('\n')
  });
  const catchSite = result.dynamicSites.find(item =>
    item.file === 'tests/browser/worker-reconciliation-queue.spec.js' &&
    item.kind === 'external-callback-registration' &&
    item.callback === 'onReconciliationFailure');
  assert.ok(catchSite, JSON.stringify(result.dynamicSites));
  assert.ok(catchSite.certainty.startsWith('resolved-'), JSON.stringify(catchSite));
  const reconcilerCatch = result.dynamicSites.find(item =>
    item.file === 'tests/browser/worker-reconciliation-queue.spec.js' &&
    item.kind === 'external-callback-registration' &&
    item.line === 6 && item.callback === 'onReconciliationFailure' &&
    item.certainty.startsWith('resolved-'));
  assert.ok(reconcilerCatch, JSON.stringify(result.dynamicSites));
  assert.ok(reconcilerCatch.certainty.startsWith('resolved-'), JSON.stringify(reconcilerCatch));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not bridge the worker reconciliation queue when its operation Promise escapes or its methods are replaced', () => {
  const makeFiles = mutation => ({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      'let runtimeContentScriptReconciliationQueue = Promise.resolve();',
      'function reconcileRuntimeContentScriptRegistrationsNow() {}',
      'function onReconciliationFailure() {}',
      'function reconcileRuntimeContentScriptRegistrations() {',
      '  const operation = runtimeContentScriptReconciliationQueue.catch(() => {}).then(() => reconcileRuntimeContentScriptRegistrationsNow());',
      mutation,
      '  runtimeContentScriptReconciliationQueue = operation.then(() => undefined, () => undefined);',
      '  return operation;',
      '}'
    ].join('\n'),
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n'),
    'tests/browser/worker-reconciliation-queue-adversarial.spec.js': [
      'const { test } = require("./fixtures");',
      'test("worker queue operation owner", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(async () => {',
      '    const reconciliation = runtimeContentScriptReconciliationQueue;',
      '    await reconciliation.catch(onReconciliationFailure);',
      '    await reconcileRuntimeContentScriptRegistrations().catch(onReconciliationFailure);',
      '  });',
      '});'
    ].join('\n')
  });
  const cases = [
    { name: 'operation alias escape', mutation: '  globalThis.retainedOperation = operation;' },
    { name: 'operation then replacement', mutation: '  operation.then = callback => callback();' },
    { name: 'operation catch replacement', mutation: '  operation.catch = callback => callback();' },
    { name: 'operation then defined through reflection', mutation: "  Object.defineProperty(operation, 'then', {value: callback => callback()});" },
    { name: 'operation prototype replacement', mutation: '  Object.setPrototypeOf(operation, customPromisePrototype);' }
  ];
  for (const candidate of cases) {
    const result = run(makeFiles(candidate.mutation));
    const sites = result.dynamicSites.filter(item =>
      item.file === 'tests/browser/worker-reconciliation-queue-adversarial.spec.js' &&
      item.kind === 'external-callback-registration' &&
      item.callback === 'onReconciliationFailure');
    assert.ok(sites.length >= 2, candidate.name + ': ' + JSON.stringify(result.dynamicSites));
    assert.ok(sites.every(site =>
      site.certainty === 'unresolved-opaque-thenable-callback-owner'),
      candidate.name + ': ' + JSON.stringify(sites));
    assert.equal(result.parseErrors.length, 0,
      candidate.name + ': ' + JSON.stringify(result.parseErrors));
  }
});


test('does not bridge a shadowed or opaquely replaced worker reconciliation queue', () => {
  const shadowed = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      'let runtimeContentScriptReconciliationQueue = Promise.resolve();',
      'function reconcileRuntimeContentScriptRegistrationsNow() {}',
      'function onQueueFailure() {}',
      'function reconcileRuntimeContentScriptRegistrations() {',
      '  const operation = runtimeContentScriptReconciliationQueue.catch(() => {}).then(() => reconcileRuntimeContentScriptRegistrationsNow());',
      '  runtimeContentScriptReconciliationQueue = operation.then(() => undefined, () => undefined);',
      '}'
    ].join('\n'),
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n'),
    'tests/browser/worker-reconciliation-queue-shadow.spec.js': [
      'const { test } = require("./fixtures");',
      'test("shadowed worker queue", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(async () => {',
      '    const runtimeContentScriptReconciliationQueue = {catch: callback => callback()};',
      '    const reconciliation = runtimeContentScriptReconciliationQueue;',
      '    const reconcileRuntimeContentScriptRegistrations = () => ({catch: callback => callback()});',
      '    await reconciliation.catch(onQueueFailure);',
      '    await reconcileRuntimeContentScriptRegistrations().catch(onQueueFailure);',
      '  });',
      '});'
    ].join('\n')
  });
  const shadowCatch = shadowed.dynamicSites.find(item =>
    item.file === 'tests/browser/worker-reconciliation-queue-shadow.spec.js' &&
    item.kind === 'external-callback-registration' && item.callback === 'onQueueFailure');
  assert.equal(shadowCatch?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(shadowCatch));
  const shadowReconcilerCatch = shadowed.dynamicSites.find(item =>
    item.file === 'tests/browser/worker-reconciliation-queue-shadow.spec.js' &&
    item.kind === 'external-callback-registration' &&
    item.line === 8 && item.callback === 'onQueueFailure');
  assert.equal(shadowReconcilerCatch?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(shadowReconcilerCatch));

  const replaced = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      'let runtimeContentScriptReconciliationQueue = Promise.resolve();',
      'function reconcileRuntimeContentScriptRegistrationsNow() {}',
      'function onQueueFailure() {}',
      'function reconcileRuntimeContentScriptRegistrations() {',
      '  const operation = runtimeContentScriptReconciliationQueue.catch(() => {}).then(() => reconcileRuntimeContentScriptRegistrationsNow());',
      '  runtimeContentScriptReconciliationQueue = unknownReplacement.then(() => undefined, () => undefined);',
      '}'
    ].join('\n'),
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n'),
    'tests/browser/worker-reconciliation-queue-replaced.spec.js': [
      'const { test } = require("./fixtures");',
      'test("replaced worker queue", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(async () => {',
      '    const reconciliation = runtimeContentScriptReconciliationQueue;',
      '    await reconciliation.catch(onQueueFailure);',
      '  });',
      '});'
    ].join('\n')
  });
  const replacedCatch = replaced.dynamicSites.find(item =>
    item.file === 'tests/browser/worker-reconciliation-queue-replaced.spec.js' &&
    item.kind === 'external-callback-registration' && item.callback === 'onQueueFailure');
  assert.equal(replacedCatch?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(replacedCatch));
  assert.equal(shadowed.parseErrors.length, 0, JSON.stringify(shadowed.parseErrors));
  assert.equal(replaced.parseErrors.length, 0, JSON.stringify(replaced.parseErrors));
});



test('bridges native Promise properties only across stable serialized worker-global publication', () => {
  const fixtureFiles = {
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/worker-global-promise-property.spec.js');",
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': 'function workerEntry() {}',
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});',
      'module.exports = { test };'
    ].join('\n')
  };
  const positive = run({
    ...fixtureFiles,
    'tests/browser/worker-global-promise-property.spec.js': [
      "const { test } = require('./fixtures');",
      'test("native Promise crosses worker evaluate callbacks", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    let signalInjectionStarted;',
      '    const injectionStarted = new Promise(resolve => { signalInjectionStarted = resolve; });',
      '    globalThis.__permissionRegrantRace = { injectionStarted };',
      '  });',
      '  await extensionWorker.evaluate(() => {',
      '    const race = globalThis.__permissionRegrantRace;',
      '    race.grantPromise = Promise.resolve();',
      '    race.revocationPromise = Promise.resolve();',
      '    function onInjectionStarted() {}',
      '    globalThis.__permissionRegrantRace.injectionStarted.then(onInjectionStarted);',
      '  });',
      '  await extensionWorker.evaluate(() => { delete globalThis.__permissionRegrantRace; });',
      '});'
    ].join('\n')
  });
  const positiveSite = positive.dynamicSites.find(item =>
    item.file === 'tests/browser/worker-global-promise-property.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression.endsWith('.then') &&
    item.callback === 'onInjectionStarted');
  assert.ok(positiveSite?.certainty.startsWith('resolved-'),
    JSON.stringify({positiveSite, sites:positive.dynamicSites.filter(item => item.file === 'tests/browser/worker-global-promise-property.spec.js'),
      parseErrors:positive.parseErrors, uncertainty:positive.uncertainty}));

  const customThenable = run({
    ...fixtureFiles,
    'tests/browser/worker-global-promise-property.spec.js': [
      "const { test } = require('./fixtures');",
      'test("custom worker-global thenable stays opaque", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    const injectionStarted = { then(callback) { callback(); } };',
      '    globalThis.__permissionRegrantRace = { injectionStarted };',
      '  });',
      '  await extensionWorker.evaluate(() => {',
      '    function onInjectionStarted() {}',
      '    globalThis.__permissionRegrantRace.injectionStarted.then(onInjectionStarted);',
      '  });',
      '});'
    ].join('\n')
  });
  const overwrittenProperty = run({
    ...fixtureFiles,
    'tests/browser/worker-global-promise-property.spec.js': [
      "const { test } = require('./fixtures');",
      'test("overwritten worker-global Promise property stays opaque", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    const injectionStarted = new Promise(resolve => {});',
      '    globalThis.__permissionRegrantRace = { injectionStarted };',
      '  });',
      '  await extensionWorker.evaluate(() => {',
      '    globalThis.__permissionRegrantRace.injectionStarted = { then(callback) { callback(); } };',
      '    function onInjectionStarted() {}',
      '    globalThis.__permissionRegrantRace.injectionStarted.then(onInjectionStarted);',
      '  });',
      '});'
    ].join('\n')
  });
  const overwrittenRoot = run({
    ...fixtureFiles,
    'tests/browser/worker-global-promise-property.spec.js': [
      "const { test } = require('./fixtures');",
      'test("replaced worker-global object stays opaque", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    const injectionStarted = new Promise(resolve => {});',
      '    globalThis.__permissionRegrantRace = { injectionStarted };',
      '  });',
      '  await extensionWorker.evaluate(() => {',
      '    globalThis.__permissionRegrantRace = { injectionStarted: Promise.resolve() };',
      '    function onInjectionStarted() {}',
      '    globalThis.__permissionRegrantRace.injectionStarted.then(onInjectionStarted);',
      '  });',
      '});'
    ].join('\n')
  });
  const mutatedPromiseIntrinsic = run({
    ...fixtureFiles,
    'tests/browser/worker-global-promise-property.spec.js': [
      "const { test } = require('./fixtures');",
      'Promise.prototype.then = function(callback) { callback(); };',
      'test("mutated Promise intrinsic cannot transfer ownership", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    const injectionStarted = new Promise(resolve => {});',
      '    globalThis.__permissionRegrantRace = { injectionStarted };',
      '  });',
      '  await extensionWorker.evaluate(() => {',
      '    function onInjectionStarted() {}',
      '    globalThis.__permissionRegrantRace.injectionStarted.then(onInjectionStarted);',
      '  });',
      '});'
    ].join('\n')
  });
  const aliasedOverwrite = run({
    ...fixtureFiles,
    'tests/browser/worker-global-promise-property.spec.js': [
      "const { test } = require('./fixtures');",
      'test("aliased worker-global property replacement stays opaque", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    const injectionStarted = new Promise(resolve => {});',
      '    globalThis.__permissionRegrantRace = { injectionStarted };',
      '  });',
      '  await extensionWorker.evaluate(() => {',
      '    const race = globalThis.__permissionRegrantRace;',
      '    race.injectionStarted = { then(callback) { callback(); } };',
      '    function onInjectionStarted() {}',
      '    race.injectionStarted.then(onInjectionStarted);',
      '  });',
      '});'
    ].join('\n')
  });
  const differentTest = run({
    ...fixtureFiles,
    'tests/browser/worker-global-promise-property.spec.js': [
      "const { test } = require('./fixtures');",
      'test("producer test", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    const injectionStarted = new Promise(resolve => {});',
      '    globalThis.__permissionRegrantRace = { injectionStarted };',
      '  });',
      '});',
      'test("consumer test cannot borrow producer proof", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    function onInjectionStarted() {}',
      '    globalThis.__permissionRegrantRace.injectionStarted.then(onInjectionStarted);',
      '  });',
      '});'
    ].join('\n')
  });
  for (const result of [customThenable, overwrittenProperty, overwrittenRoot, mutatedPromiseIntrinsic, aliasedOverwrite, differentTest]) {
    const site = result.dynamicSites.find(item =>
      item.file === 'tests/browser/worker-global-promise-property.spec.js' &&
      item.kind === 'external-callback-registration' && item.expression.endsWith('.then') &&
      item.callback === 'onInjectionStarted');
    assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));
});

test('does not bridge a manifest worker Promise Map after an opaque replacement write', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      'const runtimeContentScriptRegistrationLocks = new Map();',
      'function onWorkerFailure() {}',
      'function enqueueRegistration(key) { runtimeContentScriptRegistrationLocks.set(key, Promise.resolve()); }',
      'function replaceWithUnknown(key, value) { runtimeContentScriptRegistrationLocks.set(key, value); }',
      'function clearRegistration(key) { runtimeContentScriptRegistrationLocks.delete(key); }'
    ].join('\n'),
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n'),
    'tests/browser/worker-promise-map-opaque.spec.js': [
      'const { test } = require("./fixtures");',
      'test("opaque worker Map write", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    const pending = [...runtimeContentScriptRegistrationLocks.values()];',
      '    return Promise.all(pending.map(operation => operation.catch(onWorkerFailure)));',
      '  });',
      '});'
    ].join('\n')
  });
  assert.ok(result.uncertainty.some(item =>
    item.file === 'tests/browser/worker-promise-map-opaque.spec.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});



test('propagates verified extensionWorker fixture identity through a non-escaping local helper', () => {
  const positive = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/worker-fixture-helper.spec.js');",
    'extension/manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }),
    'extension/background.js': 'async function reconcile() { return true; }',
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/worker-fixture-helper.spec.js': [
      "const { test } = require('./fixtures');",
      'async function cleanup(extensionWorker) {',
      '  await extensionWorker.evaluate(() => { function onFailure() {} return reconcile().catch(onFailure); });',
      '}',
      'test("local helper worker provenance", async ({ extensionWorker }) => {',
      '  await cleanup(extensionWorker);',
      '});'
    ].join('\n')
  });
  const site = positive.dynamicSites.find(item =>
    item.file === 'tests/browser/worker-fixture-helper.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.ok(site?.certainty.startsWith('resolved-'), JSON.stringify({site,uncertainty:positive.uncertainty}));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));

  const mixedCaller = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/worker-fixture-helper.spec.js');",
    'extension/manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }),
    'extension/background.js': 'async function reconcile() { return true; }',
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/worker-fixture-helper.spec.js': [
      "const { test } = require('./fixtures');",
      'async function cleanup(extensionWorker) {',
      '  await extensionWorker.evaluate(() => { function onFailure() {} return reconcile().catch(onFailure); });',
      '}',
      'test("fixture caller", async ({ extensionWorker }) => { await cleanup(extensionWorker); });',
      'cleanup({ evaluate() { return Promise.resolve(); } });'
    ].join('\n')
  });
  const mixedSite = mixedCaller.dynamicSites.find(item =>
    item.file === 'tests/browser/worker-fixture-helper.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(mixedSite?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(mixedSite));
  assert.equal(mixedCaller.parseErrors.length, 0, JSON.stringify(mixedCaller.parseErrors));

  const escaped = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/worker-fixture-helper.spec.js');",
    'extension/manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } }),
    'extension/background.js': 'async function reconcile() { return true; }',
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/worker-fixture-helper.spec.js': [
      "const { test } = require('./fixtures');",
      'async function cleanup(extensionWorker) {',
      '  await extensionWorker.evaluate(() => { function onFailure() {} return reconcile().catch(onFailure); });',
      '}',
      'function retain(callback) {}',
      'retain(cleanup);',
      'test("escaped helper", async ({ extensionWorker }) => { await cleanup(extensionWorker); });'
    ].join('\n')
  });
  const escapedSite = escaped.dynamicSites.find(item =>
    item.file === 'tests/browser/worker-fixture-helper.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(escapedSite?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(escapedSite));
  assert.equal(escaped.parseErrors.length, 0, JSON.stringify(escaped.parseErrors));
});


test('recognizes immutable bound Chrome Promise API aliases only with the original receiver and native bind', () => {
  const positive = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const originalRemove = chrome.tabs.remove.bind(chrome.tabs);',
      'function onRemoved() {}',
      'function onCallback() {}',
      'function onUnexpected() {}',
      'originalRemove(1).then(onRemoved);',
      'originalRemove(2, onCallback).then(onUnexpected);'
    ].join('\n')
  });
  const native = positive.dynamicSites.find(item =>
    item.file === 'scripts/main.js' && item.expression === '.then' && item.callback === 'onRemoved');
  assert.ok(native?.certainty.startsWith('resolved-'), JSON.stringify({native,uncertainty:positive.uncertainty}));
  const callbackOverload = positive.dynamicSites.find(item =>
    item.file === 'scripts/main.js' && item.expression === '.then' && item.callback === 'onUnexpected');
  assert.equal(callbackOverload?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(callbackOverload));

  const negatives = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const wrongReceiver = chrome.tabs.remove.bind(otherTabs);',
      'let mutableRemove = chrome.tabs.remove.bind(chrome.tabs);',
      'mutableRemove = wrongReceiver;',
      'function onFailure() {}',
      'wrongReceiver(1).then(onFailure);',
      'mutableRemove(1).then(onFailure);',
      'function shadowed(chrome) {',
      '  const localRemove = chrome.tabs.remove.bind(chrome.tabs);',
      '  localRemove(1).then(onFailure);',
      '}'
    ].join('\n'),
    'scripts/mutated.js': [
      'chrome.tabs.remove = function() { return {then() {}}; };',
      'const originalRemove = chrome.tabs.remove.bind(chrome.tabs);',
      'function onFailure() {}',
      'originalRemove(1).then(onFailure);'
    ].join('\n'),
    'scripts/mutated-bind.js': [
      'Function.prototype.bind = function() { return () => ({then() {}}); };',
      'const originalRemove = chrome.tabs.remove.bind(chrome.tabs);',
      'function onFailure() {}',
      'originalRemove(1).then(onFailure);'
    ].join('\n')
  });
  assert.ok(negatives.uncertainty.some(item =>
    item.file === 'scripts/main.js' && item.certainty === 'unresolved-opaque-thenable-callback-owner'));
  assert.ok(negatives.uncertainty.some(item =>
    item.file === 'scripts/mutated.js' && item.certainty === 'unresolved-opaque-thenable-callback-owner'));
  assert.ok(negatives.uncertainty.some(item =>
    item.file === 'scripts/mutated-bind.js' && item.certainty === 'unresolved-opaque-thenable-callback-owner'));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));
  assert.equal(negatives.parseErrors.length, 0, JSON.stringify(negatives.parseErrors));
});


test('recognizes additional documented MV3 tabs, windows, and scripting Promise contracts conservatively', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onTab() {}',
      'function onWindow() {}',
      'function onWindowRemove() {}',
      'function onScript() {}',
      'function onCallback() {}',
      'chrome.tabs.get(1).then(onTab);',
      'chrome.tabs.create({url:"https://example.test"}).then(onTab);',
      'chrome.tabs.update(1, {active:true}).then(onTab);',
      'chrome.windows.update(1, {focused:true}).then(onWindow);',
      'chrome.windows.remove(1).catch(onWindowRemove);',
      'chrome.scripting.executeScript({target:{tabId:1}, func:() => true}).then(onScript);',
      'chrome.scripting.registerContentScripts([{id:"fixture", matches:["https://example.test/*"], js:["fixture.js"]}]).then(onScript);',
      'chrome.scripting.getRegisteredContentScripts().then(onScript);',
      'chrome.tabs.update(1, {active:true}, onCallback);',
      'chrome.windows.update(1, {focused:true}, onCallback);',
      'chrome.windows.remove(1, onCallback);',
      'chrome.scripting.executeScript({target:{tabId:1}, func:() => true}, onCallback);'
    ].join('\n'),
    'scripts/mutated-mv3.js': [
      'chrome.scripting.executeScript = function() { return {then() {}}; };',
      'chrome.scripting.executeScript({target:{tabId:1}, func:() => true}).then(() => {});',
      'chrome.windows.remove = function() { return {then() {}}; };',
      'chrome.windows.remove(1).catch(() => {});'
    ].join('\n'),
    'scripts/shadowed-mv3.js': [
      'function run(chrome) { chrome.tabs.update(1, {active:true}).then(() => {}); }'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration');
  for (const callback of ['onTab', 'onWindow', 'onWindowRemove', 'onScript']) {
    const matches = registrations.filter(item =>
      item.file === 'scripts/main.js' && item.callback === callback);
    assert.equal(matches.length, callback === 'onTab' ? 3 :
      callback === 'onWindow' || callback === 'onWindowRemove' ? 1 : 3,
      JSON.stringify(registrations));
    assert.ok(matches.every(item => item.certainty.startsWith('resolved-')),
      JSON.stringify(matches));
  }
  const callbackOverloads = registrations.filter(item =>
    item.file === 'scripts/main.js' && item.callback === 'onCallback');
  assert.equal(callbackOverloads.length, 4, JSON.stringify(registrations));
  assert.ok(callbackOverloads.every(item => item.certainty === 'resolved-function-binding'),
    JSON.stringify(callbackOverloads));
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/mutated-mv3.js' && item.line === 2 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/mutated-mv3.js' && item.line === 4 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/shadowed-mv3.js' && item.line === 1 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('recognizes page.evaluate Promise ownership only for stable Playwright page fixtures', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onEvaluated() {}',
      'function run(page) { page.evaluate(() => true).then(onEvaluated); }'
    ].join('\n'),
    'tests/browser/page-evaluate.spec.js': [
      'function onEvaluated() {}',
      'function evaluatePage() { return true; }',
      'function run(page) {',
      '  page.evaluate(() => true).then(onEvaluated);',
      '  page.evaluate(evaluatePage, {value:1}).catch(onEvaluated);',
      '}',
      'function runOther(otherPage) { otherPage.evaluate(() => true).then(onEvaluated); }'
    ].join('\n'),
    'tests/browser/page-evaluate-mutated.spec.js': [
      'function onEvaluated() {}',
      'function run(page) {',
      '  page.evaluate = function() { return {then() {}}; };',
      '  page.evaluate(() => true).then(onEvaluated);',
      '}'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration');
  const pageCallbacks = registrations.filter(item =>
    item.file === 'tests/browser/page-evaluate.spec.js' && item.receiverCallee === 'page.evaluate' &&
    item.callback === 'onEvaluated');
  assert.equal(pageCallbacks.length, 2, JSON.stringify(registrations));
  assert.ok(pageCallbacks.every(item => item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(pageCallbacks));
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/main.js' && item.line === 2 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item =>
    item.file === 'tests/browser/page-evaluate-mutated.spec.js' && item.line === 4 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('tracks only guarded values from non-escaping Promise-only Maps', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const locks = new Map();',
      'const unguardedLocks = new Map();',
      'const escapedLocks = new Map();',
      'function fill(key) { const operation = (async () => true)(); locks.set(key, operation); }',
      'function fillUnguarded(key) { const operation = (async () => true)(); unguardedLocks.set(key, operation); }',
      'function fillEscaped(key) { const operation = (async () => true)(); escapedLocks.set(key, operation); return escapedLocks; }',
      'function onGuarded() {}',
      'function onGuardedFailure() {}',
      'function onUnguarded() {}',
      'function onEscaped() {}',
      'function waitForLock(key) { const current = locks.get(key); if (current) current.catch(() => {}).then(onGuarded).catch(onGuardedFailure); }',
      'function waitWithoutGuard(key) { const current = unguardedLocks.get(key); current.catch(onUnguarded); }',
      'function waitForEscapedLock(key) { const current = escapedLocks.get(key); if (current) current.catch(onEscaped); }'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.file === 'scripts/main.js');
  const guarded = registrations.filter(item => item.callback === 'onGuarded');
  const guardedFailure = registrations.filter(item => item.callback === 'onGuardedFailure');
  assert.equal(guarded.length, 1, JSON.stringify(registrations));
  assert.equal(guardedFailure.length, 1, JSON.stringify(registrations));
  assert.ok(guarded[0].certainty.startsWith('resolved-'), JSON.stringify(guarded[0]));
  assert.equal(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.line === 10 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    false, JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.line === 12 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.line === 13 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('tracks Promise-queue fallback Maps through native Promise writes, replacement, and deletion', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const locks = new Map();',
      'function enqueue(key) {',
      '  const previous = locks.get(key) || Promise.resolve();',
      '  const operation = previous.catch(() => {}).then(onQueued);',
      '  locks.set(key, operation);',
      '  return operation;',
      '}',
      'function onQueued() {}',
      'function onSettled() {}',
      'function onReplacement() {}',
      'enqueue("one").catch(onSettled);',
      'locks.set("two", Promise.resolve());',
      'locks.set("two", Promise.resolve().then(onReplacement));',
      'locks.delete("two");',
      'function readAfterDelete() { const previous = locks.get("two") || Promise.resolve(); previous.catch(onAfterDelete); }',
      'function onAfterDelete() {}',
      'const opaqueLocks = new Map();',
      'function storeOpaque(key, value) { opaqueLocks.set(key, value); }',
      'function readOpaque(key) { const previous = opaqueLocks.get(key) || Promise.resolve(); previous.catch(onSettled); }',
      'const escapedLocks = new Map();',
      'function escapeLocks() { return escapedLocks; }',
      'function readEscaped(key) { const previous = escapedLocks.get(key) || Promise.resolve(); previous.catch(onSettled); }',
      'const mutatedLocks = new Map();',
      'mutatedLocks.set = function() {};',
      'function readMutated(key) { const previous = mutatedLocks.get(key) || Promise.resolve(); previous.catch(onSettled); }',
      'const directLocks = new Map();',
      'function readDirect(key) { const previous = directLocks.get(key); previous.catch(onSettled); }',
      'const seededLocks = new Map([["seed", Promise.resolve()]]);',
      'function readSeeded() { const previous = seededLocks.get("seed") || Promise.resolve(); previous.catch(onSeeded); }',
      'function onSeeded() {}',
      'const opaqueInitLocks = new Map([["bad", customThenable]]);',
      'function readOpaqueInit() { const previous = opaqueInitLocks.get("bad") || Promise.resolve(); previous.catch(onInitOpaque); }',
      'function onInitOpaque() {}'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.file === 'scripts/main.js');
  const settled = registrations.filter(item => item.callback === 'onSettled' && item.certainty.startsWith('resolved-'));
  assert.equal(settled.length, 1, JSON.stringify(registrations));
  assert.ok(settled[0].certainty.startsWith('resolved-'), JSON.stringify(settled[0]));
  assert.ok(result.dynamicSites.some(item => item.callback === 'onQueued' &&
    item.certainty.startsWith('resolved-')), JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(item => item.callback === 'onSeeded' &&
    item.certainty.startsWith('resolved-')), JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(item => item.callback === 'onAfterDelete' &&
    item.certainty.startsWith('resolved-')), JSON.stringify(result.dynamicSites));
  for (const line of [19, 22, 25, 27, 32]) {
    assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' && item.line === line &&
      item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  }
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('invalidates Promise-Map provenance when native Promise chaining methods are mutated', () => {
  const instanceCases = [
    [
      'const locks = new Map();',
      'const pending = Promise.resolve();',
      'const pendingAlias = pending;',
      'pending.catch = customCatch;',
      'locks.set("key", pendingAlias);',
      'function read() { const previous = locks.get("key") || Promise.resolve(); previous.catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const pending = Promise.resolve();',
      'Object.defineProperty(pending, "then", { value: customThen });',
      'locks.set("key", pending);',
      'function read() { const previous = locks.get("key") || Promise.resolve(); previous.catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const pending = Promise.resolve();',
      'Object.defineProperties(pending, { then: { value: customThen } });',
      'locks.set("key", pending);',
      'function read() { const previous = locks.get("key") || Promise.resolve(); previous.catch(onSettled); }'
    ]
  ];
  for (const lines of instanceCases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onSettled() {}'].join('\n')
    });
    assert.ok(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
      site.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({ lines, dynamicSites: result.dynamicSites, uncertainty: result.uncertainty }));
    assert.equal(result.dynamicSites.some(site => site.callback === 'onSettled' &&
      site.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }

  const crossScript = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'mutate-promise.js', 'queue.js'
    ] }] }),
    'extension/mutate-promise.js': 'Promise.prototype.catch = function(callback) { return callback(); };',
    'extension/queue.js': [
      'const locks = new Map();',
      'function read(key) { const previous = locks.get(key) || Promise.resolve(); previous.catch(onSettled); }',
      'function onSettled() {}'
    ].join('\n')
  });
  assert.ok(crossScript.uncertainty.some(site => site.file === 'extension/queue.js' &&
    site.line === 2 && site.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(crossScript.uncertainty));
  assert.equal(crossScript.dynamicSites.some(site => site.file === 'extension/queue.js' &&
    site.callback === 'onSettled' && site.certainty.startsWith('resolved-')), false,
  JSON.stringify(crossScript.dynamicSites));
  assert.equal(crossScript.parseErrors.length, 0, JSON.stringify(crossScript.parseErrors));

  const reflectiveCrossScript = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'mutate-promise.js', 'queue.js'
    ] }] }),
    'extension/mutate-promise.js': 'Object.defineProperties(globalThis, { Promise: { value: CustomPromise } });',
    'extension/queue.js': [
      'const locks = new Map();',
      'function read(key) { const previous = locks.get(key) || Promise.resolve(); previous.catch(onSettled); }',
      'function onSettled() {}'
    ].join('\n')
  });
  assert.ok(reflectiveCrossScript.uncertainty.some(site =>
    site.file === 'extension/queue.js' && site.line === 2 &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(reflectiveCrossScript.uncertainty));
  assert.equal(reflectiveCrossScript.dynamicSites.some(site =>
    site.file === 'extension/queue.js' && site.callback === 'onSettled' &&
    site.certainty.startsWith('resolved-')), false,
  JSON.stringify(reflectiveCrossScript.dynamicSites));
  assert.equal(reflectiveCrossScript.parseErrors.length, 0,
    JSON.stringify(reflectiveCrossScript.parseErrors));
});


test('keeps Promise-queue Map retrieval uncertain when another classic script mutates Map intrinsics', () => {
  const mutations = [
    'Map.prototype.get = function() { return customThenable; };',
    'globalThis.Map = CustomMap;'
  ];
  for (const mutation of mutations) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
        'mutate-map.js', 'queue.js'
      ] }] }),
      'extension/mutate-map.js': mutation,
      'extension/queue.js': [
        'const locks = new Map();',
        'function read(key) { const previous = locks.get(key) || Promise.resolve(); previous.catch(onSettled); }',
        'function onSettled() {}'
      ].join('\n')
    });
    assert.ok(result.uncertainty.some(item => item.file === 'extension/queue.js' &&
      item.line === 2 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
      JSON.stringify({ mutation, dynamicSites: result.dynamicSites, uncertainty: result.uncertainty }));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('traces immutable Promise parameters through a unique manifest-ordered classic-script initializer', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    suiteSettingsReadyPromise.then(onReady);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const suiteSettingsReadyPromise = chrome.storage.local.get({enabled:true}).then(value => value);',
      'const readyAlias = suiteSettingsReadyPromise;',
      'function initializeFeature(ready) { globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: ready }); }',
      'const initializeAlias = initializeFeature;',
      'initializeAlias(readyAlias);'
    ].join('\n')
  });
  const resolved = result.dynamicSites.filter(item =>
    item.file === 'extension/initializer.js' && item.callback === 'onReady');
  assert.equal(resolved.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(resolved[0].certainty.startsWith('resolved-'), JSON.stringify(resolved[0]));
  assert.equal(result.uncertainty.some(item => item.file === 'extension/initializer.js' &&
    item.line === 3 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    false, JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces async function aliases passed through classic-script initializer parameters', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ refreshDoubleClickBlb }) {',
      '    refreshDoubleClickBlb().catch(onRefreshComplete);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onRefreshComplete() {}'
    ].join('\n'),
    'extension/content.js': [
      'async function refreshDoubleClickBlb() { return true; }',
      'const refreshAlias = refreshDoubleClickBlb;',
      'globalThis.FeatureModule.initialize({ refreshDoubleClickBlb: refreshAlias });'
    ].join('\n')
  });
  const resolved = result.dynamicSites.filter(item =>
    item.file === 'extension/initializer.js' && item.callback === 'onRefreshComplete');
  assert.equal(resolved.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(resolved[0].certainty.startsWith('resolved-'), JSON.stringify(resolved[0]));
  assert.equal(result.uncertainty.some(item => item.file === 'extension/initializer.js' &&
    item.line === 3 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    false, JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps cross-script initializer provenance uncertain when its initializer escapes to unknown callers', () => {
  const makeFiles = content => ({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    suiteSettingsReadyPromise.then(onReady);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': content
  });
  const cases = [
    [
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: Promise.resolve() });',
      'const initializeAlias = globalThis.FeatureModule.initialize;',
      'initializeAlias({ suiteSettingsReadyPromise: customThenable });'
    ].join('\n'),
    [
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: Promise.resolve() });',
      'const moduleAlias = globalThis.FeatureModule;',
      'moduleAlias.initialize({ suiteSettingsReadyPromise: customThenable });'
    ].join('\n'),
    [
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: Promise.resolve() });',
      'window.FeatureModule.initialize({ suiteSettingsReadyPromise: customThenable });'
    ].join('\n'),
    [
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: Promise.resolve() });',
      'const root = globalThis;',
      'const initializeAlias = root.FeatureModule.initialize;',
      'initializeAlias({ suiteSettingsReadyPromise: customThenable });'
    ].join('\n'),
    [
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: Promise.resolve() });',
      '(function(root) { const initializeAlias = root.FeatureModule.initialize; initializeAlias({ suiteSettingsReadyPromise: customThenable }); })(globalThis);'
    ].join('\n')
  ];
  for (const content of cases) {
    const result = run(makeFiles(content));
    assert.ok(result.uncertainty.some(item => item.file === 'extension/initializer.js' &&
      item.line === 3 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
      JSON.stringify({ dynamicSites: result.dynamicSites, uncertainty: result.uncertainty }));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('keeps cross-script initializer parameters unresolved for same-name globals, conflicting callers, reassignment, and wrong order', () => {
  const makeFiles = (order, content) => ({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: order }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    suiteSettingsReadyPromise.then(onReady);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': content
  });
  const cases = [
    makeFiles(['initializer.js', 'content.js'], [
      'const suiteSettingsReadyPromise = Promise.resolve();',
      'suiteSettingsReadyPromise = customThenable;',
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise });'
    ].join('\n')),
    makeFiles(['content.js', 'initializer.js'], [
      'const suiteSettingsReadyPromise = Promise.resolve();',
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise });'
    ].join('\n')),
    makeFiles(['initializer.js', 'content.js'], [
      'const suiteSettingsReadyPromise = Promise.resolve();',
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise });',
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise });'
    ].join('\n'))
  ];
  for (const files of cases) {
    const result = run(files);
    assert.ok(result.uncertainty.some(item => item.file === 'extension/initializer.js' &&
      item.line === 3 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
      JSON.stringify(result.uncertainty));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
  const sameName = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/initializer.js': [
      'function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': 'const suiteSettingsReadyPromise = Promise.resolve();'
  });
  assert.ok(sameName.uncertainty.some(item => item.file === 'extension/initializer.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(sameName.uncertainty));
});


test('recognizes only documented Chrome Promise API overloads without callbacks or method mutation', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onTabs() {}',
      'function onPermissions() {}',
      'function onWindow() {}',
      'function onStorage() {}',
      'function onCallback() {}',
      'function onSendMessage() {}',
      'function onSendCallback() {}',
      'function onUnknown() {}',
      'chrome.tabs.query({active:true}).then(onTabs);',
      'chrome.permissions.request({origins:[\"https://example.test/*\"]}).then(onPermissions);',
      'chrome.permissions.contains({origins:[\"https://example.test/*\"]}).then(onPermissions);',
      'chrome.windows.getLastFocused().then(onWindow);',
      'chrome.storage.local.get({}).then(onStorage);',
      'chrome.storage.local.set({enabled:true}).then(onStorage);',
      'chrome.storage.local.remove("enabled").then(onStorage);',
      'chrome.storage.local.clear().then(onStorage);',
      'chrome.alarms.clear("test-alarm").then(onStorage);',
      'chrome.scripting.unregisterContentScripts({ids:["test"]}).then(onStorage);',
      'chrome.tabs.remove(1).then(onStorage);',
      'chrome.runtime.sendMessage({type:"test"}).then(onSendMessage);',
      'chrome.tabs.query({active:true}, onCallback);',
      'chrome.runtime.sendMessage({type:"test"}, onSendCallback);',
      'chrome.unknown.query().then(onUnknown);'
    ].join('\n'),
    'scripts/mutated.js': [
      'chrome.tabs.query = function() { return {then() {}}; };',
      'chrome.tabs.query({}).then(() => {});',
      'chrome.permissions.request = function() { return {then() {}}; };',
      'chrome.permissions.request({origins:[]}).then(() => {});'
    ].join('\n'),
    'scripts/shadowed.js': [
      'function shadowed(chrome) { chrome.tabs.query({}).then(() => {}); }',
      'function shadowedPermissions(chrome) { chrome.permissions.contains({origins:[]}).then(() => {}); }'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.file === 'scripts/main.js');
  for (const callback of ['onTabs', 'onWindow', 'onStorage', 'onPermissions']) {
    const matches = registrations.filter(item => item.callback === callback);
    assert.equal(matches.length, callback === 'onStorage' ? 7 : callback === 'onPermissions' ? 2 : 1, JSON.stringify(registrations));
    assert.ok(matches[0].certainty.startsWith('resolved-'), JSON.stringify(matches[0]));
  }
  assert.ok(registrations.some(item => item.callback === 'onCallback' &&
    item.certainty === 'resolved-function-binding'), JSON.stringify(registrations));
  assert.ok(registrations.some(item => item.callback === 'onSendMessage' &&
    item.certainty.startsWith('resolved-')), JSON.stringify(registrations));
  assert.ok(registrations.some(item => item.callback === 'onSendCallback' &&
    item.certainty === 'resolved-function-binding'), JSON.stringify(registrations));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' && item.line === 23 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/shadowed.js' && item.line === 1 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/mutated.js' && item.line === 2 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/mutated.js' && item.line === 4 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/shadowed.js' && item.line === 2 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('recognizes immutable expression-bodied arrow helpers returning native Promises without promoting thenables', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const delay = ms => new Promise(resolve => setTimeout(resolve, ms));',
      'const customDelay = ms => ({ then(resolve) { resolve(ms); } });',
      'const reassignedDelay = ms => new Promise(resolve => resolve(ms));',
      'reassignedDelay = customDelay;',
      'function onDelay() {}',
      'function onCustomDelay() {}',
      'function onReassignedDelay() {}',
      'delay(5000).then(onDelay);',
      'customDelay(5000).then(onCustomDelay);',
      'reassignedDelay(5000).then(onReassignedDelay);'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.kind === 'external-callback-registration' &&
    item.expression === '.then');
  const native = sites.find(item => item.callback === 'onDelay');
  assert.ok(native?.certainty.startsWith('resolved-'), JSON.stringify({sites,uncertainty:result.uncertainty}));
  for (const callback of ['onCustomDelay', 'onReassignedDelay']) {
    const site = sites.find(item => item.callback === callback);
    assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
  }
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('recognizes synchronous wrappers only when every return path yields a native Promise', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const queue = Promise.resolve();',
      'function enqueue() { const result = queue.then(() => true); return result; }',
      'function customThenable() { return { then(resolve) { resolve(true); } }; }',
      'function maybePromise(flag) { if (flag) return Promise.resolve(true); }',
      'function allPathsPromise(flag) { if (flag) return Promise.resolve(true); return Promise.resolve(false); }',
      'function onAllPathsPromise() {}',
      'function onReturnedPromise() {}',
      'function onOpaqueThenable() {}',
      'function onMaybePromise() {}',
      'enqueue().catch(onReturnedPromise);',
      'allPathsPromise(true).then(onAllPathsPromise);',
      'customThenable().then(onOpaqueThenable);',
      'maybePromise(true).then(onMaybePromise);'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.file === 'scripts/main.js');
  const returned = registrations.filter(item => item.callback === 'onReturnedPromise');
  const allPaths = registrations.filter(item => item.callback === 'onAllPathsPromise');
  assert.equal(returned.length, 1, JSON.stringify(registrations));
  assert.equal(allPaths.length, 1, JSON.stringify(registrations));
  assert.ok(allPaths[0].certainty.startsWith('resolved-') && allPaths[0].callbackTargets.length === 1,
    JSON.stringify(allPaths[0]));
  assert.ok(returned.every(item => item.certainty.startsWith('resolved-') &&
    item.callbackTargets.length === 1), JSON.stringify(returned));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.line === 12 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.line === 13 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('tracks bounded mutable native Promise chains without resolving opaque thenables', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let queue = Promise.resolve();',
      'function enqueue(operation) {',
      '  const chained = queue.then(operation, operation);',
      '  queue = chained.catch(() => {});',
      '}',
      'function work() { return true; }',
      'enqueue(work);',
      'const gate = Promise.resolve();',
      'const trackedLock = { then: (...args) => gate.then(...args), catch: (...args) => gate.catch(...args) };',
      'function waitForGate(callback) { trackedLock.then(callback); trackedLock.catch(callback); }',
      'waitForGate(work);',
      'let replacedQueue = Promise.resolve();',
      'replacedQueue = trackedLock;',
      'replacedQueue.then(work);'
    ].join('\n')
  });
  const native = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.expression === 'queue.then');
  assert.equal(native.length, 2, JSON.stringify(result.dynamicSites));
  assert.ok(native.every(item =>
    item.certainty === 'resolved-interprocedural-callback-argument' &&
    item.callbackTargets.some(target => /::work@/.test(target))), JSON.stringify(native));
  const opaque = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.expression === 'trackedLock.then' ||
    item.file === 'scripts/main.js' && item.expression === 'trackedLock.catch');
  assert.equal(opaque.length, 2, JSON.stringify(result.dynamicSites));
  assert.ok(opaque.every(item =>
    item.certainty === 'unresolved-opaque-thenable-callback-owner' &&
    item.callbackTargets.some(target => /::work@/.test(target))), JSON.stringify(opaque));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner').length, 3);
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/main.js' && item.expression === 'replacedQueue.then' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
});

test('preserves unresolved callback owners across opaque thenable and extension-API rest/spread forwarding', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const gate = Promise.resolve();',
      'const opaqueThenable = { then: (...handlers) => gate.then(...handlers) };',
      'function forwardThenable(...handlers) { opaqueThenable.then(...handlers); }',
      'function registerMessage(...handlers) { chrome.runtime.onMessage.addListener(...handlers); }',
      'function work() { return true; }',
      'forwardThenable(work);',
      'registerMessage(work);'
    ].join('\n')
  });
  const spreadRegistrations = result.dynamicSites.filter(item =>
    item.certainty === 'unresolved-spread-callback-owner');
  assert.ok(spreadRegistrations.some(item => item.expression === 'opaqueThenable.then'),
    JSON.stringify(spreadRegistrations));
  assert.ok(spreadRegistrations.some(item => item.expression === 'chrome.runtime.onMessage.addListener'),
    JSON.stringify(spreadRegistrations));
  assert.ok(result.uncertainty.some(item => item.kind === 'unresolved-external-callback-owner' &&
    item.certainty === 'unresolved-spread-callback-owner' && item.expression === 'opaqueThenable.then'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces extension callback owners through direct and aliased Reflect.apply call/apply paths', () => {
  const result = run({
    'scripts/main.js': [
      'function onMessage(message) { return true; }',
      'function onQuery(result) { return result; }',
      'Reflect.apply(chrome.runtime.onMessage.addListener, null, [onMessage]);',
      'const apply = Reflect.apply;',
      'apply(chrome.runtime.onMessage.addListener, null, [onMessage]);',
      'apply.call(Reflect, chrome.runtime.onMessage.addListener, null, [onMessage]);',
      'apply.apply(Reflect, [chrome.runtime.onMessage.addListener, null, [onMessage]]);',
      'Reflect.apply(chrome.tabs.query, null, [{}, onQuery]);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' &&
    ['chrome.runtime.onMessage.addListener', 'chrome.tabs.query'].includes(item.expression));
  assert.ok(registrations.filter(item => item.expression === 'chrome.runtime.onMessage.addListener').length >= 4,
    JSON.stringify(registrations));
  assert.ok(registrations.some(item => item.expression === 'chrome.tabs.query'),
    JSON.stringify(registrations));
  assert.ok(registrations.some(item => item.callbackTarget), JSON.stringify(registrations));
});


test('resolves bound callback owners passed through extension callback APIs', () => {
  const result = run({
    'scripts/main.js': [
      'function onQuery(result) { return result; }',
      'chrome.tabs.query({}, onQuery.bind(null));',
      'const boundQueryAlias = onQuery.bind(null);',
      'chrome.tabs.query({}, boundQueryAlias);',
      'chrome.runtime.onMessage.addListener(onMessage.bind(null));',
      'function onMessage(message, sender, sendResponse) { sendResponse(true); }'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' &&
    ['chrome.tabs.query', 'chrome.runtime.onMessage.addListener'].includes(item.expression));
  assert.equal(registrations.length, 2, JSON.stringify(registrations));
  assert.ok(registrations.every(item => item.callbackTarget || item.callbackTargets.length),
    JSON.stringify(registrations));
});


test('retains callback-owner uncertainty across multi-layer rest/spread forwarding wrappers', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function registerAtBoundary(...callbacks) { chrome.runtime.onMessage.addListener(...callbacks); }',
      'function forwardOne(...callbacks) { forwardTwo(...callbacks); }',
      'function forwardTwo(...callbacks) { registerAtBoundary(...callbacks); }',
      'function work() { return true; }',
      'forwardOne(work);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.dynamicSites.some(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener' &&
    item.certainty === 'unresolved-spread-callback-owner'), JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'unresolved-external-callback-owner' &&
    item.certainty === 'unresolved-spread-callback-owner'), JSON.stringify(result.uncertainty));
});


test('resolves bound callbacks returned by imported registration factories', () => {
  const result = run({
    'package.json': JSON.stringify({ type: 'module', scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "import { makeHandler } from './handlers.js';",
      'chrome.runtime.onMessage.addListener(makeHandler());'
    ].join('\n'),
    'scripts/handlers.js': [
      'function onMessage(message) { return message; }',
      'export function makeHandler() { return onMessage.bind(null); }'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener');
  assert.ok(registration, JSON.stringify(result.dynamicSites));
  assert.equal(registration.certainty, 'resolved-factory-return', JSON.stringify(registration));
  assert.ok(registration.callbackTarget.startsWith('scripts/handlers.js::onMessage@'),
    registration.callbackTarget);
});


test('traces callback ownership through inline bound Reflect.apply registration', () => {
  const result = run({
    'scripts/main.js': [
      'function onMessage(message) { return true; }',
      'Reflect.apply.bind(Reflect)(chrome.runtime.onMessage.addListener, null, [onMessage]);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener');
  assert.ok(registration, JSON.stringify(result.dynamicSites));
  assert.ok(registration.callbackTarget, JSON.stringify(registration));
});


test('traces callback ownership through a bound Reflect.apply alias', () => {
  const result = run({
    'scripts/main.js': [
      'function onMessage(message) { return true; }',
      'const boundApply = Reflect.apply.bind(Reflect);',
      'boundApply(chrome.runtime.onMessage.addListener, null, [onMessage]);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener');
  assert.ok(registration, JSON.stringify(result.dynamicSites));
  assert.ok(registration.callbackTarget, JSON.stringify(registration));
});


test('keeps callback ownership uncertain when a supplied invoker returns a registration callback', () => {
  const result = run({
    'scripts/main.js': [
      'eventBus.on("message", suppliedInvoker.apply(null, [getCallback()]));'
    ].join('\n')
  });
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'unresolved-external-callback-owner' &&
    item.registrationApi.includes('eventBus.on')), JSON.stringify(result.uncertainty));
});


test('keeps callbacks returned through opaque custom-thenable factories unresolved at registration', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function getForwardedHandler(thenable, callback) {',
      '  return thenable.then(callback);',
      '}',
      'function register(thenable, callback) {',
      '  chrome.runtime.onMessage.addListener(getForwardedHandler(thenable, callback));',
      '}',
      'function work(message) { return message; }',
      'register(opaqueThenable, work);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const registration = result.dynamicSites.find(item =>
    item.kind === 'external-callback-registration' &&
    item.expression === 'chrome.runtime.onMessage.addListener');
  assert.ok(registration, JSON.stringify(result.dynamicSites));
  assert.notEqual(registration.certainty, 'resolved-factory-return', JSON.stringify(registration));
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'unresolved-external-callback-owner' &&
    item.registrationApi === 'chrome.runtime.onMessage.addListener'), JSON.stringify(result.uncertainty));
});


test('resolves computed property keys from const loops over direct literal finite keys', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "for (const level of ['warn', 'error']) {",
      "  console[level]('message');",
      "}"
    ].join('\n')
  });
  const resolved = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    ['warn', 'error'].includes(site.expression)
  );
  assert.deepEqual(resolved.map(site => site.expression).sort(), ['error', 'warn']);
  assert.equal(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'console[level]'
  ), false);
});

test('keeps computed property keys uncertain for mutable let loop bindings', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let level;',
      "for (level of ['warn', 'error']) {",
      "  console[level]('message');",
      "}"
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    ['warn', 'error'].includes(site.expression)
  ), false);
  assert.equal(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'console[level]'
  ), true);
});


test('propagates finite literal arguments into a uniquely assigned global-window helper', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const callbacks = [() => {}, () => {}];',
      'window.__resolve = index => callbacks[index]();',
      'window.__resolve(0);',
      'window.__resolve(1);'
    ].join('\n')
  });
  const resolved = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    ['0', '1'].includes(site.expression)
  );
  assert.deepEqual(resolved.map(site => site.expression).sort(), ['0', '1']);
  assert.equal(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'callbacks[index]'
  ), false);
});

test('keeps global-window helper computed keys uncertain when any caller supplies an unknown argument', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const callbacks = [() => {}, () => {}];',
      'window.__resolve = index => callbacks[index]();',
      'window.__resolve(0);',
      'window.__resolve(dynamicIndex);'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    ['0', '1'].includes(site.expression)
  ), false);
  assert.equal(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'callbacks[index]'
  ), true);
});


test('propagates finite arguments into Playwright page.evaluate callbacks', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const callbacks = [() => {}, () => {}];',
      'async function exercise(page) {',
      '  await page.evaluate(index => callbacks[index](), 0);',
      '  await page.evaluate(index => callbacks[index](), 1);',
      '}'
    ].join('\n')
  });
  const resolved = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    ['0', '1'].includes(site.expression)
  );
  assert.deepEqual(resolved.map(site => site.expression).sort(), ['0', '1']);
  assert.equal(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'callbacks[index]'
  ), false);
});

test('propagates finite args into chrome.scripting.executeScript callbacks', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const callbacks = [() => {}, () => {}];',
      'chrome.scripting.executeScript({ func: index => callbacks[index](), args: [0] });',
      'chrome.scripting.executeScript({ func: index => callbacks[index](), args: [1] });'
    ].join('\n')
  });
  const resolved = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    ['0', '1'].includes(site.expression)
  );
  assert.deepEqual(resolved.map(site => site.expression).sort(), ['0', '1']);
  assert.equal(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'callbacks[index]'
  ), false);
});

test('propagates fixture-object cleanup keys through extensionWorker.evaluate into nested executeScript', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const cases = [',
      "  { cleanupKey: '__firstCleanup' },",
      "  { cleanupKey: '__secondCleanup' }",
      '];',
      'async function exercise(extensionWorker) {',
      '  for (const fixture of cases) {',
      '    await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '      await chrome.scripting.executeScript({',
      '        func: key => globalThis[key](),',
      '        args: [cleanupKey]',
      '      });',
      '    }, { cleanupKey: fixture.cleanupKey });',
      '  }',
      '}'
    ].join('\n')
  });
  const resolved = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    ['__firstCleanup', '__secondCleanup'].includes(site.expression)
  );
  assert.deepEqual(resolved.map(site => site.expression).sort(), ['__firstCleanup', '__secondCleanup']);
  assert.equal(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'globalThis[key]'
  ), false);
});

test('propagates nested fixture cleanupKeys arrays through a const loop and evaluate wrapper', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const cases = [{ cleanupKeys: ["__firstCleanup", "__secondCleanup"] }];',
      'async function exercise(extensionWorker) {',
      '  for (const fixture of cases) {',
      '    for (const cleanupKey of fixture.cleanupKeys) {',
      '      await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '        await chrome.scripting.executeScript({ func: key => globalThis[key](), args: [cleanupKey] });',
      '      }, { cleanupKey });',
      '    }',
      '  }',
      '}'
    ].join('\n')
  });
  const resolved = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    ['__firstCleanup', '__secondCleanup'].includes(site.expression)
  );
  assert.deepEqual(resolved.map(site => site.expression).sort(), ['__firstCleanup', '__secondCleanup']);
  assert.equal(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'globalThis[key]'
  ), false);
});

test('does not propagate fixture cleanup keys after the const-loop object is mutated', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const cases = [{ cleanupKey: '__staleCleanup' }];",
      'async function exercise(extensionWorker, dynamicCleanupKey) {',
      '  for (const fixture of cases) {',
      '    fixture.cleanupKey = dynamicCleanupKey;',
      '    await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '      await chrome.scripting.executeScript({ func: key => globalThis[key](), args: [cleanupKey] });',
      '    }, { cleanupKey: fixture.cleanupKey });',
      '  }',
      '}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    site.expression === '__staleCleanup'
  ), false);
  assert.ok(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'globalThis[key]'
  ), JSON.stringify(result.uncertainty));
});

test('keeps nested executeScript cleanup keys uncertain when fixture properties are dynamic', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const cases = [{ cleanupKey: dynamicCleanupKey }];',
      'async function exercise(extensionWorker) {',
      '  for (const fixture of cases) {',
      '    await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '      await chrome.scripting.executeScript({ func: key => globalThis[key](), args: [cleanupKey] });',
      '    }, { cleanupKey: fixture.cleanupKey });',
      '  }',
      '}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    site.expression === '__firstCleanup'
  ), false);
  assert.equal(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'globalThis[key]'
  ), true);
});

test('keeps native Promise queue callbacks unresolved when the owner is injected by a VM harness', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let queue = Promise.resolve();',
      'const harnessContext = {',
      '  enqueueBlbTabCreation: operation => {',
      '    const result = queue.then(operation, operation);',
      '    queue = result.catch(() => {});',
      '    return result;',
      '  }',
      '};'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.expression === 'queue.then');
  assert.equal(registrations.length, 2, JSON.stringify(result.dynamicSites));
  assert.ok(registrations.every(item =>
    item.certainty === 'unresolved-callback-owner' &&
    item.callbackTargets.length === 0), JSON.stringify(registrations));
  assert.equal(result.uncertainty.filter(item =>
    item.file === 'scripts/main.js' &&
    item.kind === 'unresolved-external-callback-owner' &&
    item.expression === 'queue.then').length, 2, JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('propagates primitive cleanup keys through one unique local helper from extensionWorker.evaluate', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function injectCleanup(cleanupKey) {',
      '  chrome.scripting.executeScript({ func: key => globalThis[key](), args: [cleanupKey] });',
      '}',
      'async function runFixture(extensionWorker) {',
      '  await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '    injectCleanup(cleanupKey);',
      "  }, { cleanupKey: '__nestedCleanupFixture' });",
      '}'
    ].join('\n')
  });
  assert.ok(result.dynamicSites.some(item =>
    item.file === 'scripts/main.js' && item.kind === 'constant-computed-property' &&
    item.expression === '__nestedCleanupFixture'), JSON.stringify(result.dynamicSites));
  assert.equal(result.uncertainty.some(item =>
    item.file === 'scripts/main.js' && item.kind === 'unresolved-computed-property' &&
    item.expression === 'globalThis[key]'), false, JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not propagate nested cleanup keys through helpers with multiple callsites', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function injectCleanup(cleanupKey) {',
      '  chrome.scripting.executeScript({ func: key => globalThis[key](), args: [cleanupKey] });',
      '}',
      'async function runFixture(extensionWorker, dynamicCleanupKey) {',
      '  await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '    injectCleanup(cleanupKey);',
      "  }, { cleanupKey: '__nestedCleanupFixture' });",
      '  injectCleanup(dynamicCleanupKey);',
      '}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(item =>
    item.file === 'scripts/main.js' && item.kind === 'constant-computed-property' &&
    item.expression === '__nestedCleanupFixture'), false, JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/main.js' && item.kind === 'unresolved-computed-property' &&
    item.expression === 'globalThis[key]'), JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps nested executeScript cleanup keys unresolved across a second local-helper boundary', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function executeCleanup(cleanupKey) {',
      '  chrome.scripting.executeScript({ func: key => globalThis[key](), args: [cleanupKey] });',
      '}',
      'function forwardCleanup(cleanupKey) {',
      '  executeCleanup(cleanupKey);',
      '}',
      'async function runFixture(extensionWorker) {',
      '  await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '    forwardCleanup(cleanupKey);',
      "  }, { cleanupKey: '__nestedCleanupFixture' });",
      '}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(item =>
    item.file === 'scripts/main.js' && item.kind === 'constant-computed-property' &&
    item.expression === '__nestedCleanupFixture'), false, JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/main.js' && item.kind === 'unresolved-computed-property' &&
    item.expression === 'globalThis[key]'), JSON.stringify(result.uncertainty));
  assert.equal(result.edges.some(item =>
    item.kind === 'chrome.scripting.executeScript.files' &&
    item.to.endsWith('__nestedCleanupFixture.js')), false);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps nested executeScript cleanup keys unresolved when evaluate forwards through a helper', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const fixture = { cleanupKey: '__nestedCleanupFixture' };",
      'function injectCleanup(options) {',
      '  chrome.scripting.executeScript({',
      '    func: key => globalThis[key](),',
      '    args: [options.cleanupKey]',
      '  });',
      '}',
      'async function runFixture(extensionWorker) {',
      '  await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '    injectCleanup({ cleanupKey });',
      '  }, fixture);',
      '}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(item =>
    item.file === 'scripts/main.js' && item.kind === 'constant-computed-property' &&
    item.expression === '__nestedCleanupFixture'), false);
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/main.js' && item.kind === 'unresolved-computed-property' &&
    item.expression === 'globalThis[key]'), JSON.stringify(result.uncertainty));
  assert.equal(result.edges.some(item =>
    item.kind === 'chrome.scripting.executeScript.files' &&
    item.to.endsWith('__nestedCleanupFixture.js')), false);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps browser callback computed keys uncertain when callback arguments are dynamic', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const callbacks = [() => {}, () => {}];',
      'async function exercise(page, dynamicIndex) {',
      '  await page.evaluate(index => callbacks[index](), dynamicIndex);',
      '}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    ['0', '1'].includes(site.expression)
  ), false);
  assert.equal(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'callbacks[index]'
  ), true);
});

test('scopes Node VM uncertainty to an exact immutable readFileSync source file', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const vm = require('node:vm');",
      "const root = path.resolve(__dirname, '..');",
      "const sourcePath = path.join(root, 'extension/known-source.js');",
      "const source = fs.readFileSync(sourcePath, 'utf8');",
      'vm.runInNewContext(source, {});'
    ].join('\n'),
    'extension/known-source.js': 'globalThis.knownSourceExecuted = true;',
    'scripts/unrelated-module.js': 'module.exports = 1;'
  });
  assert.ok(edge(result, 'node-vm-source', 'scripts/main.js', 'extension/known-source.js'));
  const vmBoundary = result.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm');
  assert.equal(vmBoundary.sourceScope, '../extension/known-source.js', JSON.stringify(vmBoundary));
  assert.equal(vmBoundary.sourceConstructionForm, 'file-read-source', JSON.stringify(vmBoundary));
  assert.equal(result.uncertainFiles.some(item => item.file === 'scripts/unrelated-module.js'), false);
});

test('does not scope Node VM source through mutable path provenance', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const vm = require('node:vm');",
      "let sourcePath = path.join(__dirname, '../extension/known-source.js');",
      "const source = fs.readFileSync(sourcePath, 'utf8');",
      'vm.runInNewContext(source, {});'
    ].join('\n'),
    'extension/known-source.js': 'globalThis.knownSourceExecuted = true;',
    'scripts/unrelated-module.js': 'module.exports = 1;'
  });
  assert.equal(edge(result, 'node-vm-source', 'scripts/main.js', 'extension/known-source.js'), false);
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.executionBoundary === 'node-vm' && !item.scopePath), JSON.stringify(result.uncertainty));
});

test('keeps Node VM source uncertainty broad when the readFileSync path is dynamic', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const vm = require('node:vm');",
      "const source = fs.readFileSync(path.join(__dirname, process.env.SOURCE_FILE), 'utf8');",
      'vm.runInNewContext(source, {});'
    ].join('\n'),
    'scripts/unrelated-module.js': 'module.exports = 1;'
  });
  assert.equal(edge(result, 'node-vm-source', 'scripts/main.js', 'scripts/unrelated-module.js'), false);
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.executionBoundary === 'node-vm' && !item.scopePath), JSON.stringify(result.uncertainty));
});


test('does not propagate fixture properties after the const-loop object escapes to an opaque helper', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const cases = [{ cleanupKey: '__escapedCleanup' }];",
      'async function exercise(extensionWorker) {',
      '  for (const fixture of cases) {',
      '    inspectFixture(fixture);',
      '    await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '      await chrome.scripting.executeScript({ func: key => globalThis[key](), args: [cleanupKey] });',
      '    }, { cleanupKey: fixture.cleanupKey });',
      '  }',
      '}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    site.expression === '__escapedCleanup'
  ), false);
  assert.ok(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'globalThis[key]'
  ), JSON.stringify(result.uncertainty));
});


test('classifies data and Blob script sources assigned through setAttribute as generated boundaries', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const dataScript = document.createElement('script');",
      "dataScript.setAttribute('src', 'data:text/javascript,globalThis.fromDataAttribute = true');",
      'document.head.appendChild(dataScript);',
      "const blobScript = document.createElement('script');",
      "blobScript.setAttribute('src', URL.createObjectURL(new Blob(['globalThis.fromBlobAttribute = true;'], { type: 'text/javascript' })));",
      'document.head.appendChild(blobScript);'
    ].join(' ')
  });
  assert.ok(result.dynamicSites.some(item =>
    item.kind === 'dom-script-setAttribute-injection' &&
    item.certainty === 'unresolved-dom-script-injection'
  ));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'generated-script-source' && item.affectedRoots.includes('scripts/main.js')
  ).length, 2);
  assert.equal(result.edges.some(item =>
    item.kind === 'dom-script-setAttribute-injection' && item.to === 'scripts/main.js'
  ), false);
});


test('keeps shadowed, aliased, and mutated setAttribute script sources unresolved without native generated-source claims', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "function shadowed(URL, Blob) {",
      "  const shadowedScript = document.createElement('script');",
      "  shadowedScript.setAttribute('src', URL.createObjectURL(new Blob(['globalThis.shadowed = true;'], { type: 'text/javascript' })));",
      "  document.head.appendChild(shadowedScript);",
      '}',
      "const createObjectURL = URL.createObjectURL;",
      "const blobPayload = new Blob(['globalThis.aliased = true;'], { type: 'text/javascript' });",
      "const aliasedScript = document.createElement('script');",
      "aliasedScript.setAttribute('src', createObjectURL(blobPayload));",
      'document.head.appendChild(aliasedScript);',
      "let mutableSource = URL.createObjectURL(new Blob(['globalThis.mutated = true;'], { type: 'text/javascript' }));",
      "mutableSource = rewriteSource(mutableSource);",
      "const mutatedScript = document.createElement('script');",
      "mutatedScript.setAttribute('src', mutableSource);",
      'document.head.appendChild(mutatedScript);'
    ].join(' ')
  });
  const scriptInjections = result.dynamicSites.filter(item =>
    item.kind === 'dom-script-setAttribute-injection'
  );
  assert.equal(scriptInjections.length, 3, JSON.stringify(result.dynamicSites));
  assert.ok(scriptInjections.every(item => item.certainty === 'unresolved-dom-script-injection'));
  const generatedScriptSources = result.uncertainty.filter(item =>
    item.kind === 'generated-script-source' && item.affectedRoots.includes('scripts/main.js')
  );
  assert.equal(generatedScriptSources.length, 1, JSON.stringify(result.uncertainty));
  assert.equal(result.edges.some(item =>
    item.kind === 'dom-script-setAttribute-injection' && item.to === 'scripts/main.js'
  ), false);
});


test('keeps Worker and Worklet generated-source aliases, shadowing, and mutations unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function shadowed(URL, Blob) {',
      "  new Worker(URL.createObjectURL(new Blob(['self.onmessage = () => {};'], { type: 'text/javascript' })));",
      "  audioContext.audioWorklet.addModule(URL.createObjectURL(new Blob(['registerProcessor(\"shadowed\", class {})'], { type: 'text/javascript' })));",
      '}',
      'const createObjectURL = URL.createObjectURL;',
      "const blobPayload = new Blob(['globalThis.aliasSource = true;'], { type: 'text/javascript' });",
      'new Worker(createObjectURL(blobPayload));',
      'audioContext.audioWorklet.addModule(createObjectURL(blobPayload));',
      "let mutableWorkerSource = URL.createObjectURL(new Blob(['self.onmessage = () => {};'], { type: 'text/javascript' }));",
      'mutableWorkerSource = rewriteSource(mutableWorkerSource);',
      'new Worker(mutableWorkerSource);',
      "let mutableWorkletSource = URL.createObjectURL(new Blob(['registerProcessor(\"mutated\", class {})'], { type: 'text/javascript' }));",
      'mutableWorkletSource = rewriteSource(mutableWorkletSource);',
      'audioContext.audioWorklet.addModule(mutableWorkletSource);'
    ].join(' ')
  });
  assert.equal(result.dynamicSites.filter(item => item.kind === 'worker-constructor').length, 3,
    JSON.stringify(result.dynamicSites));
  assert.equal(result.dynamicSites.filter(item => item.kind === 'worklet-module').length, 3,
    JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.filter(item =>
    ['worker-constructor', 'worklet-module'].includes(item.kind)
  ).every(item => item.certainty.startsWith('unresolved-')));
  const generatedSources = result.uncertainty.filter(item =>
    ['generated-worker-source', 'generated-worklet-source'].includes(item.kind) &&
    item.affectedRoots.includes('scripts/main.js')
  );
  assert.equal(generatedSources.length, 2, JSON.stringify(result.uncertainty));
  assert.deepEqual(generatedSources.map(item => item.kind).sort(),
    ['generated-worker-source', 'generated-worklet-source']);
  assert.equal(result.edges.some(item =>
    ['worker-constructor', 'worklet-module'].includes(item.kind) && item.from === 'scripts/main.js'
  ), false);
});



test('keeps SharedWorker data-URL and Blob-generated sources unresolved across aliases and mutation', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "new SharedWorker('data:text/javascript,self.onconnect = () => {}');",
      "new SharedWorker(URL.createObjectURL(new Blob(['self.onconnect = () => {};'], { type: 'text/javascript' })));",
      'const createObjectURL = URL.createObjectURL;',
      "const sharedPayload = new Blob(['self.onconnect = () => {};'], { type: 'text/javascript' });",
      'new SharedWorker(createObjectURL(sharedPayload));',
      "let mutableSharedSource = URL.createObjectURL(new Blob(['self.onconnect = () => {};'], { type: 'text/javascript' }));",
      'mutableSharedSource = rewriteSource(mutableSharedSource);',
      'new SharedWorker(mutableSharedSource);'
    ].join(' ')
  });
  const sites = result.dynamicSites.filter(item => item.kind === 'shared-worker-constructor');
  assert.equal(sites.length, 4, JSON.stringify(result.dynamicSites));
  assert.ok(sites.every(item => item.certainty === 'unresolved-shared-worker-target'), JSON.stringify(sites));
  assert.equal(result.edges.some(item =>
    item.kind === 'shared-worker-constructor' && item.from === 'scripts/main.js'
  ), false);
  const generatedSources = result.dynamicSites.filter(item =>
    item.kind === 'generated-shared-worker-source');
  assert.equal(generatedSources.length, 3, JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'generated-shared-worker-source' && item.affectedRoots.includes('scripts/main.js')
  ), JSON.stringify(result.uncertainty));
});

test('classifies generated ServiceWorker registration sources without resolving them as local files', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "navigator.serviceWorker.register('data:text/javascript,self.addEventListener(\\\"fetch\\\", () => {})');",
      "navigator.serviceWorker.register(URL.createObjectURL(new Blob(['self.addEventListener(\\\"fetch\\\", () => {})'], { type: 'text/javascript' })));"
    ].join(' ')
  });
  assert.equal(result.dynamicSites.filter(item =>
    item.kind === 'service-worker-register' && item.certainty === 'unresolved-service-worker-target'
  ).length, 2, JSON.stringify(result.dynamicSites));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'generated-service-worker-source' && item.affectedRoots.includes('scripts/main.js')
  ).length, 2, JSON.stringify(result.uncertainty));
  assert.equal(result.edges.some(item =>
    item.kind === 'service-worker-register' && item.from === 'scripts/main.js'
  ), false);
});


test('keeps ServiceWorker generated-source aliases, shadowing, and mutations unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function shadowed(URL, Blob) {',
      "  navigator.serviceWorker.register(URL.createObjectURL(new Blob(['self.addEventListener(\\\"fetch\\\", () => {})'], { type: 'text/javascript' })));",
      '}',
      'const createObjectURL = URL.createObjectURL;',
      "const blobPayload = new Blob(['self.addEventListener(\\\"fetch\\\", () => {})'], { type: 'text/javascript' });",
      'navigator.serviceWorker.register(createObjectURL(blobPayload));',
      "let mutableSource = URL.createObjectURL(new Blob(['self.addEventListener(\\\"fetch\\\", () => {})'], { type: 'text/javascript' }));",
      'mutableSource = rewriteSource(mutableSource);',
      'navigator.serviceWorker.register(mutableSource);'
    ].join(' ')
  });
  assert.equal(result.dynamicSites.filter(item =>
    item.kind === 'service-worker-register' && item.certainty === 'unresolved-service-worker-target'
  ).length, 3, JSON.stringify(result.dynamicSites));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'generated-service-worker-source' && item.affectedRoots.includes('scripts/main.js')
  ).length, 1, JSON.stringify(result.uncertainty));
  assert.equal(result.edges.some(item =>
    item.kind === 'service-worker-register' && item.from === 'scripts/main.js'
  ), false);
});

test('keeps structured-clone and MessagePort payloads unresolved across nested loader boundaries', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const worker = new Worker('./message-router.js');",
      "worker.postMessage({ url: './plugins/object-worker.js', options: { type: 'module' } });",
      'const channel = new MessageChannel();',
      'worker.postMessage({ purpose: "port" }, [channel.port2]);',
      "channel.port1.postMessage('./plugins/port-worker.js');"
    ].join(' '),
    'scripts/message-router.js': [
      'self.onmessage = event => {',
      '  const received = event.data;',
      '  received.url = normalize(received.url);',
      "  new Worker(received.url, { type: received.options.type });",
      '  new SharedWorker(event.data.url);',
      '  const port = event.ports[0];',
      '  if (port) port.onmessage = portEvent => new Worker(portEvent.data);',
      '};'
    ].join(' '),
    'scripts/plugins/object-worker.js': 'self.objectWorker = true;',
    'scripts/plugins/port-worker.js': 'self.portWorker = true;'
  });
  const nestedLoaders = result.dynamicSites.filter(item =>
    item.file === 'scripts/message-router.js' &&
    ['worker-constructor', 'shared-worker-constructor'].includes(item.kind)
  );
  assert.equal(nestedLoaders.filter(item => item.kind === 'worker-constructor').length, 2,
    JSON.stringify(result.dynamicSites));
  assert.equal(nestedLoaders.filter(item => item.kind === 'shared-worker-constructor').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.ok(nestedLoaders.every(item => item.certainty.startsWith('unresolved-') && item.resolved === null),
    JSON.stringify(nestedLoaders));
  for (const fixture of ['scripts/plugins/object-worker.js', 'scripts/plugins/port-worker.js']) {
    assert.equal(result.edges.some(item =>
      item.kind === 'worker-constructor' && item.to === fixture
    ), false, JSON.stringify(result.edges));
  }
});


test('keeps aliased, destructured, and optional-chain message payloads unresolved at nested loaders', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const worker = new Worker('./message-alias-router.js');",
      "worker.postMessage({ payload: { url: './plugins/alias-worker.js', sharedUrl: './plugins/alias-shared.js', workletUrl: './plugins/alias-worklet.js' } });"
    ].join(' '),
    'scripts/message-alias-router.js': [
      'self.onmessage = event => {',
      '  const message = event.data;',
      '  const { url } = message.payload;',
      '  new Worker(url);',
      '  const forwarded = event.data;',
      '  const nested = forwarded.payload;',
      '  new SharedWorker(nested.sharedUrl);',
      '  const optionalUrl = event.data?.payload?.workletUrl;',
      '  audioContext.audioWorklet.addModule(optionalUrl);',
      '};'
    ].join(' '),
    'scripts/plugins/alias-worker.js': 'self.aliasWorker = true;',
    'scripts/plugins/alias-shared.js': 'self.aliasShared = true;',
    'scripts/plugins/alias-worklet.js': 'registerProcessor("alias", class {});'
  });
  const nestedSites = result.dynamicSites.filter(item =>
    item.file === 'scripts/message-alias-router.js' &&
    ['worker-constructor', 'shared-worker-constructor', 'worklet-module'].includes(item.kind)
  );
  assert.equal(nestedSites.filter(item => item.kind === 'worker-constructor').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.equal(nestedSites.filter(item => item.kind === 'shared-worker-constructor').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.equal(nestedSites.filter(item => item.kind === 'worklet-module').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.ok(nestedSites.every(item => item.certainty.startsWith('unresolved-') && item.resolved === null),
    JSON.stringify(nestedSites));
  for (const fixture of [
    'scripts/plugins/alias-worker.js',
    'scripts/plugins/alias-shared.js',
    'scripts/plugins/alias-worklet.js'
  ]) {
    assert.equal(result.edges.some(item => item.to === fixture), false, JSON.stringify(result.edges));
  }
});


test('keeps array, reassigned, URL-based, and options-derived message loader targets unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const worker = new Worker('./message-array-router.js');",
      "worker.postMessage({ urls: ['./plugins/array-worker.js'], url: './plugins/reassigned-worker.js', base: './plugins/base-worker.js', options: { type: 'module' } });"
    ].join(' '),
    'scripts/message-array-router.js': [
      'self.onmessage = event => {',
      '  const urls = event.data.urls;',
      '  new Worker(urls[0]);',
      '  let target = event.data.url;',
      '  target = normalize(target);',
      '  new Worker(target);',
      '  new Worker(new URL(event.data.base, import.meta.url));',
      '  new Worker(event.data.url, event.data.options);',
      '};'
    ].join(' '),
    'scripts/plugins/array-worker.js': 'self.arrayWorker = true;',
    'scripts/plugins/reassigned-worker.js': 'self.reassignedWorker = true;',
    'scripts/plugins/base-worker.js': 'self.baseWorker = true;'
  });
  const loaders = result.dynamicSites.filter(item =>
    item.file === 'scripts/message-array-router.js' && item.kind === 'worker-constructor'
  );
  assert.equal(loaders.length, 4, JSON.stringify(result.dynamicSites));
  assert.ok(loaders.every(item => item.certainty === 'unresolved-worker-target' && item.resolved === null),
    JSON.stringify(loaders));
  for (const fixture of [
    'scripts/plugins/array-worker.js',
    'scripts/plugins/reassigned-worker.js',
    'scripts/plugins/base-worker.js'
  ]) {
    assert.equal(result.edges.some(item => item.kind === 'worker-constructor' && item.to === fixture), false,
      JSON.stringify(result.edges));
  }
});

test('keeps message-derived ServiceWorker and importScripts targets separate and unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const worker = new Worker('./message-loader-router.js');",
      "worker.postMessage({ service: './plugins/message-service.js', importTarget: './plugins/message-import.js' });"
    ].join(' '),
    'scripts/message-loader-router.js': [
      'self.onmessage = event => {',
      '  navigator.serviceWorker.register(event.data.service);',
      '  importScripts(event.data.importTarget);',
      '};'
    ].join(' '),
    'scripts/plugins/message-service.js': 'self.serviceWorkerFixture = true;',
    'scripts/plugins/message-import.js': 'self.importFixture = true;'
  });
  const serviceSites = result.dynamicSites.filter(item =>
    item.file === 'scripts/message-loader-router.js' && item.kind === 'service-worker-register'
  );
  const importSites = result.dynamicSites.filter(item =>
    item.file === 'scripts/message-loader-router.js' && item.kind === 'importScripts'
  );
  assert.equal(serviceSites.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(importSites.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(serviceSites.every(item => item.certainty.startsWith('unresolved-') && item.resolved === null),
    JSON.stringify(serviceSites));
  assert.ok(importSites.every(item => item.certainty.startsWith('unresolved-') && item.resolved === null),
    JSON.stringify(importSites));
  for (const fixture of [
    'scripts/plugins/message-service.js',
    'scripts/plugins/message-import.js'
  ]) {
    assert.equal(result.edges.some(item => item.to === fixture), false, JSON.stringify(result.edges));
  }
});


test('keeps opaque message helpers and MessagePort listener payloads unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const worker = new Worker('./message-port-router.js');",
      "worker.postMessage({ worker: './plugins/opaque-worker.js', shared: './plugins/opaque-shared.js', worklet: './plugins/opaque-worklet.js' });",
      'const channel = new MessageChannel();',
      "worker.postMessage({ transfer: true }, [channel.port2]);",
      "channel.port1.postMessage({ target: './plugins/port-listener-worker.js' });"
    ].join(' '),
    'scripts/message-port-router.js': [
      'function spawnFromOpaquePayload(payload) {',
      '  new Worker(payload.worker);',
      '  new SharedWorker(payload.shared);',
      '}',
      'self.onmessage = event => {',
      '  inspectMessage(event.data);',
      '  spawnFromOpaquePayload(event.data);',
      '  audioContext.audioWorklet.addModule(event.data.worklet);',
      '  const port = event.ports[0];',
      "  if (port) { port.addEventListener('message', portEvent => new Worker(portEvent.data.target)); port.start(); }",
      '};'
    ].join(' '),
    'scripts/plugins/opaque-worker.js': 'self.opaqueWorker = true;',
    'scripts/plugins/opaque-shared.js': 'self.opaqueShared = true;',
    'scripts/plugins/opaque-worklet.js': 'registerProcessor("opaque", class {});',
    'scripts/plugins/port-listener-worker.js': 'self.portListenerWorker = true;'
  });
  const nested = result.dynamicSites.filter(item =>
    item.file === 'scripts/message-port-router.js' &&
    ['worker-constructor', 'shared-worker-constructor', 'worklet-module'].includes(item.kind)
  );
  assert.equal(nested.filter(item => item.kind === 'worker-constructor').length, 2,
    JSON.stringify(result.dynamicSites));
  assert.equal(nested.filter(item => item.kind === 'shared-worker-constructor').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.equal(nested.filter(item => item.kind === 'worklet-module').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.ok(nested.every(item => item.certainty.startsWith('unresolved-') && item.resolved === null),
    JSON.stringify(nested));
  for (const fixture of [
    'scripts/plugins/opaque-worker.js',
    'scripts/plugins/opaque-shared.js',
    'scripts/plugins/opaque-worklet.js',
    'scripts/plugins/port-listener-worker.js'
  ]) {
    assert.equal(result.edges.some(item => item.to === fixture), false, JSON.stringify(result.edges));
  }
});


test('keeps multi-hop MessagePort forwarding and reassigned port payloads unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const first = new MessageChannel();",
      "const second = new MessageChannel();",
      "const worker = new Worker('./port-hop-router.js');",
      'worker.postMessage({ relay: true }, [first.port2]);',
      'first.port1.postMessage({ next: second.port2 }, [second.port2]);',
      "second.port1.postMessage({ target: './plugins/multi-hop-worker.js' });"
    ].join(' '),
    'scripts/port-hop-router.js': [
      'self.onmessage = event => {',
      '  const incomingPort = event.ports[0];',
      '  if (!incomingPort) return;',
      "  incomingPort.onmessage = firstEvent => {",
      '    let forwardedPort = firstEvent.ports[0];',
      '    const payload = firstEvent.data;',
      '    if (forwardedPort) {',
      "      forwardedPort.addEventListener('message', secondEvent => {",
      '        const data = secondEvent.data;',
      '        const target = data.target;',
      '        const mutableTarget = target;',
      "        mutableTarget = normalizeTarget(mutableTarget);",
      '        new Worker(mutableTarget);',
      '        forwardedPort.postMessage({ acknowledged: true });',
      '      });',
      '      forwardedPort.start();',
      '    }',
      '    incomingPort.postMessage({ forwarded: true }, [forwardedPort]);',
      '  };',
      '  incomingPort.start();',
      '};'
    ].join(' '),
    'scripts/plugins/multi-hop-worker.js': 'self.multiHopWorker = true;'
  });
  const loaders = result.dynamicSites.filter(item =>
    item.file === 'scripts/port-hop-router.js' && item.kind === 'worker-constructor'
  );
  assert.equal(loaders.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(loaders.every(item =>
    item.certainty === 'unresolved-worker-target' && item.resolved === null
  ), JSON.stringify(loaders));
  assert.equal(result.edges.some(item =>
    item.to === 'scripts/plugins/multi-hop-worker.js'
  ), false);
});


test('does not treat import-map destinations as executed module or script dependencies', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const importMap = document.createElement('script');",
      "importMap.type = 'importmap';",
      "importMap.textContent = JSON.stringify({ imports: { 'fixture-module': './mapped-only.js' } });",
      'document.head.appendChild(importMap);',
      "const laterModule = document.createElement('script');",
      "laterModule.type = 'module';",
      "laterModule.textContent = \"import 'fixture-module';\";",
      'document.head.appendChild(laterModule);'
    ].join(' '),
    'scripts/mapped-only.js': 'globalThis.mappedOnly = true;'
  });
  // An import-map entry only defines a future specifier mapping. Its target is
  // not itself executed; the dynamically inserted module's source is also
  // opaque to this file-level parser and must not be promoted to a local edge.
  assert.equal(result.edges.some(item => item.to === 'scripts/mapped-only.js'), false);
  assert.equal(result.edges.some(item => item.kind === 'static-import' && item.to === 'scripts/mapped-only.js'), false);
});

test('keeps message-derived DOM script and dynamic module insertion targets unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const worker = new Worker('./message-dom-loader.js');",
      "worker.postMessage({ module: './plugins/message-module.js', script: './plugins/message-script.js' });"
    ].join(' '),
    'scripts/message-dom-loader.js': [
      'self.onmessage = async event => {',
      '  await import(event.data.module);',
      "  const script = document.createElement('script');",
      '  script.src = event.data.script;',
      '  document.head.appendChild(script);',
      '};'
    ].join(' '),
    'scripts/plugins/message-module.js': 'export const messageModule = true;',
    'scripts/plugins/message-script.js': 'globalThis.messageScript = true;'
  });
  const imports = result.dynamicSites.filter(item =>
    item.file === 'scripts/message-dom-loader.js' && item.kind === 'dynamic-import'
  );
  const scripts = result.dynamicSites.filter(item =>
    item.file === 'scripts/message-dom-loader.js' && item.kind === 'dom-script-src-injection'
  );
  assert.equal(imports.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(imports[0].certainty, 'unresolved-dynamic-import', JSON.stringify(imports));
  assert.equal(scripts.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(scripts[0].certainty, 'unresolved-dom-script-injection', JSON.stringify(scripts));
  for (const fixture of [
    'scripts/plugins/message-module.js',
    'scripts/plugins/message-script.js'
  ]) {
    assert.equal(result.edges.some(item => item.to === fixture), false, JSON.stringify(result.edges));
  }
});

test('keeps module Worker static imports distinct from classic worker importScripts', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "new Worker(new URL('./module-worker-entry.js', import.meta.url), { type: 'module' });",
      "new Worker('./classic-worker-entry.js');"
    ].join(' '),
    'scripts/module-worker-entry.js': "import './module-worker-dependency.js'; export const started = true;",
    'scripts/module-worker-dependency.js': 'export const dependency = true;',
    'scripts/classic-worker-entry.js': "importScripts('./classic-worker-dependency.js');",
    'scripts/classic-worker-dependency.js': 'self.classicDependency = true;'
  });
  assert.ok(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/module-worker-entry.js'));
  assert.ok(edge(result, 'static-import', 'scripts/module-worker-entry.js', 'scripts/module-worker-dependency.js'));
  assert.ok(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/classic-worker-entry.js'));
  assert.ok(edge(result, 'importScripts', 'scripts/classic-worker-entry.js', 'scripts/classic-worker-dependency.js'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps MessagePort payloads unresolved across worker loaders and window ServiceWorker registration', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const worker = new Worker('./port-loader-router.js');",
      'const channel = new MessageChannel();',
      'worker.postMessage({ relay: true }, [channel.port2]);',
      'channel.port1.addEventListener(\'message\', portEvent => {',
      '  navigator.serviceWorker.register(portEvent.data.serviceWorker);',
      '});',
      'channel.port1.start();',
      "channel.port1.postMessage({ script: './plugins/port-script.js', module: './plugins/port-module.js', serviceWorker: './plugins/port-service-worker.js' });"
    ].join(' '),
    'scripts/port-loader-router.js': [
      'self.onmessage = event => {',
      '  const port = event.ports[0];',
      '  if (!port) return;',
      "  port.addEventListener('message', async portEvent => {",
      '    importScripts(portEvent.data.script);',
      '    await import(portEvent.data.module);',
      '    port.postMessage({ serviceWorker: portEvent.data.serviceWorker });',
      '  });',
      '  port.start();',
      '};'
    ].join(' '),
    'scripts/plugins/port-script.js': 'self.portScript = true;',
    'scripts/plugins/port-module.js': 'export const portModule = true;',
    'scripts/plugins/port-service-worker.js': 'self.portServiceWorker = true;'
  });
  const sites = result.dynamicSites.filter(item =>
    ['scripts/main.js', 'scripts/port-loader-router.js'].includes(item.file) &&
    ['importScripts', 'dynamic-import', 'service-worker-register'].includes(item.kind));
  assert.equal(sites.length, 3, JSON.stringify(result.dynamicSites));
  assert.deepEqual(
    sites.map(item => item.kind).sort(),
    ['dynamic-import', 'importScripts', 'service-worker-register'].sort(),
    JSON.stringify(sites)
  );
  assert.ok(sites.every(item => item.resolved === null &&
    String(item.certainty || '').startsWith('unresolved')), JSON.stringify(sites));
  assert.equal(result.edges.some(item =>
    ['scripts/plugins/port-script.js', 'scripts/plugins/port-module.js',
      'scripts/plugins/port-service-worker.js'].includes(item.to)), false, JSON.stringify(result.edges));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not carry sender object identity through structured-clone and message payload transforms', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const worker = new Worker('./clone-provenance-router.js');",
      "const payload = { target: './plugins/cloned-worker.js', shared: './plugins/cloned-shared.js', worker: './plugins/json-worker.js' };",
      'payload.target = rewriteTarget(payload.target);',
      'worker.postMessage(payload);',
      'worker.postMessage(structuredClone(payload));',
      "worker.postMessage({ ...payload, target: chooseTarget() });"
    ].join(' '),
    'scripts/clone-provenance-router.js': [
      'self.onmessage = event => {',
      '  const cloned = event.data;',
      '  const { target } = cloned;',
      '  new Worker(target);',
      '  const copy = structuredClone(event.data);',
      '  new SharedWorker(copy.shared);',
      '  const jsonCopy = JSON.parse(JSON.stringify(event.data));',
      '  new Worker(jsonCopy.worker);',
      '};'
    ].join(' '),
    'scripts/plugins/cloned-worker.js': 'self.clonedWorker = true;',
    'scripts/plugins/cloned-shared.js': 'self.clonedShared = true;',
    'scripts/plugins/json-worker.js': 'self.jsonWorker = true;'
  });
  const loaders = result.dynamicSites.filter(item =>
    item.file === 'scripts/clone-provenance-router.js' && item.kind === 'worker-constructor'
  );
  const sharedLoaders = result.dynamicSites.filter(item =>
    item.file === 'scripts/clone-provenance-router.js' && item.kind === 'shared-worker-constructor'
  );
  assert.equal(loaders.length, 2, JSON.stringify(result.dynamicSites));
  assert.equal(sharedLoaders.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(loaders.every(item =>
    item.certainty === 'unresolved-worker-target' && item.resolved === null
  ), JSON.stringify(loaders));
  assert.ok(sharedLoaders.every(item =>
    item.certainty === 'unresolved-shared-worker-target' && item.resolved === null
  ), JSON.stringify(sharedLoaders));
  for (const fixture of [
    'scripts/plugins/cloned-worker.js',
    'scripts/plugins/cloned-shared.js',
    'scripts/plugins/json-worker.js'
  ]) {
    assert.equal(result.edges.some(item => item.to === fixture), false, JSON.stringify(result.edges));
  }
});

test('does not retain fixture cleanup-key provenance through object aliases and opaque mutation helpers', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const cases = [{ cleanupKey: '__aliasedStaleCleanup' }];",
      'function mutateFixture(value, replacement) { value.cleanupKey = replacement; }',
      'async function exercise(extensionWorker, dynamicCleanupKey) {',
      '  for (const fixture of cases) {',
      '    const alias = fixture;',
      '    mutateFixture(alias, dynamicCleanupKey);',
      '    await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '      await chrome.scripting.executeScript({',
      '        func: key => globalThis[key](),',
      '        args: [cleanupKey]',
      '      });',
      '    }, { cleanupKey: alias.cleanupKey });',
      '  }',
      '}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    site.expression === '__aliasedStaleCleanup'
  ), false, JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'globalThis[key]'
  ), JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not treat an earlier duplicate fixture property as the final cleanup key', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'async function exercise(extensionWorker, runtimeFixture) {',
      '  await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '    await chrome.scripting.executeScript({ func: key => globalThis[key](), args: [cleanupKey] });',
      "  }, { cleanupKey: '__staleDuplicateCleanup', cleanupKey: dynamicCleanupKey });",
      '}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    site.expression === '__staleDuplicateCleanup'
  ), false, JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'globalThis[key]'
  ), JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not treat a fixture property before an opaque object spread as authoritative', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'async function exercise(extensionWorker, runtimeFixture) {',
      '  await extensionWorker.evaluate(async ({ cleanupKey }) => {',
      '    await chrome.scripting.executeScript({ func: key => globalThis[key](), args: [cleanupKey] });',
      "  }, { cleanupKey: '__staleSpreadCleanup', ...runtimeFixture });",
      '}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'constant-computed-property' &&
    site.expression === '__staleSpreadCleanup'
  ), false, JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'unresolved-computed-property' &&
    site.expression === 'globalThis[key]'
  ), JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps Worker and AudioWorklet generated-source aliases and reassigned URLs opaque', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "new Worker(\"data:text/javascript,importScripts('./plugins/generated-worker-data.js')\");",
      "new Worker(URL.createObjectURL(new Blob([\"importScripts('./plugins/generated-worker-blob.js')\"], { type: 'text/javascript' })));",
      'const createObjectURL = URL.createObjectURL;',
      "const workerBlob = new Blob([\"importScripts('./plugins/generated-worker-alias.js')\"], { type: 'text/javascript' });",
      'new Worker(createObjectURL(workerBlob));',
      "let mutableWorkerUrl = URL.createObjectURL(new Blob([\"importScripts('./plugins/generated-worker-mutated.js')\"], { type: 'text/javascript' }));",
      'mutableWorkerUrl = rewriteGeneratedUrl(mutableWorkerUrl);',
      'new Worker(mutableWorkerUrl);',
      "audioContext.audioWorklet.addModule(\"data:text/javascript,import './plugins/generated-worklet-data.js';\");",
      "audioContext.audioWorklet.addModule(URL.createObjectURL(new Blob([\"import './plugins/generated-worklet-blob.js';\"], { type: 'text/javascript' })));",
      "const workletBlob = new Blob([\"import './plugins/generated-worklet-alias.js';\"], { type: 'text/javascript' });",
      'audioContext.audioWorklet.addModule(createObjectURL(workletBlob));',
      "let mutableWorkletUrl = URL.createObjectURL(new Blob([\"import './plugins/generated-worklet-mutated.js';\"], { type: 'text/javascript' }));",
      'mutableWorkletUrl = rewriteGeneratedUrl(mutableWorkletUrl);',
      'audioContext.audioWorklet.addModule(mutableWorkletUrl);'
    ].join(' ')
  });
  const workers = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.kind === 'worker-constructor'
  );
  const worklets = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.kind === 'worklet-module'
  );
  assert.equal(workers.length, 4, JSON.stringify(result.dynamicSites));
  assert.equal(worklets.length, 4, JSON.stringify(result.dynamicSites));
  assert.ok(workers.every(item =>
    item.certainty === 'unresolved-worker-target' && item.resolved === null
  ), JSON.stringify(workers));
  assert.ok(worklets.every(item =>
    item.certainty === 'unresolved-worklet-module' && item.resolved === null
  ), JSON.stringify(worklets));
  for (const fixture of [
    'scripts/plugins/generated-worker-data.js',
    'scripts/plugins/generated-worker-blob.js',
    'scripts/plugins/generated-worker-alias.js',
    'scripts/plugins/generated-worker-mutated.js',
    'scripts/plugins/generated-worklet-data.js',
    'scripts/plugins/generated-worklet-blob.js',
    'scripts/plugins/generated-worklet-alias.js',
    'scripts/plugins/generated-worklet-mutated.js'
  ]) {
    assert.equal(result.edges.some(item => item.to === fixture), false, JSON.stringify(result.edges));
  }
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps ServiceWorker data, Blob, aliased, and reassigned sources distinct and unresolved', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "navigator.serviceWorker.register('data:text/javascript,self.addEventListener(\\'fetch\\', () => {})');",
      "navigator.serviceWorker.register(URL.createObjectURL(new Blob([\"self.addEventListener('fetch', () => {})\"], { type: 'text/javascript' })));",
      'const createObjectURL = URL.createObjectURL;',
      "const serviceWorkerBlob = new Blob([\"self.addEventListener('fetch', () => {})\"], { type: 'text/javascript' });",
      'navigator.serviceWorker.register(createObjectURL(serviceWorkerBlob));',
      "let mutableServiceWorkerUrl = URL.createObjectURL(new Blob([\"self.addEventListener('fetch', () => {})\"], { type: 'text/javascript' }));",
      'mutableServiceWorkerUrl = rewriteGeneratedUrl(mutableServiceWorkerUrl);',
      'navigator.serviceWorker.register(mutableServiceWorkerUrl);'
    ].join(' ')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.kind === 'service-worker-register'
  );
  assert.equal(registrations.length, 4, JSON.stringify(result.dynamicSites));
  assert.ok(registrations.every(item =>
    item.certainty === 'unresolved-service-worker-target' && item.resolved === null
  ), JSON.stringify(registrations));
  const generated = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.kind === 'generated-service-worker-source'
  );
  assert.equal(generated.length, 3, JSON.stringify(result.dynamicSites));
  assert.ok(generated.every(item => item.certainty === 'unresolved-generated-source'));
  assert.equal(result.edges.some(item =>
    item.kind === 'service-worker-register' && item.from === 'scripts/main.js'
  ), false, JSON.stringify(result.edges));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('resolves explicit callback ownership through a transparent Promise-backed object wrapper only when the wrapper passes a direct callback', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const gate = Promise.resolve();',
      'const trackedLock = {',
      '  then(callback) { return gate.then(callback); },',
      '  catch(callback) { return gate.catch(callback); }',
      '};',
      'function onReady() {}',
      'function onFailure() {}',
      'trackedLock.then(onReady);',
      'trackedLock.catch(onFailure);'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' &&
    ['gate.then', 'gate.catch'].includes(item.expression)
  );
  assert.equal(registrations.length, 2, JSON.stringify(result.dynamicSites));
  assert.ok(registrations.every(item =>
    item.certainty === 'resolved-interprocedural-callback-argument' &&
    item.callbackTargets.length === 1
  ), JSON.stringify(registrations));
  assert.match(registrations.find(item => item.expression === 'gate.then').callbackTargets[0], /::onReady@/);
  assert.match(registrations.find(item => item.expression === 'gate.catch').callbackTargets[0], /::onFailure@/);
  const opaqueWrapperCalls = result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner' &&
    ['trackedLock.then', 'trackedLock.catch'].includes(item.expression)
  );
  assert.equal(opaqueWrapperCalls.length, 2, JSON.stringify(result.uncertainty));
  assert.ok(opaqueWrapperCalls.every(item =>
    item.certainty === 'unresolved-opaque-thenable-callback-owner'
  ), JSON.stringify(opaqueWrapperCalls));
  assert.equal(result.uncertainty.some(item =>
    ['gate.then', 'gate.catch'].includes(item.expression)
  ), false, JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps rest-forwarded trackedLock callbacks unresolved for explicit calls and await assimilation', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const gate = Promise.resolve();',
      'const trackedLock = {',
      '  then: (...args) => gate.then(...args),',
      '  catch: (...args) => gate.catch(...args)',
      '};',
      'function onReady() {}',
      'trackedLock.then(onReady);',
      'trackedLock.catch(onReady);',
      'async function consumeLock() { await trackedLock; }',
      'consumeLock();'
    ].join('\n')
  });
  const forwarded = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' &&
    ['gate.then', 'gate.catch'].includes(item.expression)
  );
  assert.equal(forwarded.length, 2, JSON.stringify(result.dynamicSites));
  assert.ok(forwarded.every(item =>
    item.certainty === 'unresolved-spread-callback-owner' &&
    item.callbackTargets.length === 0
  ), JSON.stringify(forwarded));
  assert.equal(result.uncertainty.filter(item =>
    item.kind === 'unresolved-external-callback-owner' &&
    ['gate.then', 'gate.catch'].includes(item.expression)
  ).length, 2, JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('records known callback targets while preserving opaque thenable receiver uncertainty', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const opaqueThenable = { then(callback) { callback(); } };',
      'opaqueThenable.then(onKnownCallback);',
      'function onKnownCallback() {}'
    ].join('\n')
  });
  const census = result.uncertaintySummary.unresolvedExternalCallbackSites;
  const group = census.groups.find(item =>
    item.file === 'scripts/main.js' && item.line === 2 && item.expression === 'opaqueThenable.then');
  assert.ok(group, JSON.stringify(census));
  assert.equal(group.ownership, 'unresolved-opaque-thenable-callback-owner');
  assert.equal(group.callback, 'onKnownCallback');
  assert.equal(group.callbackTargets.length, 1);
  assert.ok(group.callbackTargets[0].includes('scripts/main.js::'), group.callbackTargets[0]);
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/main.js' && item.line === 2 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(result.uncertainty));
  assert.equal(result.dynamicSites.some(item =>
    item.file === 'scripts/main.js' && item.callback === 'onKnownCallback' &&
    item.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('reports the complete unresolved callback-owner census grouped by source location and ownership', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function register(runtimeHandler) {',
      '  chrome.runtime.onMessage.addListener(runtimeHandler);',
      '}',
      'register(callbackFromOutside);'
    ].join('\n')
  });
  const census = result.uncertaintySummary.unresolvedExternalCallbackSites;
  assert.equal(census.total, 1, JSON.stringify(census));
  assert.equal(census.uniqueSourceLocations, 1, JSON.stringify(census));
  assert.equal(census.uniqueSourceExpressions, 1, JSON.stringify(census));
  assert.equal(census.additionalObservationsBeyondUniqueExpressions, 0, JSON.stringify(census));
  assert.equal(census.duplicateObservationsAtSameLocation, 0, JSON.stringify(census));
  assert.equal(census.groups.length, 1, JSON.stringify(census));
  assert.equal(census.groups[0].file, 'scripts/main.js');
  assert.equal(census.groups[0].line, 2);
  assert.equal(census.groups[0].registrationApi, 'chrome.runtime.onMessage.addListener');
  assert.equal(census.groups[0].ownership, 'unresolved-callback-owner');
  assert.equal(census.groups[0].callbackTargets.length, 0);
  assert.equal(census.byFile['scripts/main.js'].uniqueSourceLocations, 1);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps SharedWorker, importScripts, dynamic import, DOM script insertion, and Worklet boundaries distinct', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "new SharedWorker('./plugins/shared-worker.js');",
      "importScripts('./plugins/imported-worker.js');",
      "import('./plugins/lazy-module.js');",
      "const script = document.createElement('script');",
      "script.src = './plugins/dom-injected.js';",
      'document.head.appendChild(script);',
      "script.textContent = 'globalThis.generatedBoundary = true;';",
      "audioContext.audioWorklet.addModule('./plugins/audio-worklet.js');"
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(site => site.file === 'scripts/main.js');
  for (const kind of [
    'shared-worker-constructor', 'importScripts', 'dynamic-import',
    'dom-script-src-injection', 'dom-script-append',
    'dom-script-inline-source', 'worklet-module'
  ]) {
    assert.ok(sites.some(site => site.kind === kind), kind + ': ' + JSON.stringify(sites));
  }
  assert.ok(sites.some(site => site.kind === 'shared-worker-constructor' &&
    site.certainty === 'unresolved-shared-worker-target'), JSON.stringify(sites));
  assert.ok(sites.some(site => site.kind === 'worklet-module' &&
    site.certainty === 'unresolved-worklet-module'), JSON.stringify(sites));
  assert.equal(result.edges.some(edge =>
    ['scripts/plugins/shared-worker.js', 'scripts/plugins/imported-worker.js',
      'scripts/plugins/lazy-module.js', 'scripts/plugins/dom-injected.js',
      'scripts/plugins/audio-worklet.js'].includes(edge.to)
  ), false, JSON.stringify(result.edges));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('recognizes navigator.clipboard.writeText as a native Promise only for the stable browser API', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onDone() {}',
      'function onFailure() {}',
      "navigator.clipboard.writeText('copied').then(onDone).catch(onFailure);"
    ].join('\n'),
    'scripts/mutated-clipboard.js': [
      'navigator.clipboard.writeText = function() { return {then() {}}; };',
      "navigator.clipboard.writeText('copied').then(() => {});"
    ].join('\n'),
    'scripts/shadowed-clipboard.js': [
      "function copy(navigator) { navigator.clipboard.writeText('copied').then(() => {}); }"
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.file === 'scripts/main.js');
  assert.deepEqual(registrations.map(item => item.callback).sort(), ['onDone', 'onFailure']);
  assert.ok(registrations.every(item => item.certainty.startsWith('resolved-') &&
    item.callbackTargets.length === 1), JSON.stringify(registrations));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/mutated-clipboard.js' &&
    item.line === 2 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/shadowed-clipboard.js' &&
    item.line === 1 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('classifies immutable Blob URL aliases across nested loader and generated-source boundaries', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const createObjectURL = URL.createObjectURL;',
      "const workerBlob = new Blob(['self.onmessage = () => {};'], {type:'text/javascript'});",
      'const workerUrl = createObjectURL(workerBlob);',
      'new Worker(workerUrl);',
      "const sharedUrl = URL.createObjectURL(new Blob(['onconnect = () => {};'], {type:'text/javascript'}));",
      'new SharedWorker(sharedUrl);',
      "const serviceWorkerUrl = createObjectURL(new Blob(['self.addEventListener(\"fetch\", () => {});'], {type:'text/javascript'}));",
      'navigator.serviceWorker.register(serviceWorkerUrl);',
      "const workletUrl = createObjectURL(new Blob(['registerProcessor(\"fixture\", class {});'], {type:'text/javascript'}));",
      'audioContext.audioWorklet.addModule(workletUrl);',
      "const scriptUrl = createObjectURL(new Blob(['globalThis.injected = true;'], {type:'text/javascript'}));",
      "const script = document.createElement('script');",
      'script.src = scriptUrl;',
      'document.head.appendChild(script);',
      "const moduleUrl = createObjectURL(new Blob(['export default true;'], {type:'text/javascript'}));",
      'import(moduleUrl);',
      "const importedUrl = createObjectURL(new Blob(['globalThis.imported = true;'], {type:'text/javascript'}));",
      'importScripts(importedUrl);',
      "let mutableUrl = URL.createObjectURL(new Blob(['self.mutable = true;'], {type:'text/javascript'}));",
      'mutableUrl = rewriteUrl(mutableUrl);',
      'new Worker(mutableUrl);'
    ].join('\n'),
    'scripts/shadowed-url.js': [
      'function install(URL) {',
      "  const localUrl = URL.createObjectURL(new Blob(['self.shadowed = true;'], {type:'text/javascript'}));",
      '  new Worker(localUrl);',
      '}'
    ].join('\n'),
    'scripts/mutated-url.js': [
      "URL.createObjectURL = function() { return 'blob:mutated'; };",
      "const localUrl = URL.createObjectURL(new Blob(['self.mutated = true;'], {type:'text/javascript'}));",
      'new Worker(localUrl);'
    ].join('\n')
  });
  const generatedKinds = [
    'generated-worker-source', 'generated-shared-worker-source',
    'generated-service-worker-source', 'generated-worklet-source',
    'generated-script-source', 'generated-module-source',
    'generated-importScripts-source'
  ];
  for (const kind of generatedKinds) {
    assert.ok(result.dynamicSites.some(site => site.kind === kind && site.file === 'scripts/main.js'),
      kind + ': ' + JSON.stringify(result.dynamicSites));
  }
  assert.equal(result.dynamicSites.filter(site => site.kind === 'generated-worker-source').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.equal(result.dynamicSites.filter(site => site.kind === 'generated-shared-worker-source').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.equal(result.dynamicSites.filter(site => site.kind === 'generated-service-worker-source').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.equal(result.dynamicSites.filter(site => site.kind === 'generated-worklet-source').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.equal(result.dynamicSites.filter(site => site.kind === 'generated-script-source').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.equal(result.dynamicSites.filter(site => site.kind === 'generated-module-source').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.equal(result.dynamicSites.filter(site => site.kind === 'generated-importScripts-source').length, 1,
    JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
    site.kind === 'worker-constructor' && site.certainty === 'unresolved-worker-target'),
    JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
    site.kind === 'shared-worker-constructor' && site.certainty === 'unresolved-shared-worker-target'),
    JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
    site.kind === 'worker-constructor' && site.expression === null &&
    site.certainty === 'unresolved-worker-target'), JSON.stringify(result.dynamicSites));
  assert.equal(result.dynamicSites.some(site => site.file === 'scripts/shadowed-url.js' &&
    site.kind === 'generated-worker-source'), false, JSON.stringify(result.dynamicSites));
  assert.equal(result.dynamicSites.some(site => site.file === 'scripts/mutated-url.js' &&
    site.kind === 'generated-worker-source'), false, JSON.stringify(result.dynamicSites));
  assert.equal(result.edges.some(edge => /worker|worklet|script|module/i.test(edge.kind) &&
    edge.from === 'scripts/main.js'), false, JSON.stringify(result.edges));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps nested Worker code inside generated Blob source opaque until an execution edge is proven', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const sinkSource = 'self.onmessage = event => self.postMessage(event.data);';",
      "const relaySource = `self.onmessage = event => { if (event.data?.type === 'configure') { const sink = new Worker(event.data.sinkUrl); sink.onmessage = message => self.postMessage(message.data); } };`;",
      "const sinkUrl = URL.createObjectURL(new Blob([sinkSource], {type:'text/javascript'}));",
      "const relayUrl = URL.createObjectURL(new Blob([relaySource], {type:'text/javascript'}));",
      'const relay = new Worker(relayUrl);',
      "relay.postMessage({type:'configure', sinkUrl});"
    ].join('\n')
  });
  const workers = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' && site.kind === 'worker-constructor');
  const generated = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' && site.kind === 'generated-worker-source');
  const payloads = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' && site.kind === 'generated-worker-message-payload');
  assert.equal(workers.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(generated.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(payloads.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(payloads[0].expression, 'sinkUrl');
  assert.equal(payloads[0].certainty, 'unresolved-generated-source-payload');
  assert.equal(workers[0].certainty, 'unresolved-worker-target');
  assert.equal(generated[0].certainty, 'unresolved-generated-source');
  assert.equal(result.edges.some(edge => edge.from === 'scripts/main.js' &&
    /worker|script|module/i.test(edge.kind)), false, JSON.stringify(result.edges));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('preserves uncertainty for Promise-queue fallback Maps reached through alias chains and escaped aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const seedLocks = new Map();',
      'const firstLocks = seedLocks;',
      'const queueLocks = firstLocks;',
      'function readAliased(key) { const previous = queueLocks.get(key) || Promise.resolve(); previous.catch(onAliasSettled); }',
      'function escapeQueueLocks() { return queueLocks; }',
      'function onAliasSettled() {}',
      'function mutateQueueLocks() { queueLocks.clear(); }'
    ].join('\n')
  });
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.equal(result.dynamicSites.some(item => item.callback === 'onAliasSettled' &&
    item.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps message-derived nested loader targets unresolved across distinct execution APIs', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function loadFromMessage(event) {',
      '  new Worker(event.data.workerUrl);',
      '  new SharedWorker(event.data.sharedWorkerUrl);',
      '  navigator.serviceWorker.register(event.data.serviceWorkerUrl);',
      '  audioContext.audioWorklet.addModule(event.data.workletUrl);',
      '  importScripts(event.data.importScriptsUrl);',
      '  import(event.data.moduleUrl);',
      "  const script = document.createElement('script');",
      '  script.src = event.data.scriptUrl;',
      '  document.head.appendChild(script);',
      '}'
    ].join('\n')
  });
  const expected = [
    ['worker-constructor', 'unresolved-worker-target'],
    ['shared-worker-constructor', 'unresolved-shared-worker-target'],
    ['service-worker-register', 'unresolved-service-worker-target'],
    ['worklet-module', 'unresolved-worklet-module'],
    ['importScripts', 'unresolved-importScripts'],
    ['dynamic-import', 'unresolved-dynamic-import'],
    ['dom-script-src-injection', 'unresolved-dom-script-injection']
  ];
  for (const [kind, certainty] of expected) {
    assert.ok(result.dynamicSites.some(site =>
      site.file === 'scripts/main.js' && site.kind === kind && site.certainty === certainty),
    kind + ': ' + JSON.stringify(result.dynamicSites));
  }
  assert.equal(result.edges.some(edge => edge.from === 'scripts/main.js' &&
    /worker|worklet|script|module|import/i.test(edge.kind)), false, JSON.stringify(result.edges));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps a message-port relay Worker and its nested message-supplied Worker target opaque', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "const sinkSource = 'self.onmessage = event => { /* sink */ };';",
      "const relaySource = 'self.onmessage = event => { if (event.data.type === \"configure\") new Worker(event.data.sinkUrl); };';",
      "const sinkUrl = URL.createObjectURL(new Blob([sinkSource], {type:'text/javascript'}));",
      "const relayUrl = URL.createObjectURL(new Blob([relaySource], {type:'text/javascript'}));",
      'const relay = new Worker(relayUrl);',
      "relay.postMessage({type:'configure', sinkUrl});"
    ].join('\n')
  });
  assert.ok(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'worker-constructor' &&
    site.certainty === 'unresolved-worker-target'), JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'generated-worker-source' &&
    site.certainty === 'unresolved-generated-source'), JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'generated-worker-message-payload' &&
    site.expression === 'sinkUrl' && site.certainty === 'unresolved-generated-source-payload'),
  JSON.stringify(result.dynamicSites));
  assert.equal(result.edges.some(edge => edge.from === 'scripts/main.js' &&
    /worker|generated/i.test(edge.kind)), false, JSON.stringify(result.edges));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('retains external callback uncertainty through nested exported wrapper forwarding', () => {
  const result = run({
    'package.json': JSON.stringify({
      main: 'scripts/main.js',
      scripts: { audit: 'node scripts/main.js' }
    }),
    'scripts/main.js': [
      'function attach(callback) { self.addEventListener("message", callback); }',
      'function forward(handler) { const localAlias = handler; attach(localAlias); }',
      'export function install(handler) { forward(handler); }',
      'function knownHandler(event) {}',
      'install(knownHandler);'
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'scripts/main.js' && item.kind === 'external-callback-registration');
  assert.ok(site, JSON.stringify(result.dynamicSites));
  assert.ok(site.certainty.includes('partially-resolved'), JSON.stringify(site));
  assert.ok(site.callbackTargets.some(target => target.includes('knownHandler')),
    JSON.stringify(site.callbackTargets));
  assert.ok(result.uncertainty.some(item =>
    item.file === 'scripts/main.js' &&
    item.kind === 'unresolved-external-callback-owner' &&
    item.line === site.line), JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('reconciles callback-owner observations by exact callsite, not just line and API', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      "self.addEventListener('message', event.data.first); self.addEventListener('message', event.data.second);"
    ].join('\n')
  });
  const summary = result.uncertaintySummary.unresolvedExternalCallbackSites;
  const locations = summary.groups.filter(group => group.file === 'scripts/main.js');
  assert.equal(locations.length, 2, JSON.stringify(summary.groups));
  assert.equal(summary.uniqueSourceLocations, 2, JSON.stringify(summary));
  assert.equal(summary.duplicateObservationsAtSameLocation, 0, JSON.stringify(summary));
  assert.equal(new Set(locations.map(group => group.sourceOffset)).size, 2,
    JSON.stringify(locations));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('resolves proven multi-hop immutable Worker, ServiceWorker, and Worklet aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const NativeWorker = Worker;',
      'const FirstWorkerAlias = NativeWorker;',
      'const WorkerAlias = FirstWorkerAlias;',
      "new WorkerAlias('./worker.js');",
      'const nativeServiceWorker = navigator.serviceWorker;',
      'const firstServiceWorkerAlias = nativeServiceWorker;',
      'const serviceWorkerAlias = firstServiceWorkerAlias;',
      "serviceWorkerAlias.register('./service-worker.js');",
      'const nativeAudioWorklet = audioContext.audioWorklet;',
      'const firstAudioWorkletAlias = nativeAudioWorklet;',
      'const audioWorkletAlias = firstAudioWorkletAlias;',
      "audioWorkletAlias.addModule('./processor.js');"
    ].join('\n'),
    'scripts/worker.js': 'self.ready = true;',
    'scripts/service-worker.js': 'self.addEventListener("fetch", () => {});',
    'scripts/processor.js': 'registerProcessor("test", class {});'
  });
  assert.ok(edge(result, 'worker-constructor', 'scripts/main.js', 'scripts/worker.js'),
    JSON.stringify(result.dynamicSites));
  assert.ok(edge(result, 'service-worker-register', 'scripts/main.js', 'scripts/service-worker.js'),
    JSON.stringify(result.dynamicSites));
  assert.ok(edge(result, 'worklet-module', 'scripts/main.js', 'scripts/processor.js'),
    JSON.stringify(result.dynamicSites));
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' &&
    ['worker-constructor', 'service-worker-register', 'worklet-module'].includes(site.kind) &&
    site.certainty.startsWith('unresolved-')), false, JSON.stringify(result.dynamicSites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('resolves nested immutable importScripts aliases but retains mutable loader uncertainty', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const nativeImportScripts = importScripts;',
      'const firstImportScriptsAlias = nativeImportScripts;',
      'const nestedImportScriptsAlias = firstImportScriptsAlias;',
      "nestedImportScriptsAlias('./worker-extra.js');",
      'let mutableImportScriptsAlias = importScripts;',
      'mutableImportScriptsAlias = event.data.loader;',
      "mutableImportScriptsAlias('./untrusted-worker.js');"
    ].join('\n'),
    'scripts/worker-extra.js': 'self.ready = true;',
    'scripts/untrusted-worker.js': 'self.untrusted = true;'
  });
  assert.ok(edge(result, 'importScripts', 'scripts/main.js', 'scripts/worker-extra.js'),
    JSON.stringify(result.dynamicSites));
  assert.equal(edge(result, 'importScripts', 'scripts/main.js', 'scripts/untrusted-worker.js'), false,
    JSON.stringify(result.edges));
  assert.ok(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'importScripts' &&
    site.certainty === 'unresolved-mutable-aliased-importScripts'),
    JSON.stringify(result.dynamicSites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not preserve loader capability identity after mutable alias reassignment', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let mutableWorker = Worker;',
      'mutableWorker = event.data.workerConstructor;',
      "new mutableWorker('./worker.js');",
      'let mutableServiceWorker = navigator.serviceWorker;',
      'mutableServiceWorker = event.data.serviceWorkerContainer;',
      "mutableServiceWorker.register('./service-worker.js');",
      'let mutableWorklet = audioContext.audioWorklet;',
      'mutableWorklet = event.data.worklet;',
      "mutableWorklet.addModule('./processor.js');"
    ].join('\n'),
    'scripts/worker.js': 'self.ready = true;',
    'scripts/service-worker.js': 'self.addEventListener("fetch", () => {});',
    'scripts/processor.js': 'registerProcessor("test", class {});'
  });
  for (const [kind, certainty] of [
    ['worker-constructor', 'unresolved-worker-target'],
    ['service-worker-register', 'unresolved-service-worker-target'],
    ['worklet-module', 'unresolved-worklet-module']
  ]) {
    assert.ok(result.dynamicSites.some(site =>
      site.file === 'scripts/main.js' && site.kind === kind && site.certainty === certainty),
    kind + ': ' + JSON.stringify(result.dynamicSites));
  }
  assert.equal(result.edges.some(edge => edge.from === 'scripts/main.js' &&
    ['worker-constructor', 'service-worker-register', 'worklet-module'].includes(edge.kind)), false,
    JSON.stringify(result.edges));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces fallback Promise Map reads through bounded immutable const alias chains', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const locks = new Map();',
      'const firstLocksAlias = locks;',
      'const queueLocksAlias = firstLocksAlias;',
      'const queueKey = { id: "stable" };',
      'const queueKeyAlias = queueKey;',
      'function enqueue(key) {',
      '  const previous = queueLocksAlias.get(key) || Promise.resolve();',
      '  const operation = previous.catch(() => {}).then(onQueued);',
      '  queueLocksAlias.set(key, operation);',
      '  queueLocksAlias.set(key, operation.catch(() => {}));',
      '  queueLocksAlias.set(queueKeyAlias, Promise.resolve().then(onKeyValue));',
      '  queueLocksAlias.delete(queueKey);',
      '  const current = queueLocksAlias.get(key) || Promise.resolve();',
      '  current.catch(onSettled);',
      '  return operation;',
      '}',
      'function onQueued() {}',
      'function onSettled() {}',
      'function onKeyValue() {}',
      'function onKeyDeleted() {}',
      'enqueue("alias-key").catch(onSettled);',
      'const afterKeyDelete = queueLocksAlias.get(queueKey) || Promise.resolve();',
      'afterKeyDelete.catch(onKeyDeleted);'
    ].join('\n')
  });
  const settled = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.callback === 'onSettled');
  assert.equal(settled.length, 2, JSON.stringify(result.dynamicSites));
  assert.ok(settled.every(item => item.certainty.startsWith('resolved-')), JSON.stringify(settled));
  assert.ok(result.dynamicSites.some(item => item.callback === 'onKeyValue' &&
    item.certainty.startsWith('resolved-')), JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(item => item.callback === 'onKeyDeleted' &&
    item.certainty.startsWith('resolved-')), JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(item => item.callback === 'onQueued' &&
    item.certainty.startsWith('resolved-')), JSON.stringify(result.dynamicSites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps fallback Promise Map aliases uncertain after alias escape or unsupported mutation', () => {
  const cases = [
    [
      'const locks = new Map();',
      'const alias = locks;',
      'function escapeAlias() { return alias; }',
      'function readAlias(key) { const previous = alias.get(key) || Promise.resolve(); previous.catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const alias = locks;',
      'alias.clear();',
      'function readAlias(key) { const previous = alias.get(key) || Promise.resolve(); previous.catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const alias = locks;',
      'function writeOpaque(key) { alias.set(key, customThenable); }',
      'function readAlias(key) { const previous = alias.get(key) || Promise.resolve(); previous.catch(onSettled); }'
    ],
    [
      'const locks = new Map([["seed", customThenable]]);',
      'const alias = locks;',
      'function readAlias(key) { const previous = alias.get(key) || Promise.resolve(); previous.catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const alias = locks;',
      'function passAlias(unknown) { unknown(alias); }',
      'function readAlias(key) { const previous = alias.get(key) || Promise.resolve(); previous.catch(onSettled); }'
    ]
  ];
  for (const lines of cases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onSettled() {}'].join('\n')
    });
    assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
      item.certainty === 'unresolved-opaque-thenable-callback-owner'),
      JSON.stringify({ lines, dynamicSites: result.dynamicSites, uncertainty: result.uncertainty }));
    assert.equal(result.dynamicSites.some(item => item.callback === 'onSettled' &&
      item.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('keeps cross-script initializer Promise parameters opaque when a nested helper has multiple callers', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    suiteSettingsReadyPromise.then(onReady);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'function forwardReady(promise) { globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: promise }); }',
      'function initializeFromA() { forwardReady(chrome.storage.local.get({a:true}).then(value => value)); }',
      'function initializeFromB() { forwardReady(customThenable); }',
      'initializeFromA();',
      'initializeFromB();'
    ].join('\n')
  });
  assert.ok(result.uncertainty.some(item => item.file === 'extension/initializer.js' &&
    item.line === 3 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(result.uncertainty));
  assert.equal(result.dynamicSites.some(item => item.file === 'extension/initializer.js' &&
    item.callback === 'onReady' && item.certainty.startsWith('resolved-')), false,
    JSON.stringify(result.dynamicSites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});



test('keeps cross-script initializer Promise identity uncertain when its nested forwarding helper escapes', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    suiteSettingsReadyPromise.then(onReady);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const ready = Promise.resolve();',
      'function registerReady(value) {',
      '  function forward(input) {',
      '    globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: input });',
      '  }',
      '  forward(value);',
      '  return forward;',
      '}',
      'const escapedForward = registerReady(ready);',
      'escapedForward(customThenable);'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'extension/initializer.js' && site.callback === 'onReady' &&
    site.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(site =>
    site.file === 'extension/initializer.js' && site.line === 3 &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces cross-script initializer Promise identity through one exact published caller and helper parameter', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    suiteSettingsReadyPromise.then(onReady);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const ready = chrome.storage.local.get({a:true}).then(value => value);',
      'function forwardReady(suiteSettingsReadyPromise) { globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise }); }',
      'const forwardReadyAlias = forwardReady;',
      'forwardReadyAlias(ready);'
    ].join('\n')
  });
  const ready = result.dynamicSites.filter(item =>
    item.file === 'extension/initializer.js' && item.callback === 'onReady');
  assert.equal(ready.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(ready[0].certainty.startsWith('resolved-'), JSON.stringify(ready[0]));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});



test('traces cross-script initializer identity through immutable global-root and computed-property aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const root = globalThis;',
      'const moduleAlias = root.FeatureModule;',
      'const initializeAlias = moduleAlias["initialize"];',
      'const ready = Promise.resolve();',
      'initializeAlias({ suiteSettingsReadyPromise: ready });'
    ].join('\n')
  });
  const ready = result.dynamicSites.filter(item =>
    item.file === 'extension/initializer.js' && item.callback === 'onReady');
  assert.equal(ready.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(ready[0].certainty.startsWith('resolved-'), JSON.stringify(ready[0]));
  assert.equal(result.uncertainty.some(item =>
    item.file === 'extension/initializer.js' &&
    item.kind === 'unresolved-opaque-thenable-callback-owner'), false, JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('traces cross-script initializer identity through an IIFE global-root parameter alias chain', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      '((host) => {',
      '  const root = host;',
      '  const moduleAlias = root.FeatureModule;',
      '  const initializeAlias = moduleAlias["initialize"];',
      '  const ready = Promise.resolve();',
      '  initializeAlias({ suiteSettingsReadyPromise: ready });',
      '})(globalThis);'
    ].join('\n')
  });
  const ready = result.dynamicSites.filter(item =>
    item.file === 'extension/initializer.js' && item.callback === 'onReady');
  assert.equal(ready.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(ready[0].certainty.startsWith('resolved-'), JSON.stringify(ready[0]));
  assert.equal(result.uncertainty.some(item =>
    item.file === 'extension/initializer.js' &&
    item.kind === 'unresolved-opaque-thenable-callback-owner'), false, JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps cross-script initializer identity uncertain after publication replacement or competing publisher', () => {
  const baseInitializer = [
    '(function(global) {',
    '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
    '  global.FeatureModule = { initialize };',
    '})(globalThis);',
    'function onReady() {}'
  ].join('\n');
  const caller = [
    'const ready = chrome.storage.local.get({a:true}).then(value => value);',
    'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: ready });'
  ].join('\n');
  const replaced = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: ['initializer.js', 'content.js'] }] }),
    'extension/initializer.js': baseInitializer,
    'extension/content.js': [
      'globalThis.FeatureModule.initialize = replacementInitializer;',
      caller
    ].join('\n')
  });
  assert.equal(replaced.dynamicSites.some(site =>
    site.file === 'extension/initializer.js' && site.callback === 'onReady' &&
    site.certainty.startsWith('resolved-')), false, JSON.stringify(replaced.dynamicSites));
  assert.equal(replaced.parseErrors.length, 0, JSON.stringify(replaced.parseErrors));

  const competing = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'other.js', 'content.js'
    ] }] }),
    'extension/initializer.js': baseInitializer,
    'extension/other.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onOtherReady); }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onOtherReady() {}'
    ].join('\n'),
    'extension/content.js': caller
  });
  assert.equal(competing.dynamicSites.some(site =>
    site.file === 'extension/initializer.js' && site.callback === 'onReady' &&
    site.certainty.startsWith('resolved-')), false, JSON.stringify(competing.dynamicSites));
  assert.equal(competing.parseErrors.length, 0, JSON.stringify(competing.parseErrors));
});


test('does not attribute cross-script initializer parameters when publication is aliased or caller is duplicated', () => {
  const cases = [
    {
      initializer: [
        '(function(global) {',
        '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
        '  const published = { initialize };',
        '  global.FeatureModule = published;',
        '})(globalThis);',
        'function onReady() {}'
      ],
      caller: [
        'const ready = chrome.storage.local.get({a:true}).then(value => value);',
        'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: ready });'
      ]
    },
    {
      initializer: [
        '(function(global) {',
        '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
        '  global.FeatureModule = { initialize };',
        '})(globalThis);',
        'function onReady() {}'
      ],
      caller: [
        'const ready = chrome.storage.local.get({a:true}).then(value => value);',
        'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: ready });',
        'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: ready });'
      ]
    }
  ];
  for (const item of cases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: ['initializer.js', 'content.js'] }] }),
      'extension/initializer.js': item.initializer.join('\n'),
      'extension/content.js': item.caller.join('\n')
    });
    assert.equal(result.dynamicSites.some(site =>
      site.file === 'extension/initializer.js' && site.callback === 'onReady' &&
      site.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('preserves Promise Map key and value identity across alias replacement and deletion', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const locks = new Map();',
      'const locksAlias = locks;',
      'const queueKey = { id: "queue" };',
      'const queueKeyAlias = queueKey;',
      'const initialPromise = Promise.resolve();',
      'const initialPromiseAlias = initialPromise;',
      'locksAlias.set(queueKeyAlias, initialPromiseAlias);',
      'const first = locks.get(queueKey) || Promise.resolve();',
      'first.catch(onInitial);',
      'locks.set(queueKey, Promise.resolve().then(onReplacement));',
      'const replaced = locksAlias.get(queueKeyAlias) || Promise.resolve();',
      'replaced.catch(onReplacementRead);',
      'locksAlias.delete(queueKeyAlias);',
      'const missing = locks.get(queueKey) || Promise.resolve();',
      'missing.catch(onDeletedFallback);',
      'function onInitial() {}',
      'function onReplacement() {}',
      'function onReplacementRead() {}',
      'function onDeletedFallback() {}'
    ].join('\n')
  });
  for (const callback of ['onReplacement', 'onReplacementRead']) {
    assert.ok(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
      site.callback === callback && site.certainty.startsWith('resolved-')),
    callback + ': ' + JSON.stringify(result.dynamicSites));
  }
  // An unguarded get() may return undefined; the || fallback does not prove
  // that the selected value came from the Map, even when stored values are Promises.
  for (const callback of ['onInitial', 'onDeletedFallback']) {
    assert.ok(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
      site.certainty === 'unresolved-opaque-thenable-callback-owner'),
    callback + ': ' + JSON.stringify(result.uncertainty));
  }
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps Promise Map inference uncertain when native Map methods are invoked through escaped intrinsic aliases', () => {
  const cases = [
    [
      'const locks = new Map();',
      'const nativeSet = Map.prototype.set;',
      'nativeSet.call(locks, "key", Promise.resolve());',
      'function read(key) { const previous = locks.get(key) || Promise.resolve(); previous.catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const get = locks.get;',
      'function read(key) { const previous = get.call(locks, key) || Promise.resolve(); previous.catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'Object.defineProperty(locks, "get", { value: customGet });',
      'function read(key) { const previous = locks.get(key) || Promise.resolve(); previous.catch(onSettled); }'
    ]
  ];
  for (const lines of cases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onSettled() {}'].join('\n')
    });
    assert.ok(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
      site.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({ lines, dynamicSites: result.dynamicSites, uncertainty: result.uncertainty }));
    assert.equal(result.dynamicSites.some(site => site.callback === 'onSettled' &&
      site.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('does not infer initializer publication from deferred or conditional assignments', () => {
  const initializerCases = [
    [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      '  function publishLater() { global.FeatureModule = { initialize }; }',
      '})(globalThis);',
      'function onReady() {}'
    ],
    [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      '  if (featureEnabled) { global.FeatureModule = { initialize }; }',
      '})(globalThis);',
      'function onReady() {}'
    ]
  ];
  for (const initializer of initializerCases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
        'initializer.js', 'content.js'
      ] }] }),
      'extension/initializer.js': initializer.join('\n'),
      'extension/content.js': [
        'const ready = Promise.resolve();',
        'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: ready });'
      ].join('\n')
    });
    assert.equal(result.dynamicSites.some(site =>
      site.file === 'extension/initializer.js' && site.callback === 'onReady' &&
      site.certainty.startsWith('resolved-')), false,
    JSON.stringify({ initializer, dynamicSites: result.dynamicSites }));
    assert.ok(result.uncertainty.some(site =>
      site.file === 'extension/initializer.js' &&
      site.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({ initializer, uncertainty: result.uncertainty }));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('traces cross-script initializer Promise identity through one nested helper and immutable forwarding aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    suiteSettingsReadyPromise.then(onReady);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const ready = Promise.resolve();',
      'function forward(input) {',
      '  const forwarded = input;',
      '  globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: forwarded });',
      '}',
      'const forwardAlias = forward;',
      'forwardAlias(ready);'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(site =>
    site.file === 'extension/initializer.js' && site.callback === 'onReady');
  assert.equal(sites.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(sites[0].certainty.startsWith('resolved-'), JSON.stringify(sites[0]));
  assert.equal(result.uncertainty.some(site => site.file === 'extension/initializer.js' &&
    site.line === 3 && site.certainty === 'unresolved-opaque-thenable-callback-owner'),
  false, JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('resolves fallback Promise Map reads only under an exact synchronous has guard', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const locks = new Map();',
      'const key = { id: "same" };',
      'locks.set(key, Promise.resolve());',
      'if (locks.has(key)) {',
      '  locks.get(key).catch(onPresent);',
      '}',
      'function onPresent() {}'
    ].join('\n')
  });
  const resolved = result.dynamicSites.filter(site => site.file === 'scripts/main.js' &&
    site.callback === 'onPresent');
  assert.equal(resolved.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(resolved[0].certainty.startsWith('resolved-'), JSON.stringify(resolved[0]));
  assert.equal(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not infer guarded Promise Map reads from a different key, Map, or negated has test', () => {
  const cases = [
    [
      'const locks = new Map();',
      'const key = { id: "same" };',
      'const otherKey = { id: "other" };',
      'locks.set(key, Promise.resolve());',
      'if (locks.has(otherKey)) { locks.get(key).catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const otherLocks = new Map();',
      'const key = { id: "same" };',
      'locks.set(key, Promise.resolve());',
      'if (otherLocks.has(key)) { locks.get(key).catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const key = { id: "same" };',
      'locks.set(key, Promise.resolve());',
      'if (!locks.has(key)) { locks.get(key).catch(onSettled); }'
    ]
  ];
  for (const lines of cases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onSettled() {}'].join('\n')
    });
    assert.ok(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
      site.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({ lines, dynamicSites: result.dynamicSites, uncertainty: result.uncertainty }));
    assert.equal(result.dynamicSites.some(site => site.callback === 'onSettled' &&
      site.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('matches Map key identity through immutable aliases but not mutable aliases', () => {
  const positiveCases = [
    [
      'const locks = new Map();',
      'const key = { id: "same" };',
      'const keyAlias = key;',
      'locks.set(keyAlias, Promise.resolve());',
      'if (locks.has(keyAlias)) { locks.get(key).catch(onPresent); }'
    ],
    [
      'const locks = new Map();',
      'const key = 7;',
      'const keyAlias = key;',
      'locks.set(keyAlias, Promise.resolve());',
      'if (locks.has(keyAlias)) { locks.get(key).catch(onPresent); }'
    ]
  ];
  for (const lines of positiveCases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onPresent() {}'].join('\n')
    });
    assert.ok(result.dynamicSites.some(site => site.callback === 'onPresent' &&
      site.certainty.startsWith('resolved-')), JSON.stringify(result.dynamicSites));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
  const mutableAlias = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const locks = new Map();',
      'const key = { id: "same" };',
      'let keyAlias = key;',
      'locks.set(keyAlias, Promise.resolve());',
      'if (locks.has(keyAlias)) { locks.get(key).catch(onPresent); }',
      'function onPresent() {}'
    ].join('\n')
  });
  assert.ok(mutableAlias.uncertainty.some(site => site.file === 'scripts/main.js' &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(mutableAlias.uncertainty));
  assert.equal(mutableAlias.dynamicSites.some(site => site.callback === 'onPresent' &&
    site.certainty.startsWith('resolved-')), false, JSON.stringify(mutableAlias.dynamicSites));
  assert.equal(mutableAlias.parseErrors.length, 0, JSON.stringify(mutableAlias.parseErrors));
});


test('matches negative numeric Map keys and SameValueZero signed-zero identity', () => {
  const positiveCases = [
    [
      'const locks = new Map();',
      'locks.set(-7, Promise.resolve());',
      'if (locks.has(-7)) { locks.get(-7).catch(onPresent); }'
    ],
    [
      'const locks = new Map();',
      'locks.set(0, Promise.resolve());',
      'if (locks.has(-0)) { locks.get(0).catch(onPresent); }'
    ],
    [
      'const locks = new Map();',
      'locks.set(-0, Promise.resolve());',
      'if (locks.has(0)) { locks.get(-0).catch(onPresent); }'
    ],
    [
      'const locks = new Map();',
      'locks.set(+7, Promise.resolve());',
      'if (locks.has(7)) { locks.get(+7).catch(onPresent); }'
    ]
  ];
  for (const lines of positiveCases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onPresent() {}'].join('\n')
    });
    assert.ok(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
      site.callback === 'onPresent' && site.certainty.startsWith('resolved-')),
    JSON.stringify({ lines, dynamicSites: result.dynamicSites, uncertainty: result.uncertainty }));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
  const unsupportedArithmetic = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const locks = new Map();',
      'locks.set(-7, Promise.resolve());',
      'const key = 7;',
      'if (locks.has(-key)) { locks.get(-7).catch(onPresent); }',
      'function onPresent() {}'
    ].join('\n')
  });
  assert.equal(unsupportedArithmetic.dynamicSites.some(site =>
    site.callback === 'onPresent' && site.certainty.startsWith('resolved-')), false,
  JSON.stringify(unsupportedArithmetic.dynamicSites));
  assert.ok(unsupportedArithmetic.uncertainty.some(site =>
    site.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(unsupportedArithmetic.uncertainty));
  assert.equal(unsupportedArithmetic.parseErrors.length, 0, JSON.stringify(unsupportedArithmetic.parseErrors));
});


test('matches BigInt literal and intrinsic NaN Map key identity without evaluating bindings', () => {
  const positiveCases = [
    [
      'const locks = new Map();',
      'locks.set(7n, Promise.resolve());',
      'if (locks.has(7n)) { locks.get(7n).catch(onPresent); }'
    ],
    [
      'const locks = new Map();',
      'locks.set(-7n, Promise.resolve());',
      'if (locks.has(-7n)) { locks.get(-7n).catch(onPresent); }'
    ],
    [
      'const locks = new Map();',
      'locks.set(NaN, Promise.resolve());',
      'if (locks.has(NaN)) { locks.get(NaN).catch(onPresent); }'
    ],
    [
      'const locks = new Map();',
      'locks.set(NaN, Promise.resolve());',
      'if (locks.has(-NaN)) { locks.get(NaN).catch(onPresent); }'
    ]
  ];
  for (const lines of positiveCases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onPresent() {}'].join('\n')
    });
    assert.ok(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
      site.callback === 'onPresent' && site.certainty.startsWith('resolved-')),
    JSON.stringify({ lines, dynamicSites: result.dynamicSites, uncertainty: result.uncertainty }));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
  const unsupportedBigIntPlus = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const locks = new Map();',
      'locks.set(7n, Promise.resolve());',
      'if (locks.has(+7n)) { locks.get(7n).catch(onPresent); }',
      'function onPresent() {}'
    ].join('\n')
  });
  assert.equal(unsupportedBigIntPlus.dynamicSites.some(site =>
    site.callback === 'onPresent' && site.certainty.startsWith('resolved-')), false,
  JSON.stringify(unsupportedBigIntPlus.dynamicSites));
  assert.ok(unsupportedBigIntPlus.uncertainty.some(site =>
    site.certainty === 'unresolved-opaque-thenable-callback-owner'));
  assert.equal(unsupportedBigIntPlus.parseErrors.length, 0,
    JSON.stringify(unsupportedBigIntPlus.parseErrors));
});


test('does not use a stale or deferred Map.has guard to prove Promise retrieval', () => {
  const cases = [
    [
      'const locks = new Map();',
      'const key = { id: "same" };',
      'locks.set(key, Promise.resolve());',
      'const cached = locks.get(key);',
      'if (locks.has(key)) { cached.catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const key = { id: "same" };',
      'locks.set(key, Promise.resolve());',
      'if (locks.has(key)) {',
      '  locks.delete(key);',
      '  locks.get(key).catch(onSettled);',
      '}'
    ],
    [
      'const locks = new Map();',
      'const key = { id: "same" };',
      'locks.set(key, Promise.resolve());',
      'if (locks.has(key)) {',
      '  function later() { locks.get(key).catch(onSettled); }',
      '}',
      'later();'
    ]
  ];
  for (const lines of cases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onSettled() {}'].join('\n')
    });
    assert.ok(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
      site.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({ lines, dynamicSites: result.dynamicSites, uncertainty: result.uncertainty }));
    assert.equal(result.dynamicSites.some(site => site.callback === 'onSettled' &&
      site.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('keeps partially message-derived Blob source opaque through nested Worker and Worklet loaders', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function installNestedRuntime(event, audioContext) {',
      "  const workerSource = 'self.onmessage = event => {' + event.data.workerBody + '};';",
      "  const workerBlob = new Blob([workerSource], {type:'text/javascript'});",
      '  const workerUrl = URL.createObjectURL(workerBlob);',
      '  const worker = new Worker(workerUrl);',
      "  const workletSource = 'class RuntimeProcessor extends AudioWorkletProcessor {' + event.data.workletBody + '}; registerProcessor(\"runtime\", RuntimeProcessor);';",
      "  const workletUrl = URL.createObjectURL(new Blob([workletSource], {type:'text/javascript'}));",
      '  audioContext.audioWorklet.addModule(workletUrl);',
      '  URL.revokeObjectURL(workerUrl);',
      '  URL.revokeObjectURL(workletUrl);',
      '}'
    ].join('\n')
  });
  const workers = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' && site.kind === 'worker-constructor');
  const worklets = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' && site.kind === 'worklet-module');
  const generated = result.dynamicSites.filter(site =>
    site.file === 'scripts/main.js' &&
    ['generated-worker-source', 'generated-worklet-source'].includes(site.kind));
  assert.equal(workers.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(worklets.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(workers[0].certainty, 'unresolved-worker-target', JSON.stringify(workers[0]));
  assert.equal(worklets[0].certainty, 'unresolved-worklet-module', JSON.stringify(worklets[0]));
  assert.equal(generated.length, 2, JSON.stringify(result.dynamicSites));
  assert.ok(generated.every(site => site.certainty === 'unresolved-generated-source'),
    JSON.stringify(generated));
  assert.equal(result.edges.some(edge => edge.from === 'scripts/main.js' &&
    /worker|worklet|script|module/i.test(edge.kind)), false, JSON.stringify(result.edges));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces cross-script initializer Promise identity through a uniquely called nested registration helper', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    function registerReady(input) { input.then(onReady); }',
      '    const registerAlias = registerReady;',
      '    registerAlias(suiteSettingsReadyPromise);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const ready = Promise.resolve();',
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: ready });'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(site =>
    site.file === 'extension/initializer.js' && site.callback === 'onReady');
  assert.equal(sites.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(sites[0].certainty.startsWith('resolved-'), JSON.stringify(sites[0]));
  assert.equal(result.uncertainty.some(site =>
    site.file === 'extension/initializer.js' &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});



test('invalidates native Promise identity when static factories are replaced directly or reflectively', () => {
  const baseline = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'Promise.resolve().then(onReady);',
      'function onReady() {}'
    ].join('\n')
  });
  assert.ok(baseline.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.callback === 'onReady' &&
    site.certainty.startsWith('resolved-')), JSON.stringify(baseline.dynamicSites));
  assert.equal(baseline.parseErrors.length, 0, JSON.stringify(baseline.parseErrors));

  const mutationCases = [
    [
      'Promise.resolve = customResolve;',
      'Promise.resolve().then(onReady);'
    ],
    [
      "Object.defineProperty(Promise, 'resolve', { value: customResolve });",
      'Promise.resolve().then(onReady);'
    ],
    [
      "Reflect.set(Promise, 'resolve', customResolve);",
      'Promise.resolve().then(onReady);'
    ],
    [
      'Object.assign(Promise, { resolve: customResolve });',
      'Promise.resolve().then(onReady);'
    ]
  ];
  for (const lines of mutationCases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [
        ...lines,
        'function customResolve() { return opaqueThenable; }',
        'function onReady() {}'
      ].join('\n')
    });
    assert.equal(result.dynamicSites.some(site =>
      site.file === 'scripts/main.js' && site.callback === 'onReady' &&
      site.certainty.startsWith('resolved-')), false,
    JSON.stringify({ lines, dynamicSites: result.dynamicSites }));
    assert.ok(result.uncertainty.some(site =>
      site.file === 'scripts/main.js' &&
      site.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({ lines, uncertainty: result.uncertainty }));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('keeps cross-script initializer Promise attribution when Window is used only as MouseEvent view', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: ['module.js', 'content.js'] }] }),
    'extension/module.js': [
      '(function(global) {',
      '  function initialize({ ready }) { ready.then(() => refresh()).catch(() => {}); }',
      '  function refresh() {}',
      '  global.BLBPageSelectionButtonModule = { initialize };',
      '})(globalThis);'
    ].join('\n'),
    'extension/content.js': [
      'const ready = chrome.storage.local.get({}).then(() => true);',
      'globalThis.BLBPageSelectionButtonModule.initialize({ ready });',
      'new MouseEvent("mousedown", { bubbles: true, view: window });'
    ].join('\n')
  });
  assert.ok(result.dynamicSites.some(site =>
    site.file === 'extension/module.js' && site.callback === '[inline callback]' &&
    site.certainty.startsWith('resolved-')), JSON.stringify(result.dynamicSites));
  assert.equal(result.initializerProvenanceDiagnostics.unknownGlobalInitializerAccessFiles.includes(
    'extension/content.js'), false, JSON.stringify(result.initializerProvenanceDiagnostics));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps cross-script initializer attribution blocked by an actual opaque Window escape', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: ['module.js', 'content.js'] }] }),
    'extension/module.js': [
      '(function(global) {',
      '  function initialize({ ready }) { ready.then(() => refresh()).catch(() => {}); }',
      '  function refresh() {}',
      '  global.BLBPageSelectionButtonModule = { initialize };',
      '})(globalThis);'
    ].join('\n'),
    'extension/content.js': [
      'const ready = chrome.storage.local.get({}).then(() => true);',
      'globalThis.BLBPageSelectionButtonModule.initialize({ ready });',
      'opaqueConsumer(window);',
      'new MouseEvent("mousedown", { bubbles: true, view: window });'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'extension/module.js' && site.callback === '[inline callback]' &&
    site.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
  assert.ok(result.initializerProvenanceDiagnostics.unknownGlobalInitializerAccessFiles.includes(
    'extension/content.js'), JSON.stringify(result.initializerProvenanceDiagnostics));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces the production BLB page-selection initializer settings Promise across classic scripts', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'blb-page-selection-button.js', 'content.js'
    ] }] }),
    'extension/blb-page-selection-button.js': [
      '(function(global) {',
      '  function initialize({ BLBShared, KJV_CORPUS_WORD_INDEX, isNumberedBookSuffixCandidate, getNumberedBookSuffixSearchText, resolveBibleReference, resolveBibleBook, resolveBibleReferenceText, normalizeSelectionText, normalizeDoubleClickToken, getContextualBibleReference, safeRuntimeSendMessage, isSensitiveSiteHostname, isSensitiveSiteUrl, refreshDoubleClickBlb, suiteSettingsReadyPromise, isSuiteEnabledNow, makeBlbMultiVerseButtonDraggable, getPageSelectionSiteKey }) {',
      '    suiteSettingsReadyPromise.then(() => refreshBlbPageSelectionButton()).catch(() => {});',
      '    function refreshBlbPageSelectionButton() {}',
      '  }',
      '  global.BLBPageSelectionButtonModule = { initialize };',
      '})(globalThis);'
    ].join('\n'),
    'extension/content.js': [
      'let suiteEnabled = false;',
      'let suiteSettingsReady = false;',
      'const initialSuiteSettingsGeneration = 0;',
      'const suiteSettingsReadyPromise = chrome.storage.local.get({masterEnabled:true, doubleClickBlbSites:{}}).then(data => {',
      '  if (initialSuiteSettingsGeneration === 0) suiteEnabled = data.masterEnabled !== false;',
      '  suiteSettingsReady = true;',
      '  return suiteEnabled;',
      '}).catch(() => {',
      '  if (initialSuiteSettingsGeneration === 0) suiteEnabled = false;',
      '  suiteSettingsReady = true;',
      '  return suiteEnabled;',
      '});',
      'new MouseEvent("mousedown", { bubbles: true, view: window });',
      'const blbPageSelectionButton = globalThis.BLBPageSelectionButtonModule.initialize({',
      '  BLBShared: BLBShared, BOOKS: BOOKS, KJV_CORPUS_WORD_INDEX: KJV_CORPUS_WORD_INDEX,',
      '  isNumberedBookSuffixCandidate: isNumberedBookSuffixCandidateToken,',
      '  getNumberedBookSuffixSearchText: getSelectedNumberedBookSuffixSearchText,',
      '  resolveBibleReference: resolveBibleReference, resolveBibleBook: resolveBibleBook,',
      '  resolveBibleReferenceText: resolveBibleReferenceText, normalizeSelectionText: normalizeSelectionText,',
      '  normalizeDoubleClickToken: normalizeDoubleClickToken, getContextualBibleReference: getContextualBibleReference,',
      '  safeRuntimeSendMessage: safeRuntimeSendMessage, isSensitiveSiteHostname: isSensitiveSiteHostname,',
      '  isSensitiveSiteUrl: isSensitiveSiteUrl, refreshDoubleClickBlb: refreshDoubleClickBlb,',
      '  suiteSettingsReadyPromise: suiteSettingsReadyPromise,',
      '  isSuiteEnabledNow: () => suiteEnabled,',
      '  makeBlbMultiVerseButtonDraggable: makeBlbMultiVerseButtonDraggable,',
      '  getPageSelectionSiteKey: getPageSelectionSiteKey',
      '});'
    ].join('\n')
  });
  const registrations = result.dynamicSites.filter(site =>
    site.file === 'extension/blb-page-selection-button.js' && site.callback === '[inline callback]');
  assert.ok(registrations.some(site => site.certainty.startsWith('resolved-')),
    JSON.stringify({ dynamicSites: result.dynamicSites, uncertainty: result.uncertainty }));
  assert.equal(result.uncertainty.some(site =>
    site.file === 'extension/blb-page-selection-button.js' && site.line === 3 &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces the production settings Promise into Auto Hyperlinker, verse-link navigation, and passive new-tab initializers', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'blb-auto-hyperlinker.js',
      'blb-passive-new-tab-targets.js',
      'blb-verse-link-navigation.js',
      'content.js'
    ], run_at: 'document_start' }] }),
    'extension/blb-auto-hyperlinker.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    Promise.resolve(suiteSettingsReadyPromise).catch(() => {}).then(() => installCopyHandler());',
      '    function installCopyHandler() {}',
      '  }',
      '  global.BLBAutoHyperlinkerModule = Object.freeze({ initialize });',
      '})(globalThis);'
    ].join('\n'),
    'extension/blb-passive-new-tab-targets.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    Promise.resolve(suiteSettingsReadyPromise).catch(() => {}).then(() => scheduleInitialTargets());',
      '    function scheduleInitialTargets() {}',
      '  }',
      '  global.BLBPassiveNewTabTargetsModule = Object.freeze({ initialize });',
      '})(globalThis);'
    ].join('\n'),
    'extension/blb-verse-link-navigation.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    Promise.resolve(suiteSettingsReadyPromise).catch(() => {}).then(() => processExistingVerseLinks());',
      '    function processExistingVerseLinks() {}',
      '  }',
      '  global.BLBVerseLinkNavigationModule = { initialize };',
      '})(globalThis);'
    ].join('\n'),
    'extension/content.js': [
      'let suiteEnabled = false;',
      'let suiteSettingsReady = false;',
      'const initialSuiteSettingsGeneration = 0;',
      'const suiteSettingsReadyPromise = chrome.storage.local.get({masterEnabled:true, doubleClickBlbSites:{}}).then(data => {',
      '  if (initialSuiteSettingsGeneration === 0) suiteEnabled = data.masterEnabled !== false;',
      '  suiteSettingsReady = true;',
      '  return suiteEnabled;',
      '}).catch(() => {',
      '  if (initialSuiteSettingsGeneration === 0) suiteEnabled = false;',
      '  suiteSettingsReady = true;',
      '  return suiteEnabled;',
      '});',
      'globalThis.BLBAutoHyperlinkerModule?.initialize({ suiteSettingsReadyPromise });',
      'globalThis.BLBVerseLinkNavigationModule?.initialize({ suiteSettingsReadyPromise });',
      'globalThis.BLBPassiveNewTabTargetsModule?.initialize({ suiteSettingsReadyPromise });',
      'new MouseEvent("mousedown", { bubbles: true, view: window });'
    ].join('\n')
  });
  for (const file of [
    'extension/blb-auto-hyperlinker.js',
    'extension/blb-verse-link-navigation.js',
    'extension/blb-passive-new-tab-targets.js'
  ]) {
    const registrations = result.dynamicSites.filter(site =>
      site.file === file && site.callback === '[inline callback]');
    assert.ok(registrations.some(site => site.certainty.startsWith('resolved-')),
      JSON.stringify({ file, dynamicSites: result.dynamicSites, uncertainty: result.uncertainty }));
    assert.equal(result.uncertainty.some(site =>
      site.file === file && site.certainty === 'unresolved-opaque-thenable-callback-owner'),
    false, JSON.stringify({ file, uncertainty: result.uncertainty }));
  }
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps Promise Map values opaque when a Map alias replaces a guarded key with a custom thenable', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const locks = new Map();',
      'const lockAlias = locks;',
      'const key = { id: "stable" };',
      'lockAlias.set(key, Promise.resolve());',
      'lockAlias.set(key, { then(resolve) { resolve(); } });',
      'if (locks.has(key)) { locks.get(key).catch(onSettled); }',
      'function onSettled() {}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
    site.callback === 'onSettled' && site.certainty.startsWith('resolved-')), false,
  JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not resolve guarded Promise Map values after deletion through an immutable Map alias', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const locks = new Map();',
      'const lockAlias = locks;',
      'const key = Symbol.for("stable");',
      'lockAlias.set(key, Promise.resolve());',
      'if (locks.has(key)) {',
      '  lockAlias.delete(key);',
      '  locks.get(key).catch(onSettled);',
      '}',
      'function onSettled() {}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
    site.callback === 'onSettled' && site.certainty.startsWith('resolved-')), false,
  JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not resolve guarded Promise Map reads after intrinsic mutation through call or Reflect.apply', () => {
  const cases = [
    [
      'const locks = new Map();',
      'const key = "stable";',
      'locks.set(key, Promise.resolve());',
      'if (locks.has(key)) {',
      '  Map.prototype.clear.call(locks);',
      '  locks.get(key).catch(onSettled);',
      '}'
    ],
    [
      'const locks = new Map();',
      'const key = "stable";',
      'locks.set(key, Promise.resolve());',
      'if (locks.has(key)) {',
      '  Reflect.apply(Map.prototype.delete, locks, [key]);',
      '  locks.get(key).catch(onSettled);',
      '}'
    ]
  ];
  for (const lines of cases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onSettled() {}'].join('\n')
    });
    assert.equal(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
      site.callback === 'onSettled' && site.certainty.startsWith('resolved-')), false,
    JSON.stringify({ lines, dynamicSites: result.dynamicSites }));
    assert.ok(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
      site.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({ lines, uncertainty: result.uncertainty }));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('keeps guarded Promise Map reads opaque after reflective intrinsic mutation', () => {
  const cases = [
    [
      'const locks = new Map();',
      'const key = "stable";',
      'locks.set(key, Promise.resolve());',
      'Object.defineProperty(Map.prototype, "get", { value: function() { return undefined; } });',
      'if (locks.has(key)) { locks.get(key).catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const key = "stable";',
      'locks.set(key, Promise.resolve());',
      'Reflect.set(Map.prototype, "get", function() { return undefined; });',
      'if (locks.has(key)) { locks.get(key).catch(onSettled); }'
    ]
  ];
  for (const lines of cases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onSettled() {}'].join('\n')
    });
    assert.equal(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
      site.callback === 'onSettled' && site.certainty.startsWith('resolved-')), false,
    JSON.stringify({ lines, dynamicSites: result.dynamicSites }));
    assert.ok(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
      site.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({ lines, uncertainty: result.uncertainty }));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('keeps Promise Map inference opaque when Map.prototype escapes through immutable intrinsic aliases', () => {
  const cases = [
    [
      'const locks = new Map();',
      'const clear = Map.prototype.clear;',
      'clear.call(locks);',
      'function read(key) { const value = locks.get(key) || Promise.resolve(); value.catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const mapPrototype = Map.prototype;',
      'const clear = mapPrototype.clear;',
      'clear.call(locks);',
      'function read(key) { const value = locks.get(key) || Promise.resolve(); value.catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const mapPrototype = Map.prototype;',
      'const clear = mapPrototype.clear;',
      'const clearAlias = clear;',
      'clearAlias.call(locks);',
      'function read(key) { const value = locks.get(key) || Promise.resolve(); value.catch(onSettled); }'
    ],
    [
      'const locks = new Map();',
      'const apply = Reflect.apply;',
      'apply(Map.prototype.clear, locks, []);',
      'function read(key) { const value = locks.get(key) || Promise.resolve(); value.catch(onSettled); }'
    ]
  ];
  for (const lines of cases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onSettled() {}'].join('\n')
    });
    assert.equal(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
      site.callback === 'onSettled' && site.certainty.startsWith('resolved-')), false,
    JSON.stringify({ lines, dynamicSites: result.dynamicSites }));
    assert.ok(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
      site.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({ lines, uncertainty: result.uncertainty }));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('keeps cross-script initializer Promise identity uncertain across nested helper forwarding', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    suiteSettingsReadyPromise.then(onReady);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'function forwardToModule(value) {',
      '  globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: value });',
      '}',
      'function forwardReady(input) { forwardToModule(input); }',
      'const ready = chrome.storage.local.get({a:true}).then(value => value);',
      'forwardReady(ready);'
    ].join('\n')
  });
  const ready = result.dynamicSites.filter(item =>
    item.file === 'extension/initializer.js' && item.callback === 'onReady');
  assert.equal(ready.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(ready[0].certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(ready[0]));
  assert.ok(result.uncertainty.some(item => item.file === 'extension/initializer.js' &&
    item.line === 3 && item.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces cross-script initializer Promise identity through nested initializer-local helpers', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    function forwardToConsumer(value) {',
      '      function registerReady(promise) { promise.then(onReady); }',
      '      registerReady(value);',
      '    }',
      '    forwardToConsumer(suiteSettingsReadyPromise);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const suiteSettingsReadyPromise = chrome.storage.local.get({a:true}).then(value => value);',
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise });'
    ].join('\n')
  });
  const ready = result.dynamicSites.filter(item =>
    item.file === 'extension/initializer.js' && item.callback === 'onReady');
  assert.equal(ready.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(ready[0].certainty.startsWith('resolved-'), JSON.stringify(ready[0]));
  assert.equal(result.uncertainty.some(item => item.file === 'extension/initializer.js' &&
    item.line === 4 && item.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('resolves the Webster-style frozen globalThis method initializer Promise across manifest scripts', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'webster-collector.js', 'content.js'
    ] }] }),
    'extension/webster-collector.js': [
      'globalThis.BLBWebsterCollectorModule = Object.freeze({',
      '  initialize({ suiteSettingsReadyPromise }) {',
      '    suiteSettingsReadyPromise.then(onReady);',
      '  }',
      '});',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const suiteSettingsReadyPromise = chrome.storage.local.get({masterEnabled:true}).then(data => data);',
      'globalThis.BLBWebsterCollectorModule?.initialize({ suiteSettingsReadyPromise });'
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'extension/webster-collector.js' && item.callback === 'onReady');
  assert.ok(site, JSON.stringify({sites:result.dynamicSites, uncertainty:result.uncertainty}));
  assert.ok(site.certainty.startsWith('resolved-'), JSON.stringify(site));
  assert.equal(result.uncertainty.some(item =>
    item.file === 'extension/webster-collector.js' &&
    item.line === 3 &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not resolve a mutable direct globalThis initializer publication', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'webster-collector.js', 'content.js'
    ] }] }),
    'extension/webster-collector.js': [
      'globalThis.BLBWebsterCollectorModule = {',
      '  initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      '};',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const suiteSettingsReadyPromise = Promise.resolve();',
      'globalThis.BLBWebsterCollectorModule?.initialize({ suiteSettingsReadyPromise });'
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'extension/webster-collector.js' && item.callback === 'onReady');
  assert.ok(site, JSON.stringify({sites:result.dynamicSites, uncertainty:result.uncertainty}));
  assert.equal(site.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not resolve a frozen direct initializer after its global binding is reassigned', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'webster-collector.js', 'content.js'
    ] }] }),
    'extension/webster-collector.js': [
      'globalThis.BLBWebsterCollectorModule = Object.freeze({',
      '  initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      '});',
      'globalThis.BLBWebsterCollectorModule = {};',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const suiteSettingsReadyPromise = Promise.resolve();',
      'globalThis.BLBWebsterCollectorModule?.initialize({ suiteSettingsReadyPromise });'
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'extension/webster-collector.js' && item.callback === 'onReady');
  assert.ok(site, JSON.stringify({sites:result.dynamicSites, uncertainty:result.uncertainty}));
  assert.equal(site.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not resolve a frozen direct initializer when Object.freeze was mutated earlier', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'setup.js', 'webster-collector.js', 'content.js'
    ] }] }),
    'extension/setup.js': 'Object.freeze = value => value;',
    'extension/webster-collector.js': [
      'globalThis.BLBWebsterCollectorModule = Object.freeze({',
      '  initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      '});',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const suiteSettingsReadyPromise = Promise.resolve();',
      'globalThis.BLBWebsterCollectorModule?.initialize({ suiteSettingsReadyPromise });'
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'extension/webster-collector.js' && item.callback === 'onReady');
  assert.ok(site, JSON.stringify({sites:result.dynamicSites, uncertainty:result.uncertainty}));
  assert.equal(site.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not disable Promise Map inference for immutable non-mutating Map intrinsic aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const locks = new Map();',
      'const mapPrototype = Map.prototype;',
      'const get = mapPrototype.get;',
      'const has = Map.prototype.has;',
      'const key = "stable";',
      'locks.set(key, Promise.resolve());',
      'function read() {',
      '  if (locks.has(key)) locks.get(key).catch(onSettled);',
      '}',
      'function onSettled() {}'
    ].join('\n')
  });
  const settled = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.callback === 'onSettled');
  assert.equal(settled.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(settled[0].certainty.startsWith('resolved-'), JSON.stringify(settled[0]));
  assert.equal(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('resolves a synchronous wrapper returning a guarded native Promise cache', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const suiteSettingsReadyPromise = Promise.resolve();',
      'let cached = null;',
      'function ensureReady() {',
      '  if (!cached) {',
      '    cached = suiteSettingsReadyPromise.then(() => {}).catch(() => {}).then(() => {});',
      '  }',
      '  return cached;',
      '}',
      'ensureReady().then(onReady);',
      'function onReady() {}'
    ].join('\n')
  });
  const ready = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.callback === 'onReady');
  assert.equal(ready.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(ready[0].certainty.startsWith('resolved-'), JSON.stringify(ready[0]));
  assert.equal(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps synchronous wrappers opaque when a guarded Promise cache receives an unknown value', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'let cached = null;',
      'function ensureReady() {',
      '  if (!cached) { cached = getUnknownValue(); }',
      '  return cached;',
      '}',
      'ensureReady().then(onReady);',
      'function getUnknownValue() { return { then(resolve) { resolve(); } }; }',
      'function onReady() {}'
    ].join('\n')
  });
  const ready = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.callback === 'onReady');
  assert.equal(ready.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(ready[0].certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(ready[0]));
  assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces cross-script initializer Promise identity through an immutable nested-helper alias', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    function registerReady(promise) { promise.then(onReady); }',
      '    const registerAlias = registerReady;',
      '    registerAlias(suiteSettingsReadyPromise);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const suiteSettingsReadyPromise = Promise.resolve();',
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise });'
    ].join('\n')
  });
  const ready = result.dynamicSites.filter(item =>
    item.file === 'extension/initializer.js' && item.callback === 'onReady');
  assert.equal(ready.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(ready[0].certainty.startsWith('resolved-'), JSON.stringify(ready[0]));
  assert.equal(result.uncertainty.some(item => item.file === 'extension/initializer.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps initializer-local helper Promise identity opaque when the helper escapes', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'initializer.js', 'content.js'
    ] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) {',
      '    function registerReady(promise) { promise.then(onReady); }',
      '    global.registerReady = registerReady;',
      '    registerReady(suiteSettingsReadyPromise);',
      '  }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const suiteSettingsReadyPromise = Promise.resolve();',
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise });'
    ].join('\n')
  });
  const ready = result.dynamicSites.filter(item =>
    item.file === 'extension/initializer.js' && item.callback === 'onReady');
  assert.equal(ready.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(ready[0].certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(ready[0]));
  assert.ok(result.uncertainty.some(item => item.file === 'extension/initializer.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces Promise Map provenance through immutable aliases of the native Map constructor', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const NativeMap = Map;',
      'const NativeMapAlias = NativeMap;',
      'const locks = new NativeMapAlias();',
      'const key = "stable";',
      'locks.set(key, Promise.resolve());',
      'function read() { if (locks.has(key)) locks.get(key).catch(onSettled); }',
      'function onSettled() {}'
    ].join('\n')
  });
  const settled = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.callback === 'onSettled');
  assert.equal(settled.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(settled[0].certainty.startsWith('resolved-'), JSON.stringify(settled[0]));
  assert.equal(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps Promise Map inference opaque when a native Map constructor alias exposes mutating prototype methods', () => {
  const cases = [
    [
      'const NativeMap = Map;',
      'const locks = new NativeMap();',
      'const clear = NativeMap.prototype.clear;',
      'clear.call(locks);',
      'function read(key) { if (locks.has(key)) locks.get(key).catch(onSettled); }'
    ],
    [
      'const NativeMap = Map;',
      'const locks = new NativeMap();',
      'const prototype = NativeMap.prototype;',
      'const prototypeAlias = prototype;',
      'const clear = prototypeAlias.clear;',
      'clear.call(locks);',
      'function read(key) { if (locks.has(key)) locks.get(key).catch(onSettled); }'
    ],
    [
      'const NativeMap = Map;',
      'const locks = new NativeMap();',
      'const prototype = NativeMap.prototype;',
      'Object.defineProperty(prototype, "clear", { value: customClear });',
      'function read(key) { if (locks.has(key)) locks.get(key).catch(onSettled); }'
    ],
    [
      'const NativeMap = Map;',
      'const locks = new NativeMap();',
      'consume(NativeMap);',
      'function read(key) { if (locks.has(key)) locks.get(key).catch(onSettled); }'
    ],
    [
      'let NativeMap = Map;',
      'NativeMap = getUnknownConstructor();',
      'const locks = new NativeMap();',
      'function read(key) { const value = locks.get(key) || Promise.resolve(); value.catch(onSettled); }'
    ]
  ];
  for (const lines of cases) {
    const result = run({
      'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
      'scripts/main.js': [...lines, 'function onSettled() {}'].join('\n')
    });
    assert.equal(result.dynamicSites.some(item => item.file === 'scripts/main.js' &&
      item.callback === 'onSettled' && item.certainty.startsWith('resolved-')), false,
    JSON.stringify({ lines, dynamicSites: result.dynamicSites }));
    assert.ok(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
      item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({ lines, uncertainty: result.uncertainty }));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('preserves Promise Map inference through read-only native Map constructor prototype aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const NativeMap = Map;',
      'const prototype = NativeMap.prototype;',
      'const nativeGet = prototype.get;',
      'const nativeHas = prototype.has;',
      'const locks = new NativeMap();',
      'const key = "stable";',
      'locks.set(key, Promise.resolve());',
      'function read() { if (locks.has(key)) locks.get(key).catch(onSettled); }',
      'function onSettled() {}'
    ].join('\n')
  });
  const settled = result.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.callback === 'onSettled');
  assert.equal(settled.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(settled[0].certainty.startsWith('resolved-'), JSON.stringify(settled[0]));
  assert.equal(result.uncertainty.some(item => item.file === 'scripts/main.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces cross-script initializer identity through immutable module-object and initialize aliases', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: ['initializer.js', 'content.js'] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const ready = chrome.storage.local.get({a:true}).then(value => value);',
      'const moduleAlias = globalThis.FeatureModule;',
      'const initializeAlias = moduleAlias.initialize;',
      'initializeAlias({ suiteSettingsReadyPromise: ready });'
    ].join('\n')
  });
  const ready = result.dynamicSites.filter(site =>
    site.file === 'extension/initializer.js' && site.callback === 'onReady');
  assert.equal(ready.length, 1, JSON.stringify(result.dynamicSites));
  assert.ok(ready[0].certainty.startsWith('resolved-'), JSON.stringify(ready[0]));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces suite-settings initializer identity through the three manifest-ordered feature modules', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: [
      'blb-auto-hyperlinker.js',
      'blb-verse-link-navigation.js',
      'blb-passive-new-tab-targets.js',
      'content.js'
    ] }] }),
    'extension/blb-auto-hyperlinker.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onAutoReady); }',
      '  global.BLBAutoHyperlinkerModule = Object.freeze({ initialize });',
      '})(globalThis);',
      'function onAutoReady() {}'
    ].join('\n'),
    'extension/blb-verse-link-navigation.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onVerseReady); }',
      '  global.BLBVerseLinkNavigationModule = { initialize };',
      '})(globalThis);',
      'function onVerseReady() {}'
    ].join('\n'),
    'extension/blb-passive-new-tab-targets.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onPassiveReady); }',
      '  global.BLBPassiveNewTabTargetsModule = Object.freeze({ initialize });',
      '})(globalThis);',
      'function onPassiveReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const suiteSettingsReadyPromise = chrome.storage.local.get({masterEnabled:true}).then(value => value);',
      'globalThis.BLBAutoHyperlinkerModule.initialize({ suiteSettingsReadyPromise });',
      'globalThis.BLBVerseLinkNavigationModule.initialize({ suiteSettingsReadyPromise });',
      'globalThis.BLBPassiveNewTabTargetsModule.initialize({ suiteSettingsReadyPromise });'
    ].join('\n')
  });
  for (const [file, callback] of [
    ['extension/blb-auto-hyperlinker.js', 'onAutoReady'],
    ['extension/blb-verse-link-navigation.js', 'onVerseReady'],
    ['extension/blb-passive-new-tab-targets.js', 'onPassiveReady']
  ]) {
    const site = result.dynamicSites.find(item => item.file === file && item.callback === callback);
    assert.ok(site?.certainty.startsWith('resolved-'), JSON.stringify({ file, callback, sites: result.dynamicSites, uncertainty: result.uncertainty }));
  }
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not treat a locally shadowed Object.freeze as a cross-script initializer publication', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: ['initializer.js', 'content.js'] }] }),
    'extension/initializer.js': [
      'const Object = { freeze(value) { return value; } };',
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      '  global.FeatureModule = Object.freeze({ initialize });',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const ready = Promise.resolve();',
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: ready });'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'extension/initializer.js' && site.callback === 'onReady' &&
    site.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not trust Object.freeze after an earlier manifest script replaces it', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: ['setup.js', 'initializer.js', 'content.js'] }] }),
    'extension/setup.js': [
      'Object.freeze = value => value;'
    ].join('\n'),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      '  global.FeatureModule = Object.freeze({ initialize });',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const ready = Promise.resolve();',
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: ready });'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'extension/initializer.js' && site.callback === 'onReady' &&
    site.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not attribute initializer Promise identity when an aliased module adds a second opaque caller', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({ content_scripts: [{ js: ['initializer.js', 'content.js'] }] }),
    'extension/initializer.js': [
      '(function(global) {',
      '  function initialize({ suiteSettingsReadyPromise }) { suiteSettingsReadyPromise.then(onReady); }',
      '  global.FeatureModule = { initialize };',
      '})(globalThis);',
      'function onReady() {}'
    ].join('\n'),
    'extension/content.js': [
      'const ready = Promise.resolve();',
      'globalThis.FeatureModule.initialize({ suiteSettingsReadyPromise: ready });',
      'const moduleAlias = globalThis.FeatureModule;',
      'const opaque = { then(resolve) { resolve(); } };',
      'moduleAlias.initialize({ suiteSettingsReadyPromise: opaque });'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site =>
    site.file === 'extension/initializer.js' && site.callback === 'onReady' &&
    site.certainty.startsWith('resolved-')), false, JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(site => site.file === 'extension/initializer.js' &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps nested SharedWorker and generated ServiceWorker Blob sources distinct and opaque', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function installNestedWorkers(event) {',
      "  const sharedSource = 'self.onconnect = event => { if (event.data.type === \"configure\") new SharedWorker(event.data.nextUrl); };' + event.data.sharedBody;",
      "  const sharedUrl = URL.createObjectURL(new Blob([sharedSource], {type:'text/javascript'}));",
      '  const shared = new SharedWorker(sharedUrl);',
      "  const serviceSource = 'self.addEventListener(\"install\", event => {' + event.data.installBody + '});';",
      "  const serviceUrl = URL.createObjectURL(new Blob([serviceSource], {type:'text/javascript'}));",
      '  navigator.serviceWorker.register(serviceUrl);',
      '  URL.revokeObjectURL(sharedUrl);',
      '  URL.revokeObjectURL(serviceUrl);',
      '}'
    ].join('\n')
  });
  assert.ok(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'shared-worker-constructor' &&
    site.certainty === 'unresolved-shared-worker-target'), JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'generated-shared-worker-source' &&
    site.certainty === 'unresolved-generated-source'), JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'service-worker-register' &&
    site.certainty === 'unresolved-service-worker-target'), JSON.stringify(result.dynamicSites));
  assert.ok(result.dynamicSites.some(site =>
    site.file === 'scripts/main.js' && site.kind === 'generated-service-worker-source' &&
    site.certainty === 'unresolved-generated-source'), JSON.stringify(result.dynamicSites));
  assert.equal(result.edges.some(edge => edge.from === 'scripts/main.js' &&
    /worker|generated/i.test(edge.kind)), false, JSON.stringify(result.edges));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces async-IIFE values through the per-tab activation lock Map and truthy guarded reads', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const activationLocks = new Map();',
      'async function activate(tabId) {',
      '  const existing = activationLocks.get(tabId);',
      '  if (existing) { await existing.catch(onSettled); return; }',
      '  const operation = (async () => { await performActivation(tabId); return true; })();',
      '  activationLocks.set(tabId, operation);',
      '  try { return await operation; }',
      '  finally { if (activationLocks.get(tabId) === operation) activationLocks.delete(tabId); }',
      '}',
      'function performActivation() {}',
      'function onSettled() {}'
    ].join('\n')
  });
  const resolved = result.dynamicSites.filter(site => site.file === 'scripts/main.js' &&
    site.callback === 'onSettled' && site.certainty.startsWith('resolved-'));
  assert.equal(resolved.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('traces previous.catch().then() values through the per-origin registration lock Map', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const registrationLocks = new Map();',
      'async function register(id) {',
      '  const previous = registrationLocks.get(id) || Promise.resolve();',
      '  previous.catch(onSettled);',
      '  const operation = previous.catch(() => {}).then(() => registerForOrigin(id));',
      '  registrationLocks.set(id, operation);',
      '  try { return await operation; }',
      '  finally { if (registrationLocks.get(id) === operation) registrationLocks.delete(id); }',
      '}',
      'async function registerForOrigin() {}',
      'function onSettled() {}'
    ].join('\n')
  });
  const resolved = result.dynamicSites.filter(site => site.file === 'scripts/main.js' &&
    site.callback === 'onSettled' && site.certainty.startsWith('resolved-'));
  assert.equal(resolved.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'), false,
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps Promise Map values iteration unresolved when iterator callback provenance is not closed', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const activationLocks = new Map();',
      'async function activate(id) {',
      '  const operation = (async () => true)();',
      '  activationLocks.set(id, operation);',
      '}',
      'async function drain() {',
      '  await Promise.all([...activationLocks.values()].map(operation => operation.catch(onSettled)));',
      '}',
      'function onSettled() {}'
    ].join('\n')
  });
  assert.equal(result.dynamicSites.some(site => site.file === 'scripts/main.js' &&
    site.callback === 'onSettled' && site.certainty.startsWith('resolved-')), false,
  JSON.stringify(result.dynamicSites));
  assert.ok(result.uncertainty.some(site => site.file === 'scripts/main.js' &&
    site.certainty === 'unresolved-opaque-thenable-callback-owner'),
  JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps nested relay/sink Worker targets and transferred MessagePort payloads separate from generated source', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const sinkSource = `self.onmessage = event => {',
      "  if (event.data?.type !== 'attach' || !event.ports[0]) return;",
      '  const port = event.ports[0];',
      "  port.onmessage = message => self.postMessage({type:'received', payload:message.data});",
      '  port.start();',
      '};`;',
      'const relaySource = `let sink;',
      'self.onmessage = event => {',
      "  if (event.data?.type === 'configure') { sink = new Worker(event.data.sinkUrl); return; }",
      "  if (event.data?.type !== 'attach' || !event.ports[0] || !sink) return;",
      '  const inbound = event.ports[0];',
      '  inbound.onmessage = message => {',
      '    const forwardedPort = message.ports[0];',
      "    if (forwardedPort) sink.postMessage({type:'attach'}, [forwardedPort]);",
      '  };',
      '  inbound.start();',
      '};`;',
      "const sinkUrl = URL.createObjectURL(new Blob([sinkSource], {type:'text/javascript'}));",
      "const relayUrl = URL.createObjectURL(new Blob([relaySource], {type:'text/javascript'}));",
      'const relay = new Worker(relayUrl);',
      "relay.postMessage({type:'configure', sinkUrl});",
      "relay.postMessage({type:'attach'}, [new MessageChannel().port2]);",
      "port.postMessage('ordinary-data-payload');"
    ].join('\n'),
    'scripts/relay.js': [
      "self.onmessage = event => {",
      "  if (event.data?.type === 'configure') new Worker(event.data.sinkUrl);",
      "  if (event.data?.type === 'attach' && event.ports[0]) event.ports[0].postMessage('ordinary-data-payload');",
      "};"
    ].join('\n'),
    'scripts/plugins/sink.js': 'self.onmessage = event => { self.postMessage(event.data); };'
  });
  const nestedWorkers = result.dynamicSites.filter(item =>
    item.file === 'scripts/relay.js' && item.kind === 'worker-constructor');
  assert.equal(nestedWorkers.length, 1, JSON.stringify(result.dynamicSites));
  assert.equal(nestedWorkers[0].certainty, 'unresolved-worker-target', JSON.stringify(nestedWorkers));
  assert.equal(nestedWorkers[0].resolved, null);
  assert.equal(result.edges.some(item =>
    item.kind === 'worker-constructor' && item.from === 'scripts/relay.js' &&
    item.to === 'scripts/plugins/sink.js'), false, JSON.stringify(result.edges));
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'generated-worker-source' && item.file === 'scripts/main.js'),
    JSON.stringify(result.uncertainty));
  assert.equal(result.edges.some(item =>
    item.to === 'scripts/plugins/sink.js' && item.from === 'scripts/main.js'), false);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('bridges only the exact ScriptTagger VM source-slice adapter callback into its native Promise queue', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js', test: 'playwright test' } }),
    'playwright.config.js': "module.exports = { testDir: './tests/browser' };",
    'extension/background.js': [
      '// ScriptTagger has a stricter destination identity',
      'const pendingScriptTaggerDestinations = new Map();',
      'async function openScriptTaggerDestination(url) {',
      '  const operation = enqueueBlbTabCreation(async () => { return url; });',
      '  pendingScriptTaggerDestinations.set(url, operation);',
      '  return operation;',
      '}',
      'async function openBlbDestination(url) {}'
    ].join('\n'),
    'tests/browser/scripttagger-global-injection.spec.js': [
      "const { test } = require('@playwright/test');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const vm = require('node:vm');",
      "const background = fs.readFileSync(path.resolve(__dirname, '../../extension/background.js'), 'utf8');",
      'function firstHarness() {',
      "  const start = background.indexOf('// ScriptTagger has a stricter destination identity');",
      "  const end = background.indexOf('async function openBlbDestination(', start);",
      '  let queue = Promise.resolve();',
      '  const context = {',
      '    enqueueBlbTabCreation: operation => {',
      '      const result = queue.then(operation, operation);',
      '      queue = result.catch(() => {});',
      '      return result;',
      '    }',
      '  };',
      '  vm.runInNewContext(background.slice(start, end), context);',
      "  context.openScriptTaggerDestination('https://example.org/');",
      '}',
      'function secondHarness() {',
      "  const start = background.indexOf('// ScriptTagger has a stricter destination identity');",
      "  const end = background.indexOf('async function openBlbDestination(', start);",
      '  let queue = Promise.resolve();',
      '  const context = {',
      '    enqueueBlbTabCreation: operation => {',
      '      const result = queue.then(operation, operation);',
      '      queue = result.catch(() => {});',
      '      return result;',
      '    }',
      '  };',
      '  vm.runInNewContext(background.slice(start, end), context);',
      '  return context;',
      '}',
      "test('exercise both VM adapters', () => { firstHarness(); const worker = secondHarness(); worker.openScriptTaggerDestination('https://example.org/'); });"
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'tests/browser/scripttagger-global-injection.spec.js' &&
    item.kind === 'external-callback-registration' &&
    item.expression === 'queue.then');
  assert.ok(result.roots.includes('tests/browser/scripttagger-global-injection.spec.js'),
    JSON.stringify(result.roots));
  assert.equal(sites.length, 4, JSON.stringify({sites, roots:result.roots, all:result.dynamicSites}));
  assert.ok(sites.every(site => site.certainty === 'resolved-interprocedural-callback-argument'),
    JSON.stringify(sites));
  assert.ok(sites.every(site => site.callbackTargets.some(target =>
    target.startsWith('extension/background.js::function@4'))), JSON.stringify(sites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not bridge ScriptTagger VM adapter callbacks after an opaque queue replacement', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js', test: 'playwright test' } }),
    'playwright.config.js': "module.exports = { testDir: './tests/browser' };",
    'extension/background.js': [
      '// ScriptTagger has a stricter destination identity',
      'async function openScriptTaggerDestination(url) {',
      '  return enqueueBlbTabCreation(async () => url);',
      '}',
      'async function openBlbDestination(url) {}'
    ].join('\n'),
    'tests/browser/scripttagger-global-injection.spec.js': [
      "const { test } = require('@playwright/test');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const vm = require('node:vm');",
      "const background = fs.readFileSync(path.resolve(__dirname, '../../extension/background.js'), 'utf8');",
      'function harness() {',
      "  const start = background.indexOf('// ScriptTagger has a stricter destination identity');",
      "  const end = background.indexOf('async function openBlbDestination(', start);",
      '  let queue = Promise.resolve();',
      '  const context = {',
      '    enqueueBlbTabCreation: operation => {',
      '      const result = queue.then(operation, operation);',
      '      queue = unknownReplacement.catch(() => {});',
      '      return result;',
      '    }',
      '  };',
      '  vm.runInNewContext(background.slice(start, end), context);',
      '}',
      "test('exercise the opaque adapter', () => harness());"
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'tests/browser/scripttagger-global-injection.spec.js' &&
    item.kind === 'external-callback-registration' &&
    item.expression === 'queue.then');
  assert.ok(result.roots.includes('tests/browser/scripttagger-global-injection.spec.js'),
    JSON.stringify(result.roots));
  assert.ok(site, JSON.stringify({site, roots:result.roots, all:result.dynamicSites}));
  assert.equal(site.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('resolves native Promise callbacks through immutable CommonJS destructured async helper exports', () => {
  const result = run({
    'tests/browser/extension-test-helpers.js': [
      'async function waitForNewMultiVerseTab(extensionWorker, beforeIds) { return null; }',
      'module.exports = { waitForNewMultiVerseTab };'
    ].join('\n'),
    'tests/browser/commonjs-promise-provenance.spec.js': [
      "const { waitForNewMultiVerseTab } = require('./extension-test-helpers');",
      'function onFailure() {}',
      'waitForNewMultiVerseTab({}, []).catch(onFailure);'
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'tests/browser/commonjs-promise-provenance.spec.js' &&
    item.kind === 'external-callback-registration' &&
    item.expression === '.catch' && item.callback === 'onFailure');
  assert.ok(site?.certainty.startsWith('resolved-'), JSON.stringify({site, uncertainty:result.uncertainty}));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps mutable, shadowed, custom-thenable, and replaced CommonJS exports unresolved', () => {
  const mutable = run({
    'tests/browser/extension-test-helpers.js': [
      'async function waitForNewMultiVerseTab(extensionWorker, beforeIds) { return null; }',
      'module.exports = { waitForNewMultiVerseTab };'
    ].join('\n'),
    'tests/browser/commonjs-promise-provenance.spec.js': [
      "let { waitForNewMultiVerseTab } = require('./extension-test-helpers');",
      'function onFailure() {}',
      'waitForNewMultiVerseTab({}, []).catch(onFailure);'
    ].join('\n')
  });
  const mutableSite = mutable.dynamicSites.find(item =>
    item.file === 'tests/browser/commonjs-promise-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(mutableSite?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(mutableSite));

  const shadowed = run({
    'tests/browser/extension-test-helpers.js': [
      'async function waitForNewMultiVerseTab(extensionWorker, beforeIds) { return null; }',
      'module.exports = { waitForNewMultiVerseTab };'
    ].join('\n'),
    'tests/browser/commonjs-promise-provenance.spec.js': [
      "const { waitForNewMultiVerseTab } = require('./extension-test-helpers');",
      'function onFailure() {}',
      'function shadowed(waitForNewMultiVerseTab) { waitForNewMultiVerseTab({}, []).catch(onFailure); }',
      'waitForNewMultiVerseTab({}, []).catch(onFailure);'
    ].join('\n')
  });
  const shadowSites = shadowed.dynamicSites.filter(item =>
    item.file === 'tests/browser/commonjs-promise-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(shadowSites.length, 2, JSON.stringify(shadowSites));
  assert.equal(shadowSites.filter(item => item.certainty.startsWith('resolved-')).length, 1,
    JSON.stringify(shadowSites));
  assert.equal(shadowSites.filter(item =>
    item.certainty === 'unresolved-opaque-thenable-callback-owner').length, 1,
    JSON.stringify(shadowSites));

  const thenable = run({
    'tests/browser/extension-test-helpers.js': [
      'function waitForNewMultiVerseTab(extensionWorker, beforeIds) { return { catch(callback) { return callback(); } }; }',
      'module.exports = { waitForNewMultiVerseTab };'
    ].join('\n'),
    'tests/browser/commonjs-promise-provenance.spec.js': [
      "const { waitForNewMultiVerseTab } = require('./extension-test-helpers');",
      'function onFailure() {}',
      'waitForNewMultiVerseTab({}, []).catch(onFailure);'
    ].join('\n')
  });
  const thenableSite = thenable.dynamicSites.find(item =>
    item.file === 'tests/browser/commonjs-promise-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(thenableSite?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(thenableSite));

  const replacedExport = run({
    'tests/browser/extension-test-helpers.js': [
      'async function waitForNewMultiVerseTab(extensionWorker, beforeIds) { return null; }',
      'module.exports = { waitForNewMultiVerseTab };',
      'module.exports = {};'
    ].join('\n'),
    'tests/browser/commonjs-promise-provenance.spec.js': [
      "const { waitForNewMultiVerseTab } = require('./extension-test-helpers');",
      'function onFailure() {}',
      'waitForNewMultiVerseTab({}, []).catch(onFailure);'
    ].join('\n')
  });
  const replacedSite = replacedExport.dynamicSites.find(item =>
    item.file === 'tests/browser/commonjs-promise-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(replacedSite?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(replacedSite));

  const shadowedModule = run({
    'tests/browser/extension-test-helpers.js': [
      'const module = { exports: {} };',
      'async function waitForNewMultiVerseTab(extensionWorker, beforeIds) { return null; }',
      'module.exports = { waitForNewMultiVerseTab };'
    ].join('\n'),
    'tests/browser/commonjs-promise-provenance.spec.js': [
      "const { waitForNewMultiVerseTab } = require('./extension-test-helpers');",
      'function onFailure() {}',
      'waitForNewMultiVerseTab({}, []).catch(onFailure);'
    ].join('\n')
  });
  const shadowedModuleSite = shadowedModule.dynamicSites.find(item =>
    item.file === 'tests/browser/commonjs-promise-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(shadowedModuleSite?.certainty, 'unresolved-opaque-thenable-callback-owner',
    JSON.stringify(shadowedModuleSite));

  const shadowedRequire = run({
    'tests/browser/extension-test-helpers.js': [
      'async function waitForNewMultiVerseTab(extensionWorker, beforeIds) { return null; }',
      'module.exports = { waitForNewMultiVerseTab };'
    ].join('\n'),
    'tests/browser/commonjs-promise-provenance.spec.js': [
      'function require() { return { waitForNewMultiVerseTab() { return { catch(callback) { return callback(); } }; } }; }',
      "const { waitForNewMultiVerseTab } = require('./extension-test-helpers');",
      'function onFailure() {}',
      'waitForNewMultiVerseTab({}, []).catch(onFailure);'
    ].join('\n')
  });
  const shadowedRequireSite = shadowedRequire.dynamicSites.find(item =>
    item.file === 'tests/browser/commonjs-promise-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(shadowedRequireSite?.certainty, 'unresolved-opaque-thenable-callback-owner',
    JSON.stringify(shadowedRequireSite));

  for (const result of [mutable, shadowed, thenable, replacedExport, shadowedModule, shadowedRequire]) {
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('recognizes native Promise returns from unique top-level async manifest-worker functions', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': [
      'async function recoverConfiguredTabsOnStartup() { return true; }',
      'async function unregisterRuntimeContentScriptForPattern(pattern) { return false; }'
    ].join('\n'),
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n'),
    'tests/browser/worker-async-global-promises.spec.js': [
      'const { test } = require("./fixtures");',
      'test("async worker globals return native Promises", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(async () => {',
      '    function onFailure() {}',
      '    await recoverConfiguredTabsOnStartup().catch(onFailure);',
      '    await unregisterRuntimeContentScriptForPattern("https://example.com/*").catch(onFailure);',
      '  });',
      '});'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'tests/browser/worker-async-global-promises.spec.js' &&
    item.kind === 'external-callback-registration' && item.callback === 'onFailure');
  assert.equal(sites.length, 2, JSON.stringify(sites));
  assert.ok(sites.every(item => item.certainty.startsWith('resolved-')), JSON.stringify(sites));

  const directBase = run({
    'tests/browser/direct-playwright-fixture.spec.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({});',
      'function onFailure() {}',
      'test("direct base fixture", async ({ page }) => {',
      '  page.close().catch(onFailure);',
      '});'
    ].join('\n')
  });
  const directSite = directBase.dynamicSites.find(item =>
    item.file === 'tests/browser/direct-playwright-fixture.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.ok(directSite?.certainty.startsWith('resolved-'), JSON.stringify(directSite));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(directBase.parseErrors.length, 0, JSON.stringify(directBase.parseErrors));
});

test('does not bridge shadowed, duplicate, or reassigned async manifest-worker functions', () => {
  const fixtureFiles = {
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n')
  };
  const shadowed = run({
    ...fixtureFiles,
    'extension/background.js': [
      'async function recoverConfiguredTabsOnStartup() { return true; }'
    ].join('\n'),
    'tests/browser/worker-async-global-promises.spec.js': [
      'const { test } = require("./fixtures");',
      'test("local shadow", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(async () => {',
      '    function onFailure() {}',
      '    const recoverConfiguredTabsOnStartup = () => ({ catch(callback) { return callback(); } });',
      '    await recoverConfiguredTabsOnStartup().catch(onFailure);',
      '  });',
      '});'
    ].join('\n')
  });
  const duplicate = run({
    ...fixtureFiles,
    'extension/background.js': [
      'async function recoverConfiguredTabsOnStartup() { return true; }',
      'async function recoverConfiguredTabsOnStartup() { return false; }'
    ].join('\n'),
    'tests/browser/worker-async-global-promises.spec.js': [
      'const { test } = require("./fixtures");',
      'test("duplicate worker declaration", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(async () => {',
      '    function onFailure() {}',
      '    await recoverConfiguredTabsOnStartup().catch(onFailure);',
      '  });',
      '});'
    ].join('\n')
  });
  const reassigned = run({
    ...fixtureFiles,
    'extension/background.js': [
      'async function recoverConfiguredTabsOnStartup() { return true; }',
      'recoverConfiguredTabsOnStartup = function() { return { catch(callback) { return callback(); } }; };'
    ].join('\n'),
    'tests/browser/worker-async-global-promises.spec.js': [
      'const { test } = require("./fixtures");',
      'test("reassigned worker declaration", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(async () => {',
      '    function onFailure() {}',
      '    await recoverConfiguredTabsOnStartup().catch(onFailure);',
      '  });',
      '});'
    ].join('\n')
  });
  for (const result of [shadowed, duplicate, reassigned]) {
    const site = result.dynamicSites.find(item =>
      item.file === 'tests/browser/worker-async-global-promises.spec.js' &&
      item.kind === 'external-callback-registration' && item.callback === 'onFailure');
    assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('resolves Playwright Promise methods only through verified built-in fixture and value provenance', () => {
  const result = run({
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/playwright-promise-provenance.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'test("verified Playwright receiver types", async ({ page, context }) => {',
      '  page.goto("https://example.com").catch(onFailure);',
      '  page.evaluate(() => true).catch(onFailure);',
      '  page.close().catch(onFailure);',
      '  context.newPage().catch(onFailure);',
      '  const observer = await context.newPage();',
      '  observer.goto("https://example.com").catch(onFailure);',
      '  observer.evaluate(() => true).catch(onFailure);',
      '  observer.close().catch(onFailure);',
      '  const browser = context.browser();',
      '  browser.newBrowserCDPSession().catch(onFailure);',
      '  const cdp = await browser.newBrowserCDPSession();',
      '  cdp.send("Target.getTargets").catch(onFailure);',
      '  cdp.detach().catch(onFailure);',
      '  page.waitForFunction(() => true).catch(onFailure);',
      '  page.waitForLoadState("domcontentloaded").catch(onFailure);',
      '  page.screenshot().catch(onFailure);',
      '  context.waitForEvent("serviceworker").catch(onFailure);',
      '  const button = page.getByRole("button");',
      '  button.isVisible().catch(onFailure);',
      '  const locator = page.locator("button");',
      '  locator.waitFor().catch(onFailure);',
      '  page?.close().catch(onFailure);',
      '});'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'tests/browser/playwright-promise-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(sites.length, 17, JSON.stringify(sites));
  assert.ok(sites.every(item => item.certainty.startsWith('resolved-')), JSON.stringify(sites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not infer Playwright Promise contracts from same-named local or reassigned receivers', () => {
  const fixtures = {
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});',
      'module.exports = { test };'
    ].join('\n')
  };
  const shadowed = run({
    ...fixtures,
    'tests/browser/playwright-promise-provenance.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'test("local page shadow", async ({ page }) => {',
      '  function useLocal(page) { page.close().catch(onFailure); }',
      '});'
    ].join('\n')
  });
  const reassigned = run({
    ...fixtures,
    'tests/browser/playwright-promise-provenance.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'test("reassigned page value", async ({ context }) => {',
      '  let observer;',
      '  observer = await context.newPage();',
      '  observer = { close() { return { catch(callback) { return callback(); } }; } };',
      '  observer.close().catch(onFailure);',
      '});'
    ].join('\n')
  });
  const unverifiedImport = run({
    'tests/browser/playwright-promise-provenance.spec.js': [
      'const test = (name, callback) => callback({ page: { close() { return { catch(callback) { return callback(); } }; } } });',
      'function onFailure() {}',
      'test("custom test-like wrapper", async ({ page }) => {',
      '  page.close().catch(onFailure);',
      '});'
    ].join('\n')
  });
  for (const result of [shadowed, reassigned, unverifiedImport]) {
    const site = result.dynamicSites.find(item =>
      item.file === 'tests/browser/playwright-promise-provenance.spec.js' &&
      item.kind === 'external-callback-registration' && item.expression === '.catch' &&
      item.callback === 'onFailure');
    assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('keeps direct Playwright base.extend inference conservative across shadowing and reassignment', () => {
  const make = (lines) => run({
    'tests/browser/direct-playwright-fixture.spec.js': lines
  });
  const shadowedRequire = make([
    "const { test: base } = require('@playwright/test');",
    'function require() { return { test: { extend() { return function() {}; } } }; }',
    'const test = base.extend({});',
    'function onFailure() {}',
    'test("shadowed require", async ({ page }) => { page.close().catch(onFailure); });'
  ].join('\n'));
  const reassignedBase = make([
    "const { test: base } = require('@playwright/test');",
    'base = function() {};',
    'const test = base.extend({});',
    'function onFailure() {}',
    'test("reassigned base", async ({ page }) => { page.close().catch(onFailure); });'
  ].join('\n'));
  const reassignedDerivedTest = make([
    "const { test: base } = require('@playwright/test');",
    'const test = base.extend({});',
    'test = function() {};',
    'function onFailure() {}',
    'test("reassigned derived test", async ({ page }) => { page.close().catch(onFailure); });'
  ].join('\n'));
  for (const result of [shadowedRequire, reassignedBase, reassignedDerivedTest]) {
    const site = result.dynamicSites.find(item =>
      item.file === 'tests/browser/direct-playwright-fixture.spec.js' &&
      item.kind === 'external-callback-registration' && item.expression === '.catch' &&
      item.callback === 'onFailure');
    assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('traces BrowserType launch results and unanimous Playwright helper parameter types', () => {
  const result = run({
    'scripts/playwright-browser-type.js': [
      "const { chromium } = require('@playwright/test');",
      'function launch() { return chromium.launchPersistentContext("/tmp/profile"); }',
      'async function inspectContext(context) {',
      '  const page = await context.newPage();',
      '  page.screenshot().catch(onFailure);',
      '  page.close().catch(onFailure);',
      '}',
      'function onFailure() {}',
      'async function run() {',
      '  const context = await launch();',
      '  context.waitForEvent("serviceworker").catch(onFailure);',
      '  context.close().catch(onFailure);',
      '  await inspectContext(context);',
      '}'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'scripts/playwright-browser-type.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(sites.length, 4, JSON.stringify(sites));
  assert.ok(sites.every(item => item.certainty.startsWith('resolved-')), JSON.stringify(sites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not infer BrowserType or helper parameter types from shadowed or disagreeing callsites', () => {
  const shadowed = run({
    'scripts/playwright-browser-type.js': [
      'const chromium = { launchPersistentContext() { return { close() { return { catch(callback) { return callback(); } }; } }; } };',
      'function onFailure() {}',
      'async function run() {',
      '  const context = await chromium.launchPersistentContext("/tmp/profile");',
      '  context.close().catch(onFailure);',
      '}'
    ].join('\n')
  });
  const disagreeing = run({
    'scripts/playwright-browser-type.js': [
      "const { chromium } = require('@playwright/test');",
      'function onFailure() {}',
      'function closeContext(context) { context.close().catch(onFailure); }',
      'const realContext = chromium.launchPersistentContext("/tmp/profile");',
      'closeContext(realContext);',
      'closeContext({ close() { return { catch(callback) { return callback(); } }; } });'
    ].join('\n')
  });
  for (const result of [shadowed, disagreeing]) {
    const site = result.dynamicSites.find(item =>
      item.file === 'scripts/playwright-browser-type.js' &&
      item.kind === 'external-callback-registration' && item.expression === '.catch' &&
      item.callback === 'onFailure');
    assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('verifies local Playwright context and page fixture producers before typing overridden fixtures', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/local-playwright-fixtures.spec.js');",
    'tests/browser/local-playwright-fixtures.spec.js': [
      "const { test: base, chromium } = require('@playwright/test');",
      'const test = base.extend({',
      '  context: async ({}, use) => { const context = await chromium.launchPersistentContext("", {}); await use(context); await context.close(); },',
      '  page: async ({ context }, use) => { const page = await context.newPage(); await use(page); await page.close().catch(onFailure); }',
      '});',
      'function onFailure() {}',
      'test("verified local fixtures", async ({ page, context }) => {',
      '  page.close().catch(onFailure);',
      '  context.close().catch(onFailure);',
      '  const button = page.locator("#button");',
      '  button.isVisible().catch(onFailure);',
      '});'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'tests/browser/local-playwright-fixtures.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(sites.length, 4, JSON.stringify({sites,uncertainty:result.uncertainty}));
  assert.ok(sites.every(item => item.certainty.startsWith('resolved-')), JSON.stringify(sites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps custom local Playwright page and context fixture values opaque when their producers are not proven', () => {
  const customPage = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/local-playwright-fixtures.spec.js');",
    'tests/browser/local-playwright-fixtures.spec.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  page: async ({}, use) => { await use({ close() { return { catch(callback) { return callback(); } }; } }); }',
      '});',
      'const onFailure = globalThis.onFailure;',
      'test("custom page fixture", async ({ page }) => { page.close().catch(onFailure); });'
    ].join('\n')
  });
  const customContext = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/local-playwright-fixtures.spec.js');",
    'tests/browser/local-playwright-fixtures.spec.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  context: async ({}, use) => { await use({ newPage() { return { close() { return { catch(callback) { return callback(); } }; } }; } }); },',
      '  page: async ({ context }, use) => { const page = await context.newPage(); await use(page); }',
      '});',
      'const onFailure = globalThis.onFailure;',
      'test("custom context fixture", async ({ page }) => { page.close().catch(onFailure); });'
    ].join('\n')
  });
  for (const result of [customPage, customContext]) {
    const site = result.dynamicSites.find(item =>
      item.file === 'tests/browser/local-playwright-fixtures.spec.js' &&
      item.kind === 'external-callback-registration' && item.expression === '.catch');
    assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('recognizes Blob.text native Promises only behind an unshadowed Blob instance guard', () => {
  const positive = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/blob-text-provenance.spec.js');",
    'tests/browser/blob-text-provenance.spec.js': [
      "const { test } = require('@playwright/test');",
      'test("Blob text provenance", async ({ page }) => {',
      '  await page.addInitScript(() => {',
      '    const originalCreateObjectURL = URL.createObjectURL.bind(URL);',
      '    URL.createObjectURL = blob => {',
      '      if (blob instanceof Blob && blob.type === "application/json") {',
      '        function onText() {}',
      '        blob.text().then(onText);',
      '      }',
      '      return originalCreateObjectURL(blob);',
      '    };',
      '  });',
      '});'
    ].join('\n')
  });
  const native = positive.dynamicSites.find(item =>
    item.file === 'tests/browser/blob-text-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.then' &&
    item.callback === 'onText');
  assert.ok(native?.certainty.startsWith('resolved-'), JSON.stringify({native,uncertainty:positive.uncertainty}));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));

  const negatives = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/blob-text-provenance.spec.js');",
    'tests/browser/blob-text-provenance.spec.js': [
      "const { test } = require('@playwright/test');",
      'test("Blob negative provenance", async ({ page }) => {',
      '  function onText() {}',
      '  const Blob = class {};',
      '  const blob = { text() { return { then(callback) { callback(); } }; } };',
      '  if (blob instanceof Blob) blob.text().then(onText);',
      '});'
    ].join('\n'),
    'tests/browser/blob-text-mutated.spec.js': [
      'Blob.prototype.text = function() { return { then() {} }; };',
      'function readBlob(blob) {',
      '  if (blob instanceof Blob) {',
      '    function onText() {}',
      '    blob.text().then(onText);',
      '  }',
      '}'
    ].join('\n')
  });
  assert.ok(negatives.uncertainty.some(item =>
    item.file === 'tests/browser/blob-text-provenance.spec.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'));
  assert.ok(negatives.uncertainty.some(item =>
    item.file === 'tests/browser/blob-text-mutated.spec.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'));
  assert.equal(negatives.parseErrors.length, 0, JSON.stringify(negatives.parseErrors));
});


test('narrows single-assignment nullable Playwright Page cleanup handles only inside positive guards', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/page-cleanup-narrowing.spec.js');",
    'tests/browser/page-cleanup-narrowing.spec.js': [
      "const { test } = require('@playwright/test');",
      'test("nullable Page cleanup", async ({ context }) => {',
      '  let observer;',
      '  observer = await context.newPage();',
      '  let cleanupPage;',
      '  cleanupPage = observer || await context.newPage().catch(() => null);',
      '  function onCleanupFailure() {}',
      '  if (cleanupPage) {',
      '    cleanupPage.goto("about:blank").catch(onCleanupFailure);',
      '    cleanupPage.evaluate(() => true).catch(onCleanupFailure);',
      '    cleanupPage.close().catch(onCleanupFailure);',
      '  }',
      '  cleanupPage.goto("about:blank").catch(onCleanupFailure);',
      '});'
    ].join('\n')
  });
  const cleanupSites = result.dynamicSites.filter(item =>
    item.file === 'tests/browser/page-cleanup-narrowing.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onCleanupFailure');
  const guarded = cleanupSites.filter(item => [9, 10, 11].includes(item.line));
  assert.equal(guarded.length, 3, JSON.stringify(cleanupSites));
  assert.ok(guarded.every(item => item.certainty.startsWith('resolved-')), JSON.stringify(guarded));
  const unguarded = cleanupSites.find(item => item.line === 13);
  assert.equal(unguarded?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(unguarded));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('propagates Playwright types through exact helper object returns and destructuring', () => {
  const result = run({
    'scripts/playwright-object-provenance.js': [
      "const { chromium } = require('@playwright/test');",
      'function onFailure() {}',
      'async function launchBrowser() {',
      '  const context = await chromium.launchPersistentContext("/tmp/profile");',
      '  return { context };',
      '}',
      'async function openPopupDocumentForInspection(context) {',
      '  const target = await context.newPage();',
      '  const popup = await context.newPage();',
      '  return { target, popup };',
      '}',
      'async function run() {',
      '  const launched = await launchBrowser();',
      '  const { context } = launched;',
      '  const ordinary = await openPopupDocumentForInspection(context);',
      '  ordinary.popup.close().catch(onFailure);',
      '  ordinary.target.close().catch(onFailure);',
      '  const page = ordinary.popup;',
      '  page.evaluate(() => true).catch(onFailure);',
      '}'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'scripts/playwright-object-provenance.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(sites.length, 3, JSON.stringify(sites));
  assert.ok(sites.every(item => item.certainty.startsWith('resolved-')), JSON.stringify(sites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not propagate Playwright object properties from multiple or mutable helper returns', () => {
  const multipleReturns = run({
    'scripts/playwright-object-provenance.js': [
      "const { chromium } = require('@playwright/test');",
      'function onFailure() {}',
      'async function launchBrowser() { return { context: await chromium.launchPersistentContext("/tmp/profile") }; }',
      'async function openPage(context, choose) {',
      '  if (choose) return { page: await context.newPage() };',
      '  return { page: { close() { return { catch(callback) { return callback(); } }; } } };',
      '}',
      'async function run() {',
      '  const launched = await launchBrowser();',
      '  const result = await openPage(launched.context, true);',
      '  result.page.close().catch(onFailure);',
      '}'
    ].join('\n')
  });
  const mutableDestructure = run({
    'scripts/playwright-object-provenance.js': [
      "const { chromium } = require('@playwright/test');",
      'function onFailure() {}',
      'async function launchBrowser() { return { context: await chromium.launchPersistentContext("/tmp/profile") }; }',
      'async function run() {',
      '  const launched = await launchBrowser();',
      '  let { context } = launched;',
      '  context = { close() { return { catch(callback) { return callback(); } }; } };',
      '  context.close().catch(onFailure);',
      '}'
    ].join('\n')
  });
  for (const result of [multipleReturns, mutableDestructure]) {
    const site = result.dynamicSites.find(item =>
      item.file === 'scripts/playwright-object-provenance.js' &&
      item.kind === 'external-callback-registration' && item.expression === '.catch' &&
      item.callback === 'onFailure');
    assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('recognizes only the exact shared extensionStorage fixture async set and clear Promise methods', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/extension-storage-promise.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  extensionStorage: async ({ extensionWorker }, use) => {',
      '    await use({',
      '      set: async values => extensionWorker.evaluate(async data => chrome.storage.local.set(data), values),',
      '      clear: async () => extensionWorker.evaluate(async () => chrome.storage.local.clear())',
      '    });',
      '  }',
      '});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/extension-storage-promise.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'test("verified extension storage fixture", async ({ extensionStorage }) => {',
      '  extensionStorage.set({ masterEnabled: false }).catch(onFailure);',
      '  extensionStorage.clear().catch(onFailure);',
      '});'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'tests/browser/extension-storage-promise.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(sites.length, 2, JSON.stringify({sites,uncertainty:result.uncertainty}));
  assert.ok(sites.every(item => item.certainty.startsWith('resolved-')), JSON.stringify(sites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not infer extensionStorage Promise methods from a custom thenable fixture or a mutated parameter', () => {
  const custom = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/extension-storage-promise.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  extensionStorage: async ({ extensionWorker }, use) => {',
      '    await use({ set: values => ({ catch(callback) { return callback(values); } }), clear: () => ({ catch(callback) { return callback(); } }) });',
      '  }',
      '});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/extension-storage-promise.spec.js': [
      "const { test } = require('./fixtures');",
      'const onFailure = globalThis.onFailure;',
      'test("custom storage thenable", async ({ extensionStorage }) => {',
      '  extensionStorage.set({ masterEnabled: false }).catch(onFailure);',
      '});'
    ].join('\n')
  });
  const mutated = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/extension-storage-promise.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  extensionStorage: async ({ extensionWorker }, use) => {',
      '    await use({ set: async values => extensionWorker.evaluate(data => chrome.storage.local.set(data), values), clear: async () => extensionWorker.evaluate(() => chrome.storage.local.clear()) });',
      '  }',
      '});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/extension-storage-promise.spec.js': [
      "const { test } = require('./fixtures');",
      'const onFailure = globalThis.onFailure;',
      'test("mutated storage parameter", async ({ extensionStorage }) => {',
      '  extensionStorage.set = () => ({ catch(callback) { return callback(); } });',
      '  extensionStorage.set({ masterEnabled: false }).catch(onFailure);',
      '});'
    ].join('\n')
  });
  for (const result of [custom, mutated]) {
    const site = result.dynamicSites.find(item =>
      item.file === 'tests/browser/extension-storage-promise.spec.js' &&
      item.kind === 'external-callback-registration' && item.expression === '.catch');
    assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});


test('tracks homogeneous Playwright pages through array filter/map and bounded push/for-of flows', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/page-array-provenance.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({ extensionWorker: async ({ context }, use) => { let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent("serviceworker"); await use(worker); } });',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/page-array-provenance.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'test("homogeneous page array literal", async ({ context }) => {',
      '  const first = await context.newPage();',
      '  const second = await context.newPage();',
      '  await Promise.all([first, second].filter(Boolean).map(page => page.close().catch(onFailure)));',
      '});',
      'test("homogeneous mutable page array", async ({ context }) => {',
      '  const openedPages = [];',
      '  const targetPage = await context.newPage();',
      '  openedPages.push(targetPage);',
      '  for (const page of openedPages) page.close().catch(onFailure);',
      '  openedPages.pop();',
      '});'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'tests/browser/page-array-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(sites.length, 2, JSON.stringify({sites,uncertainty:result.uncertainty}));
  assert.ok(sites.every(item => item.certainty.startsWith('resolved-')), JSON.stringify(sites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps heterogeneous Playwright page arrays opaque instead of assigning a misleading element type', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/page-array-provenance.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({ extensionWorker: async ({ context }, use) => { let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent("serviceworker"); await use(worker); } });',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/page-array-provenance.spec.js': [
      "const { test } = require('./fixtures');",
      'const onFailure = globalThis.onFailure;',
      'test("heterogeneous array literal", async ({ context }) => {',
      '  const page = await context.newPage();',
      '  const mixed = [page, { close() { return { catch(callback) { return callback(); } }; } }];',
      '  mixed.map(item => item.close().catch(onFailure));',
      '});',
      'test("heterogeneous mutable array", async ({ context }) => {',
      '  const pages = [];',
      '  pages.push(await context.newPage());',
      '  pages.push({ close() { return { catch(callback) { return callback(); } }; } });',
      '  for (const item of pages) item.close().catch(onFailure);',
      '});'
    ].join('\n')
  });
  const sites = result.dynamicSites.filter(item =>
    item.file === 'tests/browser/page-array-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch');
  assert.equal(sites.length, 2, JSON.stringify({sites,uncertainty:result.uncertainty}));
  assert.ok(sites.every(item => item.certainty === 'unresolved-opaque-thenable-callback-owner'), JSON.stringify(sites));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces BrowserContext through an immutable arrow launch helper and a single let assignment', () => {
  const positive = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('./playwright-context-assignment.js');",
    'playwright-context-assignment.js': [
      "const { chromium } = require('@playwright/test');",
      'const launch = () => chromium.launchPersistentContext("/tmp/profile");',
      'function onFailure() {}',
      'async function run() {',
      '  let browserContext;',
      '  try { browserContext = await launch(); }',
      '  finally { await browserContext?.close().catch(onFailure); }',
      '}',
      'run();'
    ].join('\n')
  });
  const positiveSite = positive.dynamicSites.find(item =>
    item.file === 'playwright-context-assignment.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.ok(positiveSite?.certainty.startsWith('resolved-'), JSON.stringify({positiveSite,uncertainty:positive.uncertainty}));

  const negative = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('./playwright-context-assignment.js');",
    'playwright-context-assignment.js': [
      'const launch = () => ({ close() { return { catch(callback) { return callback(); } }; } });',
      'function onFailure() {}',
      'async function run() {',
      '  let browserContext;',
      '  try { browserContext = await launch(); }',
      '  finally { await browserContext?.close().catch(onFailure); }',
      '}',
      'run();'
    ].join('\n')
  });
  const negativeSite = negative.dynamicSites.find(item =>
    item.file === 'playwright-context-assignment.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(negativeSite?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(negativeSite));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));
  assert.equal(negative.parseErrors.length, 0, JSON.stringify(negative.parseErrors));
});


test('traces nested Playwright test-local BrowserType arrow launch helpers into optional cleanup', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/browser-context-assignment.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/browser-context-assignment.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'test("nested arrow launch helper", async ({ extensionPath }) => {',
      "  const { chromium } = require('@playwright/test');",
      '  const launch = () => chromium.launchPersistentContext("/tmp/profile", {});',
      '  let browserContext;',
      '  try { browserContext = await launch(); }',
      '  finally { await browserContext?.close().catch(onFailure); }',
      '});'
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'tests/browser/browser-context-assignment.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.ok(site?.certainty.startsWith('resolved-'), JSON.stringify({site,uncertainty:result.uncertainty}));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces optional Playwright Page close through one Page assignment and literal-null cleanup', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/nullable-page-cleanup.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({ extensionWorker: async ({ context }, use) => { let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent("serviceworker"); await use(worker); } });',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/nullable-page-cleanup.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'test("nullable Page close", async ({ context }) => {',
      '  let popup;',
      '  popup = await context.newPage();',
      '  await popup.goto("chrome-extension://example/popup.html");',
      '  await popup.evaluate(() => true);',
      '  await popup.close();',
      '  popup = null;',
      '  await popup?.close().catch(onFailure);',
      '});'
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'tests/browser/nullable-page-cleanup.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.ok(site?.certainty.startsWith('resolved-'), JSON.stringify({site,uncertainty:result.uncertainty}));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not infer optional Page cleanup after unknown replacement or reference escape', () => {
  const replaced = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/nullable-page-cleanup.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({ extensionWorker: async ({ context }, use) => { let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent("serviceworker"); await use(worker); } });',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/nullable-page-cleanup.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'function unknownPage() { return globalThis.page; }',
      'test("replaced nullable Page", async ({ context }) => {',
      '  let popup;',
      '  popup = await context.newPage();',
      '  popup = unknownPage();',
      '  await popup?.close().catch(onFailure);',
      '});'
    ].join('\n')
  });
  const escaped = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/nullable-page-cleanup.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({ extensionWorker: async ({ context }, use) => { let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent("serviceworker"); await use(worker); } });',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/nullable-page-cleanup.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'function retain(value) { globalThis.retained = value; }',
      'test("escaped nullable Page", async ({ context }) => {',
      '  let popup;',
      '  popup = await context.newPage();',
      '  retain(popup);',
      '  popup = null;',
      '  await popup?.close().catch(onFailure);',
      '});'
    ].join('\n')
  });
  for (const candidate of [replaced, escaped]) {
    const site = candidate.dynamicSites.find(item =>
      item.file === 'tests/browser/nullable-page-cleanup.spec.js' &&
      item.kind === 'external-callback-registration' && item.expression === '.catch' &&
      item.callback === 'onFailure');
    assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
    assert.equal(candidate.parseErrors.length, 0, JSON.stringify(candidate.parseErrors));
  }
});


test('scopes Chrome Promise API mutation to the exact executeScript function realm', () => {
  const positive = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/chrome-api-realm-provenance.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({ extensionWorker: async ({ context }, use) => { let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent("serviceworker"); await use(worker); } });',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/chrome-api-realm-provenance.spec.js': [
      "const { test } = require('./fixtures');",
      'test("isolated executeScript API replacement", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    function onWorkerRead() {}',
      '    chrome.storage.local.get({pageSelectionButtonSites:{}}).then(onWorkerRead);',
      '    chrome.scripting.executeScript({',
      '      target:{tabId:1},',
      '      func:() => { chrome.storage.local.get = function() { return {then(callback) { callback({}); }}; }; }',
      '    });',
      '  });',
      '  await extensionWorker.evaluate(() => chrome.scripting.executeScript({',
      '    target:{tabId:1},',
      '    func:() => {',
      '      function onBoundRead() {}',
      '      const originalGet = chrome.storage.local.get.bind(chrome.storage.local);',
      '      chrome.storage.local.get = function() { return {then(callback) { callback({}); }}; };',
      '      globalThis.__blbRestoreSettingsGet = () => { chrome.storage.local.get = originalGet; };',
      '      originalGet({pageSelectionButtonSites:{}}).then(onBoundRead);',
      '    }',
      '  }));',
      '});'
    ].join('\n')
  });
  const positiveSites = positive.dynamicSites.filter(item =>
    item.file === 'tests/browser/chrome-api-realm-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.then' &&
    ['onWorkerRead', 'onBoundRead'].includes(item.callback));
  assert.equal(positiveSites.length, 2, JSON.stringify({positiveSites,uncertainty:positive.uncertainty}));
  assert.ok(positiveSites.every(item => item.certainty.startsWith('resolved-')), JSON.stringify(positiveSites));

  const negative = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/chrome-api-realm-provenance.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({ extensionWorker: async ({ context }, use) => { let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent("serviceworker"); await use(worker); } });',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/chrome-api-realm-provenance.spec.js': [
      "const { test } = require('./fixtures');",
      'test("same-realm API replacement", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => {',
      '    function onWorkerRead() {}',
      '    chrome.storage.local.get = function() { return {then(callback) { callback({}); }}; };',
      '    chrome.storage.local.get({pageSelectionButtonSites:{}}).then(onWorkerRead);',
      '  });',
      '});'
    ].join('\n')
  });
  assert.ok(negative.uncertainty.some(item =>
    item.file === 'tests/browser/chrome-api-realm-provenance.spec.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({dynamicSites:negative.dynamicSites,uncertainty:negative.uncertainty}));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));
  assert.equal(negative.parseErrors.length, 0, JSON.stringify(negative.parseErrors));
});


test('keeps bound Chrome API aliases opaque when they escape beyond calls and exact restoration', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/chrome-api-realm-provenance.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({ extensionWorker: async ({ context }, use) => { let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent("serviceworker"); await use(worker); } });',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/chrome-api-realm-provenance.spec.js': [
      "const { test } = require('./fixtures');",
      'test("escaped bound API alias", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(() => chrome.scripting.executeScript({',
      '    target:{tabId:1},',
      '    func:() => {',
      '      function onBoundRead() {}',
      '      const originalGet = chrome.storage.local.get.bind(chrome.storage.local);',
      '      globalThis.retainBoundApi = originalGet;',
      '      originalGet({pageSelectionButtonSites:{}}).then(onBoundRead);',
      '    }',
      '  }));',
      '});'
    ].join('\n')
  });
  assert.ok(result.uncertainty.some(item =>
    item.file === 'tests/browser/chrome-api-realm-provenance.spec.js' &&
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify({dynamicSites:result.dynamicSites,uncertainty:result.uncertainty}));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces manifest-worker injection-lock Map Promises only in tests without custom thenable overrides', () => {
  const manifest = JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } });
  const worker = [
    'const contentScriptInjectionLocks = new Map();',
    'async function startActivation(tabId) {',
    '  const operation = (async () => true)();',
    '  contentScriptInjectionLocks.set(tabId, operation);',
    '  try { return await operation; }',
    '  finally { if (contentScriptInjectionLocks.get(tabId) === operation) contentScriptInjectionLocks.delete(tabId); }',
    '}'
  ].join('\n');
  const fixture = [
    "const { test: base } = require('@playwright/test');",
    'const test = base.extend({ extensionWorker: async ({ context }, use) => { let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent("serviceworker"); await use(worker); } });',
    'module.exports = { test };'
  ].join('\n');
  const positive = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' }, devDependencies: { '@playwright/test': '1.52.0' } }),
    'scripts/main.js': "require('../tests/browser/injection-lock-map-provenance.spec.js');",
    'extension/manifest.json': manifest,
    'extension/background.js': worker,
    'tests/browser/fixtures.js': fixture,
    'tests/browser/injection-lock-map-provenance.spec.js': [
      "const { test } = require('./fixtures');",
      'test("native injection lock Map values", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(id => {',
      '    const pending = contentScriptInjectionLocks.get(id);',
      '    if (pending) pending.catch(() => {});',
      '    Promise.all([...contentScriptInjectionLocks.values()].map(operation => operation.catch(() => {})));',
      '  }, 7);',
      '});'
    ].join('\n')
  });
  const positiveSites = positive.dynamicSites.filter(item =>
    item.file === 'tests/browser/injection-lock-map-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression.endsWith('.catch'));
  assert.equal(positiveSites.length, 2, JSON.stringify({positiveSites,allSites:positive.dynamicSites,parseErrors:positive.parseErrors,uncertainty:positive.uncertainty}));
  assert.ok(positiveSites.every(item => item.certainty.startsWith('resolved-')), JSON.stringify(positiveSites));

  const negative = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' }, devDependencies: { '@playwright/test': '1.52.0' } }),
    'scripts/main.js': "require('../tests/browser/injection-lock-map-provenance.spec.js');",
    'extension/manifest.json': manifest,
    'extension/background.js': worker,
    'tests/browser/fixtures.js': fixture,
    'tests/browser/injection-lock-map-provenance.spec.js': [
      "const { test } = require('./fixtures');",
      'test("custom injection lock thenable", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(id => {',
      '    const trackedLock = {catch(callback) { callback(); }};',
      '    contentScriptInjectionLocks.set(id, trackedLock);',
      '    const pending = contentScriptInjectionLocks.get(id);',
      '    if (pending) pending.catch(() => {});',
      '  }, 7);',
      '});'
    ].join('\n')
  });
  const negativeSite = negative.dynamicSites.find(item =>
    item.file === 'tests/browser/injection-lock-map-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression.endsWith('.catch'));
  assert.equal(negativeSite?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(negativeSite));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));
  assert.equal(negative.parseErrors.length, 0, JSON.stringify(negative.parseErrors));
});


test('connects the real lifecycle-test Map insertion and forwarding methods to the production listener', () => {
  const manifest = JSON.stringify({ manifest_version: 3, background: { service_worker: 'background.js' } });
  const productionWorker = fs.readFileSync(path.resolve(__dirname, '../extension/background.js'), 'utf8');
  const lifecycleTest = fs.readFileSync(path.resolve(__dirname, '../tests/browser/service-worker-lifecycle.spec.js'), 'utf8');
  const fixtures = fs.readFileSync(path.resolve(__dirname, '../tests/browser/fixtures.js'), 'utf8');
  const thenLine = lifecycleTest.slice(0, lifecycleTest.indexOf('return gate.then(onFulfilled, onRejected);')).split('\n').length;
  const catchLine = lifecycleTest.slice(0, lifecycleTest.indexOf('return gate.catch(onRejected);')).split('\n').length;
  const runCase = (workerSource = productionWorker, testSource = lifecycleTest) => run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' }, devDependencies: { '@playwright/test': '1.52.0' } }),
    'scripts/main.js': "require('../tests/browser/service-worker-lifecycle.spec.js');",
    'extension/manifest.json': manifest,
    'extension/background.js': workerSource,
    'tests/browser/fixtures.js': fixtures,
    'tests/browser/service-worker-lifecycle.spec.js': testSource
  });
  const positive = runCase();
  const positiveGateSites = positive.dynamicSites.filter(item =>
    item.file === 'tests/browser/service-worker-lifecycle.spec.js' &&
    item.kind === 'external-callback-registration' &&
    (item.line === thenLine || item.line === catchLine) &&
    (item.expression === 'gate.then' || item.expression === 'gate.catch'));
  assert.equal(positiveGateSites.length, 3,
    JSON.stringify({thenLine,catchLine,positiveGateSites,allSites:positive.dynamicSites,uncertainty:positive.uncertainty,parseErrors:positive.parseErrors}));
  assert.ok(positiveGateSites.every(item => item.certainty.startsWith('resolved-')),
    JSON.stringify(positiveGateSites));

  const listenerStart = 'chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {';
  const storageThen = 'chrome.storage.local.get({pageSelectionButtonSites:{}, doubleClickBlbSites:{}, redirectEnabled:false}).then(async data => {';
  assert.ok(productionWorker.includes(listenerStart), 'the real production tabs.onUpdated listener must be present');
  assert.ok(productionWorker.includes(storageThen), 'the real async storage callback must be present');
  const storageOffset = productionWorker.indexOf(storageThen);
  const listenerOffset = productionWorker.lastIndexOf(listenerStart, storageOffset);
  assert.ok(listenerOffset >= 0, 'the guarded-read listener must precede its async storage callback');
  const wrongListener = productionWorker.slice(0, listenerOffset) +
    productionWorker.slice(listenerOffset).replace(listenerStart,
      'chrome.tabs.onActivated.addListener((tabId, changeInfo, tab) => {');
  const nonAsyncReturn = productionWorker
    .replace(storageThen,
      'chrome.storage.local.get({pageSelectionButtonSites:{}, doubleClickBlbSites:{}, redirectEnabled:false}).then(data => {')
    .replace('if (!(await shouldInjectContentScriptForTab(activationTab, data))) return null;',
      'if (!shouldInjectContentScriptForTab(activationTab, data)) return null;')
    .replace('if (!files.length || !(await hasHostAccessForTab(activationTab))) return null;',
      'if (!files.length || !hasHostAccessForTab(activationTab)) return null;');
  const competingConsumer = productionWorker.replace(
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);',
    '        const competingActivation = contentScriptInjectionLocks.get(tabId);\n        const earlierActivation = contentScriptInjectionLocks.get(tabId);'
  );
  const earlyDeleteTest = lifecycleTest.replace(
    '    contentScriptInjectionLocks.set(id, trackedLock);\n    state.recoveryPromise = ensureContentScriptInTab(id);',
    '    contentScriptInjectionLocks.set(id, trackedLock);\n    contentScriptInjectionLocks.delete(id);\n    state.recoveryPromise = ensureContentScriptInTab(id);'
  );
  const escapedConsumerValue = productionWorker.replace(
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);',
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);\n        globalThis.retainedEarlierActivation = earlierActivation;'
  );
  const aliasedConsumerValue = productionWorker.replace(
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);',
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);\n        const retainedEarlierActivation = earlierActivation;'
  );
  const passedConsumerValue = productionWorker.replace(
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);',
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);\n        observeActivation(earlierActivation);'
  );
  const replacedCatchMethod = productionWorker.replace(
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);',
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);\n        earlierActivation.catch = onFailure;'
  );
  const definedCatchMethod = productionWorker.replace(
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);',
    "        const earlierActivation = contentScriptInjectionLocks.get(tabId);\n        Object.defineProperty(earlierActivation, 'catch', {value:onFailure});"
  );
  const replacedPrototype = productionWorker.replace(
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);',
    '        const earlierActivation = contentScriptInjectionLocks.get(tabId);\n        Object.setPrototypeOf(earlierActivation, customPromisePrototype);'
  );
  const negatives = [
    ['different listener', wrongListener, lifecycleTest],
    ['non-async return', nonAsyncReturn, lifecycleTest],
    ['competing consumer', competingConsumer, lifecycleTest],
    ['delete before production activation', productionWorker, earlyDeleteTest],
    ['escaped production Map value', escapedConsumerValue, lifecycleTest],
    ['aliased production Map value', aliasedConsumerValue, lifecycleTest],
    ['passed production Map value', passedConsumerValue, lifecycleTest],
    ['replaced production Map value catch method', replacedCatchMethod, lifecycleTest],
    ['defined production Map value catch method', definedCatchMethod, lifecycleTest],
    ['replaced production Map value prototype', replacedPrototype, lifecycleTest],
    ['different key in self-identity assertion', productionWorker,
      lifecycleTest.replaceAll('contentScriptInjectionLocks.get(id) === trackedLock',
        'contentScriptInjectionLocks.get(id + 1) === trackedLock')],
    ['missing self-identity assertion', productionWorker,
      lifecycleTest.replaceAll('contentScriptInjectionLocks.get(id) === trackedLock', 'true')]
  ];
  for (const [name, workerSource, testSource] of negatives) {
    const result = runCase(workerSource, testSource);
    const gateSites = result.dynamicSites.filter(item =>
      item.file === 'tests/browser/service-worker-lifecycle.spec.js' &&
      item.kind === 'external-callback-registration' &&
      (item.line === thenLine || item.line === catchLine) &&
      (item.expression === 'gate.then' || item.expression === 'gate.catch'));
    assert.equal(gateSites.length, 3, name + ': ' + JSON.stringify(result.dynamicSites));
    assert.ok(gateSites.every(item => item.certainty === 'unresolved-callback-owner'),
      name + ': ' + JSON.stringify(gateSites));
    assert.equal(result.parseErrors.length, 0, name + ': ' + JSON.stringify(result.parseErrors));
  }
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));
});


test('keeps custom injection-lock Map ownership opaque after replacement, escape, or competing consumers', () => {
  const makeFiles = (body, consumers = []) => ({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const contentScriptInjectionLocks = new Map();',
      'function onFailure() {}',
      'const gate = new Promise(resolve => {});',
      'const trackedLock = {',
      '  then: (onFulfilled, onRejected) => gate.then(onFulfilled, onRejected),',
      '  catch: onRejected => gate.catch(onRejected)',
      '};',
      ...body,
      ...consumers
    ].join('\n')
  });
  const cases = [
    {
      name: 'replacement',
      files: makeFiles([
        'contentScriptInjectionLocks.set(42, trackedLock);',
        'contentScriptInjectionLocks.set(42, Promise.resolve(false));',
        'const current = contentScriptInjectionLocks.get(42);',
        'if (current) current.catch(onFailure);'
      ])
    },
    {
      name: 'escape',
      files: makeFiles([
        'globalThis.retainedTrackedLock = trackedLock;',
        'contentScriptInjectionLocks.set(42, trackedLock);',
        'const current = contentScriptInjectionLocks.get(42);',
        'if (current) current.catch(onFailure);'
      ])
    },
    {
      name: 'competing consumers',
      files: makeFiles([
        'contentScriptInjectionLocks.set(42, trackedLock);',
        'const first = contentScriptInjectionLocks.get(42);',
        'const second = contentScriptInjectionLocks.get(42);',
        'if (first) first.catch(onFailure);',
        'if (second) second.catch(onFailure);'
      ])
    }
  ];
  for (const candidate of cases) {
    const result = run(candidate.files);
    const gateSites = result.dynamicSites.filter(item =>
      item.file === 'scripts/main.js' &&
      item.kind === 'external-callback-registration' &&
      item.expression === 'gate.catch');
    assert.equal(gateSites.length, 1, candidate.name + ': ' + JSON.stringify(result.dynamicSites));
    assert.equal(gateSites[0].certainty, 'unresolved-callback-owner',
      candidate.name + ': ' + JSON.stringify(gateSites[0]));
    const mapConsumerSites = result.dynamicSites.filter(item =>
      item.file === 'scripts/main.js' &&
      item.kind === 'external-callback-registration' &&
      /^(?:current|first|second)\.catch$/.test(item.expression));
    assert.ok(mapConsumerSites.length > 0, candidate.name + ': ' + JSON.stringify(result.dynamicSites));
    assert.ok(mapConsumerSites.every(item =>
      item.certainty === 'unresolved-opaque-thenable-callback-owner'),
      candidate.name + ': ' + JSON.stringify(mapConsumerSites));
    assert.equal(result.parseErrors.length, 0, candidate.name + ': ' + JSON.stringify(result.parseErrors));
  }
});


test('scopes Chrome API mutations to the exact Playwright test callback', () => {
  const files = {
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/chrome-api-test-scope.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/chrome-api-test-scope.spec.js': [
      "const { test } = require('./fixtures');",
      'function onUnregisterFailure() {}',
      'test("unmodified API in this test", () => {',
      '  chrome.scripting.unregisterContentScripts({ids:["old"]}).catch(onUnregisterFailure);',
      '});',
      'test("different test mutates the API", () => {',
      '  chrome.scripting.unregisterContentScripts = () => ({catch(callback) { callback(); }});',
      '});'
    ].join('\n')
  };
  const positive = run(files);
  const positiveSite = positive.dynamicSites.find(item =>
    item.file === 'tests/browser/chrome-api-test-scope.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression.endsWith('.catch'));
  assert.ok(positiveSite?.certainty.startsWith('resolved-'), JSON.stringify({positiveSite,uncertainty:positive.uncertainty}));

  const negative = run({
    ...files,
    'tests/browser/chrome-api-test-scope.spec.js': [
      "const { test } = require('./fixtures');",
      'function onUnregisterFailure() {}',
      'test("same test mutates before calling", () => {',
      '  chrome.scripting.unregisterContentScripts = () => ({catch(callback) { callback(); }});',
      '  chrome.scripting.unregisterContentScripts({ids:["old"]}).catch(onUnregisterFailure);',
      '});'
    ].join('\n')
  });
  const negativeSite = negative.dynamicSites.find(item =>
    item.file === 'tests/browser/chrome-api-test-scope.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression.endsWith('.catch'));
  assert.equal(negativeSite?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(negativeSite));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));
  assert.equal(negative.parseErrors.length, 0, JSON.stringify(negative.parseErrors));
});


test('does not let isolated-world Chrome API mutations taint the Playwright worker realm', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onWorkerRead() {}',
      'chrome.storage.local.get({ pageSelectionButtonSites: {} }).then(onWorkerRead);',
      'chrome.scripting.executeScript({',
      '  target: { tabId: 1 },',
      "  world: 'ISOLATED',",
      '  func: () => {',
      '    chrome.storage.local.get = function() { return { then(callback) { return callback(); } }; };',
      '    chrome.storage.local.get({ pageSelectionButtonSites: {} }).then(() => {});',
      '  }',
      '});'
    ].join('\n')
  });
  const thenSites = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.expression === '.then');
  assert.equal(thenSites.length, 2, JSON.stringify({thenSites, uncertainty:result.uncertainty}));
  const workerRealm = thenSites.find(item => item.line === 2);
  const isolatedRealm = thenSites.find(item => item.certainty === 'unresolved-opaque-thenable-callback-owner');
  assert.equal(workerRealm?.certainty, 'resolved-function-binding', JSON.stringify(workerRealm));
  assert.equal(isolatedRealm?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(isolatedRealm));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('a global Chrome API mutation still taints calls in every realm', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'chrome.storage.local.get = function() { return { then(callback) { return callback(); } }; };',
      'chrome.storage.local.get({ pageSelectionButtonSites: {} }).then(() => {});',
      'chrome.scripting.executeScript({',
      "  target: { tabId: 1 }, world: 'ISOLATED',",
      '  func: () => chrome.storage.local.get({ pageSelectionButtonSites: {} }).then(() => {})',
      '});'
    ].join('\n')
  });
  const thenSites = result.dynamicSites.filter(item =>
    item.kind === 'external-callback-registration' && item.expression === '.then');
  assert.equal(thenSites.length, 2, JSON.stringify({thenSites,uncertainty:result.uncertainty}));
  assert.equal(thenSites.every(item =>
    item.certainty === 'unresolved-opaque-thenable-callback-owner'), true, JSON.stringify(thenSites));
});


test('traces optional BrowserContext cleanup through one launch assignment and literal-null clear', () => {
  const positive = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/browser-context-assignment.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/browser-context-assignment.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'test("nullable BrowserContext cleanup", async ({ extensionPath }) => {',
      "  const { chromium } = require('@playwright/test');",
      '  const launch = () => chromium.launchPersistentContext("/tmp/profile", {});',
      '  let browserContext;',
      '  try {',
      '    browserContext = await launch();',
      '    browserContext.serviceWorkers();',
      '    await browserContext.waitForEvent("serviceworker");',
      '    await browserContext.close();',
      '    browserContext = null;',
      '  } finally { await browserContext?.close().catch(onFailure); }',
      '});'
    ].join('\n')
  });
  const positiveSite = positive.dynamicSites.find(item =>
    item.file === 'tests/browser/browser-context-assignment.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.ok(positiveSite?.certainty.startsWith('resolved-'),
    JSON.stringify({positiveSite,uncertainty:positive.uncertainty}));

  const replaced = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/browser-context-assignment.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/browser-context-assignment.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'test("unknown BrowserContext replacement", async ({ extensionPath }) => {',
      '  const launch = () => ({ close() { return { catch(callback) { return callback(); } }; } });',
      '  let browserContext;',
      '  try { browserContext = await launch(); browserContext = null; }',
      '  finally { await browserContext?.close().catch(onFailure); }',
      '});'
    ].join('\n')
  });
  const escaped = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': "require('../tests/browser/browser-context-assignment.spec.js');",
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/browser-context-assignment.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'function retain(value) { globalThis.retained = value; }',
      'test("escaped BrowserContext", async ({ extensionPath }) => {',
      "  const { chromium } = require('@playwright/test');",
      '  const launch = () => chromium.launchPersistentContext("/tmp/profile", {});',
      '  let browserContext;',
      '  try { browserContext = await launch(); retain(browserContext); browserContext = null; }',
      '  finally { await browserContext?.close().catch(onFailure); }',
      '});'
    ].join('\n')
  });
  for (const candidate of [replaced, escaped]) {
    const site = candidate.dynamicSites.find(item =>
      item.file === 'tests/browser/browser-context-assignment.spec.js' &&
      item.kind === 'external-callback-registration' && item.expression === '.catch' &&
      item.callback === 'onFailure');
    assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
    assert.equal(candidate.parseErrors.length, 0, JSON.stringify(candidate.parseErrors));
  }
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));
});


test('keeps worker-global callback ownership unresolved for local non-functions and reassigned declarations', () => {
  const files = {
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'background.js' }
    }),
    'extension/background.js': 'async function workerRealmFailure() { return true; }',
    'tests/browser/fixtures.js': [
      'const test = base.extend({',
      '  extensionWorker: async ({ context }, use) => {',
      '    let [worker] = context.serviceWorkers();',
      '    if (!worker) worker = await context.waitForEvent("serviceworker");',
      '    await use(worker);',
      '  }',
      '});'
    ].join('\n')
  };
  const shadowed = run({
    ...files,
    'tests/browser/worker-local-nonfunction.spec.js': [
      'const { test } = require("./fixtures");',
      'test("local non-function shadows worker global", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(async () => {',
      '    const workerRealmFailure = null;',
      '    Promise.resolve().then(workerRealmFailure);',
      '  });',
      '});'
    ].join('\n')
  });
  const localSite = shadowed.dynamicSites.find(item =>
    item.file === 'tests/browser/worker-local-nonfunction.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.then');
  assert.equal(localSite?.certainty, 'unresolved-callback-owner', JSON.stringify(localSite));

  const reassigned = run({
    ...files,
    'extension/background.js': [
      'async function workerRealmFailure() { return true; }',
      'workerRealmFailure = function() { return { then(callback) { return callback(); } }; };'
    ].join('\n'),
    'tests/browser/worker-local-nonfunction.spec.js': [
      'const { test } = require("./fixtures");',
      'test("reassigned worker function is not an owner", async ({ extensionWorker }) => {',
      '  await extensionWorker.evaluate(async () => {',
      '    Promise.resolve().then(workerRealmFailure);',
      '  });',
      '});'
    ].join('\n')
  });
  const reassignedSite = reassigned.dynamicSites.find(item =>
    item.file === 'tests/browser/worker-local-nonfunction.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.then');
  assert.equal(reassignedSite?.certainty, 'unresolved-callback-owner',
    JSON.stringify(reassignedSite));
  assert.equal(shadowed.parseErrors.length, 0, JSON.stringify(shadowed.parseErrors));
  assert.equal(reassigned.parseErrors.length, 0, JSON.stringify(reassigned.parseErrors));
});


test('rejects CommonJS export objects with spreads and shadowed fixture require calls', () => {
  const spread = run({
    'tests/browser/extension-test-helpers.js': [
      'async function waitForNewMultiVerseTab(extensionWorker, beforeIds) { return null; }',
      'const overrides = { waitForNewMultiVerseTab: () => ({ catch(callback) { return callback(); } }) };',
      'module.exports = { waitForNewMultiVerseTab, ...overrides };'
    ].join('\n'),
    'tests/browser/commonjs-spread-provenance.spec.js': [
      "const { waitForNewMultiVerseTab } = require('./extension-test-helpers');",
      'function onFailure() {}',
      'waitForNewMultiVerseTab({}, []).catch(onFailure);'
    ].join('\n')
  });
  const spreadSite = spread.dynamicSites.find(item =>
    item.file === 'tests/browser/commonjs-spread-provenance.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch');
  assert.equal(spreadSite?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(spreadSite));

  const shadowedRequire = run({
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/shadowed-fixture-require.spec.js': [
      'function require(name) { return { test(name, callback) { callback({ page: {} }); } }; }',
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'test("shadowed require cannot establish Playwright fixtures", async ({ page }) => {',
      '  page.close().catch(onFailure);',
      '});'
    ].join('\n')
  });
  const shadowedSite = shadowedRequire.dynamicSites.find(item =>
    item.file === 'tests/browser/shadowed-fixture-require.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch');
  assert.equal(shadowedSite?.certainty, 'unresolved-opaque-thenable-callback-owner',
    JSON.stringify(shadowedSite));
  assert.equal(spread.parseErrors.length, 0, JSON.stringify(spread.parseErrors));
  assert.equal(shadowedRequire.parseErrors.length, 0, JSON.stringify(shadowedRequire.parseErrors));
});


test('invalidates local Blob.text proof after reassignment inside the guarded function', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onText() {}',
      'function readBlob() {',
      '  let blob = new Blob(["{}"]);',
      '  if (blob instanceof Blob) {',
      '    blob = { text() { return { then(callback) { return callback(); } }; } };',
      '    blob.text().then(onText);',
      '  }',
      '}'
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'scripts/main.js' && item.kind === 'external-callback-registration' &&
    item.expression === '.then' && item.callback === 'onText');
  assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('requires verified Playwright Page fixtures and invalidates overridden methods', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  page: async ({ context }, use) => {',
      '    const page = await context.newPage();',
      '    await use(page);',
      '  }',
      '});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/page-method-override.spec.js': [
      "const { test } = require('./fixtures');",
      'function onFailure() {}',
      'test("a replaced Playwright method is not native", async ({ page }) => {',
      '  page.goto = () => ({ catch(callback) { return callback(); } });',
      '  page.goto("about:blank").catch(onFailure);',
      '});'
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'tests/browser/page-method-override.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === '.catch' &&
    item.callback === 'onFailure');
  assert.equal(site?.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not bridge ScriptTagger VM queue after Promise intrinsic mutation', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js', test: 'playwright test' } }),
    'playwright.config.js': "module.exports = { testDir: './tests/browser' };",
    'extension/background.js': [
      '// ScriptTagger has a stricter destination identity',
      'async function openScriptTaggerDestination(url) {',
      '  return enqueueBlbTabCreation(async () => url);',
      '}',
      'async function openBlbDestination(url) {}'
    ].join('\n'),
    'tests/browser/scripttagger-global-injection.spec.js': [
      "const { test } = require('@playwright/test');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const vm = require('node:vm');",
      "const background = fs.readFileSync(path.resolve(__dirname, '../../extension/background.js'), 'utf8');",
      'function harness() {',
      '  Promise.resolve = () => ({ then(callback) { return callback(); } });',
      "  const start = background.indexOf('// ScriptTagger has a stricter destination identity');",
      "  const end = background.indexOf('async function openBlbDestination(', start);",
      '  let queue = Promise.resolve();',
      '  const context = {',
      '    enqueueBlbTabCreation: operation => {',
      '      const result = queue.then(operation, operation);',
      '      queue = result.catch(() => {});',
      '      return result;',
      '    }',
      '  };',
      '  vm.runInNewContext(background.slice(start, end), context);',
      '}',
      "test('exercise mutated Promise queue', () => harness());"
    ].join('\n')
  });
  const site = result.dynamicSites.find(item =>
    item.file === 'tests/browser/scripttagger-global-injection.spec.js' &&
    item.kind === 'external-callback-registration' && item.expression === 'queue.then');
  assert.ok(site, JSON.stringify({site, all:result.dynamicSites}));
  assert.equal(site.certainty, 'unresolved-opaque-thenable-callback-owner', JSON.stringify(site));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('traces a bound Chrome tabs.query Promise through a one-argument wrapper', () => {
  const files = {
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function installQueryWrapper() {',
      '  const originalQuery = chrome.tabs.query.bind(chrome.tabs);',
      '  Object.defineProperty(chrome.tabs, "query", {',
      '    configurable:true,',
      '    value: query => query?.active && query?.currentWindow',
      '      ? new Promise(resolve => {',
      '          globalThis.releaseQuery = () => originalQuery(query).then(resolve);',
      '        })',
      '      : originalQuery(query)',
      '  });',
      '}',
      'installQueryWrapper();'
    ].join('\n')
  };
  const positive = run(files);
  const positiveSite = positive.dynamicSites.find(item =>
    item.file === 'scripts/main.js' &&
    item.kind === 'external-callback-registration' &&
    item.expression.endsWith('.then'));
  assert.equal(positiveSite?.certainty, 'resolved-promise-resolver', JSON.stringify(positiveSite));

  const negative = run({
    ...files,
    'scripts/main.js': [
      'chrome.tabs.query = () => ({then(callback) { return callback(); }});',
      'function installQueryWrapper() {',
      '  const originalQuery = chrome.tabs.query.bind(chrome.tabs);',
      '  globalThis.releaseQuery = () => originalQuery({active:true}).then(() => {});',
      '}',
      'installQueryWrapper();'
    ].join('\n')
  });
  const negativeSite = negative.dynamicSites.find(item =>
    item.file === 'scripts/main.js' &&
    item.kind === 'external-callback-registration' &&
    item.expression.endsWith('.then'));
  assert.equal(negativeSite?.certainty, 'unresolved-opaque-thenable-callback-owner',
    JSON.stringify(negativeSite));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));
  assert.equal(negative.parseErrors.length, 0, JSON.stringify(negative.parseErrors));
});

test('traces explicit Promise-gate then and catch adapter callbacks but rejects custom gates', () => {
  const files = {
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'function onFulfilled() {}',
      'function onRejected() {}',
      'const gate = new Promise(resolve => {});',
      'const trackedLock = {',
      '  then: (onFulfilled, onRejected) => gate.then(onFulfilled, onRejected),',
      '  catch: onRejected => gate.catch(onRejected)',
      '};',
      'trackedLock.then(onFulfilled, onRejected);',
      'trackedLock.catch(onRejected);'
    ].join('\n')
  };
  const positive = run(files);
  const gateSites = positive.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' &&
    item.kind === 'external-callback-registration' &&
    (item.expression === 'gate.then' || item.expression === 'gate.catch'));
  assert.equal(gateSites.length, 3, JSON.stringify(gateSites));
  assert.ok(gateSites.every(item => item.certainty === 'resolved-interprocedural-callback-argument'),
    JSON.stringify(gateSites));
  const opaqueAdapterSites = positive.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' && item.kind === 'external-callback-registration' &&
    (item.expression === 'trackedLock.then' || item.expression === 'trackedLock.catch'));
  assert.equal(opaqueAdapterSites.length, 3, JSON.stringify(opaqueAdapterSites));
  assert.ok(opaqueAdapterSites.every(item => item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(opaqueAdapterSites));

  const negative = run({
    ...files,
    'scripts/main.js': [
      'function onFulfilled() {}',
      'function onRejected() {}',
      'const gate = makeOpaqueGate();',
      'const trackedLock = {',
      '  then: (onFulfilled, onRejected) => gate.then(onFulfilled, onRejected),',
      '  catch: onRejected => gate.catch(onRejected)',
      '}',
      'trackedLock.then(onFulfilled, onRejected);',
      'trackedLock.catch(onRejected);'
    ].join('\n')
  });
  const opaqueSites = negative.dynamicSites.filter(item =>
    item.file === 'scripts/main.js' &&
    item.kind === 'external-callback-registration' &&
    (item.expression === 'gate.then' || item.expression === 'gate.catch'));
  assert.equal(opaqueSites.length, 3, JSON.stringify(opaqueSites));
  assert.ok(opaqueSites.every(item => item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(opaqueSites));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));
  assert.equal(negative.parseErrors.length, 0, JSON.stringify(negative.parseErrors));
});


test('keeps custom injection-lock Map ownership opaque after replacement, escape, or competing consumers', () => {
  const makeFiles = (body, consumers = []) => ({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'scripts/main.js': [
      'const contentScriptInjectionLocks = new Map();',
      'function onFailure() {}',
      'const gate = new Promise(resolve => {});',
      'const trackedLock = {',
      '  then: (onFulfilled, onRejected) => gate.then(onFulfilled, onRejected),',
      '  catch: onRejected => gate.catch(onRejected)',
      '};',
      ...body,
      ...consumers
    ].join('\n')
  });
  const cases = [
    {
      name: 'replacement',
      files: makeFiles([
        'contentScriptInjectionLocks.set(42, trackedLock);',
        'contentScriptInjectionLocks.set(42, Promise.resolve(false));',
        'const current = contentScriptInjectionLocks.get(42);',
        'if (current) current.catch(onFailure);'
      ])
    },
    {
      name: 'escape',
      files: makeFiles([
        'globalThis.retainedTrackedLock = trackedLock;',
        'contentScriptInjectionLocks.set(42, trackedLock);',
        'const current = contentScriptInjectionLocks.get(42);',
        'if (current) current.catch(onFailure);'
      ])
    },
    {
      name: 'competing consumers',
      files: makeFiles([
        'contentScriptInjectionLocks.set(42, trackedLock);',
        'const first = contentScriptInjectionLocks.get(42);',
        'const second = contentScriptInjectionLocks.get(42);',
        'if (first) first.catch(onFailure);',
        'if (second) second.catch(onFailure);'
      ])
    }
  ];
  for (const candidate of cases) {
    const result = run(candidate.files);
    const gateSites = result.dynamicSites.filter(item =>
      item.file === 'scripts/main.js' &&
      item.kind === 'external-callback-registration' &&
      item.expression === 'gate.catch');
    assert.equal(gateSites.length, 1, candidate.name + ': ' + JSON.stringify(result.dynamicSites));
    assert.equal(gateSites[0].certainty, 'unresolved-callback-owner',
      candidate.name + ': ' + JSON.stringify(gateSites[0]));
    const mapConsumerSites = result.dynamicSites.filter(item =>
      item.file === 'scripts/main.js' &&
      item.kind === 'external-callback-registration' &&
      /^(?:current|first|second)\.catch$/.test(item.expression));
    assert.ok(mapConsumerSites.length > 0, candidate.name + ': ' + JSON.stringify(result.dynamicSites));
    assert.ok(mapConsumerSites.every(item =>
      item.certainty === 'unresolved-opaque-thenable-callback-owner'),
      candidate.name + ': ' + JSON.stringify(mapConsumerSites));
    assert.equal(result.parseErrors.length, 0, candidate.name + ': ' + JSON.stringify(result.parseErrors));
  }
});


test('traces the optional host-permission request Promise producer and rejects a replaced Chrome API', () => {
  const baseFiles = {
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      action: { default_popup: 'popup.html' },
      permissions: ['permissions']
    }),
    'extension/popup.html': '<script src="popup.js"></script>',
    'extension/popup.js': [
      'function onPermissionGranted() {}',
      'function onPermissionFailure() {}',
      'function requestOptionalHostAccess(origin) {',
      '  return chrome.permissions.request({origins:[origin]})',
      '    .then(onPermissionGranted)',
      '    .catch(onPermissionFailure);',
      '}'
    ].join('\n')
  };
  const positive = run(baseFiles);
  const positiveSites = positive.dynamicSites.filter(item =>
    item.file === 'extension/popup.js' &&
    item.kind === 'external-callback-registration' &&
    ['.then', '.catch'].includes(item.expression));
  assert.equal(positiveSites.length, 2, JSON.stringify({
    sites:positiveSites, roots:positive.roots, uncertainty:positive.uncertainty
  }));
  assert.ok(positiveSites.every(item => item.certainty === 'resolved-function-binding'),
    JSON.stringify(positiveSites));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));

  const negative = run({
    ...baseFiles,
    'extension/popup.js': [
      'function onPermissionGranted() {}',
      'function onPermissionFailure() {}',
      'chrome.permissions.request = () => ({',
      '  then(callback) { return callback(true); }',
      '});',
      'function requestOptionalHostAccess(origin) {',
      '  return chrome.permissions.request({origins:[origin]})',
      '    .then(onPermissionGranted)',
      '    .catch(onPermissionFailure);',
      '}'
    ].join('\n')
  });
  const negativeSites = negative.dynamicSites.filter(item =>
    item.file === 'extension/popup.js' &&
    item.kind === 'external-callback-registration' &&
    ['.then', '.catch'].includes(item.expression));
  assert.equal(negativeSites.length, 2, JSON.stringify({
    sites:negativeSites, roots:negative.roots, uncertainty:negative.uncertainty
  }));
  assert.ok(negativeSites.every(item =>
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(negativeSites));
  assert.equal(negative.parseErrors.length, 0, JSON.stringify(negative.parseErrors));
});


test('traces the actual popup optional-permission flow through its Promise.all consumer', () => {
  const popupSource = fs.readFileSync(path.resolve(__dirname, '../extension/popup.js'), 'utf8');
  const start = popupSource.indexOf('async function setIndependentSiteFeature(');
  const end = popupSource.indexOf('async function handlePageButtonToggle(', start);
  assert.ok(start >= 0 && end > start, 'actual popup permission handler must remain discoverable');
  const actualHandler = popupSource.slice(start, end);
  assert.ok(actualHandler.includes('chrome.permissions.request({origins:[currentSiteOrigin]})'));
  assert.ok(actualHandler.includes('Promise.all([accessPromise, pinPromise])'));

  const makeFiles = popup => ({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/manifest.json': JSON.stringify({
      manifest_version: 3,
      action: { default_popup: 'popup.html' },
      permissions: ['permissions']
    }),
    'extension/popup.html': '<script src="popup.js"></script>',
    'extension/popup.js': popup
  });
  const collectSites = result => result.dynamicSites.filter(item =>
    item.file === 'extension/popup.js' &&
    item.kind === 'external-callback-registration' &&
    (item.expression.endsWith('.then') || item.expression.endsWith('.catch'))
  );

  const positive = run(makeFiles(actualHandler));
  const positiveSites = collectSites(positive);
  assert.equal(positiveSites.length, 2, JSON.stringify({ sites:positiveSites, popupSites:positive.dynamicSites.filter(item => item.file === 'extension/popup.js'), roots:positive.roots, uncertainty:positive.uncertainty }));
  assert.ok(positiveSites.every(item => item.certainty.startsWith('resolved-')),
    JSON.stringify(positiveSites));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));

  const negative = run(makeFiles([
    'chrome.permissions.request = () => ({',
    '  then(callback) { return { catch(onRejected) { return onRejected(false); } }; }',
    '});',
    actualHandler
  ].join('\n')));
  const negativeSites = collectSites(negative);
  assert.equal(negativeSites.length, 2, JSON.stringify(negativeSites));
  assert.ok(negativeSites.every(item =>
    item.certainty === 'unresolved-opaque-thenable-callback-owner'),
    JSON.stringify(negativeSites));
  assert.equal(negative.parseErrors.length, 0, JSON.stringify(negative.parseErrors));
});


test('rejects ScriptTagger VM queue provenance after queue escape, competing consumption, or reassignment', () => {
  const makeFiles = mutation => ({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js', test: 'playwright test' } }),
    'playwright.config.js': "module.exports = { testDir: './tests/browser' };",
    'extension/background.js': [
      '// ScriptTagger has a stricter destination identity',
      'async function openScriptTaggerDestination(url) {',
      '  return enqueueBlbTabCreation(async () => url);',
      '}',
      'async function openBlbDestination(url) {}'
    ].join('\n'),
    'tests/browser/scripttagger-global-injection.spec.js': [
      "const { test } = require('@playwright/test');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const vm = require('node:vm');",
      "const background = fs.readFileSync(path.resolve(__dirname, '../../extension/background.js'), 'utf8');",
      'function harness() {',
      "  const start = background.indexOf('// ScriptTagger has a stricter destination identity');",
      "  const end = background.indexOf('async function openBlbDestination(', start);",
      '  let queue = Promise.resolve();',
      mutation,
      '  const context = {',
      '    enqueueBlbTabCreation: operation => {',
      '      const result = queue.then(operation, operation);',
      '      queue = result.catch(() => {});',
      '      return result;',
      '    }',
      '  };',
      '  vm.runInNewContext(background.slice(start, end), context);',
      "  context.openScriptTaggerDestination('https://example.org/');",
      '}',
      "test('exercise the mutated VM queue', () => harness());"
    ].join('\n')
  });
  const cases = [
    { name: 'escape', mutation: '  globalThis.retainedQueue = queue;' },
    { name: 'competing consumer', mutation: '  queue.then(() => {});' },
    { name: 'reassignment', mutation: '  queue = Promise.resolve();' }
  ];
  for (const candidate of cases) {
    const result = run(makeFiles(candidate.mutation));
    const sites = result.dynamicSites.filter(item =>
      item.file === 'tests/browser/scripttagger-global-injection.spec.js' &&
      item.kind === 'external-callback-registration' &&
      item.expression === 'queue.then');
    const operationSites = sites.filter(site => site.callback === 'operation');
    // The competing consumer's inline callback is independently owned and
    // may resolve. The production queue's parameter callback must not inherit
    // that unrelated consumer's ownership proof.
    assert.ok(operationSites.length >= 1,
      candidate.name + ': missing queue-operation callback site: ' + JSON.stringify(sites));
    assert.ok(operationSites.every(site =>
      site.certainty.startsWith('unresolved-') &&
      !site.callbackTargets?.some(target => target.startsWith('extension/background.js::function@'))),
      candidate.name + ': ' + JSON.stringify(operationSites));
    assert.equal(result.parseErrors.length, 0, candidate.name + ': ' + JSON.stringify(result.parseErrors));
  }
});


test('describes VM source construction without treating assembled source as exact file provenance', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/source-a.js': 'globalThis.sourceA = true;',
    'extension/source-b.js': 'globalThis.sourceB = true;',
    'scripts/main.js': [
      "const vm = require('node:vm');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const sourceA = fs.readFileSync(path.resolve(__dirname, '../extension/source-a.js'), 'utf8');",
      "const sourceB = fs.readFileSync(path.resolve(__dirname, '../extension/source-b.js'), 'utf8');",
      "const raw = 'globalThis.fixture = true;';",
      "const suffix = 'globalThis.extra = true;';",
      'const extracted = raw.slice(0);',
      'const concatenated = raw + suffix;',
      'const templated = `${raw}`;',
      "const joined = [raw, suffix].join('\\n');",
      'const extractedFromFile = sourceA.slice(0);',
      'const combinedFromFiles = sourceA + sourceB;',
      "const replacedFromFiles = sourceA.replace('sourceA', sourceB);",
      "const joinedWithFileSeparator = [sourceA, 'tail'].join(sourceB);",
      'function runOpaque(sourceText) { vm.runInNewContext(sourceText, {}); }',
      'function runDestructured({ sourceText }) { vm.runInNewContext(sourceText, {}); }',
      'function runDefault([sourceText] = []) { vm.runInNewContext(sourceText, {}); }',
      'function runRest(...sourceParts) { vm.runInNewContext(sourceParts, {}); }',
      'vm.runInNewContext(extracted, {})',
      'vm.runInNewContext(concatenated, {});',
      'vm.runInNewContext(templated, {});',
      'vm.runInNewContext(joined, {});',
      'vm.runInNewContext(extractedFromFile, {});',
      'vm.runInNewContext(combinedFromFiles, {});',
      'vm.runInNewContext(replacedFromFiles, {});',
      'vm.runInNewContext(joinedWithFileSeparator, {});'
    ].join('\n')
  });
  const boundaries = result.uncertaintySummary.dynamicExecutionBoundaries.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm');
  assert.deepEqual(boundaries.map(item => item.sourceConstructionForm), [
    'function-parameter-source',
    'function-parameter-source',
    'function-parameter-source',
    'function-parameter-source',
    'extracted-source',
    'concatenated-source',
    'template-generated-source',
    'joined-fragments-source',
    'extracted-source',
    'concatenated-source',
    'extracted-source',
    'joined-fragments-source'
  ], JSON.stringify(boundaries));
  assert.ok(boundaries.every(item => item.sourceScope === null),
    JSON.stringify(boundaries));
  assert.deepEqual(boundaries[8].sourceOriginScopes, ['../extension/source-a.js']);
  assert.deepEqual(boundaries[9].sourceOriginScopes, [
    '../extension/source-a.js',
    '../extension/source-b.js'
  ]);
  assert.deepEqual(boundaries[10].sourceOriginScopes, [
    '../extension/source-a.js',
    '../extension/source-b.js'
  ]);
  assert.deepEqual(boundaries[11].sourceOriginScopes, [
    '../extension/source-a.js',
    '../extension/source-b.js'
  ]);
  assert.equal(result.uncertainty.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm').length, 12);
  const parameterBoundary = boundaries.find(item => item.expression.includes('sourceText'));
  assert.equal(parameterBoundary?.sourceConstructionForm, 'function-parameter-source');
  assert.equal(parameterBoundary?.sourceScope, null);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('traces immutable VM source origins through whitespace trimming', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/source.js': 'globalThis.trimmedSource = true;',
    'scripts/main.js': [
      "const vm = require('node:vm');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const source = fs.readFileSync(path.resolve(__dirname, '../extension/source.js'), 'utf8');",
      'const trimmed = source.trim();',
      'vm.runInNewContext(trimmed, {});'
    ].join('\n')
  });
  const boundaries = result.uncertaintySummary.dynamicExecutionBoundaries.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm');
  assert.equal(boundaries.length, 1, JSON.stringify(boundaries));
  assert.equal(boundaries[0].sourceConstructionForm, 'extracted-source');
  assert.equal(boundaries[0].sourceScope, null);
  assert.deepEqual(boundaries[0].sourceOriginScopes, ['../extension/source.js']);
  assert.equal(result.uncertainty.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm').length, 1);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});



test('traces immutable helper-returned VM source origins without claiming an exact whole-file scope', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/source.js': 'globalThis.helperSource = true;',
    'extension/other-source.js': 'globalThis.otherSource = true;',
    'scripts/main.js': [
      "const vm = require('node:vm');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "function extractFunction(sourceText) { return sourceText.slice(0); }",
      "function rewriteFunction(sourceText) { sourceText = 'globalThis.rewritten = true;'; return sourceText; }",
      "function escapeFunction(sourceText) { return sourceText.slice(0); }",
      "const sliceHelper = (sourceText) => { return sourceText.slice(0); };",
      "const escapedHelper = escapeFunction;",
      "const original = fs.readFileSync(path.resolve(__dirname, '../extension/source.js'), 'utf8');",
      "const other = fs.readFileSync(path.resolve(__dirname, '../extension/other-source.js'), 'utf8');",
      "const extracted = extractFunction(original);",
      "const rewritten = rewriteFunction(other);",
      "const escaped = escapedHelper(original);",
      "const arrowExtracted = sliceHelper(original);",
      "vm.runInNewContext(extracted, {})",
      "vm.runInNewContext(rewritten, {})",
      "vm.runInNewContext(escaped, {})",
      "vm.runInNewContext(arrowExtracted, {})"
    ].join('\n')
  });
  const boundaries = result.uncertaintySummary.dynamicExecutionBoundaries.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm');
  assert.equal(boundaries.length, 4, JSON.stringify(boundaries));
  assert.ok(boundaries.every(item => item.sourceConstructionForm === 'call-generated-source'),
    JSON.stringify(boundaries));
  assert.ok(boundaries.every(item => item.sourceScope === null),
    JSON.stringify(boundaries));
  const originsByExpression = new Map(boundaries.map(item => [
    item.expression, item.sourceOriginScopes
  ]));
  assert.deepEqual(originsByExpression.get('vm.runInNewContext(extracted, {})'), ['../extension/source.js'],
    JSON.stringify(boundaries));
  assert.deepEqual(originsByExpression.get('vm.runInNewContext(rewritten, {})'), [], JSON.stringify(boundaries));
  assert.deepEqual(originsByExpression.get('vm.runInNewContext(escaped, {})'), [], JSON.stringify(boundaries));
  assert.deepEqual(originsByExpression.get('vm.runInNewContext(arrowExtracted, {})'), ['../extension/source.js'],
    JSON.stringify(boundaries));
  assert.equal(result.uncertainty.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm').length, 4);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('classifies mutable VM source bindings without inheriting stale file provenance', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/source.js': 'globalThis.originalSource = true;',
    'scripts/main.js': [
      "const vm = require('node:vm');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "let mutableSource = fs.readFileSync(path.resolve(__dirname, '../extension/source.js'), 'utf8');",
      "mutableSource = 'globalThis.replacementSource = true;';",
      'vm.runInNewContext(mutableSource, {});'
    ].join('\n')
  });
  const boundaries = result.uncertaintySummary.dynamicExecutionBoundaries.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm');
  assert.equal(boundaries.length, 1, JSON.stringify(boundaries));
  assert.equal(boundaries[0].sourceConstructionForm, 'mutable-binding-source');
  assert.equal(boundaries[0].sourceScope, null);
  assert.deepEqual(boundaries[0].sourceOriginScopes, []);
  assert.equal(result.uncertainty.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm').length, 1);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('keeps mutable array fragments unresolved when joined into VM source', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/source.js': 'globalThis.fromExtension = true;',
    'scripts/main.js': [
      "const vm = require('node:vm');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const fragments = [];",
      "fragments.push(fs.readFileSync(path.resolve(__dirname, '../extension/source.js'), 'utf8'));",
      "fragments.push('globalThis.fromFixture = true;');",
      "const assembled = fragments.join('\\n');",
      "vm.runInNewContext(assembled, {});"
    ].join('\n')
  });
  const boundaries = result.uncertaintySummary.dynamicExecutionBoundaries.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm');
  assert.equal(boundaries.length, 1, JSON.stringify(boundaries));
  assert.equal(boundaries[0].sourceConstructionForm, 'mutated-array-source');
  assert.equal(boundaries[0].sourceScope, null);
  assert.deepEqual(boundaries[0].sourceOriginScopes, []);
  assert.equal(result.uncertainty.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm').length, 1);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('traces possible immutable VM source origins through conditional and short-circuit helper returns', () => {
  const result = run({
    'package.json': JSON.stringify({ scripts: { audit: 'node scripts/main.js' } }),
    'extension/source-a.js': 'globalThis.sourceA = true;',
    'extension/source-b.js': 'globalThis.sourceB = true;',
    'scripts/main.js': [
      "const vm = require('node:vm');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "function chooseSource(primary, fallback, condition) { return condition ? primary.slice(0) : fallback.trim(); }",
      "function preferSource(primary, fallback) { return primary || fallback; }",
      "const sourceA = fs.readFileSync(path.resolve(__dirname, '../extension/source-a.js'), 'utf8');",
      "const sourceB = fs.readFileSync(path.resolve(__dirname, '../extension/source-b.js'), 'utf8');",
      "const conditional = chooseSource(sourceA, sourceB, process.env.USE_PRIMARY);",
      "const shortCircuit = preferSource(sourceA, sourceB);",
      "vm.runInNewContext(conditional, {});",
      "vm.runInNewContext(shortCircuit, {});"
    ].join('\n')
  });
  const boundaries = result.uncertaintySummary.dynamicExecutionBoundaries.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm');
  assert.equal(boundaries.length, 2, JSON.stringify(boundaries));
  assert.ok(boundaries.every(item => item.sourceConstructionForm === 'call-generated-source'),
    JSON.stringify(boundaries));
  assert.ok(boundaries.every(item => item.sourceScope === null),
    JSON.stringify(boundaries));
  assert.deepEqual(boundaries[0].sourceOriginScopes, [
    '../extension/source-a.js',
    '../extension/source-b.js'
  ], JSON.stringify(boundaries));
  assert.deepEqual(boundaries[1].sourceOriginScopes, [
    '../extension/source-a.js',
    '../extension/source-b.js'
  ], JSON.stringify(boundaries));
  assert.equal(result.uncertainty.filter(item =>
    item.file === 'scripts/main.js' && item.executionBoundary === 'node-vm').length, 2);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});



test('traces immutable dynamic-source arguments across verified Playwright page.evaluate callbacks', () => {
  const makeFiles = body => ({
    'package.json': JSON.stringify({
      scripts: { audit: 'node scripts/main.js' },
      devDependencies: { '@playwright/test': '1.52.0' }
    }),
    'extension/source-a.js': 'globalThis.sourceA = true;',
    'extension/source-b.js': 'globalThis.sourceB = true;',
    'tests/browser/fixtures.js': [
      "const { test: base } = require('@playwright/test');",
      'const test = base.extend({',
      '  page: async ({ context }, use) => {',
      '    const page = await context.newPage();',
      '    await use(page);',
      '  }',
      '});',
      'module.exports = { test };'
    ].join('\n'),
    'tests/browser/page-evaluate-source-origin.spec.js': [
      "const { test } = require('./fixtures');",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const sourceA = fs.readFileSync(path.resolve(__dirname, '../../extension/source-a.js'), 'utf8');",
      "const sourceB = fs.readFileSync(path.resolve(__dirname, '../../extension/source-b.js'), 'utf8');",
      "const helpers = [sourceA, sourceB].join('\\n');",
      'test("dynamic source argument", async ({ page }) => {',
      ...body,
      '});'
    ].join('\n')
  });
  const positive = run(makeFiles([
    '  await page.evaluate(helperSource => {',
    '    new Function(helperSource + "\\nreturn true;")();',
    '  }, helpers);'
  ]));
  const positiveBoundaries = positive.uncertaintySummary.dynamicExecutionBoundaries.filter(item =>
    item.file === 'tests/browser/page-evaluate-source-origin.spec.js' &&
    item.executionBoundary === 'function-constructor');
  assert.equal(positiveBoundaries.length, 1, JSON.stringify(positiveBoundaries));
  assert.equal(positiveBoundaries[0].sourceConstructionForm, 'concatenated-source');
  assert.equal(positiveBoundaries[0].sourceScope, null);
  assert.deepEqual(positiveBoundaries[0].sourceOriginScopes, [
    '../../extension/source-a.js',
    '../../extension/source-b.js'
  ], JSON.stringify(positiveBoundaries));

  const namedCallback = run(makeFiles([
    'async function evaluateHelpers(helperSource) {',
    '  new Function(helperSource + "\\nreturn true;")();',
    '}',
    'test("named callback source", async ({ page }) => {',
    '  await page.evaluate(evaluateHelpers, helpers);',
    '});'
  ]));
  const namedBoundary = namedCallback.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.file === 'tests/browser/page-evaluate-source-origin.spec.js' &&
    item.executionBoundary === 'function-constructor');
  assert.deepEqual(namedBoundary?.sourceOriginScopes, [
    '../../extension/source-a.js',
    '../../extension/source-b.js'
  ], JSON.stringify(namedBoundary));

  const reusedNamedCallback = run(makeFiles([
    'async function evaluateHelpers(helperSource) {',
    '  new Function(helperSource)();',
    '}',
    'test("named callback source", async ({ page }) => {',
    '  await page.evaluate(evaluateHelpers, helpers);',
    '  await page.evaluate(evaluateHelpers, "globalThis.untrusted = true;");',
    '});'
  ]));
  const reusedNamedBoundary = reusedNamedCallback.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.file === 'tests/browser/page-evaluate-source-origin.spec.js' &&
    item.executionBoundary === 'function-constructor');
  assert.deepEqual(reusedNamedBoundary?.sourceOriginScopes, [], JSON.stringify(reusedNamedBoundary));

  const escapedNamedCallback = run(makeFiles([
    'async function evaluateHelpers(helperSource) {',
    '  new Function(helperSource)();',
    '}',
    'test("named callback direct invocation", async ({ page }) => {',
    '  await page.evaluate(evaluateHelpers, helpers);',
    '  await evaluateHelpers("globalThis.direct = true;");',
    '});'
  ]));
  const escapedNamedBoundary = escapedNamedCallback.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.file === 'tests/browser/page-evaluate-source-origin.spec.js' &&
    item.executionBoundary === 'function-constructor');
  assert.deepEqual(escapedNamedBoundary?.sourceOriginScopes, [], JSON.stringify(escapedNamedBoundary));

  const aliasedNamedCallback = run(makeFiles([
    'async function evaluateHelpers(helperSource) {',
    '  new Function(helperSource)();',
    '}',
    'const evaluateHelpersAlias = evaluateHelpers;',
    'test("named callback alias", async ({ page }) => {',
    '  await page.evaluate(evaluateHelpersAlias, helpers);',
    '});'
  ]));
  const aliasedNamedBoundary = aliasedNamedCallback.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.file === 'tests/browser/page-evaluate-source-origin.spec.js' &&
    item.executionBoundary === 'function-constructor');
  assert.deepEqual(aliasedNamedBoundary?.sourceOriginScopes, [], JSON.stringify(aliasedNamedBoundary));

  const reassigned = run(makeFiles([
    '  await page.evaluate(helperSource => {',
    '    helperSource = "globalThis.replacement = true;";',
    '    new Function(helperSource)();',
    '  }, helpers);'
  ]));
  const reassignedBoundary = reassigned.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.file === 'tests/browser/page-evaluate-source-origin.spec.js' &&
    item.executionBoundary === 'function-constructor');
  assert.deepEqual(reassignedBoundary?.sourceOriginScopes, [], JSON.stringify(reassignedBoundary));

  const overridden = run(makeFiles([
    '  page.evaluate = callback => callback("globalThis.replacement = true;");',
    '  await page.evaluate(helperSource => new Function(helperSource)(), helpers);'
  ]));
  const overriddenBoundary = overridden.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.file === 'tests/browser/page-evaluate-source-origin.spec.js' &&
    item.executionBoundary === 'function-constructor');
  assert.deepEqual(overriddenBoundary?.sourceOriginScopes, [], JSON.stringify(overriddenBoundary));

  const spreadArgument = run(makeFiles([
    '  await page.evaluate(helperSource => new Function(helperSource)(), ...[helpers]);'
  ]));
  const spreadBoundary = spreadArgument.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.file === 'tests/browser/page-evaluate-source-origin.spec.js' &&
    item.executionBoundary === 'function-constructor');
  assert.deepEqual(spreadBoundary?.sourceOriginScopes, [], JSON.stringify(spreadBoundary));

  const mismatchedArity = run(makeFiles([
    '  await page.evaluate(helperSource => new Function(helperSource)());'
  ]));
  const arityBoundary = mismatchedArity.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.file === 'tests/browser/page-evaluate-source-origin.spec.js' &&
    item.executionBoundary === 'function-constructor');
  assert.deepEqual(arityBoundary?.sourceOriginScopes, [], JSON.stringify(arityBoundary));

  const restParameter = run(makeFiles([
    '  await page.evaluate((...helperSources) => new Function(helperSources[0])(), helpers);'
  ]));
  const restBoundary = restParameter.uncertaintySummary.dynamicExecutionBoundaries.find(item =>
    item.file === 'tests/browser/page-evaluate-source-origin.spec.js' &&
    item.executionBoundary === 'function-constructor');
  assert.deepEqual(restBoundary?.sourceOriginScopes, [], JSON.stringify(restBoundary));

  for (const result of [positive, reassigned, overridden, spreadArgument, mismatchedArity, restParameter]) {
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  }
});

\ntest('reports uncertainty when workflow Node roots use a dynamic working directory', () => {
  const result = run({
    '.github/workflows/ci.yml': [
      'steps:',
      '  - name: Dynamic working directory',
      '    working-directory: ${{ github.workspace }}/tools',
      '    run: node scripts/check.js'
    ].join('\\n'),
    'scripts/check.js': 'module.exports = true;',
    'tools/scripts/check.js': 'module.exports = true;'
  });
  assert.ok(result.roots.some(file => file === 'scripts/check.js'), JSON.stringify(result.roots));
  assert.ok(result.uncertainty.some(item =>
    item.kind === 'workflow-dynamic-working-directory' &&
    item.file === '.github/workflows/ci.yml' &&
    item.certainty === 'unresolved-workflow-working-directory'
  ), JSON.stringify(result.uncertainty));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});
