'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { analyze } = require('./ast-computed-property-reachability-audit');

function run(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'computed-property-audit-'));
  try {
    for (const [name, source] of Object.entries(files)) {
      const target = path.join(root, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, source);
    }
    return analyze(root);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test('recognizes finite conditional key sets and receiver-owned properties', () => {
  const result = run({
    'main.js': "const service = { start() {}, stop() {}, reset() {} }; const key = flag ? 'start' : 'stop'; service[key]();"
  });
  assert.equal(result.parseErrors.length, 0);
  assert.equal(result.observations.length, 0, 'finite literal key unions are not unresolved');
});

test('propagates constant key aliases through local bindings', () => {
  const result = run({
    'main.js': "const service = { start() {}, stop() {} }; const selected = 'start'; const alias = selected; service[alias]();"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, 'constant aliases are bounded');
});

test('invalidates stale finite property keys after an unknown reassignment', () => {
  const result = run({
    'main.js': "const service = { start() {}, stop() {} }; let key = 'start'; key = readFromStorage(); service[key]();"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown', JSON.stringify(result.observations[0]));
  assert.deepEqual(result.observations[0].candidateProperties, ['start', 'stop']);
  assert.equal(result.observations[0].role, 'call');
});

test('invalidates aliases when their source key binding becomes unknown', () => {
  const result = run({
    'main.js': "const service = { start() {}, stop() {} }; let key = 'start'; const alias = key; key = readFromStorage(); service[alias]();"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown', JSON.stringify(result.observations[0]));
  assert.deepEqual(result.observations[0].candidateProperties, ['start', 'stop']);
});

test('retains unknown keys but reports bounded receiver candidates without claiming a target', () => {
  const result = run({
    'main.js': "const registry = { alpha() {}, beta() {} }; const key = readFromStorage(); registry[key]();"
  });
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown', JSON.stringify(result.observations[0]));
  assert.deepEqual(result.observations[0].candidateProperties, ['alpha', 'beta']);
  assert.equal(result.observations[0].role, 'call');
});

test('does not retain array-like receiver identity after an unknown reassignment', () => {
  const result = run({
    'main.js': "let values = [1, 2, 3]; values = loadRuntimeValue(); const index = getIndex(); values[index];"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.notEqual(result.observations[0].receiverKind, 'array-like');
});

test('tracks class methods and prototype assignments as receiver candidates', () => {
  const result = run({
    'main.js': "class Worker { start() {} stop() {} } Worker.prototype.reset = function() {}; const key = getKey(); new Worker()[key]();"
  });
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].candidateCount, 0, 'complex receiver expressions are not attributed to an owner');
  const separate = run({
    'main.js': "class Worker { start() {} stop() {} } Worker.prototype.reset = function() {}; const key = getKey(); const worker = new Worker(); worker[key]();"
  });
  assert.equal(separate.observations.length, 1);
  assert.equal(separate.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(separate.observations[0].candidateProperties, ['reset', 'start', 'stop']);
});

test('does not treat computed writes as proof that a property is read or invoked', () => {
  const result = run({
    'main.js': "const target = { start() {} }; const key = getKey(); target[key] = handler;"
  });
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].role, 'write');
  assert.deepEqual(result.observations[0].candidateProperties, ['start']);
});

test('propagates exported object ownership and constant keys through named imports and re-exports', () => {
  const result = run({
    'lib/service.js': 'export const registry = { start() {}, stop() {} }; export const DEFAULT_METHOD = "start";',
    'lib/facade.js': "export { registry, DEFAULT_METHOD as METHOD } from './service.js';",
    'main.js': "import { registry, METHOD } from './lib/facade.js'; const alias = registry; const key = readFromStorage(); alias[key](); registry[METHOD];"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown', JSON.stringify(result.observations[0]));
  assert.deepEqual(result.observations[0].candidateProperties, ['start', 'stop']);
});

test('propagates receiver ownership and unknown key arguments through imported dispatchers', () => {
  const result = run({
    'lib/dispatcher.js': 'export function dispatch(target, key) { target[key](); }',
    'lib/facade.js': "export { dispatch as route } from './dispatcher.js';",
    'main.js': [
      "import { route } from './lib/facade.js';",
      "const service = { start() {}, stop() {} };",
      "const invoke = route;",
      "invoke(service, 'start');",
      "invoke(service, readFromStorage());"
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].file, 'lib/dispatcher.js');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown', JSON.stringify(result.observations[0]));
  assert.deepEqual(result.observations[0].candidateProperties, ['start', 'stop']);
  assert.equal(result.observations[0].role, 'call');
  assert.deepEqual(result.observations[0].keyValues, []);
});

test('propagates computed dispatch through namespace import aliases', () => {
  const result = run({
    'lib/dispatcher.js': 'export function dispatch(target, key) { target[key](); }',
    'main.js': [
      "import * as api from './lib/dispatcher.js';",
      'const routes = api;',
      'const service = { start() {}, stop() {} };',
      'routes.dispatch(service, readFromStorage());'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].file, 'lib/dispatcher.js');
  assert.equal(result.observations[0].role, 'call');
  assert.deepEqual(result.observations[0].candidateProperties, ['start', 'stop']);
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown', JSON.stringify(result.observations[0]));
});

test('propagates constructor receiver candidates through an imported dispatcher', () => {
  const result = run({
    'lib/factory.js': 'export function construct(factory, key) { new factory[key](); }',
    'main.js': [
      "import { construct } from './lib/factory.js';",
      'class Worker { start() {} stop() {} }',
      'construct(Worker, readFactoryName());'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].file, 'lib/factory.js');
  assert.equal(result.observations[0].role, 'construct');
  assert.deepEqual(result.observations[0].candidateProperties, ['start', 'stop']);
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown', JSON.stringify(result.observations[0]));
});

test('propagates computed dispatch arguments through a default-exported function', () => {
  const result = run({
    'lib/dispatcher.js': 'export default (target, key) => target[key]();',
    'main.js': [
      "import dispatch from './lib/dispatcher.js';",
      'const service = { start() {}, stop() {} };',
      'dispatch(service, readFromStorage());'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].file, 'lib/dispatcher.js');
  assert.equal(result.observations[0].role, 'call');
  assert.deepEqual(result.observations[0].candidateProperties, ['start', 'stop']);
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown', JSON.stringify(result.observations[0]));
});

test('propagates receiver ownership through local return and alias chains', () => {
  const result = run({
    'main.js': [
      'function createService() { const service = { start() {}, stop() {} }; return service; }',
      'function forwardService() { const alias = createService(); return alias; }',
      'const service = forwardService();',
      'const key = readRuntimeKey();',
      'service[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown', JSON.stringify(result.observations[0]));
  assert.deepEqual(result.observations[0].candidateProperties, ['start', 'stop']);
  assert.equal(result.observations[0].role, 'call');
});

test('marks receiver aliases uncertain after escape to unknown calls', () => {
  const result = run({
    'main.js': [
      'const target = { start() {}, stop() {} };',
      'const alias = target;',
      'consume(alias);',
      'target[key]();',
      'alias[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2);
  assert.ok(result.observations.every(item => item.receiverEscaped === true));
  assert.ok(result.observations.every(item => item.status === 'receiver-properties-escaped-key-unknown'));
  assert.ok(result.observations.every(item => item.candidateCount === 0));
});

test('unions receiver properties across statically known local factory return branches', () => {
  const result = run({
    'main.js': [
      'function createOpen() { const service = { open() {} }; return service; }',
      'function createClose() { const service = { close() {} }; return service; }',
      'function chooseService(flag) { if (flag) return createOpen(); return createClose(); }',
      'const service = chooseService(flag);',
      'service[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown', JSON.stringify(result.observations[0]));
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('tracks dynamic keys through Object descriptor and ownership APIs', () => {
  const result = run({
    'main.js': [
      'const target = { first: 1, second: 2 };',
      'Object.getOwnPropertyDescriptor(target, key);',
      'Object.defineProperty(target, key, { value: 3 });',
      'Object.hasOwn(target, key);',
      'Object.prototype.hasOwnProperty.call(target, key);',
      'Object.prototype.propertyIsEnumerable.call(target, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.deepEqual(result.observations.map(item => item.role), [
    'reflective-descriptor-read', 'reflective-descriptor-write',
    'reflective-has', 'reflective-has', 'reflective-has'
  ]);
  assert.ok(result.observations.every(item => item.status === 'receiver-properties-known-key-unknown'));
});

test('tracks unknown computed keys passed to Reflect property operations', () => {
  const result = run({
    'main.js': [
      'const service = { start() {}, stop() {} };',
      'const key = readRuntimeKey();',
      'Reflect.get(service, key);',
      'const R = Reflect;',
      'const R2 = R;',
      'R2.get(service, key);',
      'Reflect.set(service, key, handler);',
      'Reflect.has(service, key);',
      'Reflect.deleteProperty(service, key);',
      'Reflect.getOwnPropertyDescriptor(service, key);',
      'Reflect.defineProperty(service, key, { value: handler });'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 7);
  assert.deepEqual(result.observations.map(item => item.role),
    ['reflective-read', 'reflective-read', 'reflective-write', 'reflective-has', 'reflective-delete', 'reflective-descriptor-read', 'reflective-descriptor-write']);
  assert.ok(result.observations.every(item => item.candidateProperties.includes('start') &&
    item.candidateProperties.includes('stop')));
});

test('tracks Reflect methods destructured from the global namespace and its aliases', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readRuntimeKey();',
      'const reflection = Reflect;',
      'const { get: read, set: write } = reflection;',
      'read(service, key);',
      'write(service, key, handler);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2, JSON.stringify(result.observations));
  assert.deepEqual(result.observations.map(item => item.role), ['reflective-read', 'reflective-write']);
  assert.ok(result.observations.every(item =>
    item.status === 'receiver-properties-known-key-unknown' &&
    item.candidateProperties.includes('open') && item.candidateProperties.includes('close')));
});

test('tracks optional Reflect property access and optional reflective method calls', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readRuntimeKey();',
      'const read = Reflect?.get;',
      'read(service, key);',
      'const readAlias = Reflect.get;',
      'readAlias?.(service, key);',
      'Reflect.get?.(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 3, JSON.stringify(result.observations));
  assert.ok(result.observations.every(item => item.role === 'reflective-read'));
  assert.ok(result.observations.every(item =>
    item.status === 'receiver-properties-known-key-unknown' &&
    item.candidateProperties.includes('open') && item.candidateProperties.includes('close')));
});


test('tracks bound Reflect methods captured through optional bind access', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readRuntimeKey();',
      'const read = Reflect.get?.bind(Reflect);',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('propagates receiver ownership through imported factory return bindings', () => {
  const result = run({
    'lib/factory.js': [
      'export function makeService() {',
      '  const service = { start() {}, stop() {} };',
      '  return service;',
      '}'
    ].join('\n'),
    'main.js': [
      "import { makeService } from './lib/factory.js';",
      'const service = makeService();',
      'const key = readRuntimeKey();',
      'service[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown', JSON.stringify(result.observations[0]));
  assert.deepEqual(result.observations[0].candidateProperties, ['start', 'stop']);
});

test('unions imported factory ownership across statically known return branches', () => {
  const result = run({
    'lib/factory.js': [
      'export function makeService(flag) {',
      '  if (flag) { const openService = { open() {} }; return openService; }',
      '  const closeService = { close() {} }; return closeService;',
      '}'
    ].join('\n'),
    'main.js': [
      "import { makeService } from './lib/factory.js';",
      'const service = makeService(flag);',
      'service[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('resolves multi-module factory return chains and unions known branches', () => {
  const result = run({
    'lib/factory.js': [
      "import { createService } from './service.js';",
      'export function makeService(flag) { return createService(flag); }'
    ].join('\n'),
    'lib/service.js': [
      'export function createService(flag) {',
      '  if (flag) { const openService = { open() {} }; return openService; }',
      '  const closeService = { close() {} }; return closeService;',
      '}'
    ].join('\n'),
    'main.js': [
      "import { makeService } from './lib/factory.js';",
      'const service = makeService(flag);',
      'service[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('keeps cyclic cross-module factory returns unresolved', () => {
  const result = run({
    'lib/a.js': [
      "import { makeB } from './b.js';",
      'export function makeA() { return makeB(); }'
    ].join('\n'),
    'lib/b.js': [
      "import { makeA } from './a.js';",
      'export function makeB() { return makeA(); }'
    ].join('\n'),
    'main.js': [
      "import { makeA } from './lib/a.js';",
      'const service = makeA();',
      'service[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].candidateCount, 0);
  assert.equal(result.observations[0].status, 'receiver-or-key-unknown');
});

test('propagates property ownership from a default-exported object', () => {
  const result = run({
    'lib/router.js': 'export default { open() {}, close() {} };',
    'main.js': "import router from './lib/router.js'; const key = getRuntimeKey(); router[key]();"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('classifies storage-backed object maps and records the dynamic key origin', () => {
  const result = run({
    'main.js': "async function update(origin, site) { const data = await chrome.storage.local.get({pageSites:{}}); const pageSites = data.pageSites && typeof data.pageSites === 'object' ? {...data.pageSites} : {}; pageSites[site] = true; return pageSites[origin]; }"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2);
  for (const observation of result.observations) {
    assert.equal(observation.receiverKind, 'storage-backed-container');
    assert.equal(observation.storageField, 'pageSites');
    assert.equal(observation.keyDefinition, 'parameter-or-loop-binding');
  }
  const write = result.observations.find(item => item.role === 'write');
  assert.equal(write.valueExpression, 'true');
});

test('recognizes literal globalThis registries and inline object key domains', () => {
  const result = run({
    'registry.js': "globalThis.Registry = Object.freeze({alpha: 1, beta: 2});",
    'main.js': "const key = getKey(); globalThis.Registry[key]; ({'1':'I','2':'II','3':'III'})[key];"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2);
  assert.deepEqual(result.observations[0].candidateProperties, ['alpha', 'beta']);
  assert.deepEqual(result.observations[1].candidateProperties, ['1', '2', '3']);
});

test('classifies computed array accesses separately from object-key dispatch', () => {
  const result = run({
    'main.js': "const tokens = 'one two'.split(' '); const index = getIndex(); tokens[index];"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].receiverKind, 'array-like');
  assert.equal(result.observations[0].role, 'read-or-other');
});


test('propagates storage-backed container identity through a mutator callback', () => {
  const result = run({
    'main.js': "async function getTracked() { const data = await chrome.storage.local.get({tracked:{}}); return data.tracked && typeof data.tracked === 'object' ? {...data.tracked} : {}; } async function updateTracked(mutator) { const map = await getTracked(); await mutator(map); return map; } function caller() { updateTracked(map => { const key = getKey(); map[key] = {active:true}; return map[key]; }); }"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2);
  for (const observation of result.observations) {
    assert.equal(observation.receiverKind, 'storage-backed-container');
    assert.equal(observation.storageField, 'tracked');
  }
});

test('tracks properties added through direct writes, Object.assign, and defineProperty', () => {
  const result = run({
    'main.js': "const target = {}; target.start = fn; Object.assign(target, {stop: fn}); Object.defineProperty(target, 'reset', {value:fn}); const key = getKey(); target[key]();"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1);
  assert.deepEqual(result.observations[0].candidateProperties, ['reset', 'start', 'stop']);
});

test('records computed-write values and distinguishes property deletion', () => {
  const result = run({
    'main.js': "const target = {}; const key = getKey(); target[key] = handler; delete target[key];"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2);
  const write = result.observations.find(item => item.role === 'write');
  const deletion = result.observations.find(item => item.role === 'delete');
  assert.equal(write.valueExpression, 'handler');
  assert.equal(deletion.role, 'delete');
});


test('does not classify shadowed built-in names as array producers', () => {
  const result = run({
    'main.js': "function exercise(Array, Object, Promise) { let from, keys, all; from = Array.from(); keys = Object.keys(); all = Promise.all(); const index = getIndex(); from[index]; keys[index]; all[index]; }"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 3);
  assert.ok(result.observations.every(item => item.receiverKind !== 'array-like'));
});

test('continues to recognize unshadowed built-in array producers', () => {
  const result = run({
    'main.js': "let from; from = Array.from('abc'); const keys = Object.keys({a:1}); const all = Promise.all([]); const index = getIndex(); from[index]; keys[index]; all[index];"
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 3);
  assert.ok(result.observations.every(item => item.receiverKind === 'array-like'));
});


test('tracks copied Reflect method aliases and indirect call/apply receiver-key arguments', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const read = Reflect.get; const readAlias = read;',
      'const write = Reflect.set; const has = Reflect.has;',
      'const remove = Reflect.deleteProperty;',
      'const descriptor = Reflect.getOwnPropertyDescriptor;',
      'const key = readRuntimeKey();',
      'read(service, key);',
      'readAlias.call(null, service, key);',
      'readAlias.apply(null, [service, key]);',
      'write(service, key, 1);',
      'has(service, key);',
      'remove(service, key);',
      'descriptor(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 7, JSON.stringify(result.observations));
  assert.deepEqual(result.observations.map(item => item.role), [
    'reflective-read', 'reflective-read', 'reflective-read', 'reflective-write',
    'reflective-has', 'reflective-delete', 'reflective-descriptor-read'
  ]);
  for (const observation of result.observations) {
    assert.deepEqual(observation.candidateProperties, ['close', 'open']);
    assert.equal(observation.receiverEscaped, false);
  }
});


test('retains computed Reflect method uncertainty with receiver ownership and dynamic key provenance', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const reflection = Reflect;',
      'const method = readReflectMethod();',
      'const key = readPropertyKey();',
      'reflection[method](service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  const observation = result.observations[0];
  assert.equal(observation.role, 'reflective-dynamic-method');
  assert.equal(observation.receiverEscaped, false);
  assert.deepEqual(observation.candidateProperties, ['close', 'open']);
  assert.deepEqual(observation.keyValues, []);
  assert.equal(observation.status, 'receiver-properties-known-reflective-method-unknown');
});


test('tracks Reflect.get values used directly as call and construct targets', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'Reflect.get(service, key)();',
      'new (Reflect.get(service, key))();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2, JSON.stringify(result.observations));
  assert.deepEqual(result.observations.map(item => item.role), [
    'reflective-call-result', 'reflective-construct-result'
  ]);
  for (const observation of result.observations) {
    assert.deepEqual(observation.candidateProperties, ['close', 'open']);
    assert.equal(observation.receiverEscaped, false);
  }
});


test('tracks computed call and construct targets through Reflect.apply and Reflect.construct aliases', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'Reflect.apply(service[key], null, []);',
      'Reflect.construct(service[key], []);',
      'const apply = Reflect.apply; const construct = Reflect.construct;',
      'apply(service[key], null, []);',
      'construct(service[key], []);',
      'apply.call(Reflect, service[key], null, []);',
      'apply.apply(Reflect, [service[key], null, []]);',
      'construct.call(Reflect, service[key], []);',
      'construct.apply(Reflect, [service[key], []]);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 8, JSON.stringify(result.observations));
  assert.deepEqual(result.observations.map(item => item.role), [
    'reflective-call-target', 'reflective-construct-target',
    'reflective-call-target', 'reflective-construct-target',
    'reflective-call-target', 'reflective-call-target',
    'reflective-construct-target', 'reflective-construct-target'
  ]);
  for (const observation of result.observations) {
    assert.deepEqual(observation.candidateProperties, ['close', 'open']);
    assert.equal(observation.receiverEscaped, false);
  }
});


test('propagates finite keys and receiver properties through nested object and array destructuring', () => {
  const result = run({
    'main.js': [
      "const { config: { key: objectKey } } = { config: { key: 'open' } };",
      "const [arrayKey] = ['close'];",
      "const { service } = { service: { open() {}, close() {} } };",
      'service[objectKey]();',
      'service[arrayKey]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, 'statically bounded destructured keys are resolved');
});

test('tracks object-rest receiver property ownership but leaves array-rest identity uncertain', () => {
  const result = run({
    'main.js': [
      "const { omit, ...service } = { omit: 0, open() {}, close() {} };",
      "const [first, ...remaining] = ['open', 'close'];",
      'service[first]();',
      'service[remaining[0]]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('keeps destructured receiver alias-return paths uncertain when pairing is incomplete', () => {
  const result = run({
    'main.js': [
      'function makeService(flag) {',
      "  const { service } = { service: flag ? { open() {} } : { close() {} } };",
      '  const alias = service;',
      '  return alias;',
      '}',
      'const service = makeService(runtimeFlag);',
      'service[readPropertyKey()]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-or-key-unknown');
  assert.equal(result.observations[0].candidateCount, 0,
    'incomplete destructured alias-return pairing must not claim candidate properties');
});


test('propagates computed-key and receiver provenance through destructuring assignments', () => {
  const result = run({
    'main.js': [
      'let key, service;',
      "({ key } = { key: 'open' });",
      '({ service } = { service: { open() {}, close() {} } });',
      'service[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, 'assignment destructuring resolves the finite key and receiver');
});


test('propagates destructured exported receiver ownership through imported bindings', () => {
  const result = run({
    'lib/service.js': [
      'export const { service } = { service: { open() {}, close() {} } };'
    ].join('\n'),
    'main.js': [
      "import { service } from './lib/service.js';",
      'service[readPropertyKey()]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('invalidates destructured object-rest receiver ownership after an unknown escape', () => {
  const result = run({
    'main.js': [
      "const { omit, ...service } = { omit: 0, open() {}, close() {} };",
      'consume(service);',
      'service[readPropertyKey()]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-properties-escaped-key-unknown');
  assert.equal(result.observations[0].candidateCount, 0);
});


test('resolves imported-object destructuring assignments when property identity is statically paired', () => {
  const result = run({
    'lib/registry.js': [
      'export const registry = { service: { open() {}, close() {} } };'
    ].join('\n'),
    'main.js': [
      "import { registry } from './lib/registry.js';",
      'let service;',
      '({ service } = registry);',
      'service[readPropertyKey()]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open'],
    'only statically paired imported property values should contribute receiver candidates');
});


test('pairs statically exported nested object rest destructuring with imported receiver ownership', () => {
  const result = run({
    'lib/registry.js': [
      'export const registry = { service: { open() {}, close() {} } };'
    ].join('\n'),
    'main.js': [
      "import { registry } from './lib/registry.js';",
      'const { service: { ...serviceMethods } } = registry;',
      'serviceMethods[readPropertyKey()]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('pairs imported nested object rest assignment with exported receiver ownership', () => {
  const result = run({
    'lib/registry.js': [
      'export const registry = { service: { open() {}, close() {} } };'
    ].join('\n'),
    'main.js': [
      "import { registry } from './lib/registry.js';",
      'let serviceMethods;',
      '({ service: { ...serviceMethods } } = registry);',
      'serviceMethods[readPropertyKey()]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('traces inline bound Reflect.get and Reflect.apply computed targets', () => {
  const result = run({
    'main.js': [
      'const methods = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'Reflect.get.bind(Reflect)(methods, key);',
      'Reflect.apply.bind(Reflect)(methods[key], null, []);',
      'Reflect.construct.bind(Reflect)(methods[key], []);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 5, JSON.stringify(result.observations));
  const read = result.observations.find(item => item.role === 'reflective-read');
  const call = result.observations.find(item => item.role === 'reflective-call-target');
  const construct = result.observations.find(item => item.role === 'reflective-construct-target');
  assert.deepEqual(read.candidateProperties, ['close', 'open']);
  assert.deepEqual(call.candidateProperties, ['close', 'open']);
  assert.deepEqual(construct.candidateProperties, ['close', 'open']);
});


test('unions statically paired receiver properties across imported multi-branch factory returns', () => {
  const result = run({
    'lib/factory.js': [
      'const first = { open() {}, close() {} };',
      'const second = { open() {}, close() {} };',
      'export function makeService(flag) { if (flag) return first; return second; }'
    ].join('\n'),
    'main.js': [
      "import { makeService } from './lib/factory.js';",
      'const service = makeService(readFlag());',
      'service[readPropertyKey()]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('traces bound Reflect method aliases through computed receiver and call targets', () => {
  const result = run({
    'main.js': [
      'const methods = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const boundGet = Reflect.get.bind(Reflect);',
      'const boundApply = Reflect.apply.bind(Reflect);',
      'boundGet(methods, key);',
      'boundApply(methods[key], null, []);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  const reads = result.observations.filter(item => item.role === 'reflective-read');
  const calls = result.observations.filter(item => item.role === 'reflective-call-target');
  assert.equal(reads.length, 1, JSON.stringify(result.observations));
  assert.equal(calls.length, 1, JSON.stringify(result.observations));
  assert.deepEqual(reads[0].candidateProperties, ['close', 'open']);
  assert.deepEqual(calls[0].candidateProperties, ['close', 'open']);
});


test('tracks bound Reflect.defineProperty aliases through computed property keys', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const define = Reflect.defineProperty.bind(Reflect);',
      'define(service, key, { value() {} });'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-descriptor-write');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('keeps escaped array-rest receiver identity unknown after an opaque call', () => {
  const result = run({
    'main.js': [
      "const [first, ...services] = [{ open() {} }, { close() {} }];",
      'consume(services);',
      'services[readPropertyKey()]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-or-key-unknown');
  assert.equal(result.observations[0].candidateCount, 0);
  assert.equal(result.observations[0].candidateCount, 0,
    'array-rest ownership must not be inferred from unpaired elements after escape');
});


test('invalidates nested object-rest ownership after destructuring assignment and alias escape', () => {
  const result = run({
    'main.js': [
      'let service;',
      '({ omitted, ...service } = { omitted: 0, open() {}, close() {} });',
      'const alias = service;',
      'consume(alias);',
      'service[key]();',
      'alias[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2, JSON.stringify(result.observations));
  assert.ok(result.observations.every(item => item.receiverEscaped === true));
  assert.ok(result.observations.every(item => item.status === 'receiver-properties-escaped-key-unknown'));
  assert.ok(result.observations.every(item => item.candidateCount === 0));
});


test('propagates local factory receiver ownership through optional-call initializers', () => {
  const result = run({
    'main.js': [
      'function createService() { const service = { open() {}, close() {} }; return service; }',
      'const service = createService?.();',
      'const key = readRuntimeKey();',
      'service[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('propagates imported factory ownership through optional-call initializers', () => {
  const result = run({
    'lib/factory.js': [
      'export function makeService() {',
      '  const service = { open() {}, close() {} };',
      '  return service;',
      '}'
    ].join('\n'),
    'main.js': [
      "import { makeService } from './lib/factory.js';",
      'const service = makeService?.();',
      'const key = readRuntimeKey();',
      'service[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('tracks bound Reflect methods extracted through object destructuring', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const { get: read } = { get: Reflect.get.bind(Reflect) };',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('tracks bound Reflect methods extracted through destructuring assignments', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'let read;',
      '({ get: read } = { get: Reflect.get.bind(Reflect) });',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('traces destructured bound Reflect methods through an object initializer alias', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const methods = { get: Reflect.get.bind(Reflect) };',
      'const { get: read } = methods;',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('does not mark receivers escaped after stored bound Reflect.ownKeys calls', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const ownKeys = Reflect.ownKeys.bind(Reflect);',
      'ownKeys(service);',
      'service[key]();'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].receiverEscaped, false);
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('tracks bound Reflect methods assigned to an existing variable', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'let read;',
      'read = Reflect.get.bind(Reflect);',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('invalidates an assigned bound Reflect method when overwritten', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'let read = Reflect.get.bind(Reflect);',
      'read = unrelated;',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, JSON.stringify(result.observations));
});

test('tracks bound Reflect methods invoked through call and apply', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const read = Reflect.get.bind(Reflect);',
      'read.call(null, service, key);',
      'read.apply(null, [service, key]);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2, JSON.stringify(result.observations));
  for (const observation of result.observations) {
    assert.equal(observation.role, 'reflective-read');
    assert.equal(observation.receiverEscaped, false);
    assert.deepEqual(observation.candidateProperties, ['close', 'open']);
  }
});


test('tracks bound Reflect methods created from an aliased Reflect method', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const get = Reflect.get;',
      'const read = get.bind(Reflect);',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('tracks aliased Reflect methods bound after assignment', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const get = Reflect.get;',
      'let read;',
      'read = get.bind(Reflect);',
      'read.call(null, service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('tracks bound methods read from an aliased Reflect namespace', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const reflection = Reflect;',
      'const get = reflection.get;',
      'const read = get.bind(reflection);',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});



test('tracks bound Reflect method aliases copied through later assignments', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'let read;',
      'read = Reflect.get.bind(Reflect);',
      'let alias;',
      'alias = read;',
      'alias.call(null, service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('invalidates an assigned bound Reflect alias when that alias is overwritten', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'let read;',
      'read = Reflect.get.bind(Reflect);',
      'let alias;',
      'alias = read;',
      'alias = unrelated;',
      'alias(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, JSON.stringify(result.observations));
});


test('tracks bound Reflect aliases through nested assignment expressions', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'let read;',
      'let alias;',
      'alias = (read = Reflect.get.bind(Reflect));',
      'alias(service, key);',
      'read.call(null, service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2, JSON.stringify(result.observations));
  for (const observation of result.observations) {
    assert.equal(observation.role, 'reflective-read');
    assert.equal(observation.status, 'receiver-properties-known-key-unknown');
    assert.deepEqual(observation.candidateProperties, ['close', 'open']);
  }
});


test('tracks bound Reflect aliases copied through comma expressions', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const read = Reflect.get.bind(Reflect);',
      'let alias;',
      'alias = (0, read);',
      'alias(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('tracks bound Reflect methods through destructuring defaults in declarations', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const fallback = unrelated;',
      'const { get: read = fallback } = { get: Reflect.get.bind(Reflect) };',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('tracks bound Reflect methods through destructuring defaults in assignments', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const fallback = unrelated;',
      'let read;',
      '({ get: read = fallback } = { get: Reflect.get.bind(Reflect) });',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('tracks bound Reflect methods provided only by destructuring defaults in declarations', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const { get: read = Reflect.get.bind(Reflect) } = {};',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});

test('tracks bound Reflect methods provided only by destructuring defaults in assignments', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'let read;',
      '({ get: read = Reflect.get.bind(Reflect) } = {});',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('does not treat an unused destructuring default as a bound Reflect method', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const { get: read = Reflect.get.bind(Reflect) } = { get: unrelated };',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, JSON.stringify(result.observations));
});

test('does not treat an unused assignment destructuring default as a bound Reflect method', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'let read;',
      '({ get: read = Reflect.get.bind(Reflect) } = { get: unrelated });',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, JSON.stringify(result.observations));
});


test('does not assume a destructuring default when source keys are dynamic or spread', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const source = { [key]: unrelated };',
      'const { get: read = Reflect.get.bind(Reflect) } = source;',
      'read(service, key);',
      'const spreadSource = { ...unknownSource };',
      'const { get: readAgain = Reflect.get.bind(Reflect) } = spreadSource;',
      'readAgain(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, JSON.stringify(result.observations));
});


test('tracks bound Reflect methods through statically computed destructuring keys', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      "const propertyName = 'get';",
      'const { [propertyName]: read = Reflect.get.bind(Reflect) } = {};',
      'read(service, key);',
      'let assignedRead;',
      '({ [propertyName]: assignedRead = Reflect.get.bind(Reflect) } = {});',
      'assignedRead(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2, JSON.stringify(result.observations));
  for (const observation of result.observations) {
    assert.equal(observation.role, 'reflective-read');
    assert.equal(observation.status, 'receiver-properties-known-key-unknown');
    assert.deepEqual(observation.candidateProperties, ['close', 'open']);
  }
});


test('tracks Reflect destructuring defaults when the supplied property is definitely undefined', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const { get: read = Reflect.get.bind(Reflect) } = { get: undefined };',
      'read(service, key);',
      'let assignedRead;',
      '({ get: assignedRead = Reflect.get.bind(Reflect) } = { get: void 0 });',
      'assignedRead(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2, JSON.stringify(result.observations));
  for (const observation of result.observations) {
    assert.equal(observation.role, 'reflective-read');
    assert.equal(observation.status, 'receiver-properties-known-key-unknown');
    assert.deepEqual(observation.candidateProperties, ['close', 'open']);
  }
});


test('tracks Reflect namespace methods through defaulted destructuring declarations and assignments', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const fallback = unrelated;',
      'const { get: read = fallback } = Reflect;',
      'read(service, key);',
      'let assignedRead;',
      '({ get: assignedRead = fallback } = Reflect);',
      'assignedRead(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2, JSON.stringify(result.observations));
  for (const observation of result.observations) {
    assert.equal(observation.role, 'reflective-read');
    assert.equal(observation.status, 'receiver-properties-known-key-unknown');
    assert.deepEqual(observation.candidateProperties, ['close', 'open']);
  }
});


test('invalidates Reflect aliases overwritten by ordinary destructuring assignments', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'let boundRead = Reflect.get.bind(Reflect);',
      '({ get: boundRead } = { get: unrelated });',
      'boundRead(service, key);',
      'let directRead = Reflect.get;',
      '({ get: directRead } = { get: unrelated });',
      'directRead(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, JSON.stringify(result.observations));
});


test('resolves statically computed source properties for Reflect destructuring defaults', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      "const propertyName = 'get';",
      'const source = { [propertyName]: Reflect.get.bind(Reflect) };',
      'const { get: read = fallback } = source;',
      'read(service, key);',
      'const undefinedSource = { [propertyName]: undefined };',
      'const { get: fallbackRead = Reflect.get.bind(Reflect) } = undefinedSource;',
      'fallbackRead(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 2, JSON.stringify(result.observations));
  for (const observation of result.observations) {
    assert.equal(observation.role, 'reflective-read');
    assert.equal(observation.status, 'receiver-properties-known-key-unknown');
    assert.deepEqual(observation.candidateProperties, ['close', 'open']);
  }
});


test('respects later object properties and spreads when resolving Reflect aliases', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const overwrittenService = { open() {}, close() {} };',
      'const spreadService = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const { get: lastReflect } = { get: unrelated, get: Reflect.get.bind(Reflect) };',
      'lastReflect(service, key);',
      'const { get: overwritten } = { get: Reflect.get.bind(Reflect), get: unrelated };',
      'overwritten(overwrittenService, key);',
      'const { get: spreadOverwritten } = { get: Reflect.get.bind(Reflect), ...unknownSource };',
      'spreadOverwritten(spreadService, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
  assert.equal(result.observations[0].status, 'receiver-properties-known-key-unknown');
  assert.deepEqual(result.observations[0].candidateProperties, ['close', 'open']);
});


test('invalidates Reflect namespace aliases overwritten by ordinary assignments', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'let reflection = Reflect;',
      'reflection = unrelated;',
      'reflection.get(service, key);',
      'const read = reflection.get.bind(reflection);',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, JSON.stringify(result.observations));
});

test('invalidates copied Reflect namespace aliases when the copy is overwritten', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'const reflection = Reflect;',
      'let alias = reflection;',
      'alias = unrelated;',
      'alias.get(service, key);',
      'const read = alias.get.bind(alias);',
      'read(service, key);'
    ].join('\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, JSON.stringify(result.observations));
});


test('invalidates Reflect namespace aliases on non-identifier var redeclarations', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'var reflection = Reflect;',
      'var reflection = unrelated;',
      'reflection.get(service, key);',
      'const read = reflection.get.bind(reflection);',
      'read(service, key);'
    ].join('\\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 0, JSON.stringify(result.observations));
});

test('does not invalidate Reflect namespace aliases when var redeclaration copies another alias', () => {
  const result = run({
    'main.js': [
      'const service = { open() {}, close() {} };',
      'const key = readPropertyKey();',
      'var reflection = Reflect;',
      'var copy = reflection;',
      'copy.get(service, key);'
    ].join('\\n')
  });
  assert.equal(result.parseErrors.length, 0, JSON.stringify(result.parseErrors));
  assert.equal(result.observations.length, 1, JSON.stringify(result.observations));
  assert.equal(result.observations[0].role, 'reflective-read');
});
