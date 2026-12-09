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

  const queued = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => {
        const pending = new Map();
        let nextId = 1;
        const originalRequestAnimationFrame = window.requestAnimationFrame;
        const originalCancelAnimationFrame = window.cancelAnimationFrame;
        const originalSendMessage = chrome.runtime.sendMessage;
        const sentMessages = [];
        window.requestAnimationFrame = callback => {
          const id = nextId++;
          pending.set(id, callback);
          return id;
        };
        window.cancelAnimationFrame = id => pending.delete(id);
        chrome.runtime.sendMessage = (...args) => {
          sentMessages.push(args[0]);
          return Promise.resolve({ok:true});
        };
        const token = document.getElementById('token');
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(token);
        selection.removeAllRanges();
        selection.addRange(range);
        token.dispatchEvent(new MouseEvent('dblclick', {
          bubbles:true,cancelable:true,clientX:2,clientY:2
        }));
        const entries = [...pending.entries()];
        globalThis.__blbDoubleClickRetirementAudit = {
          callback:entries[0]?.[1] || null,
          queuedCount:entries.length,
          sentMessages,
          restore:() => {
            window.requestAnimationFrame = originalRequestAnimationFrame;
            window.cancelAnimationFrame = originalCancelAnimationFrame;
            chrome.runtime.sendMessage = originalSendMessage;
          }
        };
        return {queuedCount:entries.length,hasCallback:typeof entries[0]?.[1] === 'function'};
      }
    });
    return result.result;
  }, tabId);
  expect(queued).toEqual({queuedCount:1,hasCallback:true});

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
        audit.sentMessages.length = 0;
        // Model a frame callback that was dequeued immediately before cleanup:
        // cancelAnimationFrame cannot retract a callback already in the queue.
        audit.callback();
        const messages = audit.sentMessages.slice();
        audit.restore();
        delete globalThis.__blbDoubleClickRetirementAudit;
        return messages;
      }
    });
    return result.result;
  }, tabId);

  expect(retiredDispatch).toEqual([]);
});
