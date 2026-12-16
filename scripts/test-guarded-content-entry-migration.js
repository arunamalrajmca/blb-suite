'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createRuntimeRegistrationMigration} = require('../experiments/guarded-content-entry-prototype/registration-migration.cjs');

const guardedFiles = ['regex-patterns.js','guarded-content-entry.js'];

function registryFixture(initial = []) {
  const registrations = new Map(initial.map(item => [item.id, structuredClone(item)]));
  const calls = [];
  let failUpdate = false;
  let failUnregister = false;
  const chrome = {scripting:{
    async getRegisteredContentScripts({ids}) {
      calls.push({op:'get',ids:[...ids]});
      return ids.map(id => registrations.get(id)).filter(Boolean).map(item => structuredClone(item));
    },
    async updateContentScripts(items) {
      calls.push({op:'update',items:structuredClone(items)});
      if (failUpdate) throw new Error('simulated update failure');
      for (const patch of items) {
        const current = registrations.get(patch.id);
        if (!current) throw new Error('registration missing');
        registrations.set(patch.id,{...current,...structuredClone(patch)});
      }
    },
    async registerContentScripts(items) {
      calls.push({op:'register',items:structuredClone(items)});
      for (const item of items) {
        if (registrations.has(item.id)) throw new Error('duplicate registration');
        registrations.set(item.id,structuredClone(item));
      }
    },
    async unregisterContentScripts({ids}) {
      calls.push({op:'unregister',ids:[...ids]});
      if (failUnregister) throw new Error('simulated unregister failure');
      for (const id of ids) registrations.delete(id);
    }
  }};
  return {
    chrome, calls, registrations,
    setFailUpdate(value) { failUpdate = value; },
    setFailUnregister(value) { failUnregister = value; }
  };
}

function legacyPair({matches=['https://example.test/*'],files=['regex-patterns.js','a.js','b.js']} = {}) {
  return [
    {id:'blb-suite-runtime-test',matches,js:files,runAt:'document_start',persistAcrossSessions:true},
    {id:'blb-suite-runtime-test-main-world',matches,js:['collector-main.js'],runAt:'document_start',world:'MAIN',persistAcrossSessions:true}
  ];
}

function migration(chrome) {
  return createRuntimeRegistrationMigration({chrome,guardedEntryFiles:guardedFiles});
}

test('converts arbitrary full-bundle registration in place and removes its separate MAIN-world registration', async () => {
  const fixture = registryFixture(legacyPair());
  const result = await migration(fixture.chrome).migrate({registrationId:'blb-suite-runtime-test'});
  assert.deepEqual(result,{status:'migrated',registrationId:'blb-suite-runtime-test'});
  const isolated = fixture.registrations.get('blb-suite-runtime-test');
  assert.deepEqual(isolated.js,guardedFiles);
  assert.deepEqual(isolated.matches,['https://example.test/*']);
  assert.equal(isolated.persistAcrossSessions,true);
  assert.equal(fixture.registrations.has('blb-suite-runtime-test-main-world'),false);
});

test('converts redirect-only and combined registration variants to the same guarded entry', async () => {
  for (const files of [
    ['redirect-scripttagger.js','redirect-bibleref-ranges.js'],
    ['regex-patterns.js','a.js','redirect-scripttagger.js','redirect-bibleref-ranges.js']
  ]) {
    const fixture = registryFixture(legacyPair({files}));
    const result = await migration(fixture.chrome).migrate({registrationId:'blb-suite-runtime-test'});
    assert.equal(result.status,'migrated');
    assert.deepEqual(fixture.registrations.get('blb-suite-runtime-test').js,guardedFiles);
  }
});

test('does not remove MAIN-world registration when isolated guarded-entry update fails', async () => {
  const fixture = registryFixture(legacyPair());
  fixture.setFailUpdate(true);
  const result = await migration(fixture.chrome).migrate({registrationId:'blb-suite-runtime-test'});
  assert.equal(result.status,'isolated-update-pending');
  assert.equal(fixture.registrations.has('blb-suite-runtime-test-main-world'),true);
  assert.deepEqual(fixture.registrations.get('blb-suite-runtime-test').js,legacyPair()[0].js);
});

test('keeps migration pending if MAIN-world cleanup fails after guarded entry is installed', async () => {
  const fixture = registryFixture(legacyPair());
  fixture.setFailUnregister(true);
  const result = await migration(fixture.chrome).migrate({registrationId:'blb-suite-runtime-test'});
  assert.equal(result.status,'main-world-cleanup-pending');
  assert.deepEqual(fixture.registrations.get('blb-suite-runtime-test').js,guardedFiles);
  assert.equal(fixture.registrations.has('blb-suite-runtime-test-main-world'),true);
});

test('retries partial migration after worker restart and completes idempotently', async () => {
  const fixture = registryFixture(legacyPair());
  fixture.setFailUnregister(true);
  const first = await migration(fixture.chrome).migrate({registrationId:'blb-suite-runtime-test'});
  assert.equal(first.status,'main-world-cleanup-pending');
  fixture.setFailUnregister(false);

  // A fresh factory instance represents a restarted service worker.
  const restarted = migration(fixture.chrome);
  const second = await restarted.migrate({registrationId:'blb-suite-runtime-test'});
  assert.equal(second.status,'migrated');
  const third = await restarted.migrate({registrationId:'blb-suite-runtime-test'});
  assert.equal(third.status,'migrated');
  assert.equal(fixture.registrations.has('blb-suite-runtime-test-main-world'),false);
});

test('recovers a MAIN-only partial state by registering the guard before removing MAIN', async () => {
  const mainOnly = legacyPair()[1];
  const fixture = registryFixture([mainOnly]);
  const result = await migration(fixture.chrome).migrate({registrationId:'blb-suite-runtime-test'});
  assert.equal(result.status,'migrated');
  assert.deepEqual(fixture.registrations.get('blb-suite-runtime-test').js,guardedFiles);
  assert.equal(fixture.registrations.has('blb-suite-runtime-test-main-world'),false);
  const operations = fixture.calls.map(call => call.op);
  assert.ok(operations.indexOf('register') < operations.lastIndexOf('unregister'));
});

test('does not create a registration when neither legacy world exists', async () => {
  const fixture = registryFixture();
  const result = await migration(fixture.chrome).migrate({registrationId:'blb-suite-runtime-test'});
  assert.equal(result.status,'not-registered');
  assert.equal(fixture.registrations.size,0);
});

test('rejects invalid identifiers and unexpected execution worlds', async () => {
  const empty = registryFixture();
  assert.equal((await migration(empty.chrome).migrate({registrationId:''})).status,'invalid-registration-id');
  const wrongWorld = registryFixture([{
    id:'blb-suite-runtime-test',matches:['https://example.test/*'],js:['legacy.js'],world:'MAIN'
  }]);
  assert.equal((await migration(wrongWorld.chrome).migrate({registrationId:'blb-suite-runtime-test'})).status,'unexpected-isolated-world');
});
