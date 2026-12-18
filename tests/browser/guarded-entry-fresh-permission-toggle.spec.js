'use strict';

const {test, expect} = require('./fixtures');
const {waitForBlbTabPath} = require('./extension-test-helpers');

const scenarios = [
  // Use a known English Christian site: generic/demo hosts can be hidden by
  // the popup's language classifier, which is unrelated to fresh-toggle
  // activation and would make this harness assert the wrong behavior.
  {host:'gracelifebiblechurch.com', url:'https://gracelifebiblechurch.com/the-art-of-spiritual-bodybuilding-learning-to-be-kindly-affectionate/'},
  {host:'supplyofgrace.com', url:'https://www.supplyofgrace.com/'}
];

async function clearSiteChoices(extensionWorker, host) {
  await extensionWorker.evaluate(async ({host}) => {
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
  }, {host});
}

test('fresh feature toggles activate both actions without a page reload when site access is already granted', async ({
  context, page, extensionId, extensionWorker
}) => {
  // Two host scenarios exercise both actions with bounded async activation.
  test.setTimeout(180000);
  for (const scenario of scenarios) {
    const {host, url} = scenario;
    const originPattern = new URL(url).origin + '/*';

    // Keep host access granted by the disposable test manifest. This test is
    // specifically about the first-use feature-toggle activation race, not
    // Chrome's native permission prompt UI. Clear both saved choices before
    // each site trial so both toggles are genuinely enabled afresh.
    await extensionWorker.evaluate(() => chrome.storage.local.set({masterEnabled:true}));
    await clearSiteChoices(extensionWorker, host);
    const permissionGranted = await extensionWorker.evaluate(pattern =>
      chrome.permissions.contains({origins:[pattern]}), originPattern);
    expect(permissionGranted).toBe(true);
    // Keep the real site URL/origin (and its real extension permission
    // matching) while serving deterministic local document content. CI must
    // not depend on the external church website being reachable or stable.
    await page.route(url, route => route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html lang="en"><head><title>Grace Life Bible Church</title></head><body><main><h1>Grace Life Bible Church</h1><p>English article content for the fresh-toggle activation regression.</p></main></body></html>'
    }));
    await page.goto(url, {waitUntil:'domcontentloaded'});
    await expect(page.locator('body')).toBeVisible();
    await page.waitForTimeout(1000);
    // Match the established browser-action fixture: append the article only
    // after the site's document and content script have finished loading.
    await page.evaluate(() => {
      const article = document.createElement('article');
      article.id = 'fresh-toggle-article';
      article.className = 'article-content';
      const chapter = document.createElement('p');
      chapter.textContent = 'Chapter reference: John 3.';
      const verse = document.createElement('p');
      const cue = document.createElement('span');
      cue.id = 'verse-cue';
      cue.textContent = 'verse';
      verse.appendChild(cue);
      verse.appendChild(document.createTextNode(' 16.'));
      article.append(chapter, verse);
      document.body.appendChild(article);
    });
    await expect(page.locator('#verse-cue')).toHaveText('verse');

    const popup = await context.newPage();
    try {
      const [{id:targetTabId}] = await extensionWorker.evaluate(async targetUrl => {
        const tabs = await chrome.tabs.query({});
        return tabs.filter(tab => tab.url === targetUrl).map(tab => ({id:tab.id}));
      }, url);
      expect(Number.isInteger(targetTabId)).toBe(true);

      // A real browser-action popup does not replace the active website tab.
      // This test opens popup.html as a tab, so mirror that browser behavior in
      // the service worker too: background activation must resolve the site
      // tab, not the extension popup tab. Keep all non-active queries intact.
      await extensionWorker.evaluate(target => {
        if (!globalThis.__blbFreshToggleOriginalTabsQuery) {
          globalThis.__blbFreshToggleOriginalTabsQuery = chrome.tabs.query.bind(chrome.tabs);
        }
        const originalQuery = globalThis.__blbFreshToggleOriginalTabsQuery;
        chrome.tabs.query = (queryInfo, callback) => {
          if (queryInfo?.active && (queryInfo?.currentWindow || queryInfo?.lastFocusedWindow)) {
            const result = Promise.resolve([target]);
            if (typeof callback === 'function') result.then(callback);
            return result;
          }
          return originalQuery(queryInfo, callback);
        };
      }, {id:targetTabId, url, title:'Fresh permission toggle test'});

      // Use the extension page as a popup surface, then redirect only its
      // active-tab query to the already-open site tab. Re-render after the
      // override so getState() reads the intended site's URL and permission.
      // The real permissions API and popup event handlers remain untouched.
      await popup.goto('chrome-extension://' + extensionId + '/popup.html');
      await expect.poll(() => popup.locator('body').evaluate(body =>
        !body.classList.contains('popup-loading')
      )).toBe(true);
      await popup.evaluate(async target => {
        const originalQuery = chrome.tabs.query.bind(chrome.tabs);
        chrome.tabs.query = (queryInfo, callback) => {
          if (queryInfo?.active && (queryInfo?.currentWindow || queryInfo?.lastFocusedWindow)) {
            const result = Promise.resolve([target]);
            if (typeof callback === 'function') result.then(callback);
            return result;
          }
          return originalQuery(queryInfo, callback);
        };
        render(await getState());
      }, {id:targetTabId, url, title:'Fresh permission toggle test'});
      await expect(popup.locator('#pageSetting')).toBeVisible();
      await expect(popup.locator('#doubleSetting')).toBeVisible();
      await expect(popup.locator('#pageButton')).not.toBeChecked();
      await expect(popup.locator('#doubleClick')).not.toBeChecked();

      // Click the visible switch surface: checkbox inputs are intentionally
      // transparent and cannot be clicked directly. The permission request
      // remains the real Chrome API call, invoked from this user gesture.
      await popup.locator('#pageSetting .slider').click();
      // Wait for the first async toggle handler to persist before interacting
      // with the second control. The checkbox visual state changes before its
      // permission/persistence work has necessarily finished.
      await expect.poll(() => extensionWorker.evaluate(async host => {
        const data = await chrome.storage.local.get({pageSelectionButtonSites:{}});
        return data.pageSelectionButtonSites?.[host] === true;
      }, host), {timeout:10000, intervals:[50,100,200]}).toBe(true);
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

      // A native browser-action popup closes after the user changes settings.
      // This harness hosts popup.html in a separate tab, so close that tab and
      // restore the website as foreground before testing real input events.
      await popup.close();
      await page.bringToFront();

      // The first real interaction after fresh toggle activation must be
      // Double-click itself. Do this before selection/Show-on-BLB can trigger
      // another activation path and accidentally warm the feature bundle.
      await page.evaluate(() => {
        window.__blbFreshToggleFirstDblClickEvent = null;
        document.addEventListener('dblclick', event => {
          window.__blbFreshToggleFirstDblClickEvent = {
            target:event.target?.outerHTML || '',
            selection:window.getSelection()?.toString() || ''
          };
        }, true);
      });
      await page.locator('#verse-cue').dblclick();
      await expect.poll(async () => {
        const raw = await page.locator('#fresh-toggle-article')
          .getAttribute('data-blb-verse-context-diagnostic');
        try { return JSON.parse(raw || '{}').associatedVerse; } catch (_) { return null; }
      }, {timeout:10000, intervals:[50,100,200]}).toBe(16);
      await waitForBlbTabPath(extensionWorker, '/kjv/jhn/3/16/');

      // Both features must become active on the already-open document. No
      // reload is issued anywhere in this scenario.
      await page.evaluate(() => {
        const target = document.querySelector('#verse-cue');
        const range = document.createRange();
        range.selectNodeContents(target);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      });
      // Match the established passing selection-action tests: the content
      // listener observes the completed selection from the page's body mouseup.
      await page.dispatchEvent('body', 'mouseup');
      try {
        await expect.poll(() => page.evaluate(() => {
          const raw = document.querySelector('#fresh-toggle-article')
            ?.getAttribute('data-blb-verse-context-resolution');
          try { return new URL(JSON.parse(raw).resolvedUrl).pathname; } catch (_) { return ''; }
        }), {timeout:10000, intervals:[50,100,200]}).toBe('/kjv/jhn/3/16/');
      } catch (error) {
        const state = await page.evaluate(() => ({
          url:location.href,
          bodyClass:document.body.className,
          article:document.querySelector('#fresh-toggle-article')?.outerHTML,
          selection:getSelection()?.toString(),
          attributes:[...document.querySelector('#fresh-toggle-article')?.attributes || []]
            .map(attribute => [attribute.name, attribute.value])
        }));
        console.log('BLB_FRESH_TOGGLE_SELECTION_DIAGNOSTICS', JSON.stringify({host, state}));
        throw error;
      }
      const showButton = page.locator('#blb-suite-page-selection-button');
      await expect(showButton).toBeVisible({timeout:10000});
      // Match the established passing browser-action test: invoke the button's
      // click handler without an extra pointer mousedown/mouseup selection cycle.
      await showButton.evaluate(element => element.click());
      try {
        // The handler clears the initiating selection only after the background
        // confirms the destination action, so this is an independent success
        // signal before checking the destination tab.
        await expect.poll(() => page.evaluate(() => getSelection()?.toString() || ''),
          {timeout:10000, intervals:[20,50,100]}).toBe('');
        await waitForBlbTabPath(extensionWorker, '/kjv/jhn/3/16/');
      } catch (error) {
        const [pageState, tabs] = await Promise.all([
          page.evaluate(() => ({
            selection:getSelection()?.toString() || '',
            button:document.querySelector('#blb-suite-page-selection-button')?.outerHTML || null,
            article:document.querySelector('#fresh-toggle-article')?.outerHTML || null
          })),
          extensionWorker.evaluate(() => chrome.tabs.query({}).then(items =>
            items.map(tab => ({id:tab.id,url:tab.url || tab.pendingUrl || ''}))
          ))
        ]);
        throw new Error(error.message + '\\nBLB_FRESH_TOGGLE_SHOW_DIAGNOSTICS ' +
          JSON.stringify({host,pageState,tabs}));
      }

      // Supply of Grace can display a first-visit intro overlay. It is
      // unrelated to the extension and intercepts pointer input, so dismiss
      // that site overlay as a user would before testing the double-click.
      await page.evaluate(() => {
        document.querySelectorAll('.intro-popup-page, .intro-popup').forEach(node => node.remove());
      });

      // Remove the destination opened by Show on BLB so the following
      // double-click must independently open the passage; the tab manager is
      // allowed to reuse an existing BLB destination.
      await extensionWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        const destinationIds = tabs.filter(tab => {
          try {
            const parsed = new URL(tab.pendingUrl || tab.url || '');
            return parsed.hostname === 'www.blueletterbible.org' &&
              parsed.pathname === '/kjv/jhn/3/16/';
          } catch (_) { return false; }
        }).map(tab => tab.id).filter(Number.isInteger);
        if (destinationIds.length) await chrome.tabs.remove(destinationIds);
      });
      await extensionWorker.evaluate(() => {
        if (!globalThis.__blbFreshToggleTabOperations) {
          globalThis.__blbFreshToggleTabOperations = [];
          const originalCreate = chrome.tabs.create.bind(chrome.tabs);
          chrome.tabs.create = async properties => {
            const entry = {operation:'create', properties};
            globalThis.__blbFreshToggleTabOperations.push(entry);
            try {
              const result = await originalCreate(properties);
              entry.result = {id:result?.id, url:result?.url, pendingUrl:result?.pendingUrl};
              return result;
            } catch (error) {
              entry.error = String(error);
              throw error;
            }
          };
          const originalUpdate = chrome.tabs.update.bind(chrome.tabs);
          chrome.tabs.update = async (tabId, properties) => {
            const entry = {operation:'update', tabId, properties};
            globalThis.__blbFreshToggleTabOperations.push(entry);
            try {
              const result = await originalUpdate(tabId, properties);
              entry.result = {id:result?.id, url:result?.url, pendingUrl:result?.pendingUrl};
              return result;
            } catch (error) {
              entry.error = String(error);
              throw error;
            }
          };
        }
      });
      await extensionWorker.evaluate(() => chrome.storage.local.set({
        guardedEntryTabManagerTrace:[], guardedEntryTraceEvents:[]
      }));
      const traceBoot = await expect.poll(async () => extensionWorker.evaluate(async () =>
        (await chrome.storage.local.get({guardedEntryTraceBoot:null})).guardedEntryTraceBoot
      ), {timeout:5000}).toMatchObject({runtimeId:extensionId});
      await page.evaluate(() => {
        window.__blbFreshToggleDblClickEvent = null;
        document.addEventListener('dblclick', event => {
          window.__blbFreshToggleDblClickEvent = {
            target:event.target?.outerHTML || '',
            selection:window.getSelection()?.toString() || ''
          };
        }, true);
      });
      await page.locator('#verse-cue').dblclick();
      await page.waitForFunction(() => {
        const root = document.querySelector('#fresh-toggle-article');
        return root?.hasAttribute('data-blb-verse-context-response') ||
          root?.hasAttribute('data-blb-verse-context-send-error');
      }, null, {timeout:3000, polling:'raf'}).catch(() => {});
      const tabOperations = await extensionWorker.evaluate(() =>
        globalThis.__blbFreshToggleTabOperations || []
      );
      console.log('BLB_FRESH_TOGGLE_TAB_OPERATIONS ' + JSON.stringify(tabOperations));
      const tabManagerTrace = await extensionWorker.evaluate(async () =>
        (await chrome.storage.local.get({guardedEntryTabManagerTrace:[]})).guardedEntryTabManagerTrace
      );
      console.log('BLB_FRESH_TOGGLE_TAB_MANAGER_TRACE ' + JSON.stringify(tabManagerTrace));
      const backgroundTrace = await extensionWorker.evaluate(async () =>
        (await chrome.storage.local.get({guardedEntryTraceEvents:[]})).guardedEntryTraceEvents
      );
      console.log('BLB_GUARDED_BACKGROUND_TRACE ' + JSON.stringify(backgroundTrace));
      const dblClickDiagnostics = await page.evaluate(() => {
        const root = document.querySelector('#fresh-toggle-article');
        return {
          event:window.__blbFreshToggleDblClickEvent,
          diagnostic:root?.getAttribute('data-blb-verse-context-diagnostic'),
          resolution:root?.getAttribute('data-blb-verse-context-resolution'),
          dispatch:root?.getAttribute('data-blb-verse-context-dispatch'),
          response:root?.getAttribute('data-blb-verse-context-response'),
          sendError:root?.getAttribute('data-blb-verse-context-send-error')
        };
      });
      console.log('BLB_FRESH_TOGGLE_DOUBLE_CLICK_DIAGNOSTICS ' + JSON.stringify({host,...dblClickDiagnostics}));
      // Confirm the content listener actually received and resolved the
      // double-click before asserting navigation. This distinguishes a
      // missing event/activation from a tab-opening or reuse failure.
      await expect.poll(async () => {
        const raw = await page.locator('#fresh-toggle-article')
          .getAttribute('data-blb-verse-context-diagnostic');
        try { return JSON.parse(raw || '{}').associatedVerse; } catch (_) { return null; }
      }, {timeout:10000, intervals:[50,100,200]}).toBe(16);
      try {
        // BLB is an external destination and may still be loading in CI.
        // Treat Chrome's pendingUrl as valid navigation evidence, just as the
        // established tab helper does; do not wait for BLB network completion.
        await waitForBlbTabPath(extensionWorker, '/kjv/jhn/3/16/');
      } catch (error) {
        const tabs = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(items =>
          items.map(tab => ({id:tab.id,url:tab.url || '',pendingUrl:tab.pendingUrl || ''}))
        ));
        throw new Error(error.message + '\\nBLB_FRESH_TOGGLE_DOUBLE_CLICK_TABS ' + JSON.stringify(tabs));
      }

      console.log('BLB_FRESH_PERMISSION_TOGGLE_PASS ' + JSON.stringify({
        host, pageButton:true, doubleClick:true, pageReloads:0
      }));
    } finally {
      await popup.close();
      await page.goto('about:blank').catch(() => {});
    }
  }
});