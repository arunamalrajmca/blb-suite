const { test, expect } = require('./fixtures');

test('retired content bundle cannot dispatch a double-click callback already queued for animation frame', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{'example.com':true}
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>Double-click retirement</title></head><body><p><span id="token">faith</span></p></body></html>'
  }));
  await page.goto('https://example.com/double-click-retirement.html', {waitUntil:'domcontentloaded'});
  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({url:'https://example.com/double-click-retirement.html'}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => typeof window.__blbSuiteDoubleClickBoundV2 === 'function'
    });
    return result.result;
  }, tabId)).toBe(true);

  const instrumented = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const pending = new Map();
        let nextId = 1;
        const originalRequestAnimationFrame = window.requestAnimationFrame;
        const originalCancelAnimationFrame = window.cancelAnimationFrame;
        const originalSendMessage = chrome.runtime.sendMessage;
        const sentMessages = [];
        const cancelledIds = [];
        window.requestAnimationFrame = callback => {
          const id = nextId++;
          pending.set(id, callback);
          return id;
        };
        window.cancelAnimationFrame = id => {
          cancelledIds.push(id);
          pending.delete(id);
        };
        chrome.runtime.sendMessage = (...args) => {
          sentMessages.push(args[0]);
          return Promise.resolve({ok:true});
        };
        globalThis.__blbDoubleClickRetirementAudit = {
          pending, sentMessages, cancelledIds,
          originalRequestAnimationFrame, originalCancelAnimationFrame, originalSendMessage,
          restore:() => {
            window.requestAnimationFrame = originalRequestAnimationFrame;
            window.cancelAnimationFrame = originalCancelAnimationFrame;
            chrome.runtime.sendMessage = originalSendMessage;
          }
        };
        return true;
      }
    });
    return result.result;
  }, tabId);
  expect(instrumented).toBe(true);

  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const token = document.getElementById('token');
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(token);
        selection.removeAllRanges();
        selection.addRange(range);
        token.dispatchEvent(new MouseEvent('dblclick', {
          bubbles:true,cancelable:true,clientX:2,clientY:2
        }));
      }
    });
  }, tabId);

  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => globalThis.__blbDoubleClickRetirementAudit?.pending.size || 0
    });
    return result.result;
  }, tabId)).toBe(1);

  const callbackCaptured = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const audit = globalThis.__blbDoubleClickRetirementAudit;
        const [frameId, callback] = [...audit.pending.entries()][0] || [];
        audit.frameId = frameId;
        audit.callback = callback;
        return typeof callback === 'function';
      }
    });
    return result.result;
  }, tabId);
  expect(callbackCaptured).toBe(true);

  const scripts = await extensionWorker.evaluate(() => {
    const manifest = chrome.runtime.getManifest();
    return manifest.content_scripts.find(item => item.js?.includes('content.js'))?.js || [];
  });
  expect(scripts).toContain('content.js');
  await extensionWorker.evaluate(async ({id, files}) => {
    await chrome.scripting.executeScript({target:{tabId:id},files});
  }, {id:tabId,files:scripts});

  const retiredDispatch = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const audit = globalThis.__blbDoubleClickRetirementAudit;
        expectCancelled = audit.cancelledIds.includes(audit.frameId);
        audit.sentMessages.length = 0;
        // Model a frame callback that was dequeued immediately before cleanup:
        // cancelAnimationFrame cannot retract a callback already in the queue.
        audit.callback();
        const messages = audit.sentMessages.slice();
        audit.restore();
        delete globalThis.__blbDoubleClickRetirementAudit;
        return {messages,frameWasCancelled:expectCancelled};
      }
    });
    return result.result;
  }, tabId);

  expect(retiredDispatch).toEqual({messages:[],frameWasCancelled:true});
});
