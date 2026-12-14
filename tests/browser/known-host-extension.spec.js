const { test, expect } = require('./fixtures');

// The fixture grants Bible.com test-host access; this checks that explicit
// per-site opt-in initializes the selection control without native browser UI.
test('Bible.com selection control is created on the first selection after explicit site opt-in', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'bible.com': true },
    doubleClickBlbSites: {}
  });
  await page.goto('https://www.bible.com/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await expect(page.locator('#blb-suite-page-selection-button')).toHaveCount(0);

  // Wait for the isolated-world content script to finish loading the user's
  // site preference and attach its mouseup listener. Navigation completion does
  // not guarantee that asynchronous extension settings initialization is done.
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://www.bible.com/*' });
    if (!tabs[0]?.id) return false;
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: tabs[0].id },
      world: 'ISOLATED',
      func: () => typeof window.__blbSuitePageButtonHandlersV2?.mouseup === 'function'
    });
    return injected?.result === true;
  }), { timeout: 10000 }).toBe(true);

  await page.evaluate(() => {
    const target = document.createElement('p');
    target.id = 'blb-ci-selection-target';
    target.textContent = 'John 3:16';
    // Keep the test selection outside Bible.com's application root so its
    // client-side rendering cannot detach the selected node mid-assertion.
    document.documentElement.appendChild(target);
  });
  // Establish and dispatch the selection in the extension's isolated world.
  // This ensures the content-script handler reads the exact live Selection
  // that the test created, without page-level handlers collapsing it.
  const selectionSetup = await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://www.bible.com/*' });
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
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window }));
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
    const tabs = await chrome.tabs.query({ url: 'https://www.bible.com/*' });
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tabs[0].id },
      world: 'ISOLATED',
      func: () => window.getSelection()?.toString() || ''
    });
    return result?.result || '';
  })).toBe('John 3:16');
  const finalState = await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://www.bible.com/*' });
    const tabId = tabs[0]?.id;
    if (!tabId) return { error: 'Bible.com tab not found' };
    const [diagnostic] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'ISOLATED',
      func: async () => {
        const [selection, visibility] = await Promise.all([
          chrome.runtime.sendMessage({ type: 'blbSuiteGetActiveSelectionText' }),
          chrome.runtime.sendMessage({ type: 'blbSuiteGetPageSelectionVisibility' })
        ]);
        return {
          selection,
          visibility,
          selectedText: window.getSelection()?.toString() || '',
          rangeCount: window.getSelection()?.rangeCount || 0,
          rangeConnected: !!window.getSelection()?.rangeCount &&
            window.getSelection().getRangeAt(0).startContainer.isConnected,
          buttonDisplay: document.getElementById('blb-suite-page-selection-button')?.style.display ?? null,
          host: location.hostname,
          url: location.href
        };
      }
    });
    return diagnostic?.result || { error: 'Unable to read isolated-world diagnostics' };
  });
  expect(finalState.visibility?.visible, JSON.stringify(finalState)).toBe(true);
  await expect(page.locator('#blb-suite-page-selection-button')).toBeVisible({timeout:1000});
});
