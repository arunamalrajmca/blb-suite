'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createRuntimeRegistrationMigration} = require('../experiments/guarded-content-entry-prototype/registration-migration.cjs');
const {createGuardedContentEntryHandler} = require('../experiments/guarded-content-entry-prototype/guarded-content-entry-handler.cjs');

const guardFiles = ['regex-patterns.js','guarded-content-entry.js'];
const message = {type:'blbSuiteGuardedContentEntryRequestV1'};

function makeLifecycle({hosts=['alpha.test','beta.test'], initialSettings={masterEnabled:true}, initialPermissions=null}={}) {
  const registrations = new Map();
  const settings = {...initialSettings};
  const permissions = new Set(initialPermissions || hosts);
  const injected = [];
  const operations = [];
  for (const host of hosts) {
    const id = 'blb-suite-runtime-' + host.replace(/\W/g,'-');
    registrations.set(id, {
      id, matches:['https://' + host + '/*'],
      js:['regex-patterns.js','content.js','redirect-scripttagger.js'],
      runAt:'document_start',persistAcrossSessions:true
    });
    if (host === 'collector.test') registrations.set(id + '-main-world', {
      id:id + '-main-world',matches:['https://' + host + '/*'],
      js:['redirect-christianity-main-world.js'],world:'MAIN',
      runAt:'document_start',persistAcrossSessions:true
    });
  }

  const chrome = {scripting:{
    async getRegisteredContentScripts({ids}) {
      operations.push('inspect');
      return ids.map(id => registrations.get(id)).filter(Boolean).map(item => structuredClone(item));
    },
    async updateContentScripts(items) {
      operations.push('update');
      for (const item of items) registrations.set(item.id,{...registrations.get(item.id),...structuredClone(item)});
    },
    async registerContentScripts(items) {
      operations.push('register');
      for (const item of items) registrations.set(item.id,structuredClone(item));
    },
    async unregisterContentScripts({ids}) {
      operations.push('unregister');
      for (const id of ids) registrations.delete(id);
    }
  }};

  const migration = createRuntimeRegistrationMigration({chrome,guardedEntryFiles:guardFiles});
  async function migratePersistedRegistrations() {
    const ids = [...registrations.keys()]
      .filter(id => id.startsWith('blb-suite-runtime-') && !id.endsWith('-main-world') &&
        registrations.get(id)?.js?.some(file => file !== 'regex-patterns.js' && file !== 'guarded-content-entry.js'));
    const results = [];
    for (const registrationId of ids) results.push(await migration.migrate({registrationId}));
    return results;
  }

  const handler = createGuardedContentEntryHandler({
    extensionId:'test-extension',
    isSensitiveSiteUrl:url => /(?:tamil|tamizh|irctc)/i.test(url),
    getSettings:async () => ({...settings}),
    shouldInjectContentScriptForTab:async tab => settings.masterEnabled !== false && settings.featureEnabled !== false && !/disabled\.test/.test(new URL(tab.url).hostname),
    hasHostAccessForTab:async tab => permissions.has(new URL(tab.url).hostname),
    contentScriptFilesForTab:tab => new URL(tab.url).hostname === 'collector.test'
      ? ['content.js','collector.js'] : ['content.js'],
    getCollectorMainWorldFiles:tab => new URL(tab.url).hostname === 'collector.test'
      ? ['redirect-christianity-main-world.js'] : [],
    executeScript:async args => injected.push(structuredClone(args))
  });

  return {registrations,settings,permissions,injected,operations,migratePersistedRegistrations,handler,chrome};
}

function sender(host='alpha.test', url, documentId='doc-1') {
  const targetUrl = url || ('https://' + host + '/article');
  return {id:'test-extension',frameId:0,tab:{id:7,url:targetUrl},url:targetUrl,documentId};
}

test('startup migration converts each persisted feature registration before guarded requests are served', async () => {
  const lifecycle = makeLifecycle();
  const results = await lifecycle.migratePersistedRegistrations();
  assert.equal(results.length,2);
  assert.ok(results.every(result => result.status === 'migrated'));
  for (const registration of lifecycle.registrations.values()) assert.deepEqual(registration.js,guardFiles);
  const result = await lifecycle.handler(message,sender());
  assert.equal(result.ok,true);
  assert.equal(lifecycle.injected.length,1);
  assert.deepEqual(lifecycle.injected[0].target,{tabId:7,documentIds:['doc-1']});
});

test('sensitive URL path, query, and fragment are blocked before either execution world', async () => {
  const lifecycle = makeLifecycle({hosts:['alpha.test']});
  for (const url of [
    'https://alpha.test/tamil/article',
    'https://alpha.test/article?next=tamizh',
    'https://alpha.test/article#irctc'
  ]) {
    const result = await lifecycle.handler(message,sender('alpha.test',url));
    assert.equal(result.reason,'sensitive-document');
  }
  assert.equal(lifecycle.injected.length,0);
});

test('permission revocation, feature disable, and master OFF prevent activation; regrant and re-enable restore it', async () => {
  const lifecycle = makeLifecycle({hosts:['alpha.test']});
  lifecycle.permissions.delete('alpha.test');
  assert.equal((await lifecycle.handler(message,sender())).reason,'not-eligible');
  lifecycle.permissions.add('alpha.test');
  lifecycle.settings.featureEnabled = false;
  assert.equal((await lifecycle.handler(message,sender())).reason,'not-eligible');
  lifecycle.settings.featureEnabled = true;
  lifecycle.settings.masterEnabled = false;
  assert.equal((await lifecycle.handler(message,sender())).reason,'not-eligible');
  lifecycle.settings.masterEnabled = true;
  assert.equal((await lifecycle.handler(message,sender())).ok,true);
  assert.equal(lifecycle.injected.length,1);
});

test('collector activation injects isolated and MAIN-world files only for the exact allowed document', async () => {
  const lifecycle = makeLifecycle({hosts:['collector.test']});
  await lifecycle.migratePersistedRegistrations();
  const result = await lifecycle.handler(message,sender('collector.test'));
  assert.equal(result.ok,true);
  assert.deepEqual(lifecycle.injected.map(call => call.world),['ISOLATED','MAIN']);
  assert.ok(lifecycle.injected.every(call => call.target.documentIds[0] === 'doc-1'));
  assert.equal(lifecycle.injected[1].files[0],'redirect-christianity-main-world.js');
});

test('a stale request remains targeted at its original document after navigation', async () => {
  const lifecycle = makeLifecycle({hosts:['alpha.test']});
  const result = await lifecycle.handler(message,sender('alpha.test','https://alpha.test/article','old-document'));
  assert.equal(result.ok,true);
  assert.deepEqual(lifecycle.injected[0].target.documentIds,['old-document']);
  assert.notDeepEqual(lifecycle.injected[0].target.documentIds,['new-document']);
});

test('a fresh migration instance can recheck persisted state after simulated worker restart', async () => {
  const lifecycle = makeLifecycle({hosts:['collector.test']});
  await lifecycle.migratePersistedRegistrations();
  const restartedMigration = createRuntimeRegistrationMigration({
    chrome:lifecycle.chrome,
    guardedEntryFiles:guardFiles
  });
  const retry = await restartedMigration.migrate({registrationId:'blb-suite-runtime-collector-test'});
  assert.equal(retry.status,'migrated');
  assert.equal(lifecycle.registrations.has('blb-suite-runtime-collector-test-main-world'),false);
});
