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
    target.textContent = 'John 3:16';
    document.body.appendChild(target);
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    if (selection.toString() !== 'John 3:16') {
      throw new Error('Synthetic Bible reference selection was not established');
    }

    // The extension's document-capture mouseup listener was registered before
    // the page's scripts. Let it receive the event, then stop later page
    // handlers from clearing or rewriting this synthetic selection before the
    // extension's deferred selection read runs.
    document.addEventListener('mouseup', event => event.stopImmediatePropagation(), true);
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
    if (selection.toString() !== 'John 3:16') {
      throw new Error('Page handlers changed the synthetic selection during mouseup');
    }
  });
  await expect(page.locator('#blb-suite-page-selection-button')).toBeVisible({timeout:10000});
});
