const { test, expect } = require('./fixtures');

const SOURCE_ORIGIN = 'https://example.com/*';
const SOURCE_URL = 'https://example.com/arbitrary-selection-fixture';

// Headless Chromium cannot display Chrome's native optional-host permission
// prompt. Simulate only the already-granted permission boundary, then use the
// production runtime-injection path. Permission-request UX is covered separately
// by optional-host-permission-lifecycle.spec.js.
async function enablePageSelectionForFixture(extensionWorker, extensionStorage, page) {
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true }
  });

  await page.goto(SOURCE_URL, { waitUntil: 'domcontentloaded' });

  await extensionWorker.evaluate(async originPattern => {
    if (!globalThis.__arbitrarySelectionOriginalContains) {
      globalThis.__arbitrarySelectionOriginalContains = chrome.permissions.contains;
    }
    const originalContains = globalThis.__arbitrarySelectionOriginalContains;
    chrome.permissions.contains = async details =>
      details?.origins?.includes(originPattern) ? true : originalContains(details);
    await injectEnabledTabsForGrantedOrigins([originPattern]);
  }, SOURCE_ORIGIN);

  await expect.poll(() => extensionWorker.evaluate(async url => {
    const [tab] = await chrome.tabs.query({ url });
    if (!Number.isInteger(tab?.id)) return false;
    try {
      const [injected] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'ISOLATED',
        func: () => window.__blbSuiteContentScriptLoadedV2 === true
      });
      return injected?.result === true;
    } catch (_) {
      return false;
    }
  }, SOURCE_URL), {
    timeout: 15000,
    message: 'The content script should activate after the fixture host permission is granted'
  }).toBe(true);
}

async function restoreFixturePermission(extensionWorker) {
  await extensionWorker.evaluate(() => {
    if (globalThis.__arbitrarySelectionOriginalContains) {
      chrome.permissions.contains = globalThis.__arbitrarySelectionOriginalContains;
      delete globalThis.__arbitrarySelectionOriginalContains;
    }
  });
}

async function selectText(page, selector) {
  return page.locator(selector).evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });
}

async function clickShowOnBlb(page) {
  await page.dispatchEvent('body', 'mouseup');
  const button = page.locator('#blb-suite-page-selection-button');
  await expect(button).toBeVisible({ timeout: 15000 });
  await button.evaluate(element => element.click());
}

test('Show on BLB opens a unique KJV verse selected across inline webpage markup', async ({
  page, extensionStorage, extensionWorker
}) => {
  try {
    await page.route(SOURCE_URL, route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><main><article>' +
        '<p>Ordinary article text introduces a quotation:</p>' +
        '<blockquote><p id="selection-target">My grace is <em>sufficient</em> for thee</p></blockquote>' +
        '<p>More unrelated webpage text follows.</p>' +
        '</article></main></body></html>'
    }));
    await enablePageSelectionForFixture(extensionWorker, extensionStorage, page);

    expect(await selectText(page, '#selection-target')).toBe('My grace is sufficient for thee');
    await clickShowOnBlb(page);

    await expect.poll(() => extensionWorker.evaluate(() =>
      chrome.tabs.query({}).then(tabs => tabs.some(tab => {
        try {
          const url = new URL(tab.url || tab.pendingUrl || '');
          return url.hostname.endsWith('blueletterbible.org') &&
            url.pathname === '/kjv/2co/12/9/' && tab.active;
        } catch (_) {
          return false;
        }
      }))
    ), {
      timeout: 15000,
      message: 'The selected unique KJV quotation should open its verse in the active tab'
    }).toBe(true);
  } finally {
    await restoreFixturePermission(extensionWorker);
  }
});

test('Show on BLB does not reject an active sender when last-focused-window lookup races', async ({
  page, extensionStorage, extensionWorker
}) => {
  try {
    await page.route(SOURCE_URL, route => route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><body><main><blockquote>' +
        '<p id="selection-target">My grace is sufficient for thee</p>' +
        '</blockquote></main></body></html>'
    }));
    await enablePageSelectionForFixture(extensionWorker, extensionStorage, page);
    expect(await selectText(page, '#selection-target')).toBe('My grace is sufficient for thee');

    const installed = await extensionWorker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({url});
      if (!Number.isInteger(tab?.id)) return false;
      const originalQuery = chrome.tabs.query;
      const state = {interceptedActiveSenderLookups:0};
      const wrappedQuery = async function(queryInfo, ...args) {
        const stack = String(new Error().stack || '');
        if (queryInfo?.active === true && queryInfo?.lastFocusedWindow === true &&
            stack.includes('isActiveTabContentScriptSender')) {
          state.interceptedActiveSenderLookups++;
          // Simulate the last-focused window changing during async sender
          // authorization. The sender tab was active when it dispatched the
          // click, so this later lookup must not invalidate that action.
          return [{id:tab.id + 1000000, active:true}];
        }
        return originalQuery.call(this, queryInfo, ...args);
      };
      chrome.tabs.query = wrappedQuery;
      if (chrome.tabs.query !== wrappedQuery) throw new Error('Could not install active-tab race fixture');
      globalThis.__blbActiveSenderRaceFixture = {originalQuery,state};
      return true;
    }, SOURCE_URL);
    expect(installed).toBe(true);

    await clickShowOnBlb(page);

    await expect.poll(() => extensionWorker.evaluate(() =>
      chrome.tabs.query({}).then(tabs => tabs.some(tab => {
        try {
          const url = new URL(tab.url || tab.pendingUrl || '');
          return url.hostname.endsWith('blueletterbible.org') &&
            url.pathname === '/kjv/2co/12/9/' && tab.active;
        } catch (_) {
          return false;
        }
      }))
    ), {
      timeout:15000,
      message:'A user-initiated Show on BLB action should survive a last-focused-window lookup race'
    }).toBe(true);

    const intercepted = await extensionWorker.evaluate(() => {
      const fixture = globalThis.__blbActiveSenderRaceFixture;
      if (!fixture) return -1;
      const count = fixture.state.interceptedActiveSenderLookups;
      chrome.tabs.query = fixture.originalQuery;
      delete globalThis.__blbActiveSenderRaceFixture;
      return count;
    });
    expect(intercepted).toBe(0);
  } finally {
    await extensionWorker.evaluate(() => {
      const fixture = globalThis.__blbActiveSenderRaceFixture;
      if (!fixture) return;
      chrome.tabs.query = fixture.originalQuery;
      delete globalThis.__blbActiveSenderRaceFixture;
    }).catch(() => {});
    await restoreFixturePermission(extensionWorker);
  }
});


test('Show on BLB keeps ambiguous KJV wording in Criteria Search instead of guessing a verse', async ({
  page, extensionStorage, extensionWorker
}) => {
  try {
    await page.route(SOURCE_URL, route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><main><article>' +
        '<p>An article quotes a short KJV clause:</p>' +
        '<blockquote><p id="selection-target">The just shall live by faith</p></blockquote>' +
        '</article></main></body></html>'
    }));
    await enablePageSelectionForFixture(extensionWorker, extensionStorage, page);

    expect(await selectText(page, '#selection-target')).toBe('The just shall live by faith');
    await clickShowOnBlb(page);

    await expect.poll(() => extensionWorker.evaluate(() =>
      chrome.tabs.query({}).then(tabs => tabs.some(tab => {
        try {
          const url = new URL(tab.url || tab.pendingUrl || '');
          return url.hostname.endsWith('blueletterbible.org') &&
            url.pathname === '/search/search.cfm' &&
            url.searchParams.has('Criteria') && tab.active;
        } catch (_) {
          return false;
        }
      }))
    ), {
      timeout: 15000,
      message: 'Ambiguous KJV wording should open Criteria Search in the active tab'
    }).toBe(true);
  } finally {
    await restoreFixturePermission(extensionWorker);
  }
});


test('Show on BLB asks for a page refresh after extension context invalidation', async ({
  page, extensionStorage, extensionWorker
}) => {
  try {
    await page.route(SOURCE_URL, route => route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><body><main><p id="selection-target">John 3:16</p></main></body></html>'
    }));
    await enablePageSelectionForFixture(extensionWorker, extensionStorage, page);
    expect(await selectText(page, '#selection-target')).toBe('John 3:16');

    const installed = await extensionWorker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({url});
      if (!Number.isInteger(tab?.id)) return false;
      const [result] = await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'ISOLATED',
        func:() => {
          globalThis.__blbTestOriginalRuntimeSendMessage = chrome.runtime.sendMessage;
          globalThis.__blbTestRuntimeMessageAttempts = 0;
          chrome.runtime.sendMessage = () => {
            globalThis.__blbTestRuntimeMessageAttempts += 1;
            throw new Error('Extension context invalidated.');
          };
          return chrome.runtime.sendMessage !== globalThis.__blbTestOriginalRuntimeSendMessage;
        }
      });
      return result?.result === true;
    }, SOURCE_URL);
    expect(installed).toBe(true);

    await clickShowOnBlb(page);
    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toHaveText('Refresh page to reconnect');
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute(
      'aria-label',
      'Refresh this page to reconnect KJV Scripture Tools'
    );

    const attempts = await extensionWorker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({url});
      const [result] = await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'ISOLATED',
        func:() => globalThis.__blbTestRuntimeMessageAttempts
      });
      return result?.result;
    }, SOURCE_URL);
    expect(attempts).toBe(1);

    await extensionWorker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({url});
      await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'ISOLATED',
        func:() => {
          chrome.runtime.sendMessage = globalThis.__blbTestOriginalRuntimeSendMessage;
          delete globalThis.__blbTestOriginalRuntimeSendMessage;
          delete globalThis.__blbTestRuntimeMessageAttempts;
        }
      });
    }, SOURCE_URL);
  } finally {
    await restoreFixturePermission(extensionWorker);
  }
});


test('Show on BLB asks for a page refresh after extension context invalidation', async ({
  page, extensionStorage, extensionWorker
}) => {
  try {
    await page.route(SOURCE_URL, route => route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><body><main><p id="selection-target">John 3:16</p></main></body></html>'
    }));
    await enablePageSelectionForFixture(extensionWorker, extensionStorage, page);
    expect(await selectText(page, '#selection-target')).toBe('John 3:16');

    const installed = await extensionWorker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({url});
      if (!Number.isInteger(tab?.id)) return false;
      const [result] = await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'ISOLATED',
        func:() => {
          globalThis.__blbTestOriginalRuntimeSendMessage = chrome.runtime.sendMessage;
          globalThis.__blbTestRuntimeMessageAttempts = 0;
          chrome.runtime.sendMessage = () => {
            globalThis.__blbTestRuntimeMessageAttempts += 1;
            throw new Error('Extension context invalidated.');
          };
          return chrome.runtime.sendMessage !== globalThis.__blbTestOriginalRuntimeSendMessage;
        }
      });
      return result?.result === true;
    }, SOURCE_URL);
    expect(installed).toBe(true);

    await clickShowOnBlb(page);
    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toHaveText('Refresh page to reconnect');
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute(
      'aria-label',
      'Refresh this page to reconnect KJV Scripture Tools'
    );

    const attempts = await extensionWorker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({url});
      const [result] = await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'ISOLATED',
        func:() => globalThis.__blbTestRuntimeMessageAttempts
      });
      return result?.result;
    }, SOURCE_URL);
    expect(attempts).toBe(1);

    await extensionWorker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({url});
      await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'ISOLATED',
        func:() => {
          chrome.runtime.sendMessage = globalThis.__blbTestOriginalRuntimeSendMessage;
          delete globalThis.__blbTestOriginalRuntimeSendMessage;
          delete globalThis.__blbTestRuntimeMessageAttempts;
        }
      });
    }, SOURCE_URL);

    // Do not repair registration inside this test. The normal fixture setup
    // must already have installed the persistent document-start registration;
    // otherwise this reload would pass only because the test repaired the
    // production lifecycle immediately beforehand.
    const registration = await extensionWorker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({url});
      if (!Number.isInteger(tab?.id)) return null;
      const pattern = originPatternForUrl(tab.url);
      const id = runtimeContentScriptIdForPattern(pattern);
      const [script] = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
      return script ? {
        matches:script.matches,
        js:script.js,
        runAt:script.runAt,
        persistAcrossSessions:script.persistAcrossSessions
      } : null;
    }, SOURCE_URL);
    expect(registration).not.toBeNull();
    expect(registration.matches).toContain(SOURCE_ORIGIN);
    expect(registration.js).toContain('content.js');
    expect(registration.runAt).toBe('document_start');
    expect(registration.persistAcrossSessions).toBe(true);

    // A real document reload must discard the stale isolated-world context
    // and install a fresh Show on BLB listener. Verify the recovery, not only
    // the warning shown by the invalidated old context.
    await page.reload({waitUntil:'domcontentloaded'});
    expect(await selectText(page, '#selection-target')).toBe('John 3:16');
    // The control is created lazily on the post-selection mouseup event.
    await page.dispatchEvent('body', 'mouseup');
    const reloadedButton = page.locator('#blb-suite-page-selection-button');
    await expect(reloadedButton).toHaveText('Show on BLB');
    await expect(reloadedButton).toBeEnabled();
    await clickShowOnBlb(page);

    await expect.poll(() => extensionWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({});
      return tabs.some(tab => {
        if (!tab.active) return false;
        try {
          const url = new URL(tab.url || tab.pendingUrl || '');
          return url.hostname.endsWith('blueletterbible.org') &&
            url.pathname.endsWith('/jhn/3/16/');
        } catch (_) {
          return false;
        }
      });
    }), {
      timeout:15000,
      message:'A full page reload must restore Show on BLB messaging and open John 3:16'
    }).toBe(true);
  } finally {
    await restoreFixturePermission(extensionWorker);
  }
});


test('Show on BLB retains bounded retries for transient No SW messaging failures', async ({
  page, extensionStorage, extensionWorker
}) => {
  try {
    await page.route(SOURCE_URL, route => route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><html><body><main>Runtime retry fixture</main></body></html>'
    }));
    await enablePageSelectionForFixture(extensionWorker, extensionStorage, page);

    const result = await extensionWorker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({url});
      const [injected] = await chrome.scripting.executeScript({
        target:{tabId:tab.id},
        world:'ISOLATED',
        func:async () => {
          let attempts = 0;
          const response = await sendRuntimeMessageWithRetry(
            {
              type:'blbSuiteOpenSelectionText',
              requestId:'transient-no-sw-retry-regression'
            },
            () => {
              attempts += 1;
              if (attempts === 1) throw new Error('No SW');
              return {ok:true};
            }
          );
          return {attempts,response};
        }
      });
      return injected?.result || null;
    }, SOURCE_URL);

    expect(result).toEqual({attempts:2,response:{ok:true}});
  } finally {
    await restoreFixturePermission(extensionWorker);
  }
});
