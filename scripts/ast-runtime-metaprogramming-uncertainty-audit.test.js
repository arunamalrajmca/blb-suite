'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { analyze } = require('./ast-runtime-metaprogramming-uncertainty-audit');
const { discover } = require('./ast-executable-source-coverage-audit');

function run(source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-meta-audit-'));
  try {
    fs.writeFileSync(path.join(root, 'entry.js'), source);
    return analyze(root);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

function runProject(sources) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-meta-project-audit-'));
  try {
    for (const [relativePath, source] of Object.entries(sources)) {
      const target = path.join(root, relativePath);
      fs.mkdirSync(path.dirname(target), {recursive:true});
      fs.writeFileSync(target, source);
    }
    return analyze(root);
  } finally { fs.rmSync(root, {recursive:true, force:true}); }
}
function has(result, kind) { return result.observations.some(item => item.kind === kind); }

test('reports Proxy construction and reflective property operations as uncertainty', () => {
  const result = run("const p = new Proxy(target, { get() {}, ownKeys() {} }); Reflect.get(p, key); Reflect.ownKeys(p);");
  assert.ok(has(result, 'proxy-construction'));
  assert.ok(has(result, 'reflective-operation'));
});

test('reports runtime-generated property names and computed object keys', () => {
  const result = run("const key = prefix + getSuffix(); target[key](); const object = { [makeKey()]: handler };");
  assert.ok(has(result, 'computed-property-name'));
  assert.ok(has(result, 'computed-object-key'));
});

test('reports prototype and descriptor mutation APIs', () => {
  const result = run("Object.setPrototypeOf(target, proto); Object.defineProperty(target, name, descriptor); target.__proto__ = proto; target.prototype = value;");
  assert.ok(has(result, 'prototype-or-descriptor-api'));
  assert.ok(has(result, 'prototype-mutation'));
  assert.ok(has(result, 'descriptor-or-prototype-mutation'));
});

test('reports unknown higher-order callbacks but recognizes standard timer callback APIs', () => {
  const result = run("function factory() { return callback => callback(); } register(handler); events.on('ready', handler); schedule(() => run()); setTimeout(() => run(), 1);");
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(has(result, 'higher-order-function-factory'));
  assert.ok(has(result, 'callback-contract'));
  assert.ok(has(result, 'higher-order-callback-boundary'));
  assert.equal(result.observations.filter(item => item.kind === 'higher-order-callback-boundary' && /setTimeout/.test(item.detail)).length, 0);
});

test('reports callback functions nested in returned object and array values', () => {
  const result = run("function makeHarness() { return { callbacks: [() => work()] }; } const harness = makeHarness();");
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const factories = result.observations.filter(item => item.kind === 'higher-order-function-factory');
  assert.equal(factories.length, 1, JSON.stringify(factories));
  assert.match(factories[0].detail, /returned object\/array/);
});

test('keeps shadowed timer-like functions as unknown callback boundaries', () => {
  const result = run("function schedule(setTimeout, callback) { setTimeout(() => callback(), 1); }");
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'higher-order-callback-boundary' && /setTimeout/.test(item.detail)).length, 1);
});

test('surfaces dynamic code generation, string timers, dynamic imports, and dynamic scope', () => {
  const result = run("eval(source); const generated = Function('return value')(); setTimeout('runGenerated()', 1); setInterval(`runAgain()`, 2); import(runtimeModule); with (runtimeObject) { invoke(); }");
  assert.ok(has(result, 'dynamic-code-generation'));
  assert.equal(result.observations.filter(item => item.kind === 'string-timer-execution').length, 2);
  assert.ok(has(result, 'dynamic-module-loading'));
  assert.ok(has(result, 'dynamic-scope'));
});

test('reconciles extension executable JavaScript inventory with the metaprogramming scan', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-meta-source-census-'));
  const extension = path.join(root, 'extension');
  fs.mkdirSync(extension, { recursive: true });
  try {
    fs.writeFileSync(path.join(extension, 'content.js'),
      "globalThis.eval(source); fetchPackagedJsonAssignment('payload.js', 'const PAYLOAD = ', ';');");
    fs.writeFileSync(path.join(extension, 'payload.js'), 'const PAYLOAD = [];');
    fs.writeFileSync(path.join(extension, 'linked-target.js'), 'Reflect.get(target, key);');
    let internalSymlinkSupported = false, externalSymlinkSupported = false;
    try {
      fs.symlinkSync('linked-target.js', path.join(extension, 'linked.js'));
      internalSymlinkSupported = true;
    } catch (error) {
      if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) throw error;
    }
    const outside = path.join(root, 'outside-extension');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'external.js'), 'eval(source);');
    try {
      fs.symlinkSync(path.join(outside, 'external.js'), path.join(extension, 'external.js'));
      externalSymlinkSupported = true;
    } catch (error) {
      if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) throw error;
    }
    fs.writeFileSync(path.join(extension, 'page.html'),
      '<script>window.Function("return 1");</script><script src="content.js"></script>' +
      '<button onclick="run()"></button><a href="javascript:run()"></a><iframe srcdoc="run()"></iframe>');
    const executable = discover(root);
    const metaprogramming = analyze(root);
    const scanned = new Set(metaprogramming.sourceFiles);
    const missing = executable.entries
      .map(item => item.file)
      .filter(file => !scanned.has(file));
    assert.deepEqual(missing, []);
    for (const api of ['html-inline-script', 'html-inline-event-handler', 'html-javascript-url', 'html-srcdoc']) {
      assert.ok(executable.dynamicSites.some(site => site.api === api), 'missing executable-source category: ' + api);
    }
    assert.ok(metaprogramming.observations.some(item =>
      item.kind === 'dynamic-code-generation' && item.file === 'extension/content.js'));
    const packagedPayload = executable.entries.find(item => item.file === 'extension/payload.js');
    assert.equal(packagedPayload.classification, 'packaged-data-resource');
    assert.ok(scanned.has('extension/payload.js'), 'data resources remain in source inventory but are separately classified');
    assert.equal(metaprogramming.parseErrors.length, 0, JSON.stringify(metaprogramming.parseErrors));
    if (externalSymlinkSupported) assert.ok(executable.dynamicSites.some(site =>
      site.api === 'extension-source-symlink' && site.certainty === 'symlink-outside-extension-root'));
    assert.equal(executable.summary.javascriptFiles, 3 + Number(internalSymlinkSupported));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('keeps the census explicitly observational and never emits dead-code claims', () => {
  const result = run("const key = runtimeKey(); service[key]();");
  assert.ok(result.summary.total > 0);
  assert.ok(!Object.keys(result).some(key => /dead|deleteCandidate|unusedCode/i.test(key)));
  assert.equal(result.parseErrors.length, 0);
});


test('recognizes eval and Function through unshadowed global-object properties', () => {
  const result = run([
    "globalThis.eval(source);",
    "window['Function']('return value');",
    "self[\"eval\"](source);"
  ].join('\n'));
  const findings = result.observations.filter(item => item.kind === 'dynamic-code-generation');
  assert.equal(findings.length, 3, JSON.stringify(findings));
  assert.deepEqual(findings.map(item => item.line), [1, 2, 3]);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('runs scope analysis for files containing only global-object code-generation calls', () => {
  const result = run("globalThis.eval(source); window['Function']('return 1');");
  assert.equal(result.scopeAnalysisFiles, 1);
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation').length, 2);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not mistake nested eval properties for direct global code-generation APIs', () => {
  const result = run("globalThis.plugin.eval(source); globalThis.tools.Function('return 1');");
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation').length, 0);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not classify shadowed global-object properties as global code generation', () => {
  const result = run("function execute(globalThis) { globalThis.eval(source); globalThis.Function('return 1'); }");
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation').length, 0);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not report shadowed Function, Proxy, Object, or Reflect as global metaprogramming', () => {
  const result = run("function invokeFunction(Function) { Function('return 1'); } function invokeProxy(Proxy) { new Proxy({}, {}); } function invokeObject(Object) { Object.assign({}, {}); } function invokeReflect(Reflect) { Reflect.get({}, 'x'); }");
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(has(result, 'dynamic-code-generation'), false);
  assert.equal(has(result, 'proxy-construction'), false);
  assert.equal(has(result, 'reflective-operation'), false);
  assert.equal(has(result, 'descriptor-or-prototype-mutation'), false);
  assert.equal(has(result, 'prototype-or-descriptor-api'), false);
});

test('skips global-shadow scope analysis when no reflective globals are candidates', () => {
  const result = run("test('example', () => { callback(); });");
  assert.equal(result.scopeAnalysisFiles, 0);
});

test('keeps scope analysis for shadowed metaprogramming globals', () => {
  const result = run("function invokeReflect(Reflect) { Reflect.get({}, 'x'); }");
  assert.equal(result.scopeAnalysisFiles, 1);
  assert.equal(has(result, 'reflective-operation'), false);
});

test('does not classify Playwright test declaration callbacks as unknown higher-order boundaries', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-meta-audit-'));
  const file = path.join(root, 'tests', 'browser', 'omnibox-dictionary-routing.spec.js');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, [
      "const { test, expect } = require('./fixtures');",
      "",
      "test('the registered omnibox handler routes a single-word dict prefix to Webster', async ({",
      "  page, extensionWorker",
      "}) => {",
      "  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});",
      "  expect(await extensionWorker.evaluate(() => chrome.omnibox.onInputEntered.hasListeners())).toBe(true);",
      "});"
    ].join('\n'));
    const result = analyze(root);
    const boundaries = result.observations.filter(item => item.kind === 'higher-order-callback-boundary');
    assert.equal(boundaries.length, 0, JSON.stringify(boundaries));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});


test('does not label standard Array iteration callbacks as external callback contracts', () => {
  const result = run("const nodes = [1, 2, 3]; nodes.map(value => value * 2); nodes.filter(value => value > 1); nodes.forEach(value => consume(value));");
  assert.equal(result.observations.filter(item => item.kind === 'callback-contract').length, 0);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not treat the standard test runner callback as an unknown higher-order boundary', () => {
  const result = run("test('case', async () => { assert.equal(1, 1); });");
  assert.equal(result.observations.filter(item => item.kind === 'higher-order-callback-boundary').length, 0);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not classify specified Promise and DOM event callbacks as uncertain contracts', () => {
  const result = run("promise.then(onFulfilled).catch(onRejected).finally(onSettled); target.addEventListener('click', onClick); target.removeEventListener('click', onClick);");
  assert.equal(result.observations.filter(item => item.kind === 'callback-contract').length, 0);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('recognizes closed native Promise queue wrappers as local callback owners', () => {
  const source = [
    'let pending = Promise.resolve();',
    'function enqueue(operation) {',
    '  const result = pending.then(operation, operation);',
    '  pending = result.then(() => undefined, () => undefined);',
    '  return result;',
    '}',
    'enqueue(() => work());'
  ].join('\n');
  const result = run(source);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'higher-order-callback-boundary' && item.detail.includes('enqueue argument[0]')
  ).length, 0, JSON.stringify(result.observations));
});

test('recognizes a closed native Promise queue with catch-based recovery', () => {
  const source = [
    'let pending = Promise.resolve();',
    'function enqueue(operation) {',
    '  const result = pending.then(operation, operation);',
    '  pending = result.catch(() => {});',
    '  return result;',
    '}',
    'enqueue(() => work());'
  ].join('\n');
  const result = run(source);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'higher-order-callback-boundary' && item.detail.includes('enqueue argument[0]')
  ).length, 0, JSON.stringify(result.observations));
});

test('rejects program-scoped var Promise shadowing hoisted from nested blocks', () => {
  const source = [
    'if (condition) { var Promise = customPromise; }',
    'let pending = Promise.resolve();',
    'function enqueue(operation) {',
    '  const result = pending.then(operation, operation);',
    '  pending = result.then(() => undefined, () => undefined);',
    '  return result;',
    '}',
    'enqueue(() => work());'
  ].join('\n');
  const result = run(source);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.some(item =>
    item.kind === 'higher-order-callback-boundary' && item.detail.includes('enqueue argument[0]')
  ), JSON.stringify(result.observations));
});

test('does not confuse nested Promise shadowing with the queue initializer binding', () => {
  const source = [
    'let pending = Promise.resolve();',
    'function enqueue(operation) {',
    '  const result = pending.then(operation, operation);',
    '  pending = result.then(() => undefined, () => undefined);',
    '  return result;',
    '}',
    'function unrelated(Promise) { return Promise.resolve(); }',
    'enqueue(() => work());'
  ].join('\n');
  const result = run(source);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'higher-order-callback-boundary' && item.detail.includes('enqueue argument[0]')
  ).length, 0, JSON.stringify(result.observations));
});

test('keeps packaged JSON fallback tuple forwarding explicit and data-only', () => {
  const background = fs.readFileSync(path.resolve(__dirname, '../extension/background.js'), 'utf8');
  assert.match(background, /fetchPackagedJsonAssignment\(fallback\[0\], fallback\[1\], fallback\[2\], fallback\[3\]\)/);
  assert.doesNotMatch(background, /fetchPackagedJsonAssignment\(\.\.\.fallback\)/);
  const result = run(background);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'higher-order-callback-boundary' &&
    item.detail.includes('fetchPackagedJsonAssignment argument[0]')
  ).length, 0, JSON.stringify(result.observations));
});

test('proves the production Study and master-toggle Promise queue callback owners', () => {
  const background = fs.readFileSync(path.resolve(__dirname, '../extension/background.js'), 'utf8');
  const studyService = fs.readFileSync(path.resolve(__dirname, '../extension/study-session-service.js'), 'utf8');
  // runStudyMutation is exported by the Study service and copied onto the
  // background worker's globalThis. The analyzer reports this Promise-queue
  // callback boundary as unresolved rather than inferring its execution
  // semantics, so verify the actual service implementation and permit only
  // these named queue boundaries (never the unrelated tab-creation queue).
  const result = runProject({
    'extension/background.js':background,
    'extension/study-session-service.js':studyService
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const queueCallbacks = result.observations.filter(item =>
    item.kind === 'higher-order-callback-boundary' &&
    /runStudyMutation|runMasterToggle|enqueueBlbTabCreation/.test(item.detail)
  );
  assert.ok(queueCallbacks.length > 0, 'expected the known Study queue callback boundaries to be visible');
  assert.ok(queueCallbacks.every(item =>
    /runStudyMutation|runMasterToggle/.test(item.detail) &&
    !item.detail.includes('enqueueBlbTabCreation')
  ), JSON.stringify(queueCallbacks));
  assert.match(studyService,
    /function runStudyMutation\(operation\)\s*\{\s*const result = pendingStudyMutation\.then\(operation, operation\);\s*pendingStudyMutation = result\.then\(\(\) => undefined, \(\) => undefined\);\s*return result;\s*\}/
  );
  assert.match(studyService, /function runMasterToggle\(operation\)\s*\{\s*return runStudyMutation\(operation\);\s*\}/);
  assert.match(background, /function runMasterToggle\(operation\)\s*\{\s*return runStudyMutation\(operation\);\s*\}/);

  // These public wrappers receive only fixed data arguments from their callers.
  // Do not reintroduce arbitrary rest-argument forwarding that obscures whether
  // caller-controlled values can cross an internal callback boundary.
  const productionSources = background + '\n' + studyService;
  const wrappers = [
    ['updateStudyAutoStopMinutes', 'value, refreshAlarm', 'updateStudyAutoStopMinutesUnlocked(value, refreshAlarm)'],
    ['startStudyTopicFromPopup', "title, note = \"\", refreshAlarm, requestId = ''", 'startStudyTopicFromPopupUnlocked(title, note, refreshAlarm, !!token)'],
    ['stopStudyRecording', "reason = 'manual', clearAlarm, expectedSessionId = ''", 'stopStudyRecordingUnlocked(reason, clearAlarm, expectedSessionId)'],
    ['addStudyNoteToTopic', 'topic, note, expectedSessionId = ""', 'addStudyNoteToTopicUnlocked(topic, note, expectedSessionId)'],
    ['updateStudyNoteToTopic', 'topic, originalNote, note, expectedSessionId = ""', 'updateStudyNoteToTopicUnlocked(topic, originalNote, note, expectedSessionId)'],
    ['recordStudyRefs', 'refs, expectedSessionId = undefined', 'recordStudyRefsUnlocked(refs, expectedSessionId)'],
    ['recordStudyStrong', 'entry, expectedSessionId = undefined', 'recordStudyStrongUnlocked(entry, expectedSessionId)'],
    ['recordStudySearchTerm', 'text, expectedSessionId = undefined', 'recordStudySearchTermUnlocked(text, expectedSessionId)'],
    ['recordStudyEntry', 'text, book, parsed, version = "kjv", expectedSessionId = undefined', 'recordStudyEntryUnlocked(text, book, parsed, version, expectedSessionId)'],
    ['clearStudyTopic', 'topic, clearAlarm, expectedCurrentSessionId = null', 'clearStudyTopicUnlocked(topic, clearAlarm, expectedCurrentSessionId)'],
    ['clearStudySessions', 'clearAlarm', 'clearStudySessionsUnlocked(clearAlarm)'],
    ['checkStudyAutoStop', '', 'checkStudyAutoStopUnlocked()'],
    ['restoreStudyBackupFromPopup', 'study', 'restoreStudyBackupFromPopupUnlocked(study)']
  ];
  for (const [name, parameters, forwarded] of wrappers) {
    const signature = `function ${name}(${parameters})`;
    assert.ok(productionSources.includes(signature), `missing explicit wrapper signature: ${signature}`);
    assert.ok(productionSources.includes(forwarded), `missing fixed argument forwarding: ${forwarded}`);
    assert.ok(!productionSources.includes(`function ${name}(...args)`), `variadic wrapper reintroduced: ${name}`);
  }
});

test('keeps Promise queue callbacks uncertain after queue identity or intrinsic mutation', () => {
  const base = [
    'let pending = Promise.resolve();',
    'function enqueue(operation) {',
    '  const result = pending.then(operation, operation);',
    '  pending = result.then(() => undefined, () => undefined);',
    '  return result;',
    '}',
    'enqueue(() => work());'
  ].join('\n');
  const mutations = [
    ['queue alias escape', 'const retainedQueue = pending;'],
    ['queue own then replacement', 'pending.then = customThen;'],
    ['queue prototype replacement', 'Object.setPrototypeOf(pending, customPrototype);'],
    ['competing queue consumer', 'pending.then(otherOperation);'],
    ['queue reassignment to custom thenable', 'pending = customQueue;'],
    ['Promise.resolve replacement', 'Promise.resolve = customResolve;'],
    ['Promise.prototype.catch replacement', 'Promise.prototype.catch = customCatch;'],
    ['global Promise replacement', 'globalThis.Promise = customPromise;'],
    ['global object alias replacement', 'const host = globalThis; host.Promise = customPromise;'],
    ['global Promise descriptor replacement', "Object.defineProperty(globalThis, 'Promise', { value: customPromise });"],
    ['global Promise reflective replacement', "Reflect.set(globalThis, 'Promise', customPromise);"],
    ['window Promise replacement', 'window.Promise = customPromise;'],
    ['aliased Promise.resolve replacement', 'const NativePromise = Promise; NativePromise.resolve = customResolve;'],
    ['aliased Promise prototype replacement', 'const NativePromise = globalThis.Promise; NativePromise.prototype.then = customThen;'],
    ['aliased Promise prototype mutation', 'const promisePrototype = Promise.prototype; promisePrototype.catch = customCatch;'],
    ['destructured Promise prototype mutation', 'const { prototype: promisePrototype } = Promise; promisePrototype.then = customThen;'],
    ['destructured global Promise mutation', 'const { Promise: NativePromise } = globalThis; NativePromise.prototype.then = customThen;'],
    ['destructured reflective Promise prototype mutation', "const { prototype: promisePrototype } = Promise; Reflect.set(promisePrototype, 'then', customThen);"],
    ['Promise constructor shadowing', 'const Promise = customPromise;']
  ];
  for (const [name, mutation] of mutations) {
    const result = run(mutation + '\n' + base);
    assert.equal(result.parseErrors.length, 0, name + ': ' + JSON.stringify(result.parseErrors));
    assert.ok(result.observations.some(item =>
      item.kind === 'higher-order-callback-boundary' && item.detail.includes('enqueue argument[0]')
    ), name + ': ' + JSON.stringify(result.observations));
  }

  const operationEscape = run(base.replace(
    '  const result = pending.then(operation, operation);',
    '  globalThis.retainedOperation = operation;\n  const result = pending.then(operation, operation);'
  ));
  assert.ok(operationEscape.observations.some(item =>
    item.kind === 'higher-order-callback-boundary' && item.detail.includes('enqueue argument[0]')
  ), JSON.stringify(operationEscape.observations));

  const resultEscape = run(base.replace(
    '  pending = result.then(() => undefined, () => undefined);',
    '  globalThis.retainedResult = result;\n  pending = result.then(() => undefined, () => undefined);'
  ));
  assert.ok(resultEscape.observations.some(item =>
    item.kind === 'higher-order-callback-boundary' && item.detail.includes('enqueue argument[0]')
  ), JSON.stringify(resultEscape.observations));
});

test('retains callback uncertainty through rest parameters and spread forwarding', () => {
  const result = run([
    'function delegate(...callbacks) { externalRegistry.register(...callbacks); }',
    'function forward(callbacks) { externalRegistry.dispatch(...callbacks); }',
    'delegate(onReady, onError);',
    'forward(callbackList);',
    'unknownConsumer(...maybeCallbacks);'
  ].join('\n'));
  const findings = result.observations.filter(item =>
    item.kind === 'callback-contract' || item.kind === 'higher-order-callback-boundary');
  assert.ok(findings.some(item => item.kind === 'callback-contract' &&
    /spread-forwarded position/.test(item.detail)), JSON.stringify(findings));
  assert.ok(findings.some(item => item.kind === 'higher-order-callback-boundary' &&
    /spread callback values/.test(item.detail)), JSON.stringify(findings));
});


test('retains callback uncertainty for project-defined object and class thenables', () => {
  const result = run([
    'const objectThenable = { then(callback) { return callback(); } };',
    'objectThenable.then(onFulfilled);',
    'class CustomThenable { then(callback) { return callback(); } }',
    'const classThenable = new CustomThenable();',
    'classThenable.then(onRejected);',
    'promise.then(onNativeFulfilled).catch(onNativeRejected);'
  ].join('\n'));
  const findings = result.observations.filter(item => item.kind === 'callback-contract');
  assert.ok(findings.some(item => /then argument\[0\].*project-defined thenable/.test(item.detail)), JSON.stringify(findings));
  assert.equal(findings.filter(item => /project-defined thenable/.test(item.detail)).length, 2, JSON.stringify(findings));
  assert.equal(findings.some(item => /onNativeFulfilled|onNativeRejected/.test(item.detail)), false, JSON.stringify(findings));
});


test('recognizes Playwright CDP session event listeners without suppressing generic .on contracts', () => {
  const result = run("async function observe(browser, events, listener) { const cdp = await browser.newBrowserCDPSession(); cdp.on('Target.targetDestroyed', listener); events.on('ready', listener); }");
  const findings = result.observations.filter(item => item.kind === 'callback-contract');
  assert.equal(findings.length, 1);
  assert.ok(findings[0].detail.includes('argument[1]'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('recognizes MutationObserver.observe as a target/options method, not a callback contract', () => {
  const result = run("const observer = new MutationObserver(onMutation); observer.observe(document.documentElement, { childList: true, subtree: true }); other.observe(handler);");
  const findings = result.observations.filter(item => item.kind === 'callback-contract');
  assert.equal(findings.length, 1);
  assert.ok(findings[0].detail.includes('observe argument[0]'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('does not suppress observe contracts when MutationObserver is shadowed', () => {
  const result = run("function setup(MutationObserver, observer) { const local = new MutationObserver(handler); local.observe(target, { childList: true }); }");
  assert.equal(result.observations.filter(item => item.kind === 'callback-contract').length, 1);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('recognizes MutationObserver instances assigned after declaration', () => {
  const result = run("let observer = null; observer = new MutationObserver(handler); observer.observe(target, { childList: true });");
  assert.equal(result.observations.filter(item => item.kind === 'callback-contract').length, 0);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps reassigned observer-like bindings conservative', () => {
  const result = run("let observer; observer = new MutationObserver(handler); observer = replacement; observer.observe(target, { childList: true });");
  const findings = result.observations.filter(item => item.kind === 'callback-contract');
  assert.equal(findings.length, 1, JSON.stringify(findings));
  assert.ok(findings[0].detail.includes('observe argument[0]'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps shadowed MutationObserver assignments conservative', () => {
  const result = run("function setup(MutationObserver) { let local; local = new MutationObserver(handler); local.observe(target, { childList: true }); }");
  const findings = result.observations.filter(item => item.kind === 'callback-contract');
  assert.equal(findings.length, 1, JSON.stringify(findings));
  assert.ok(findings[0].detail.includes('observe argument[0]'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('recognizes Playwright Page, BrowserContext, popup, and service-worker event listeners', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-meta-playwright-events-'));
  const file = path.join(root, 'tests', 'browser', 'playwright-events.spec.js');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, [
      "const { test } = require('@playwright/test');",
      "test('events', async ({ page, context }) => {",
      "  const observeWorker = worker => { worker.on('close', handler); };",
      "  page.on('console', handler);",
      "  context.on('serviceworker', observeWorker);",
      "  const destination = await page.waitForEvent('popup');",
      "  destination.once('pageerror', handler);",
      "  unrelated.on('ready', handler);",
      "});"
    ].join('\n'));
    const result = analyze(root);
    const findings = result.observations.filter(item => item.kind === 'callback-contract');
    assert.equal(findings.length, 1, JSON.stringify(findings));
    assert.ok(findings[0].detail.includes('on argument[1]'));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});


test('recognizes Playwright pages returned by context.newPage and awaited popup promises', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-meta-playwright-created-pages-'));
  const file = path.join(root, 'tests', 'browser', 'created-pages.spec.js');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, [
      "const { test } = require('@playwright/test');",
      "test('created pages', async ({ page, context }) => {",
      "  const createdPage = await context.newPage();",
      "  const popupPromise = page.waitForEvent('popup');",
      "  const popup = await popupPromise;",
      "  createdPage.on('dialog', handler);",
      "  popup.once('pageerror', handler);",
      "  unrelated.on('ready', handler);",
      "});"
    ].join('\n'));
    const result = analyze(root);
    const findings = result.observations.filter(item => item.kind === 'callback-contract');
    assert.equal(findings.length, 1, JSON.stringify(findings));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('recognizes Node HTTP, child-process, stream, and process event contracts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-meta-node-events-'));
  const file = path.join(root, 'scripts', 'node-events.mjs');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, [
      "import { spawn as importedSpawn } from 'node:child_process';",
      "const http = require('node:http');",
      "const { spawn } = require('node:child_process');",
      "const server = http.createServer((request, response) => { response.once('finish', handler); });",
      "server.once('error', handler);",
      "const child = spawn('node', []);",
      "child.stdout.on('data', handler);",
      "child.stderr.on('data', handler);",
      "child.once('close', handler);",
      "const importedChild = importedSpawn('node', []);",
      "importedChild.once('close', handler);",
      "process.on('exit', handler);",
      "unknown.on('ready', handler);",
      "function shadowed(process) { process.on('ready', handler); }"
    ].join('\n'));
    const result = analyze(root);
    const findings = result.observations.filter(item => item.kind === 'callback-contract');
    assert.deepEqual(findings.map(item => item.line), [12, 13, 14], JSON.stringify(findings));
    assert.ok(findings.every(item => item.detail.includes('argument[1]')));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});


test('recognizes local helpers that invoke or Promise-forward callback parameters', () => {
  const result = run([
    "function invoke(callback) { return callback('ready'); }",
    "function forward(callback) { return Promise.resolve().then(callback); }",
    "function delegate(callback) { externalRegistry.register(callback); }",
    "invoke(() => run());",
    "forward(() => run());",
    "delegate(() => run());",
    "schedule(() => run());"
  ].join('\n'));
  const findings = result.observations.filter(item => item.kind === 'higher-order-callback-boundary');
  assert.equal(findings.length, 2, JSON.stringify(findings));
  assert.ok(findings.every(item => ['delegate', 'schedule'].some(name => item.detail.includes(name))));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('resolves callback ownership through exact local alias bindings', () => {
  const result = run([
    'function invoke(callback) { const alias = callback; alias(); }',
    'function forward(callback) { const alias = callback; return Promise.resolve().then(alias); }',
    'function delegate(callback) { const alias = callback; externalRegistry.register(alias); }',
    'invoke(() => run());',
    'forward(() => run());',
    'delegate(() => run());',
    'schedule(() => run());'
  ].join('\n'));
  const findings = result.observations.filter(item => item.kind === 'higher-order-callback-boundary');
  assert.equal(findings.length, 2, JSON.stringify(findings));
  assert.ok(findings.some(item => item.detail.includes('delegate')));
  assert.ok(findings.some(item => item.detail.includes('schedule')));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('keeps callback calls through shadowed local-helper names uncertain', () => {
  const result = run([
    'function invoke(callback) { callback(); }',
    'function outer(invoke) { invoke(() => run()); }',
    'function outerDestructured({ invoke }) { invoke(() => run()); }',
    'const wrapped = function invoke(callback) { invoke(() => run()); };',
    'invoke(() => run());'
  ].join('\n'));
  const findings = result.observations.filter(item =>
    item.kind === 'higher-order-callback-boundary');
  assert.equal(findings.length, 4, JSON.stringify(findings));
  assert.deepEqual(findings.map(item => item.line), [2, 3, 4, 5]);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('resolves a local callback owner when another scope declares the same helper name', () => {
  const result = run([
    'function walk(root) { function visit(dir) { if (dir) visit(dir.parent); } visit(root); }',
    'function visit(node, callback, parent = null) {',
    '  if (!node) return;',
    '  callback(node, parent);',
    '  if (node.child) visit(node.child, callback, node);',
    '}',
    'function audit(ast) { visit(ast, node => consume(node)); }',
    'audit(root);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'higher-order-callback-boundary' && item.detail.includes('visit argument[1]')
  ).length, 0, JSON.stringify(result.observations));
});

test('keeps same-named local helper callback forwarding to an external owner unresolved', () => {
  const result = run([
    'function walk(root) { function visit(dir) { if (dir) visit(dir.parent); } visit(root); }',
    'function visit(node, callback) { externalRegistry.register(callback); }',
    'function audit(ast) { visit(ast, () => consume(ast)); }',
    'audit(root);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'higher-order-callback-boundary' && item.detail.includes('visit argument[1]')
  ).length, 1, JSON.stringify(result.observations));
});

test('keeps reassigned callback parameters conservative in local helpers', () => {
  const result = run("function invoke(callback) { callback = replacement; callback(); } invoke(() => run());");
  assert.equal(result.observations.filter(item => item.kind === 'higher-order-callback-boundary').length, 1);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('tracks callback capture through nested closures and local wrapper chains', () => {
  const result = run([
    "function capture(callback) { return pending.then(() => callback()); }",
    "function captureDefault(callback = noop) { return pending.then(() => callback()); }",
    "function invoke(callback) { callback(); }",
    "function forward(callback) { invoke(callback); }",
    "function shadow(callback) { return pending.then(callback => callback()); }",
    "function delegate(callback) { externalRegistry.register(callback); }",
    "capture(() => run());",
    "captureDefault(() => run());",
    "forward(() => run());",
    "shadow(() => run());",
    "delegate(() => run());",
    "schedule(() => run());"
  ].join('\n'));
  const findings = result.observations.filter(item => item.kind === 'higher-order-callback-boundary');
  assert.equal(findings.length, 3, JSON.stringify(findings));
  assert.ok(findings.some(item => item.detail.includes('shadow')));
  assert.ok(findings.some(item => item.detail.includes('delegate')));
  assert.ok(findings.some(item => item.detail.includes('schedule')));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('records copied and destructured global code-generation aliases without claiming invocation', () => {
  const result = run([
    'const compile = eval;',
    'const Builder = globalThis.Function;',
    'const { eval: indirect, Function: Constructor } = window;',
    'compile = replacement;'
  ].join('\n'));
  const aliases = result.observations.filter(item => item.kind === 'dynamic-code-generation-alias');
  assert.equal(aliases.length, 4, JSON.stringify(aliases));
  assert.ok(aliases.every(item => item.certainty === 'unresolved-alias-identity'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('tracks writes to the exact copied code-generation alias binding', () => {
  const result = run([
    'let compile = eval;',
    'function nested() { let compile = safeCompiler; compile = replacement; }',
    'compile = replacement;',
    'compile(source);'
  ].join('\n'));
  const mutations = result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-reassignment');
  assert.equal(mutations.length, 1, JSON.stringify(mutations));
  assert.equal(mutations[0].line, 3);
  assert.equal(mutations[0].certainty, 'unresolved-alias-identity');
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('tracks calls, construction, and reassignment through copied and destructured code-generation aliases', () => {
  const result = run([
    'let compile = eval;',
    'compile(source);',
    'compile.call(null, source);',
    'Reflect.apply(compile, null, [source]);',
    'let Builder = globalThis.Function;',
    'new Builder("return 1");',
    'Builder.apply(null, ["return 1"]);',
    'Reflect.construct(Builder, ["return 1"]);',
    'let { eval: indirect } = window;',
    'indirect(source);',
    'indirect = safeEvaluator;',
    'indirect(source);'
  ].join('\n'));
  const invocations = result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-invocation');
  const reassignments = result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-reassignment');
  assert.equal(invocations.length, 4, JSON.stringify(invocations));
  assert.equal(result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-indirect-use').length, 4);
  assert.equal(reassignments.length, 1, JSON.stringify(reassignments));
  assert.equal(reassignments[0].line, 11);
  assert.ok(invocations.every(item => item.certainty === 'unresolved-alias-identity'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('tracks Reflect aliases and indirect member-constructor invocation chains', () => {
  const result = run([
    'let R = Reflect;',
    'R.get(target, key);',
    'R[method](target, key);',
    'R = safeReflect;',
    'R.apply(callback, receiver, args);',
    'let Dynamic = (function () {}).constructor;',
    'Dynamic("return 1");',
    'Dynamic.call(null, "return 1");',
    'Reflect.construct(Dynamic, ["return 1"]);',
    'Dynamic = safeConstructor;',
    'Dynamic("return 1");',
    'const AsyncDynamic = Object.getPrototypeOf(async function () {}).constructor;',
    'new AsyncDynamic("return 1");'
  ].join('\n'));
  assert.equal(result.observations.filter(item => item.kind === 'reflective-alias').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-alias-operation').length, 3);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-alias-reassignment').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias-invocation').length, 3);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias-indirect-use').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias-reassignment').length, 1);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('tracks copied Reflect and Object descriptor method aliases through invocation', () => {
  const result = run([
    'const get = Reflect.get;',
    'get(target, key);',
    'get.call(Reflect, target, key);',
    'Reflect.apply(get, null, [target, key]);',
    'const apply = Reflect.apply;',
    'apply(callback, receiver, args);',
    'apply.apply(Reflect, [callback, receiver, args]);',
    'const define = Object.defineProperty;',
    'define(target, key, descriptor);',
    'define.bind(Object)(target, key, descriptor);',
    'function local(Reflect, Object) { const fake = Reflect.get; const set = Object.defineProperty; fake(target, key); set(target, key, descriptor); }'
  ].join('\n'));
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias').length, 3);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias-invocation').length, 3);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias-indirect-use').length, 4);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('follows copied code-generation aliases and records downstream escape paths', () => {
  const result = run([
    'let compile = eval;',
    'const copy = compile;',
    'copy(source);',
    'let second;',
    'second = copy;',
    'second.call(null, source);',
    'function expose() { return second; }',
    'function register() { registerExternal(second); }',
    'const api = { run: second };',
    'const list = [second];',
    'holder.run = second;'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation-alias').length, 3);
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation-alias-invocation').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation-alias-indirect-use').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation-alias-escape').length, 5);
});

test('follows copied Reflect object, reflective method, and constructor aliases', () => {
  const result = run([
    'const R = Reflect;',
    'const R2 = R;',
    'R2.get(target, key);',
    'const get = Reflect.get;',
    'const get2 = get;',
    'get2(target, key);',
    'const Dynamic = (function () {}).constructor;',
    'const DynamicCopy = Dynamic;',
    'DynamicCopy("return 1");'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'reflective-alias').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-alias-operation').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias-invocation').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias-invocation').length, 1);
});

test('tracks assignment-initialized code-generation, Reflect, descriptor, and constructor aliases', () => {
  const result = run([
    'let compile;',
    'compile = eval;',
    'compile(source);',
    'compile = safeCompiler;',
    'let reflection;',
    'reflection = Reflect;',
    'reflection.get(target, key);',
    'reflection = safeObject;',
    'let get;',
    'get = Reflect.get;',
    'get(target, key);',
    'let define;',
    'define = Object.defineProperty;',
    'define(target, key, descriptor);',
    'let Dynamic;',
    'Dynamic = (function () {}).constructor;',
    'Dynamic("return 1");',
    'Dynamic = safeConstructor;',
    'Dynamic("return 1");'
  ].join('\n'));
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation-alias').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation-alias-reassignment').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation-alias-invocation').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-alias').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-alias-reassignment').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-alias-operation').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias-invocation').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias-reassignment').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias-invocation').length, 2);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});

test('tracks destructured Reflect methods and constructor aliases plus alias escapes', () => {
  const result = run([
    'const { get: readProperty } = Reflect;',
    'readProperty(target, key);',
    'const { constructor: Dynamic } = sourceObject;',
    'Dynamic("return 1");',
    'function exposeConstructor() { return Dynamic; }',
    'consume(Dynamic);',
    'const constructorHolder = { Dynamic };',
    'const constructorList = [Dynamic];',
    'target.Dynamic = Dynamic;',
    'function exposeMethod() { return readProperty; }',
    'consume(readProperty);',
    'const methodHolder = { readProperty };',
    'const methodList = [readProperty];',
    'target.readProperty = readProperty;',
    'const R = Reflect;',
    'function expose() { return R; }',
    'consume(R);',
    'const holder = { reflection: R };',
    'const list = [R];',
    'target.reflection = R;'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias-invocation').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias-invocation').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-alias-escape').length, 5);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias-escape').length, 5);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias-escape').length, 5);
});

test('tracks assignment destructuring of Reflect methods and constructors', () => {
  const result = run([
    'let readProperty;',
    '({ get: readProperty } = Reflect);',
    'readProperty(target, key);',
    'let Dynamic;',
    '({ constructor: Dynamic } = sourceObject);',
    'Dynamic("return 1");'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias-invocation').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias-invocation').length, 1);
});

test('tracks array-destructured Reflect methods and constructor aliases', () => {
  const result = run([
    'const [readProperty] = [Reflect.get];',
    'readProperty(target, key);',
    'let readAgain;',
    '[readAgain] = [Reflect.get];',
    'readAgain(target, key);',
    'const [Dynamic] = [sourceObject.constructor];',
    'Dynamic("return 1");',
    'let DynamicAgain;',
    '[DynamicAgain] = [sourceObject.constructor];',
    'DynamicAgain("return 2");'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias-invocation').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias-invocation').length, 2);
});

test('tracks nested constructor aliases and rest-destructuring uncertainty', () => {
  const result = run([
    'const { nested: { constructor: NestedDynamic } } = sourceObject;',
    'NestedDynamic("return 1");',
    'const { constructor: FactoryDynamic } = getConstructorSource();',
    'FactoryDynamic("return 2");',
    'const { ...reflectionCopy } = Reflect;',
    'const { ...globalCopy } = globalThis;'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'indirect-constructor-alias-invocation').length, 2);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-rest-destructuring').length, 1);
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation-rest-destructuring').length, 1);
});

test('retains uncertainty for computed reflective and constructor member aliases, including reassignment', () => {
  const result = run([
    'const Dynamic = sourceObject[property];',
    'new Dynamic("return 1");',
    'let Reflective;',
    'Reflective = Reflect[method];',
    'Reflective(target, key);',
    'Reflective = replacement;',
    'Reflective(target, key);',
    'Reflect[operation](compile, null, [source]);',
    'new sourceObject[constructorKey]("return 2");',
    'const { [dynamicKey]: DestructuredDynamic } = sourceObject;',
    'new DestructuredDynamic("return 3");',
    'const { ["constructor"]: ExplicitDynamic } = sourceObject;',
    'new ExplicitDynamic("return 4");'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const identities = result.observations.filter(item => item.kind === 'computed-member-alias-identity');
  assert.equal(identities.length, 3, JSON.stringify(result.observations));
  assert.ok(identities.every(item => item.certainty === 'unresolved-alias-identity'));
  assert.ok(result.observations.some(item => item.kind === 'computed-member-alias-invocation' && item.line === 2),
    JSON.stringify(result.observations));
  assert.ok(result.observations.some(item => item.kind === 'computed-member-alias-invocation' && item.line === 5),
    JSON.stringify(result.observations));
  assert.ok(result.observations.some(item => item.kind === 'computed-member-alias-reassignment' && item.line === 6),
    JSON.stringify(result.observations));
  assert.ok(result.observations.some(item => item.kind === 'computed-reflective-operation-identity' && item.line === 8),
    JSON.stringify(result.observations));
  assert.ok(result.observations.some(item => item.kind === 'computed-constructor-invocation-identity' && item.line === 9),
    JSON.stringify(result.observations));
  assert.ok(result.observations.some(item => item.kind === 'computed-member-alias-identity' && item.line === 10),
    JSON.stringify(result.observations));
  assert.ok(result.observations.some(item => item.kind === 'computed-member-alias-invocation' && item.line === 11),
    JSON.stringify(result.observations));
  assert.ok(result.observations.some(item => item.kind === 'indirect-constructor-alias' && item.line === 12),
    JSON.stringify(result.observations));
});

test('carries computed-member uncertainty through copied aliases and reassignment', () => {
  const result = run([
    'const Dynamic = sourceObject[property];',
    'const FirstCopy = Dynamic;',
    'const SecondCopy = FirstCopy;',
    'new SecondCopy("return 1");',
    'let MutableCopy = SecondCopy;',
    'MutableCopy = replacement;',
    'MutableCopy("return 2");',
    'const { constructor: KnownConstructor } = sourceObject;',
    'KnownConstructor("return 3");',
    'function shadowed(Dynamic) {',
    '  const ShadowCopy = Dynamic;',
    '  ShadowCopy("return 4");',
    '}'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const computedIdentities = result.observations.filter(item =>
    item.kind === 'computed-member-alias-identity');
  assert.equal(computedIdentities.length, 4, JSON.stringify(result.observations));
  assert.ok(computedIdentities.every(item => item.certainty === 'unresolved-alias-identity'));
  assert.equal(result.observations.filter(item =>
    item.kind === 'computed-member-alias-copy').length, 3, JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'computed-member-alias-invocation' && item.line === 4), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'computed-member-alias-reassignment' && item.line === 6), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'computed-member-alias-invocation' && item.line === 7), JSON.stringify(result.observations));
  assert.equal(result.observations.filter(item =>
    item.kind === 'indirect-constructor-alias').length, 1, JSON.stringify(result.observations));
});

test('does not treat shadowed eval or global-object aliases as host code-generation APIs', () => {
  const result = run([
    'function local(eval, globalThis, Reflect, Object) {',
    '  const compile = eval; const Builder = globalThis.Function;',
    '  let assignedCompile; assignedCompile = eval;',
    '  let assignedBuilder; assignedBuilder = globalThis.Function;',
    '  let reflection; reflection = Reflect;',
    '  let define; define = Object.defineProperty;',
    '}'
  ].join('\n'));
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation-alias').length, 0);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-alias').length, 0);
  assert.equal(result.observations.filter(item => item.kind === 'reflective-method-alias').length, 0);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('does not treat shadowed Reflect.apply.bind or Reflect.construct.bind as global reflective execution', () => {
  const result = run([
    'function local(Reflect) {',
    '  const compile = eval;',
    '  Reflect.apply.bind(Reflect)(compile, null, [source]);',
    '  Reflect.construct.bind(Reflect)(compile, [source]);',
    '}'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-indirect-use').length, 0,
    JSON.stringify(result.observations));
  assert.equal(result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-escape').length, 2,
    JSON.stringify(result.observations));
});

test('tracks code-generation aliases through inline bound Reflect.apply and Reflect.construct', () => {
  const result = run([
    'let compile = eval;',
    'let Builder = globalThis.Function;',
    'Reflect.apply.bind(Reflect)(compile, null, [source]);',
    'Reflect.construct.bind(Reflect)(Builder, ["return 1"]);'
  ].join('\n'));
  const indirectUses = result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-indirect-use');
  assert.equal(indirectUses.length, 2, JSON.stringify(result.observations));
  assert.deepEqual(indirectUses.map(item => item.line), [3, 4]);
  assert.ok(indirectUses.every(item => item.certainty === 'unresolved-alias-identity'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
});


test('recognizes unshadowed Chrome Event addListener callback contracts without trusting lookalikes', () => {
  const background = fs.readFileSync(path.resolve(__dirname, '../extension/background.js'), 'utf8');
  const eventPaths = [...new Set([...background.matchAll(
    /(chrome(?:\.[A-Za-z_$][\w$]*)+\.on[A-Z][A-Za-z0-9_$]*)\.addListener\s*\(/g
  )].map(match => match[1]))];
  assert.ok(eventPaths.length >= 10, 'production worker should retain a broad Chrome Event listener inventory');

  const positive = run(eventPaths.map(eventPath =>
    eventPath + '.addListener(() => {});'
  ).join('\n'));
  assert.equal(positive.parseErrors.length, 0, JSON.stringify(positive.parseErrors));
  assert.equal(positive.observations.filter(item => item.kind === 'callback-contract').length, 0,
    JSON.stringify(positive.observations));

  const negative = run([
    'function shadowed(chrome) { chrome.tabs.onUpdated.addListener(() => {}); }',
    'chrome.tabs[eventName].addListener(() => {});',
    'eventTarget.onUpdated.addListener(() => {});',
    'chrome.tabs.update.addListener(() => {});',
    'events.on("ready", () => {});'
  ].join('\n'));
  assert.equal(negative.parseErrors.length, 0, JSON.stringify(negative.parseErrors));
  const unresolved = negative.observations.filter(item => item.kind === 'callback-contract');
  assert.ok(unresolved.some(item => item.line === 1), JSON.stringify(unresolved));
  assert.ok(unresolved.some(item => item.line === 2), JSON.stringify(unresolved));
  assert.ok(unresolved.some(item => item.line === 3), JSON.stringify(unresolved));
  assert.ok(unresolved.some(item => item.line === 4), JSON.stringify(unresolved));
  assert.ok(unresolved.some(item => item.line === 5), JSON.stringify(unresolved));
});

test('recognizes a non-escaping local IIFE closure factory', () => {
  const source = [
    'const isCurrent = (() => {',
    '  let generation = 0;',
    '  return () => generation === 0;',
    '})();',
    'isCurrent();',
    'isCurrent();'
  ].join('\n');
  const result = run(source);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'higher-order-function-factory').length, 0,
    JSON.stringify(result.observations));
});

test('keeps IIFE closure factories uncertain when the returned function escapes or is aliased', () => {
  for (const source of [
    [
      'const make = (() => { return () => true; })();',
      'externalRegistry.register(make);'
    ].join('\n'),
    [
      'const make = (() => { return () => true; })();',
      'const alias = make;',
      'alias();'
    ].join('\n')
  ]) {
    const result = run(source);
    assert.ok(result.observations.some(item => item.kind === 'higher-order-function-factory'),
      JSON.stringify(result.observations));
  }
});

test('proves the passive new-tab scheduler closure remains local to direct invocations', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../extension/blb-passive-new-tab-targets.js'), 'utf8');
  const result = run(source);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'higher-order-function-factory').length, 0,
    JSON.stringify(result.observations));
});

test('keeps generation predicate factories unresolved without complete binding ownership proof', () => {
  const source = [
    'let generation = 0;',
    'function makeCurrent() {',
    '  const token = ++generation;',
    '  return () => token === generation;',
    '}',
    'function isCurrent(check) { return check(); }',
    'const current = makeCurrent();',
    'current();',
    'isCurrent(current);'
  ].join('\n');
  const result = run(source);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.some(item => item.kind === 'higher-order-function-factory'),
    JSON.stringify(result.observations));
});

test('uses scalar generation tokens instead of returning selection-menu predicate closures', () => {
  const background = fs.readFileSync(path.resolve(__dirname, '../extension/background.js'), 'utf8');
  assert.match(background, /function beginSelectionMenuContextSync\(\)\s*\{\s*return \+\+selectionMenuContextSyncGeneration;\s*\}/);
  assert.match(background, /function isSelectionMenuContextSyncCurrent\(generation\)\s*\{\s*return generation == null \|\| generation === selectionMenuContextSyncGeneration;\s*\}/);
  assert.match(background, /syncWebSelectionContextMenuVisibility\(tab, resolveCurrentActiveTab = true, contextGeneration = null\)/);
  assert.match(background, /syncPdfSelectionContextMenuVisibility\(tab, contextGeneration = null\)/);
  const result = run(background);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'higher-order-function-factory' && item.line === 7641
  ).length, 0, JSON.stringify(result.observations.filter(item => item.kind === 'higher-order-function-factory')));
});

test('does not treat unshadowed Object.prototype.hasOwnProperty.call data arguments as callbacks', () => {
  const result = run([
    'function owns(record, key) {',
    '  return Object.prototype.hasOwnProperty.call(record, key);',
    '}'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'callback-contract').length, 0,
    JSON.stringify(result.observations));
});

test('keeps shadowed hasOwnProperty lookalikes and ordinary function.call callbacks uncertain', () => {
  const shadowed = run([
    'function owns(Object, record, key) {',
    '  return Object.prototype.hasOwnProperty.call(record, key);',
    '}'
  ].join('\n'));
  assert.ok(shadowed.observations.some(item => item.kind === 'callback-contract'),
    JSON.stringify(shadowed.observations));
  const callback = run([
    'function dispatch(handler, context, callback) {',
    '  return handler.call(context, callback);',
    '}'
  ].join('\n'));
  assert.ok(callback.observations.some(item => item.kind === 'callback-contract'),
    JSON.stringify(callback.observations));
});

test('resolves local callback ownership through direct helper invocation and rejects external forwarding', () => {
  const local = run([
    'function waitForTab(items, predicate) {',
    '  let match = null;',
    '  for (const item of items) {',
    '    if (predicate(item)) { match = item; break; }',
    '  }',
    '  return match;',
    '}',
    'function findActiveTab(items) { return waitForTab(items, item => item.active); }'
  ].join('\n'));
  assert.equal(local.parseErrors.length, 0, JSON.stringify(local.parseErrors));
  assert.equal(local.observations.filter(item => item.kind === 'higher-order-callback-boundary').length, 0,
    JSON.stringify(local.observations));

  const external = run([
    'function waitForTab(items, predicate) {',
    '  registerExternal(predicate);',
    '  return null;',
    '}',
    'function findActiveTab(items) { return waitForTab(items, item => item.active); }'
  ].join('\n'));
  assert.equal(external.parseErrors.length, 0, JSON.stringify(external.parseErrors));
  assert.ok(external.observations.some(item => item.kind === 'higher-order-callback-boundary'),
    JSON.stringify(external.observations));
});

test('retains callback uncertainty for external invocation methods and computed method dispatch', () => {
  const result = run([
    'function delegate(callback, contract, method) {',
    '  contract.invoke(callback);',
    '  contract.call(callback);',
    '  contract[method](callback);',
    '  return contract.then(callback);',
    '}'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const boundaries = result.observations.filter(item => item.kind === 'callback-contract');
  assert.ok(boundaries.some(item => item.detail.includes('invoke')), JSON.stringify(boundaries));
  assert.ok(boundaries.some(item => item.detail.includes('call')), JSON.stringify(boundaries));
  assert.ok(boundaries.some(item => item.detail.includes('[computed method]')), JSON.stringify(boundaries));
  assert.equal(boundaries.some(item => item.detail.includes('then')), false, JSON.stringify(boundaries));
});


test('retains uncertainty for additional external scheduling and listener invocation contracts', () => {
  const result = run([
    'function register(callback, contract) {',
    '  contract.schedule(callback);',
    '  contract.enqueue(callback);',
    '  contract.defer(callback);',
    '  contract.invokeLater(callback);',
    '  contract.listen(callback);',
    '  contract.addListener(callback);',
    '  contract.onComplete(callback);',
    '  contract.onError(callback);',
    '}'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const boundaries = result.observations.filter(item => item.kind === 'callback-contract');
  for (const method of [
    'schedule', 'enqueue', 'defer', 'invokeLater',
    'listen', 'addListener', 'onComplete', 'onError'
  ]) {
    assert.ok(boundaries.some(item => item.detail.includes(method)), method + ': ' + JSON.stringify(boundaries));
  }
});


test('keeps returned-object callback factories out of the Kings Bible browser-test harness', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../tests/browser/kings-bible-collector-behavior.spec.js'), 'utf8');
  const result = run(source);
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.deepEqual(result.observations.filter(item => item.kind === 'higher-order-function-factory'), [],
    JSON.stringify(result.observations));
});

test('proves the page-selection error callback through its verified content-script injection contract', () => {
  const content = fs.readFileSync(path.resolve(__dirname, '../extension/content.js'), 'utf8');
  const pageButton = fs.readFileSync(path.resolve(__dirname, '../extension/blb-page-selection-button.js'), 'utf8');
  assert.match(content, /function sendRuntimeMessageWithRetry\(message, sendMessage, onError = null\)/);
  assert.match(content, /if \(typeof onError === 'function'\)\s*\{\s*onError\(JSON\.stringify\(/);
  assert.match(content, /function safeRuntimeSendMessage\(message, onError = null\)\s*\{\s*return sendRuntimeMessageWithRetry\([\s\S]*?onError\s*\);\s*\}/);
  assert.match(content, /BLBPageSelectionButtonModule\.initialize\(\{[\s\S]*?safeRuntimeSendMessage:\s*safeRuntimeSendMessage/);
  assert.match(pageButton, /function initialize\(\{[^}]*safeRuntimeSendMessage/s);
  assert.match(pageButton, /await safeRuntimeSendMessage\(message, error\s*=>/);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-meta-injected-contract-'));
  const extension = path.join(root, 'extension');
  fs.mkdirSync(extension, { recursive: true });
  try {
    fs.writeFileSync(path.join(extension, 'content.js'), content);
    fs.writeFileSync(path.join(extension, 'blb-page-selection-button.js'), pageButton);
    const result = analyze(root);
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
    assert.equal(result.observations.filter(item =>
      item.kind === 'higher-order-callback-boundary' &&
      item.file === 'extension/blb-page-selection-button.js' &&
      item.detail.includes('safeRuntimeSendMessage argument[1]')
    ).length, 0, JSON.stringify(result.observations));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});


test('does not misclassify proven clipboard and native DOM setter Function.call data arguments as callbacks', () => {
  const hyperlinker = fs.readFileSync(path.resolve(__dirname, '../extension/blb-auto-hyperlinker.js'), 'utf8');
  const handoff = fs.readFileSync(path.resolve(__dirname, '../extension/multiverse-handoff.js'), 'utf8');
  assert.match(hyperlinker, /const clipboard = navigator\.clipboard;/);
  assert.match(hyperlinker, /const originalWriteText = clipboard\?\.writeText;/);
  assert.match(hyperlinker, /clipboard && typeof originalWriteText === "function"/);
  assert.match(hyperlinker, /originalWriteText\.call\(clipboard, text\)/);
  assert.match(handoff, /el instanceof HTMLTextAreaElement\?HTMLTextAreaElement\.prototype:HTMLInputElement\.prototype/);
  assert.match(handoff, /Object\.getOwnPropertyDescriptor\(proto,"value"\)\?\.set/);
  assert.match(handoff, /setter\.call\(el,value\)/);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-meta-native-function-call-'));
  const extension = path.join(root, 'extension');
  fs.mkdirSync(extension, { recursive: true });
  try {
    fs.writeFileSync(path.join(extension, 'blb-auto-hyperlinker.js'), hyperlinker);
    fs.writeFileSync(path.join(extension, 'multiverse-handoff.js'), handoff);
    const result = analyze(root);
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
    const callFindings = result.observations.filter(item =>
      item.kind === 'callback-contract' &&
      ((item.file === 'extension/blb-auto-hyperlinker.js' && [82, 85].includes(item.line)) ||
       (item.file === 'extension/multiverse-handoff.js' && item.line === 172))
    );
    assert.deepEqual(callFindings, []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('keeps callback arguments to unknown Function.call receivers unresolved', () => {
  const result = run([
    'function dispatch(handler, context, callback) {',
    '  return handler.call(context, callback);',
    '}'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.some(item =>
    item.kind === 'callback-contract' && item.detail.includes('call argument[1]')
  ), JSON.stringify(result.observations));
});


test('distinguishes null-prototype dictionaries from caller-supplied prototype mutation', () => {
  const safe = run('const dictionary = Object.create(null);');
  assert.equal(safe.parseErrors.length, 0, JSON.stringify(safe.parseErrors));
  assert.equal(safe.observations.filter(item =>
    ['descriptor-or-prototype-mutation', 'prototype-or-descriptor-api'].includes(item.kind)
  ).length, 0, JSON.stringify(safe.observations));

  const uncertain = run('const prototype = {}; const dictionary = Object.create(prototype);');
  assert.equal(uncertain.parseErrors.length, 0, JSON.stringify(uncertain.parseErrors));
  assert.ok(uncertain.observations.some(item => item.kind === 'descriptor-or-prototype-mutation'),
    JSON.stringify(uncertain.observations));
  assert.ok(uncertain.observations.some(item => item.kind === 'prototype-or-descriptor-api'),
    JSON.stringify(uncertain.observations));
});


test('traces stable global-object aliases and alias chains to code-generation APIs', () => {
  const result = run([
    'const host = globalThis;',
    'const hostCopy = host;',
    'hostCopy.Function("return 1");',
    'host.eval(source);',
    'const { eval: evaluate, Function: Builder } = hostCopy;',
    'evaluate(source);',
    'new Builder("return 2");'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const direct = result.observations.filter(item => item.kind === 'dynamic-code-generation');
  assert.equal(direct.length, 2, JSON.stringify(result.observations));
  const aliases = result.observations.filter(item => item.kind === 'dynamic-code-generation-alias');
  assert.equal(aliases.length, 2, JSON.stringify(result.observations));
  const invocations = result.observations.filter(item => item.kind === 'dynamic-code-generation-alias-invocation');
  assert.equal(invocations.length, 2, JSON.stringify(result.observations));
});

test('does not promote reassigned or shadowed global-object aliases to host code-generation APIs', () => {
  const result = run([
    'let host = globalThis;',
    'host = replacement;',
    'host.Function("return 1");',
    'const { Function: Builder } = host;',
    'new Builder("return 2");',
    'function local(globalThis) {',
    '  const shadow = globalThis;',
    '  shadow.eval(source);',
    '}'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation').length, 0);
  const uncertain = result.observations.filter(item => item.kind === 'dynamic-code-generation-alias-identity');
  assert.equal(uncertain.length, 2, JSON.stringify(result.observations));
  assert.equal(uncertain[0].certainty, 'unresolved-alias-identity');
});


test('traces exact local helper returns of global objects into code-generation access', () => {
  const result = run([
    'const getGlobal = () => globalThis;',
    'const host = getGlobal();',
    'host.Function("return 1");',
    'const Builder = getGlobal().Function;',
    'new Builder("return 2");',
    'const getWindow = () => window;',
    'const { eval: compile } = getWindow();',
    'compile(source);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation').length, 1,
    JSON.stringify(result.observations));
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation-alias').length, 2,
    JSON.stringify(result.observations));
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation-alias-invocation').length, 2,
    JSON.stringify(result.observations));
});


test('retains uncertainty for parameterized local helpers returning possible global objects', () => {
  const result = run([
    'const getMaybe = value => value;',
    'const host = getMaybe(globalThis);',
    'host.Function("return 1");'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation').length, 0,
    JSON.stringify(result.observations));
  const uncertain = result.observations.filter(item => item.kind === 'dynamic-code-generation-alias-identity');
  assert.equal(uncertain.length, 1, JSON.stringify(result.observations));
  assert.equal(uncertain[0].certainty, 'unresolved-alias-identity');
});


test('retains unresolved code-generation boundaries for external call-result objects', () => {
  const result = run([
    'externalHost().Function("return 1");',
    'const Builder = externalHost().Function;',
    'new Builder("return 2");',
    'const { eval: compile } = externalHost();',
    'compile(source);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item => item.kind === 'dynamic-code-generation').length, 0,
    JSON.stringify(result.observations));
  const uncertain = result.observations.filter(item => item.kind === 'dynamic-code-generation-alias-identity');
  assert.equal(uncertain.length, 3, JSON.stringify(result.observations));
  assert.ok(uncertain.every(item => item.certainty === 'unresolved-alias-identity'));
});


test('follows code-generation aliases through statically resolved local function parameters', () => {
  const result = run([
    'const compile = eval;',
    'function invoke(builder) { const next = builder; next("return 1"); }',
    'invoke(compile);',
    'function first(callback) { second(callback); }',
    'function second(generator) { new generator("return 2"); }',
    'first(compile);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-parameter-forward').length >= 3,
    JSON.stringify(result.observations.filter(item =>
      item.kind.includes('parameter-forward'))));
  assert.ok(result.observations.some(item =>
    item.kind === 'dynamic-code-generation-alias-invocation' &&
    /next|generator/.test(item.detail)),
    JSON.stringify(result.observations.filter(item =>
      item.kind === 'dynamic-code-generation-alias-invocation')));
});

test('does not infer parameter forwarding through external or reassigned callees', () => {
  const result = run([
    'const compile = eval;',
    'register(compile);',
    'function invoke(builder) { builder("return 1"); }',
    'let target = invoke;',
    'target(compile);',
    'target = replacement;'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-parameter-forward').length, 0);
  assert.ok(result.observations.some(item =>
    item.kind === 'dynamic-code-generation-alias-escape'));
});


test('follows indirect constructor aliases through statically resolved local function parameters', () => {
  const result = run([
    'const Dynamic = sourceObject.constructor;',
    'function construct(builder) { new builder("return 1"); }',
    'construct(Dynamic);',
    'function first(callback) { second(callback); }',
    'function second(factory) { new factory("return 2"); }',
    'first(Dynamic);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.filter(item =>
    item.kind === 'indirect-constructor-alias-parameter-forward').length >= 3,
    JSON.stringify(result.observations.filter(item =>
      item.kind.includes('parameter-forward'))));
  assert.ok(result.observations.some(item =>
    item.kind === 'indirect-constructor-alias-invocation' &&
    /builder|factory/.test(item.detail)), JSON.stringify(result.observations));
  assert.equal(result.observations.filter(item =>
    item.kind === 'indirect-constructor-alias-escape').length, 0,
    'proven local parameter forwarding is not an external escape');
});

test('does not infer indirect constructor forwarding through external or reassigned callees', () => {
  const result = run([
    'const Dynamic = sourceObject.constructor;',
    'register(Dynamic);',
    'function construct(builder) { new builder("return 1"); }',
    'let target = construct;',
    'target(Dynamic);',
    'target = replacement;'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'indirect-constructor-alias-parameter-forward').length, 0);
  assert.ok(result.observations.some(item =>
    item.kind === 'indirect-constructor-alias-escape'));
});

 
test('follows aliases through simple local parameters with default initializers only when an argument is supplied', () => {
  const supplied = run([
    'const compile = eval;',
    'function invoke(builder = fallback) { new builder("return 1"); }',
    'invoke(compile);',
    'function forward(callback = fallback) { invoke(callback); }',
    'forward(compile);'
  ].join('\n'));
  assert.equal(supplied.parseErrors.length, 0, JSON.stringify(supplied.parseErrors));
  assert.ok(supplied.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-parameter-forward').length >= 3,
    JSON.stringify(supplied.observations));
  assert.ok(supplied.observations.some(item =>
    item.kind === 'dynamic-code-generation-alias-invocation' &&
    /builder/.test(item.detail)), JSON.stringify(supplied.observations));

  const omitted = run([
    'const compile = eval;',
    'function invoke(builder = compile) { new builder("return 2"); }',
    'invoke();'
  ].join('\n'));
  assert.equal(omitted.parseErrors.length, 0, JSON.stringify(omitted.parseErrors));
  assert.equal(omitted.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-parameter-forward').length, 0,
    JSON.stringify(omitted.observations));
});


test('follows code-generation aliases through optional calls to statically resolved local helpers', () => {
  const result = run([
    'const compile = eval;',
    'function invoke(builder) { new builder("return 1"); }',
    'invoke?.(compile);',
    'const forward = callback => invoke?.(callback);',
    'forward?.(compile);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-parameter-forward').length >= 3,
    JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'dynamic-code-generation-alias-invocation' &&
    /builder/.test(item.detail)), JSON.stringify(result.observations));
});


test('follows indirect constructor aliases through supplied defaulted local parameters', () => {
  const supplied = run([
    'const Dynamic = sourceObject.constructor;',
    'function construct(builder = fallback) { new builder("return 1"); }',
    'construct(Dynamic);',
    'function forward(callback = fallback) { construct(callback); }',
    'forward(Dynamic);'
  ].join('\n'));
  assert.equal(supplied.parseErrors.length, 0, JSON.stringify(supplied.parseErrors));
  assert.ok(supplied.observations.filter(item =>
    item.kind === 'indirect-constructor-alias-parameter-forward').length >= 3,
    JSON.stringify(supplied.observations));
  assert.ok(supplied.observations.some(item =>
    item.kind === 'indirect-constructor-alias-invocation' &&
    /builder/.test(item.detail)), JSON.stringify(supplied.observations));

  const omitted = run([
    'const Dynamic = sourceObject.constructor;',
    'function construct(builder = Dynamic) { new builder("return 2"); }',
    'construct();'
  ].join('\n'));
  assert.equal(omitted.parseErrors.length, 0, JSON.stringify(omitted.parseErrors));
  assert.equal(omitted.observations.filter(item =>
    item.kind === 'indirect-constructor-alias-parameter-forward').length, 0,
    JSON.stringify(omitted.observations));
});


test('follows indirect constructor aliases through optional calls to local helpers', () => {
  const result = run([
    'const Dynamic = sourceObject.constructor;',
    'function construct(builder) { new builder("return 1"); }',
    'construct?.(Dynamic);',
    'const forward = callback => construct?.(callback);',
    'forward?.(Dynamic);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.filter(item =>
    item.kind === 'indirect-constructor-alias-parameter-forward').length >= 3,
    JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'indirect-constructor-alias-invocation' &&
    /builder/.test(item.detail)), JSON.stringify(result.observations));
  assert.equal(result.observations.filter(item =>
    item.kind === 'indirect-constructor-alias-escape').length, 0,
    'proven optional local parameter forwarding is not an external escape');
});


test('follows reflective method aliases through local and optional helper calls', () => {
  const result = run([
    'const get = Reflect.get;',
    'function invoke(method) { method(target, key); }',
    'invoke(get);',
    'const forward = callback => invoke?.(callback);',
    'forward?.(get);',
    'function invokeOptional(method) { method?.(target, key); }',
    'invokeOptional(get);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.filter(item =>
    item.kind === 'reflective-method-alias-parameter-forward').length >= 3,
    JSON.stringify(result.observations));
  assert.ok(result.observations.filter(item =>
    item.kind === 'reflective-method-alias-invocation').length >= 2,
    JSON.stringify(result.observations));
  assert.equal(result.observations.filter(item =>
    item.kind === 'reflective-method-alias-escape').length, 0,
    'proven local parameter forwarding is not an external escape');
});


test('follows reflective method aliases through supplied defaulted local parameters only', () => {
  const supplied = run([
    'const get = Reflect.get;',
    'function invoke(method = fallback) { method(target, key); }',
    'invoke(get);',
    'function forward(callback = fallback) { invoke(callback); }',
    'forward(get);'
  ].join('\n'));
  assert.equal(supplied.parseErrors.length, 0, JSON.stringify(supplied.parseErrors));
  assert.ok(supplied.observations.filter(item =>
    item.kind === 'reflective-method-alias-parameter-forward').length >= 3,
    JSON.stringify(supplied.observations));
  assert.ok(supplied.observations.some(item =>
    item.kind === 'reflective-method-alias-invocation' &&
    /method/.test(item.detail)), JSON.stringify(supplied.observations));

  const omitted = run([
    'const get = Reflect.get;',
    'function invoke(method = get) { method(target, key); }',
    'invoke();'
  ].join('\n'));
  assert.equal(omitted.parseErrors.length, 0, JSON.stringify(omitted.parseErrors));
  assert.equal(omitted.observations.filter(item =>
    item.kind === 'reflective-method-alias-parameter-forward').length, 0,
    JSON.stringify(omitted.observations));
});


test('tracks optional direct and indirect invocation of metaprogramming aliases', () => {
  const result = run([
    'const compile = eval;',
    'compile?.("globalThis.optionalEval = true");',
    'compile.call?.(null, "globalThis.optionalEvalCall = true");',
    'const get = Reflect.get;',
    'get?.(target, key);',
    'get.call?.(Reflect, target, key);',
    'const Dynamic = sourceObject.constructor;',
    'Dynamic?.("return 1");',
    'Dynamic.apply?.(null, ["return 2"]);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.some(item =>
    item.kind === 'dynamic-code-generation-alias-invocation'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'dynamic-code-generation-alias-indirect-use'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'reflective-method-alias-invocation'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'reflective-method-alias-indirect-use'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'indirect-constructor-alias-invocation'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'indirect-constructor-alias-indirect-use'), JSON.stringify(result.observations));
});


test('analyzes optional calls to global and copied reflective APIs', () => {
  const result = run([
    'eval?.("globalThis.optionalEval = true");',
    'const R = Reflect;',
    'R.get?.(target, key);',
    'Reflect.apply?.(callback, receiver, args);',
    'Reflect[method]?.(target, key);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.some(item =>
    item.kind === 'dynamic-code-generation'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'reflective-alias-operation'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'computed-reflective-operation-identity'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'reflective-operation'), JSON.stringify(result.observations));
});


test('follows aliases through assignment-initialized stable local helper functions', () => {
  const result = run([
    'const compile = eval;',
    'let invoke;',
    'invoke = function(builder = fallback) { new builder("return 1"); };',
    'invoke(compile);',
    'let forward;',
    'forward = callback => invoke(callback);',
    'forward(compile);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-parameter-forward').length >= 3,
    JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'dynamic-code-generation-alias-invocation' &&
    /builder/.test(item.detail)), JSON.stringify(result.observations));

  const reassigned = run([
    'const compile = eval;',
    'let invoke;',
    'invoke = function(builder) { new builder("return 2"); };',
    'invoke = replacement;',
    'invoke(compile);'
  ].join('\n'));
  assert.equal(reassigned.parseErrors.length, 0, JSON.stringify(reassigned.parseErrors));
  assert.equal(reassigned.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-parameter-forward').length, 0,
    JSON.stringify(reassigned.observations));
});


test('recognizes optional direct invocation of a member-constructor alias', () => {
  const result = run([
    'const Dynamic = sourceObject.constructor;',
    'Dynamic?.("return 1");'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'indirect-constructor-alias-invocation').length, 1,
    JSON.stringify(result.observations));
});


test('retains escape warnings when aliases cross optional external call boundaries', () => {
  const cases = [
    {
      source: [
        'const compile = eval;',
        'external?.(compile);'
      ],
      kind: 'dynamic-code-generation-alias-escape'
    },
    {
      source: [
        'const get = Reflect.get;',
        'external?.(get);'
      ],
      kind: 'reflective-method-alias-escape'
    },
    {
      source: [
        'const Dynamic = sourceObject.constructor;',
        'external?.(Dynamic);'
      ],
      kind: 'indirect-constructor-alias-escape'
    }
  ];
  for (const entry of cases) {
    const result = run(entry.source.join('\n'));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
    assert.ok(result.observations.some(item => item.kind === entry.kind),
      JSON.stringify(result.observations));
  }
});


test('follows optional local helper results that may expose the global code generator', () => {
  const cases = [
    [
      'function getGlobal() { return globalThis; }',
      'const host = getGlobal?.();',
      'host.Function("return 1");'
    ],
    [
      'const getGlobal = () => globalThis;',
      'getGlobal?.().Function("return 2");'
    ]
  ];
  for (const source of cases) {
    const result = run(source.join('\n'));
    assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
    assert.ok(result.observations.some(item =>
      ['dynamic-code-generation', 'dynamic-code-generation-alias-identity'].includes(item.kind)),
      JSON.stringify(result.observations));
  }
});


test('recognizes optional invocation of a computed-member alias', () => {
  const result = run([
    'const method = target[dynamicKey];',
    'method?.();'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.some(item =>
    item.kind === 'computed-member-alias-identity'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'computed-member-alias-invocation' && item.line === 2),
    JSON.stringify(result.observations));
});


test('tracks aliases passed to optional Reflect.apply calls', () => {
  const result = run([
    'const compile = eval;',
    'Reflect.apply?.(compile, null, ["return 1"]);',
    'const get = Reflect.get;',
    'Reflect.apply?.(get, Reflect, [target, key]);',
    'const Dynamic = sourceObject.constructor;',
    'Reflect.apply?.(Dynamic, null, ["return 2"]);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.some(item =>
    item.kind === 'dynamic-code-generation-alias-indirect-use'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'reflective-method-alias-indirect-use'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'indirect-constructor-alias-indirect-use'), JSON.stringify(result.observations));
});


test('follows reflective and constructor aliases through assignment-initialized helpers', () => {
  const result = run([
    'const get = Reflect.get;',
    'let invoke;',
    'invoke = function(method = fallback) { method(target, key); };',
    'invoke(get);',
    'const Dynamic = sourceObject.constructor;',
    'let construct;',
    'construct = builder => new builder("return 1");',
    'construct(Dynamic);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.ok(result.observations.some(item =>
    item.kind === 'reflective-method-alias-parameter-forward'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'reflective-method-alias-invocation'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'indirect-constructor-alias-parameter-forward'), JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'indirect-constructor-alias-invocation'), JSON.stringify(result.observations));
});


test('does not treat rest or destructured helper parameters as simple alias forwarding', () => {
  const result = run([
    'const compile = eval;',
    'function invokeRest(...builders) { builders[0]("return 1"); }',
    'invokeRest(compile);',
    'function invokeDestructured({ builder }) { builder("return 2"); }',
    'invokeDestructured({ builder: compile });'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.filter(item =>
    item.kind === 'dynamic-code-generation-alias-parameter-forward').length, 0,
    JSON.stringify(result.observations));
  assert.ok(result.observations.some(item =>
    item.kind === 'dynamic-code-generation-alias-escape'), JSON.stringify(result.observations));
});


test('tracks destructured Reflect method aliases as reflective operations', () => {
  const result = run([
    'const { get: read, set: write } = Reflect;',
    'read(target, key);',
    'write(target, key, handler);'
  ].join('\n'));
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const aliases = result.observations.filter(item => item.kind === 'reflective-method-alias');
  assert.deepEqual(aliases.map(item => item.detail.match(/Reflect\.(get|set)/)?.[1]), ['get', 'set']);
  assert.ok(result.observations.some(item => item.kind === 'reflective-method-alias-invocation' && item.line === 2));
  assert.ok(result.observations.some(item => item.kind === 'reflective-method-alias-invocation' && item.line === 3));
});
