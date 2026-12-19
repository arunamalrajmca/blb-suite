const { test, expect } = require('./fixtures');

// The fixture grants example.com test-host access; this checks that explicit
// per-site opt-in initializes the selection control without native browser UI.
test('example.com selection control is created on the first selection after explicit site opt-in', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {}
  });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await expect(page.locator('#blb-suite-page-selection-button')).toHaveCount(0);

  // Wait for the isolated-world content script to finish loading the user's
  // site preference and attach its mouseup listener. Navigation completion does
  // not guarantee that asynchronous extension settings initialization is done.
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://example.com/*' });
    if (!tabs[0]?.id) return false;
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: tabs[0].id },
      world: 'ISOLATED',
      func: () => typeof window.__blbSuitePageButtonHandlersV2?.mouseup === 'function'
    });
    return injected?.result === true;
  }), { timeout: 10000 }).toBe(true);

  await page.evaluate(() => {
    const hostStyle = document.createElement('style');
    hostStyle.textContent = '#blb-suite-page-selection-button { display: block !important; }';
    document.head.appendChild(hostStyle);
    const target = document.createElement('p');
    target.id = 'blb-ci-selection-target';
    target.textContent = 'John 3:16';
    // Keep the test selection outside example.com's application root so its
    // client-side rendering cannot detach the selected node mid-assertion.
    document.documentElement.appendChild(target);
  });
  // Establish and dispatch the selection in the extension's isolated world.
  // This ensures the content-script handler reads the exact live Selection
  // that the test created, without page-level handlers collapsing it.
  const selectionSetup = await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://example.com/*' });
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tabs[0].id },
      world: 'ISOLATED',
      func: () => {
        const target = document.getElementById('blb-ci-selection-target');
        const range = document.createRange();
        range.selectNodeContents(target);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        // Invoke the extension's registered isolated-world callback directly.
        // Dispatching a synthetic mouseup through example.com's page handlers can
        // collapse the selection before the extension's deferred read runs.
        window.__blbSuitePageButtonHandlersV2.mouseup();
        return {
          text: selection.toString(),
          connected: !!selection.rangeCount && selection.getRangeAt(0).startContainer.isConnected
        };
      }
    });
    return result?.result || '';
  });
  expect(selectionSetup).toEqual({ text: 'John 3:16', connected: true });
  await expect.poll(() => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://example.com/*' });
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tabs[0].id },
      world: 'ISOLATED',
      func: () => window.getSelection()?.toString() || ''
    });
    return result?.result || '';
  })).toBe('John 3:16');
  const button = page.locator('#blb-suite-page-selection-button');
  await expect(button).toBeVisible({timeout:10000});

  // A hostile host-page !important rule must not keep the control visible
  // after the user starts a new selection gesture and invalidates the old one.
  await page.locator('#blb-ci-selection-target').evaluate(element => {
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles:true, button:0 }));
  });
  await expect(button).toBeHidden();

  // A fresh valid selection must still restore the control after invalidation.
  await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://example.com/*' });
    await chrome.scripting.executeScript({
      target: { tabId: tabs[0].id },
      world: 'ISOLATED',
      func: () => {
        const target = document.getElementById('blb-ci-selection-target');
        const range = document.createRange();
        range.selectNodeContents(target);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        window.__blbSuitePageButtonHandlersV2.mouseup();
      }
    });
  });
  await expect(button).toBeVisible({timeout:10000});
});


test('selection button does not reuse a stale one-word reference after adjacent page text changes', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {}
  });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    if (!tab?.id) return false;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => typeof window.__blbSuitePageButtonHandlersV2?.mouseup === 'function'
    });
    return result?.result === true;
  }), { timeout: 10000 }).toBe(true);

  await page.evaluate(() => {
    const paragraph = document.createElement('p');
    paragraph.id = 'blb-stale-context-target';
    paragraph.innerHTML = '<span id="blb-stale-context-word">John</span> <span id="blb-stale-context-adjacent">3:16</span>';
    document.documentElement.appendChild(paragraph);
  });
  await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => {
        const node = document.querySelector('#blb-stale-context-word').firstChild;
        const range = document.createRange();
        range.setStart(node, 0);
        range.setEnd(node, 4);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        window.__blbSuitePageButtonHandlersV2.mouseup();
      }
    });
  });
  const button = page.locator('#blb-suite-page-selection-button');
  await expect(button).toBeVisible({ timeout: 10000 });

  const result = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    if (!tab?.id) return { error: 'example.com test tab not found' };
    const resolve = () => chrome.tabs.sendMessage(tab.id, {
      type: 'blbSuiteResolveContextualSelection',
      selectionText: 'John'
    });
    const initial = await resolve();
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => {
        const originalSendMessage = chrome.runtime.sendMessage;
        try {
          Object.defineProperty(chrome.runtime, 'sendMessage', {
            configurable: true,
            writable: true,
            value: message => {
              if (message?.type === 'blbSuiteOpenSelectionText') {
                window.__blbSuiteCapturedSelectionAction = message;
                return Promise.resolve({ ok: false, reason: 'test-capture' });
              }
              return originalSendMessage.call(chrome.runtime, message);
            }
          });
          const adjacent = document.querySelector('#blb-stale-context-adjacent')?.firstChild;
          if (!adjacent) return { error: 'adjacent context fixture not found' };
          // Mutate only the adjacent span. The selected "John" text node and
          // its live Range remain connected and unchanged.
          adjacent.data = 'unrelated prose';
          document.getElementById('blb-suite-page-selection-button').click();
          return {
            action: window.__blbSuiteCapturedSelectionAction || null,
            selectedText: window.getSelection()?.toString() || ''
          };
        } catch (error) {
          return { error: String(error), stack: error?.stack || '' };
        } finally {
          try {
            Object.defineProperty(chrome.runtime, 'sendMessage', {
              configurable: true,
              writable: true,
              value: originalSendMessage
            });
          } catch (_) {}
        }
      }
    });
    const fresh = await resolve();
    return {
      initialUrl: initial?.reference?.url || null,
      freshUrl: fresh?.reference?.url || null,
      ...(injected?.result || { error: 'injected selection probe returned no result' })
    };
  });

  expect(result.error || null).toBeNull();
  expect(result.selectedText).toBe('John');
  expect(result.initialUrl).toContain('/kjv/jhn/3/16/');
  expect(result.action?.type).toBe('blbSuiteOpenSelectionText');
  expect(result.action?.contextualReference?.url || null).toBe(result.freshUrl);
  expect(result.action?.contextualReference?.url).not.toBe(result.initialUrl);
});


test('shared sensitive-site classifier covers known providers without keyword false positives — all five trusted hostname categories execute on sensitive-looking paths before page scripts', async ({
  page, extensionStorage, extensionWorker
}) => {
  const hosts = ['bible.example', 'christian.example', 'church.example', 'grace.example', 'faith.example'];
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: Object.fromEntries(hosts.map(host => [host, true])),
    doubleClickBlbSites: {}
  });
  await page.route('https://**/*', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Trusted hostname exclusion fixture</title></head><body>John 3:16</body></html>'
  }));

  const hasContentScriptExecuted = async url => extensionWorker.evaluate(async targetUrl => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(item => item.url === targetUrl);
    if (!Number.isInteger(tab?.id)) return null;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => window.__blbSuiteContentScriptFileExecutedV3 === true
    });
    return result?.result === true;
  }, url);

  for (const host of hosts) {
    const registrationPattern = 'https://' + host + '/*';
    const sensitivePathUrl = 'https://' + host + '/account/payments?next=medical';
    const tamilPathUrl = 'https://' + host + '/tamil/resources';

    await page.goto(sensitivePathUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => hasContentScriptExecuted(sensitivePathUrl), {
      message: 'trusted hostname must execute the content bundle on sensitive-looking path: ' + host,
      timeout: 15000
    }).toBe(true);

    await page.goto(tamilPathUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => hasContentScriptExecuted(tamilPathUrl), {
      message: 'trusted hostname must execute the content bundle on Tamil-marked path: ' + host,
      timeout: 15000
    }).toBe(true);

    const registration = await extensionWorker.evaluate(pattern =>
      chrome.scripting.getRegisteredContentScripts().then(items =>
        items.find(item => (item.matches || []).includes(pattern))
      ), registrationPattern);
    expect(registration, 'dynamic registration should exist for ' + host).toBeTruthy();
    expect(registration.excludeMatches || [], 'trusted host must not receive URL-keyword exclusions: ' + host).toEqual([]);
  }
});


test('completed Show on BLB action does not clear a newer page selection', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {}
  });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    if (!tab?.id) return false;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => typeof window.__blbSuitePageButtonHandlersV2?.mouseup === 'function'
    });
    return result?.result === true;
  }), { timeout: 10000 }).toBe(true);

  await page.evaluate(() => {
    const first = document.createElement('p');
    first.innerHTML = '<span id="blb-action-original-word">John</span> <span>3:16</span>';
    const second = document.createElement('p');
    second.innerHTML = '<span id="blb-action-new-word">Romans</span> <span>8:28</span>';
    document.documentElement.append(first, second);
  });
  await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => {
        const node = document.querySelector('#blb-action-original-word').firstChild;
        const range = document.createRange();
        range.selectNodeContents(node);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        window.__blbSuitePageButtonHandlersV2.mouseup();
      }
    });
  });
  const button = page.locator('#blb-suite-page-selection-button');
  await expect(button).toBeVisible({ timeout: 10000 });

  const pending = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: () => {
        const originalSendMessage = chrome.runtime.sendMessage;
        let releaseAction;
        const pendingAction = new Promise(resolve => { releaseAction = resolve; });
        Object.defineProperty(chrome.runtime, 'sendMessage', {
          configurable: true,
          writable: true,
          value: message => message?.type === 'blbSuiteOpenSelectionText'
            ? pendingAction
            : originalSendMessage.call(chrome.runtime, message)
        });
        window.__blbSuiteReleasePendingSelectionAction = releaseAction;
        document.getElementById('blb-suite-page-selection-button').click();

        const nextNode = document.querySelector('#blb-action-new-word').firstChild;
        const nextRange = document.createRange();
        nextRange.selectNodeContents(nextNode);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(nextRange);
        window.__blbSuitePageButtonHandlersV2.mouseup();
        return { selectedText: selection.toString() };
      }
    });
    return injected?.result || null;
  });
  expect(pending.selectedText).toBe('Romans');

  const afterCompletion = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://example.com/*' });
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: async () => {
        window.__blbSuiteReleasePendingSelectionAction({ ok: true });
        await new Promise(resolve => setTimeout(resolve, 0));
        const selection = window.getSelection();
        return {
          selectedText: selection?.toString() || '',
          buttonDisplay: document.getElementById('blb-suite-page-selection-button')?.style.display || ''
        };
      }
    });
    return injected?.result || null;
  });
  expect(afterCompletion.selectedText).toBe('Romans');
  expect(afterCompletion.buttonDisplay).toBe('block');
});
