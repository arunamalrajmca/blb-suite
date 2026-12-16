'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createGuardedContentEntryHandler} = require('../experiments/guarded-content-entry-prototype/guarded-content-entry-handler.cjs');

function fixture(overrides = {}) {
  const calls = [];
  const handler = createGuardedContentEntryHandler({
    extensionId:'extension-id',
    isSensitiveSiteUrl:url => /tamil|tamizh|irctc/i.test(url),
    getSettings:async () => ({masterEnabled:true}),
    shouldInjectContentScriptForTab:async () => true,
    hasHostAccessForTab:async () => true,
    contentScriptFilesForTab:() => ['a.js','b.js'],
    getCollectorMainWorldFiles:() => ['collector-main.js'],
    executeScript:async args => { calls.push(args); },
    ...overrides
  });
  const sender = {
    id:'extension-id', frameId:0, tab:{id:42,url:'https://example.test/page'},
    url:'https://example.test/page', documentId:'document-abc'
  };
  return {handler,calls,sender};
}

test('rejects a sensitive full document URL before injecting either world', async () => {
  const {handler,calls,sender} = fixture();
  sender.url = 'https://example.test/portal?next=tamil';
  const result = await handler({type:'blbSuiteGuardedContentEntryRequestV1'},sender);
  assert.equal(result.reason,'sensitive-document');
  assert.equal(calls.length,0);
});

test('rejects untrusted, subframe, or document-less senders', async () => {
  for (const change of [
    {id:'other-extension'},
    {frameId:3},
    {documentId:undefined}
  ]) {
    const {handler,calls,sender} = fixture();
    Object.assign(sender,change);
    const result = await handler({type:'blbSuiteGuardedContentEntryRequestV1'},sender);
    assert.equal(result.reason,'untrusted-sender');
    assert.equal(calls.length,0);
  }
});

test('injects the selected isolated bundle and separate MAIN-world collector into the requesting document', async () => {
  const {handler,calls,sender} = fixture();
  const result = await handler({type:'blbSuiteGuardedContentEntryRequestV1'},sender);
  assert.equal(result.ok,true);
  assert.deepEqual(calls.map(call => call.world),['ISOLATED','MAIN']);
  assert.deepEqual(calls[0].target,{tabId:42,documentIds:['document-abc']});
  assert.deepEqual(calls[0].files,['a.js','b.js']);
  assert.deepEqual(calls[1].files,['collector-main.js']);
});

test('rechecks feature eligibility and host access before injecting', async () => {
  for (const overrides of [
    {hasHostAccessForTab:async () => false},
    {shouldInjectContentScriptForTab:async () => false},
    {getSettings:async () => ({masterEnabled:false})}
  ]) {
    const {handler,calls,sender} = fixture(overrides);
    const result = await handler({type:'blbSuiteGuardedContentEntryRequestV1'},sender);
    assert.equal(result.reason,'not-eligible');
    assert.equal(calls.length,0);
  }
});

test('fails closed when there are no eligible feature files', async () => {
  const {handler,calls,sender} = fixture({contentScriptFilesForTab:() => []});
  const result = await handler({type:'blbSuiteGuardedContentEntryRequestV1'},sender);
  assert.equal(result.reason,'no-feature-files');
  assert.equal(calls.length,0);
});

test('ignores unrelated runtime messages', async () => {
  const {handler,calls,sender} = fixture();
  const result = await handler({type:'unrelated'},sender);
  assert.equal(result.reason,'wrong-message');
  assert.equal(calls.length,0);
});

const guardSource = fs.readFileSync(path.join(__dirname, '../experiments/guarded-content-entry-prototype/guarded-content-entry.js'), 'utf8');
function runGuard({url='https://example.test/page', shared=true, sendMessage=() => Promise.resolve()} = {}) {
  const messages = [];
  const context = {
    location:{href:url},
    chrome:{runtime:{sendMessage(message){messages.push(message); return sendMessage(message);}}},
  };
  if (shared) context.BLBShared = {isSensitiveSiteUrl:value => /tamil|tamizh|irctc/i.test(value)};
  vm.runInNewContext(guardSource, context);
  return {context,messages};
}

test('guard stops before requesting feature injection for sensitive query, path, and fragment URLs', () => {
  for (const url of [
    'https://example.test/portal/tamil',
    'https://example.test/portal?next=tamizh',
    'https://example.test/portal#irctc'
  ]) {
    const {context,messages} = runGuard({url});
    assert.equal(messages.length,0);
    assert.equal(context.__blbSuiteGuardedEntryRequestedV1,undefined);
  }
});

test('guard fails closed when the shared URL policy is unavailable', () => {
  const {context,messages} = runGuard({shared:false});
  assert.equal(messages.length,0);
  assert.equal(context.__blbSuiteGuardedEntryRequestedV1,undefined);
});

test('guard requests one background activation for an eligible document and suppresses duplicate execution', () => {
  const {context,messages} = runGuard();
  vm.runInNewContext(guardSource,context);
  assert.equal(messages.length,1);
  assert.equal(messages[0].type,'blbSuiteGuardedContentEntryRequestV1');
  assert.equal(context.__blbSuiteGuardedEntryRequestedV1,true);
});

test('guard records a rejected background dispatch without falling back to direct injection', async () => {
  const {context,messages} = runGuard({sendMessage:() => Promise.reject(new Error('worker unavailable'))});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(messages.length,1);
  assert.equal(context.__blbSuiteGuardedEntryRequestFailedV1,true);
});
