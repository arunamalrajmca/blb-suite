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
