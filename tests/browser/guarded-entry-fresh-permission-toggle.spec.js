'use strict';

const {test, expect} = require('./fixtures');

const scenarios = [
  {host:'example.com', url:'https://example.com/fresh-toggle-activation'},
  {host:'gov.scot', url:'https://www.gov.scot/fresh-toggle-activation'},
  {host:'supplyofgrace.com', url:'https://www.supplyofgrace.com/fresh-toggle-activation'}
];

async function clearSiteState(extensionWorker, host, originPattern) {
  await extensionWorker.evaluate(async ({host, originPattern}) => {
    await chrome.permissions.remove({origins:[originPattern]});
    const data = await chrome.storage.local.get({
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{}
    });
    const pageSites = {...data.pageSelectionButtonSites};
    const doubleSites = {...data.doubleClickBlbSites};
    delete pageSites[host];
    delete doubleSites[host];
    await chrome.storage.local.set({
      pageSelectionButtonSites:pageSites,
      doubleClickBlbSites:doubleSites
    });
    const [permissionStillPresent] = await Promise.all([
      chrome.permissions.contains({origins:[originPattern]})
    ]);
    if (permissionStillPresent) throw new Error('Host permission was not revoked for ' + host);
  }, {host, originPattern});
}

test('fresh host permission and fresh feature toggles activate both actions without a page reload', async ({
  context, page, extensionId, extensionWorker
}) => {
  for (const scenario of scenarios) {
    const {host, url} = scenario;
    const originPattern = new URL(url).origin + '/*';

    // Revoke the optional host grant and clear both per-site choices before
    // each site trial. The popup must obtain permission from the actual toggle
    // click, rather than inheriting a manifest-pregranted test host.
    await clearSiteState(extensionWorker, host, originPattern);
    await page.route(url, route => route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html lang="en"><head><title>Fresh permission toggle test</title></head><body><article class="article-content"><p>Chapter reference: John 3.</p><p><span id="verse-cue">verse</span> 16.</p><p><span id="full-reference">John 3:16</span></p></article></body></html>'
    }));
    await page.goto(url, {waitUntil:'domcontentloaded'});
    await expect(page.locator('#verse-cue')).toHaveText('verse');

    const popup = await context.newPage();
    try {
      const [{id:targetTabId}] = await extensionWorker.evaluate(async targetUrl => {
        const tabs = await chrome.tabs.query({});
        return tabs.filter(tab => tab.url === targetUrl).map(tab => ({id:tab.id}));
      }, url);
      expect(Number.isInteger(targetTabId)).toBe(true);

      // A normal extension page is used as the popup surface in automation.
      // Route active-tab lookups to the site tab underneath it, as Chrome's
      // action popup does, while preserving the real permissions API and
      // real checkbox change handlers.
      await popup.goto('chrome-extension://' + extensionId + '/popup.html');
      await expect.poll(() => popup.locator('body').evaluate(body =>
        !body.classList.contains('popup-loading')
      )).toBe(true);
      await popup.evaluate(async ({targetTabId, url}) => {
        const nativeQuery = chrome.tabs.query.bind(chrome.tabs);
        Object.defineProperty(chrome.tabs, 'query', {
          configurable:true,
          value:query => query?.active
            ? Promise.resolve([{id:targetTabId, url, title:'Fresh permission toggle test'}])
            : nativeQuery(query)
        });
        // The popup initially saw its own extension tab as active. Re-render
        // after routing the active-tab lookup to the open test page, as the
        // existing popup UI tests do for their synthetic active-tab fixture.
        render(await getState());
      }, {targetTabId, url});
      await expect(popup.locator('#pageSetting')).toBeVisible();
      await expect(popup.locator('#doubleSetting')).toBeVisible();
      await expect(popup.locator('#pageButton')).not.toBeChecked();
      await expect(popup.locator('#doubleClick')).not.toBeChecked();

      // Click the visible switch surface: checkbox inputs are intentionally
      // transparent and cannot be clicked directly. The permission request
      // remains the real Chrome API call, invoked from this user gesture.
      await popup.locator('#pageSetting .slider').click();
      await expect.poll(() => popup.evaluate(pattern =>
        chrome.permissions.contains({origins:[pattern]}), originPattern)
      ).toBe(true);
      await expect(popup.locator('#pageButton')).toBeChecked();

      await popup.locator('#doubleSetting .slider').click();
      await expect(popup.locator('#doubleClick')).toBeChecked();

      const storedChoices = await extensionWorker.evaluate(async host => {
        const data = await chrome.storage.local.get({
          pageSelectionButtonSites:{},
          doubleClickBlbSites:{}
        });
        return {
          pageButton:data.pageSelectionButtonSites?.[host] === true,
          doubleClick:data.doubleClickBlbSites?.[host] === true
        };
      }, host);
      expect(storedChoices).toEqual({pageButton:true,doubleClick:true});

      // Both features must become active on the already-open document. No
      // reload is issued anywhere in this scenario.
      await page.evaluate(() => {
        const target = document.querySelector('#full-reference');
        const range = document.createRange();
        range.selectNodeContents(target);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      });
      await page.dispatchEvent('body', 'mouseup');
      const showButton = page.locator('#blb-suite-page-selection-button');
      await expect(showButton).toBeVisible({timeout:10000});
      await showButton.click();
      await expect.poll(() => extensionWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        return tabs.some(tab => {
          try { return new URL(tab.url || '').pathname === '/kjv/jhn/3/16/'; }
          catch (_) { return false; }
        });
      }), {timeout:10000, intervals:[50,100,200]}).toBe(true);

      await page.locator('#verse-cue').dblclick();
      await expect.poll(() => extensionWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        return tabs.filter(tab => {
          try { return new URL(tab.url || '').pathname === '/kjv/jhn/3/16/'; }
          catch (_) { return false; }
        }).length;
      }), {timeout:10000, intervals:[50,100,200]}).toBeGreaterThanOrEqual(2);

      console.log('BLB_FRESH_PERMISSION_TOGGLE_PASS ' + JSON.stringify({
        host, pageButton:true, doubleClick:true, pageReloads:0
      }));
    } finally {
      await popup.close();
      await page.goto('about:blank').catch(() => {});
    }
  }
});
