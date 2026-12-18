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
    isSensitiveSiteUrl:url => /tamil|tamizh|irctc|medical-record/i.test(url),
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

test('rejects a SPA transition to a sensitive route while asynchronous eligibility checks are pending', async () => {
  let liveUrl = 'https://example.test/page';
  let releasePermission;
  const permissionGate = new Promise(resolve => { releasePermission = resolve; });
  const {handler,calls,sender} = fixture({
    getCurrentUrl:async () => liveUrl,
    hasHostAccessForTab:async () => {
      await permissionGate;
      return true;
    }
  });
  const pending = handler({type:'blbSuiteGuardedContentEntryRequestV1'},sender);
  await new Promise(resolve => setImmediate(resolve));
  liveUrl = 'https://example.test/medical-record';
  releasePermission();
  const result = await pending;
  assert.equal(result.reason,'sensitive-document');
  assert.equal(calls.length,0);
});

test('rechecks the live URL after the final asynchronous eligibility check and before injection', async () => {
  let currentUrl = 'https://example.test/page';
  let urlReads = 0;
  let eligibilityChecks = 0;
  let releaseFinalEligibility;
  let signalFinalEligibilityStarted;
  const finalEligibilityGate = new Promise(resolve => { releaseFinalEligibility = resolve; });
  const finalEligibilityStarted = new Promise(resolve => { signalFinalEligibilityStarted = resolve; });
  const {handler,calls,sender} = fixture({
    getCurrentUrl:async () => {
      urlReads += 1;
      if (urlReads === 1) return 'https://example.test/page';
      if (urlReads === 2) return 'https://example.test/ordinary-spa-route';
      return currentUrl;
    },
    shouldInjectContentScriptForTab:async () => {
      eligibilityChecks += 1;
      if (eligibilityChecks === 3) {
        signalFinalEligibilityStarted();
        await finalEligibilityGate;
      }
      return true;
    }
  });
  const pending = handler({type:'blbSuiteGuardedContentEntryRequestV1'},sender);
  await finalEligibilityStarted;
  currentUrl = 'https://example.test/medical-record';
  releaseFinalEligibility();
  const result = await pending;
  assert.equal(result.reason,'sensitive-document');
  assert.equal(calls.length,0);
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

test('optional redirect-script failure does not block the primary feature bundle or MAIN collector', async () => {
  const {handler,calls,sender} = fixture({
    getOptionalRedirectFiles:() => ['b.js'],
    executeScript:async args => {
      calls.push(args);
      if (args.files.includes('b.js')) throw new Error('optional redirect unavailable');
    }
  });
  const result = await handler({type:'blbSuiteGuardedContentEntryRequestV1'},sender);
  assert.equal(result.ok,true);
  assert.equal(result.optionalRedirectInjectionError,'optional redirect unavailable');
  assert.deepEqual(calls.map(call => call.world),['ISOLATED','ISOLATED','MAIN']);
  assert.deepEqual(calls[0].files,['a.js']);
  assert.deepEqual(calls[1].files,['b.js']);
});

test('preserves isolated activation when optional MAIN-world collector injection fails', async () => {
  const {handler,calls,sender} = fixture({
    executeScript:async args => {
      calls.push(args);
      if (args.world === 'MAIN') throw new Error('collector world unavailable');
    }
  });
  const result = await handler({type:'blbSuiteGuardedContentEntryRequestV1'},sender);
  assert.equal(result.ok,true);
  assert.equal(result.mainWorldInjectionError,'collector world unavailable');
  assert.deepEqual(calls.map(call => call.world),['ISOLATED','MAIN']);
});

test('does not report success when isolated feature injection fails', async () => {
  const {handler,calls,sender} = fixture({
    executeScript:async args => {
      calls.push(args);
      throw new Error('isolated injection unavailable');
    }
  });
  await assert.rejects(handler({type:'blbSuiteGuardedContentEntryRequestV1'},sender),
    /isolated injection unavailable/);
  assert.deepEqual(calls.map(call => call.world),['ISOLATED']);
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

test('re-reads settings so a master-toggle OFF during activation prevents injection', async () => {
  let reads = 0;
  const {handler,calls,sender} = fixture({
    getSettings:async () => ({masterEnabled:++reads === 1})
  });
  const result = await handler({type:'blbSuiteGuardedContentEntryRequestV1'},sender);
  assert.equal(reads,2);
  assert.equal(result.reason,'not-eligible');
  assert.equal(calls.length,0);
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
function runGuard({url='https://example.test/page', shared=true, sendMessage=() => Promise.resolve(), handler=null, withDocument=false, setTimeoutFn=setTimeout, clearTimeoutFn=clearTimeout} = {}) {
  const messages = [];
  const listeners = new Map();
  const document = {
    documentElement:{contains:() => true, dataset:{}},
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type, listener) {
      if (listeners.get(type) === listener) listeners.delete(type);
    }
  };
  const context = {
    location:{href:url},
    chrome:{runtime:{sendMessage(message){messages.push(message); return sendMessage(message);}}},
    setTimeout:setTimeoutFn,
    clearTimeout:clearTimeoutFn,
    performance:{now:() => Date.now()}
  };
  if (withDocument) {
    context.document = document;
    context.getSelection = () => ({toString:() => 'verse'});
  }
  if (handler) context.__blbSuiteDoubleClickBoundV2 = handler;
  if (shared) context.BLBShared = {isSensitiveSiteUrl:value => /tamil|tamizh|irctc/i.test(value)};
  vm.runInNewContext(guardSource, context);
  return {context,messages,document,listeners};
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

test('guard records a rejected background dispatch, releases its retry marker, and removes capture', async () => {
  const {context,messages,listeners} = runGuard({
    withDocument:true,
    sendMessage:() => Promise.reject(new Error('worker unavailable'))
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(messages.length,1);
  assert.equal(context.__blbSuiteGuardedEntryRequestFailedV1,true);
  assert.equal(context.__blbSuiteGuardedEntryRequestedV1,undefined);
  assert.equal(listeners.has('dblclick'),false);
});

test('guard replays a gesture captured before the real double-click handler is installed', async () => {
  let resolveBridge;
  let replayed = 0;
  let replayedEvent = null;
  const {context,document,listeners} = runGuard({
    withDocument:true,
    sendMessage:() => new Promise(resolve => { resolveBridge = resolve; })
  });
  const target = {isConnected:true};
  listeners.get('dblclick')({target,clientX:12,clientY:34,detail:2});
  resolveBridge({ok:true});
  await new Promise(resolve => setTimeout(resolve,10));
  context.__blbSuiteDoubleClickBoundV2 = event => {
    replayed++;
    replayedEvent = event;
  };
  await new Promise(resolve => setTimeout(resolve,100));
  assert.equal(replayed,1);
  assert.equal(replayedEvent.target,target);
  assert.equal(replayedEvent.__blbSelectionSnapshot,'verse');
  assert.equal(document.documentElement.dataset.blbGuardedEntryHandlerReady,'true');
  assert.equal(listeners.has('dblclick'),false);
});

test('guard does not queue and replay a double-click already handled by the installed listener', async () => {
  let resolveBridge;
  let handlerInvocations = 0;
  const handler = () => { handlerInvocations++; };
  const {context,document,listeners} = runGuard({
    withDocument:true,
    handler,
    sendMessage:() => new Promise(resolve => { resolveBridge = resolve; })
  });
  const target = {isConnected:true};
  listeners.get('dblclick')({target,clientX:12,clientY:34,detail:2});
  handler({type:'dblclick',target});
  resolveBridge({ok:true});
  await new Promise(resolve => setTimeout(resolve,80));
  // The event was handled by the already-installed listener exactly once;
  // the delayed bridge reply must not cause a second synthetic invocation.
  assert.equal(handlerInvocations,1);
  assert.equal(context.__blbSuiteDoubleClickBoundV2,handler);
  assert.equal(document.documentElement.dataset.blbGuardedEntryHandlerReady,'true');
  assert.equal(listeners.has('dblclick'),false);
});


test('guard times out a stalled background bridge and releases its capture listener for retry', async () => {
  const scheduled = [];
  const {context,messages,listeners} = runGuard({
    withDocument:true,
    sendMessage:() => new Promise(() => {}),
    setTimeoutFn:callback => {
      scheduled.push(callback);
      return scheduled.length;
    },
    clearTimeoutFn:() => {}
  });
  assert.equal(messages.length,1);
  assert.equal(typeof listeners.get('dblclick'),'function');
  assert.equal(scheduled.length,1);
  scheduled[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(context.__blbSuiteGuardedEntryRequestFailedV1,true);
  assert.equal(context.__blbSuiteGuardedEntryRequestedV1,undefined);
  assert.equal(listeners.has('dblclick'),false);
});
