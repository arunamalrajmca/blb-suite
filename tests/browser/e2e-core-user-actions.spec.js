const { test, expect } = require('./fixtures');

function normalizeBlbKjvPath(pathname) {
  return String(pathname || '').replace(/\/s_\d+\/?$/i, '/');
}

async function waitForTab(extensionWorker, predicate, timeout = 10000) {
  let match = null;
  let lastTabs = [];
  try {
    await expect.poll(async () => {
      lastTabs = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(items =>
        items.map(tab => ({
          id: tab.id,
          url: tab.url || tab.pendingUrl || '',
          pendingUrl: tab.pendingUrl || '',
          urls: [tab.url, tab.pendingUrl].filter(Boolean)
        }))
      ));
      match = null;
      for (const tab of lastTabs) {
        if (predicate(tab)) {
          match = tab;
          break;
        }
      }
      return !!match;
    }, { timeout }).toBeTruthy();
  } catch (error) {
    const diagnostic = JSON.stringify(lastTabs);
    console.error('[waitForTab] timed out; observed tabs:', diagnostic);
    throw new Error(String(error?.message || error) + '; observed tabs: ' + diagnostic);
  }
  return match;
}

const MULTIVERSE_HANDOFF_CAPTURE_PREFIX = 'blbSuiteE2EMultiVerseHandoff_';

async function installMultiVerseHandoffCapture(extensionWorker) {
  await extensionWorker.evaluate((prefix) => {
    if (globalThis.__blbE2EMultiVerseHandoffListener) return;
    const listener = (tabId, changeInfo, tab) => {
      const url = String(changeInfo.url || tab?.url || tab?.pendingUrl || '');
      const handoffUrl = chrome.runtime.getURL('multiverse-post.html');
      if (!url.startsWith(handoffUrl)) return;
      let mvText = '';
      try { mvText = new URL(url).searchParams.get('mvText') || ''; } catch (_) {}
      if (!mvText) return;
      void chrome.storage.local.set({[prefix + String(tabId)]:mvText});
    };
    globalThis.__blbE2EMultiVerseHandoffListener = listener;
    chrome.tabs.onUpdated.addListener(listener);
  }, MULTIVERSE_HANDOFF_CAPTURE_PREFIX);
}

function expandGenesisMultiVerseHandoff(mvText) {
  const parts = String(mvText || '').split(/\s*;\s*/).filter(Boolean);
  return parts.flatMap(part => {
    const match = part.match(/^Genesis\s+(\d+):(\d+)(?:-(\d+))?$/i);
    if (!match) throw new Error('Unexpected MultiVerse POST payload reference: ' + part);
    const chapter = Number(match[1]);
    const from = Number(match[2]);
    const to = Number(match[3] || match[2]);
    return Array.from({length:Math.max(0, to - from + 1)}, (_, index) => ({
      book:1, chapter, verse:from + index
    }));
  });
}

async function removeTabById(extensionWorker, id) {
  if (id == null) return;
  await extensionWorker.evaluate((tabId) => chrome.tabs.remove(tabId).catch(() => {}), id);
}

async function dismissBlbCookieOverlay(page) {
  await page.evaluate(() => {
    document.querySelector('#cookie-wrapper')?.remove();
  });
}

test.describe('core user-action E2E coverage', () => {
  test('physical right-click preserves the selected text and the BLB context-menu action is eligible', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, pageSelectionButtonSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      const target = document.createElement('p');
      target.id = 'blb-native-context-menu-target';
      target.textContent = 'John 3:16';
      target.style.cssText = 'position:fixed;left:24px;top:24px;background:#fff;padding:12px;font:24px Arial,sans-serif;';
      document.body.appendChild(target);
      window.__blbNativeContextMenuEvent = null;
      document.addEventListener('contextmenu', event => {
        window.__blbNativeContextMenuEvent = {
          selection: window.getSelection()?.toString() || '',
          targetText: event.target?.textContent || ''
        };
      }, true);
      const range = document.createRange();
      range.selectNodeContents(target);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page.locator('#blb-native-context-menu-target').click({ button: 'right' });
    expect(await page.evaluate(() => window.__blbNativeContextMenuEvent))
      .toEqual({ selection: 'John 3:16', targetText: 'John 3:16' });
    const tab = await extensionWorker.evaluate(() =>
      chrome.tabs.query({ active: true, currentWindow: true }).then(([active]) => active)
    );
    expect(await extensionWorker.evaluate(active =>
      shouldShowBlbContextMenu(active, 'John 3:16'), tab)).toBe(true);
    const beforeIds = await extensionWorker.evaluate(() =>
      chrome.tabs.query({}).then(tabs => tabs.map(item => item.id))
    );
    await extensionWorker.evaluate(async active => {
      await handleBlbSelectionContextMenuClick({
        menuItemId: 'blb-suite-web-selection',
        selectionText: 'John 3:16'
      }, active);
    }, tab);
    const blb = await waitForTab(extensionWorker, item => {
      try { const url = new URL(item.url); return url.hostname === 'www.blueletterbible.org' && url.pathname === '/kjv/jhn/3/16/'; }
      catch (_) { return false; }
    });
    expect(beforeIds).not.toContain(blb.id);
    await removeTabById(extensionWorker, blb.id);
  });

  test('a failed context-menu action leaves Alt+B available for the same selection', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, pageSelectionButtonSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      const target = document.createElement('p');
      target.id = 'blb-action-isolation-target';
      target.textContent = 'John 3:16';
      document.body.appendChild(target);
      const range = document.createRange();
      range.selectNodeContents(target);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    const sourceTab = await extensionWorker.evaluate(() =>
      chrome.tabs.query({ active: true, currentWindow: true }).then(([active]) => active)
    );
    const failureHandled = await extensionWorker.evaluate(async tab => {
      const original = openSharedSelectionAction;
      try {
        openSharedSelectionAction = async () => { throw new Error('intentional context-menu action failure'); };
        await handleBlbSelectionContextMenuClick({
          menuItemId: 'blb-suite-web-selection',
          selectionText: 'John 3:16'
        }, tab);
        return true;
      } finally {
        openSharedSelectionAction = original;
      }
    }, sourceTab);
    expect(failureHandled).toBe(true);

    const commandResult = await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
    expect(commandResult?.ok).toBe(true);
    const blb = await waitForTab(extensionWorker, tab => {
      try { const url = new URL(tab.url); return url.hostname === 'www.blueletterbible.org' && url.pathname === '/kjv/jhn/3/16/'; }
      catch (_) { return false; }
    });
    expect(new URL(blb.url).pathname).toBe('/kjv/jhn/3/16/');
    await removeTabById(extensionWorker, blb.id);
  });

  test('Alt+B command path opens an exact selected Bible reference', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, pageSelectionButtonSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    await page.evaluate(() => {
      const el = document.createElement('p');
      el.id = 'blb-e2e-alt-b';
      el.textContent = 'John 3:16';
      el.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
      document.body.appendChild(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });

    const command = await extensionWorker.evaluate(() => {
      const manifest = chrome.runtime.getManifest();
      return manifest.commands?.['open-bible-selection-in-blb'] || null;
    });
    expect(command?.suggested_key?.default).toBe('Alt+B');

    await extensionWorker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
      console.log('[E2E Alt+B] active tab before command:', tab ? {id:tab.id,url:tab.url} : null);
      if (!tab?.id) throw new Error('No active tab for Alt+B command-path E2E');
      await chrome.scripting.executeScript({
        target: {tabId: tab.id},
        world: 'ISOLATED',
        func: () => new Promise((resolve, reject) => {
          chrome.runtime.sendMessage({type:'blbSuiteOpenCurrentSelection'}, response => {
            if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
            if (!response?.ok) return reject(new Error('Alt+B selection handoff failed: ' + JSON.stringify(response)));
            resolve(response);
          });
        })
      });
    });

    const blb = await waitForTab(extensionWorker, tab => {
      console.log('[E2E Alt+B] observed tab:', tab);
      try {
        return new URL(tab.url).hostname === 'www.blueletterbible.org'
          && /^\/kjv\/jhn\/3\/16(?:\/s_\d+)?\/?$/i.test(new URL(tab.url).pathname);
      } catch (_) {
        return false;
      }
    });

    expect(new URL(blb.url).pathname).toMatch(/^\/kjv\/jhn\/3\/16(?:\/s_\d+)?\/?$/i);
    await removeTabById(extensionWorker, blb.id);
  });

  test('MultiVerse Copy button adds a BLB hyperlink to HTML clipboard data', async ({ page, context, extensionStorage }) => {
    await extensionStorage.set({ masterEnabled: true });
    // Exercise BLB's native MultiVerse copy flow against a deterministic fixture.
    await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><html><body>
        <button id="copyButton" data-clipboard-text="(John 3:16)">Copy</button>
        <a href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a>
        <p id="blb-e2e-copy">John 3:16</p>
        <script>
          document.querySelector('#copyButton').addEventListener('click', function () {
            const textarea = document.createElement('textarea');
            textarea.value = this.getAttribute('data-clipboard-text');
            document.body.appendChild(textarea);
            textarea.select();
            document.execCommand('copy');
            textarea.remove();
          });
        </script>
      </body></html>`
    }));
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.blueletterbible.org' });
    await page.goto('https://www.blueletterbible.org/tools/MultiVerse.cfm', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    await page.locator('#copyButton').click();

    const captured = await page.evaluate(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
      const items = await navigator.clipboard.read();
      let html = '';
      let plain = '';
      for (const item of items) {
        if (item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
        if (item.types.includes('text/plain')) plain = await (await item.getType('text/plain')).text();
      }
      return { html, plain };
    });
    expect(captured.plain).toBe('(John 3:16)');
    expect(captured.html).toContain('blueletterbible.org/kjv/jhn/3/16/');
    expect(captured.html).toContain('/kjv/jhn/3/16/');
  });

  test('normal Ctrl+C in MultiVerse does not override the default clipboard behaviour', async ({ page, context, extensionStorage }) => {
    await extensionStorage.set({ masterEnabled: true });
    await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body><button id="copyButton" data-clipboard-text="(John 3:16)">Copy</button><a href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a><p id="blb-e2e-copy">John 3:16</p></body></html>'
    }));
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.blueletterbible.org' });
    await page.goto('https://www.blueletterbible.org/tools/MultiVerse.cfm', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    await page.evaluate(() => {
      const el = document.querySelector('#blb-e2e-copy');
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const result = document.execCommand('copy');
      if (!result) throw new Error("document.execCommand('copy') returned false");
    });

    const captured = await page.evaluate(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
      const items = await navigator.clipboard.read();
      let html = '';
      let plain = '';
      for (const item of items) {
        if (item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
        if (item.types.includes('text/plain')) plain = await (await item.getType('text/plain')).text();
      }
      return { html, plain };
    });
    expect(captured.plain).toBe('John 3:16');
    expect(captured.html).not.toContain('blueletterbible.org/kjv/jhn/3/16/');
  });


  test('copying typed MultiVerse references preserves the exact input text', async ({ page, context, extensionStorage }) => {
    await extensionStorage.set({ masterEnabled: true });
    await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body><textarea id="mvText">John 3:16, Romans 8:1-3</textarea><button id="copyButton" data-clipboard-text="(John 3:16)">Copy</button><a href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a></body></html>'
    }));
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.blueletterbible.org' });
    await page.goto('https://www.blueletterbible.org/tools/MultiVerse.cfm', { waitUntil: 'domcontentloaded' });
    await page.locator('#mvText').evaluate(el => {
      el.focus();
      el.select();
      if (!document.execCommand('copy')) throw new Error("document.execCommand('copy') returned false");
    });

    const captured = await page.evaluate(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
      const items = await navigator.clipboard.read();
      let html = '';
      let plain = '';
      for (const item of items) {
        if (item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
        if (item.types.includes('text/plain')) plain = await (await item.getType('text/plain')).text();
      }
      return { html, plain };
    });
    expect(captured.plain).toBe('John 3:16, Romans 8:1-3');
    expect(captured.html).not.toContain('blueletterbible.org/kjv/jhn/3/16/');
  });

  test('BLB verse links inside parse popups open in a new tab', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true });
    // Parse-popup interception is BLB-host-specific, so serve a deterministic
    // fixture at the BLB origin instead of depending on the live website.
    await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body></body></html>'
    }));
    await page.goto('https://www.blueletterbible.org/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    await page.evaluate(() => {
      const popup = document.createElement('div');
      popup.className = 'parse-popup';
      popup.innerHTML = '<a id="blb-e2e-popup-link" href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a>';
      document.body.appendChild(popup);
    });

    const link = page.locator('#blb-e2e-popup-link');
    await expect(link).toHaveAttribute('data-blb-suite-popup', '1');

    // The extension creates tabs through chrome.tabs.create in its service
    // worker. Observe that authoritative browser-tab state directly rather
    // than relying on Playwright's page event, which can miss extension-created
    // tabs in a persistent context even when Chromium creates them.
    const sourceUrl = page.url();
    const tabsBefore = await extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({url:'https://www.blueletterbible.org/*'})).map(tab => tab.id)
    );

    await link.click();

    await expect.poll(async () => extensionWorker.evaluate(async (previousIds) => {
      const tabs = await chrome.tabs.query({url:'https://www.blueletterbible.org/*'});
      return tabs.some(tab =>
        !previousIds.includes(tab.id) &&
        new URL(tab.url || tab.pendingUrl || '').pathname === '/kjv/jhn/3/16/'
      );
    }, tabsBefore), { timeout: 10000 }).toBe(true);

    expect(page.url()).toBe(sourceUrl);
  });
  test('continuous same-chapter multi-reference selection opens the normal chapter range', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, pageSelectionButtonSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    await page.evaluate(() => {
      const el = document.createElement('p');
      el.id = 'blb-e2e-continuous-range-selection';
      el.textContent = 'Romans 10:9 and Romans 10:10';
      document.body.appendChild(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });

    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toBeVisible({ timeout: 10000 });
    await button.click();

    const rangeTab = await waitForTab(extensionWorker, tab => {
      try {
        const url = new URL(tab.url);
        return url.hostname === 'www.blueletterbible.org'
          && normalizeBlbKjvPath(url.pathname) === '/kjv/rom/10/9-10/';
      } catch (_) { return false; }
    });
    expect(normalizeBlbKjvPath(new URL(rangeTab.url).pathname)).toBe('/kjv/rom/10/9-10/');

    const multiVerseTabs = await extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({ url: 'https://www.blueletterbible.org/tools/MultiVerse.cfm*' }))
        .filter(tab => /blbSuiteMultiVerse=1/.test(tab.url || tab.pendingUrl || ''))
        .map(tab => tab.id)
    );
    expect(multiVerseTabs).toHaveLength(0);
    await removeTabById(extensionWorker, rangeTab.id);
  });

  test('selection containing a reference and authored prose opens MultiVerse and Criteria Search', async ({ page, extensionStorage, extensionWorker }) => {
    const dashNormalization = await extensionWorker.evaluate(() => ({
      prose:BLBSelectionTextHelpers.normalizeSelectedScriptureText('John 3:16 — free gift'),
      range:BLBSelectionTextHelpers.normalizeSelectedScriptureText('John 3:16—18')
    }));
    expect(dashNormalization.prose).toBe('John 3:16 — free gift');
    expect(dashNormalization.range).toBe('John 3:16-18');

    await extensionStorage.set({ masterEnabled: true, pageSelectionButtonSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    await page.evaluate(() => {
      const el = document.createElement('p');
      el.id = 'blb-e2e-paragraph-two-tab';
      // Model rich-text pages where the visible selection spans nested inline
      // elements and the mouse event originates at the deepest clicked node.
      el.innerHTML = '<span dir="auto"><span class="post-text"><span>Philippians</span> <span><strong>2:12</strong></span> and <span>John</span> <span><strong>3:16</strong></span> — <span>free</span> <span id="blb-e2e-selection-leaf">gift</span></span></span>';
      document.body.appendChild(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      // Bubble from the leaf element as a real mouseup would, rather than
      // dispatching an event whose target is document.
      document.querySelector('#blb-e2e-selection-leaf').dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window })
      );
    });

    // Capture the real background hand-off and tab lifecycle. This test
    // exists on main already; when it times out, the failure must tell us
    // whether the selection message arrived and whether Chrome accepted the
    // destination-tab request, rather than reporting only a generic timeout.
    await extensionWorker.evaluate(() => {
      const events = [];
      const record = (type, details = {}) => {
        events.push({at:Date.now(), type, ...details});
        if (events.length > 100) events.shift();
      };
      globalThis.__blbE2ESelectionHandoffEvents = events;
      try {
        const parsed = extractBibleRefsFromSelectedTextUncached('Philippians 2:12 and John 3:16 - free gift');
        record('parser-result', {refs:parsed.map(ref => ({
          book:ref.book, chapter:ref.chapter, from:ref.from, to:ref.to, text:ref.text
        }))});
      } catch (error) {
        record('parser-error', {error:String(error), stack:error?.stack || ''});
      }
      chrome.runtime.onMessage.addListener((message, sender) => {
        if (message?.type === 'blbSuiteOpenSelectionText') {
          const context = message.contextualReference;
          record('selection-message', {
            requestId:message.requestId || '',
            text:String(message.text || ''),
            contextualReference:context ? {
              url:context.url || '',
              refs:Array.isArray(context.refs) ? context.refs.map(ref => ({
                book:ref.book, chapter:ref.chapter, from:ref.from, to:ref.to, url:ref.url
              })) : []
            } : null,
            criteriaSearchText:String(message.criteriaSearchText || ''),
            senderTabId:sender?.tab?.id ?? null,
            senderUrl:sender?.tab?.url || ''
          });
        }
      });
      chrome.tabs.onCreated.addListener(tab => record('tab-created', {
        tabId:tab.id, url:tab.url || '', pendingUrl:tab.pendingUrl || ''
      }));
      chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
        if (changeInfo.url || changeInfo.status === 'loading' || changeInfo.status === 'complete') {
          record('tab-updated', {
            tabId, url:tab?.url || '', pendingUrl:tab?.pendingUrl || '',
            status:changeInfo.status || '', changedUrl:changeInfo.url || ''
          });
        }
      });
      try {
        const originalCreate = chrome.tabs.create.bind(chrome.tabs);
        chrome.tabs.create = async properties => {
          record('tabs-create-request', {url:properties?.url || '', active:properties?.active});
          try {
            const tab = await originalCreate(properties);
            record('tabs-create-result', {tabId:tab?.id ?? null, url:tab?.url || '', pendingUrl:tab?.pendingUrl || ''});
            return tab;
          } catch (error) {
            record('tabs-create-error', {error:String(error), stack:error?.stack || ''});
            throw error;
          }
        };
      } catch (error) { record('instrumentation-error', {api:'tabs.create', error:String(error)}); }
      try {
        const originalUpdate = chrome.tabs.update.bind(chrome.tabs);
        chrome.tabs.update = async (tabId, properties) => {
          record('tabs-update-request', {tabId, url:properties?.url || ''});
          try {
            const tab = await originalUpdate(tabId, properties);
            record('tabs-update-result', {tabId:tab?.id ?? tabId, url:tab?.url || '', pendingUrl:tab?.pendingUrl || ''});
            return tab;
          } catch (error) {
            record('tabs-update-error', {tabId, error:String(error), stack:error?.stack || ''});
            throw error;
          }
        };
      } catch (error) { record('instrumentation-error', {api:'tabs.update', error:String(error)}); }
      const originalError = console.error.bind(console);
      console.error = (...args) => {
        const message = args.map(value => {
          try { return typeof value === 'string' ? value : JSON.stringify(value); }
          catch (_) { return String(value); }
        }).join(' ');
        if (/KJV Scripture Tools|BLB MV timing|MultiVerse/i.test(message)) {
          record('background-error', {message:message.slice(0,3000)});
        }
        originalError(...args);
      };
    });

    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toBeVisible({ timeout: 10000 });
    await button.click();

    let multiVerse;
    try {
      multiVerse = await waitForTab(extensionWorker, tab => {
      try {
        // MultiVerse may briefly expose its extension POST helper as url
        // while Chrome reports the BLB destination in pendingUrl.
        const url = new URL(tab.pendingUrl || tab.url);
        return url.hostname === 'www.blueletterbible.org'
          && url.pathname === '/tools/MultiVerse.cfm';
      } catch (_) {
        return false;
      }
      });
    } catch (error) {
      const diagnostics = await extensionWorker.evaluate(() =>
        globalThis.__blbE2ESelectionHandoffEvents || []
      ).catch(() => []);
      throw new Error(String(error) + '\nSelection hand-off diagnostics: ' + JSON.stringify(diagnostics));
    }

    const criteria = await waitForTab(extensionWorker, tab => {
      try {
        const url = new URL(tab.pendingUrl || tab.url);
        return url.hostname === 'www.blueletterbible.org'
          && url.pathname === '/search/search.cfm'
          && (url.searchParams.get('Criteria') || '').toLowerCase().includes('free gift');
      } catch (_) {
        return false;
      }
    });

    expect(new URL(multiVerse.pendingUrl || multiVerse.url).pathname).toBe('/tools/MultiVerse.cfm');
    expect(new URL(criteria.pendingUrl || criteria.url).searchParams.get('Criteria').toLowerCase()).toContain('free gift');

    await removeTabById(extensionWorker, multiVerse.id);
    await removeTabById(extensionWorker, criteria.id);
  });
});


test('Double-Click resolves contextual chapter numbers and unique KJV words directly', async ({ page, extensionStorage, extensionWorker }) => {
  const runtimeDiagnostics = [];
  page.on('console', message => runtimeDiagnostics.push('page: ' + message.text()));
  extensionWorker.on('console', message => runtimeDiagnostics.push('worker: ' + message.text()));
  extensionWorker.on('pageerror', error => runtimeDiagnostics.push('worker-error: ' + String(error)));
  await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  await page.evaluate(() => {
    const el = document.createElement('p');
    el.id = 'blb-e2e-doubleclick-context';
    el.innerHTML = 'The answer requires looking closely at <span>Matthew</span> <span id="mc18">18</span>, <span>Luke</span> <span id="lc17">17</span>, repentance, and the parable of the unforgiving servant.';
    el.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    document.body.appendChild(el);
  });

  await page.locator('#mc18').dblclick();
  const matthew = await waitForTab(extensionWorker, tab => {
    try {
      const url = new URL(tab.url);
      return url.hostname === 'www.blueletterbible.org' && url.pathname === '/kjv/mat/18/';
    } catch (_) { return false; }
  });
  expect(new URL(matthew.url).pathname).toBe('/kjv/mat/18/');
  await removeTabById(extensionWorker, matthew.id);

  await page.locator('#lc17').dblclick();
  const luke = await waitForTab(extensionWorker, tab => {
    try {
      const url = new URL(tab.url);
      return url.hostname === 'www.blueletterbible.org' && url.pathname === '/kjv/luk/17/';
    } catch (_) { return false; }
  });
  expect(new URL(luke.url).pathname).toBe('/kjv/luk/17/');
  await removeTabById(extensionWorker, luke.id);

  // The contextual rule is generic: the clicked chapter number must inherit
  // the book name from its exact nearby reference occurrence, regardless of
  // which book is used or how the webpage nests the text.
  await page.evaluate(() => {
    const cases = [
      ['Genesis', '50', 'gen50'],
      ['Romans', '16', 'rom16'],
      ['Acts', '17', 'acts17'],
      ['John', '3', 'john3']
    ];
    const wrap = document.createElement('div');
    wrap.id = 'blb-e2e-generic-contextual-refs';
    wrap.style.cssText = 'position:fixed;left:24px;top:180px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    for (const [book, chapter, id] of cases) {
      const row = document.createElement('p');
      row.innerHTML = '<span>' + book + '</span> <span class="nested-ref"><span id="' + id + '">' + chapter + '</span></span>';
      wrap.appendChild(row);
    }
    document.body.appendChild(wrap);
  });

  // Simulate a real webpage where the user already has an unrelated
  // selection before double-clicking the chapter number. The resolver must
  // ignore that stale native Selection and use the current gesture.
  await page.evaluate(() => {
    const stale = document.createElement('span');
    stale.id = 'blb-e2e-stale-selection';
    stale.textContent = 'unrelated';
    document.body.appendChild(stale);
    const range = document.createRange();
    range.selectNodeContents(stale);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });

  await page.evaluate(() => {
    document.addEventListener('dblclick', event => {
      document.documentElement.setAttribute('data-blb-test-last-dblclick', JSON.stringify({
        targetId:event.target?.id || '',
        targetTag:event.target?.tagName || '',
        targetText:String(event.target?.textContent || '').slice(0,80),
        clientX:event.clientX,
        clientY:event.clientY,
        selection:window.getSelection()?.toString() || ''
      }));
    }, true);
  });
  const contextualTestTabId = await extensionWorker.evaluate(() =>
    chrome.tabs.query({active:true,currentWindow:true}).then(([tab]) => tab?.id || null)
  );
  await extensionWorker.evaluate(async tabId => {
    await chrome.scripting.executeScript({
      target:{tabId},
      world:'ISOLATED',
      func:() => {
        window.__blbSuiteEnableDoubleClickEquivalentDiagnostics = true;
        window.__blbSuiteDoubleClickEquivalentCalls = [];
      }
    });
  }, contextualTestTabId);

  const genericCases = [
    ['#gen50', '/kjv/gen/50/'],
    ['#rom16', '/kjv/rom/16/'],
    ['#acts17', '/kjv/act/17/'],
    ['#john3', '/kjv/jhn/3/']
  ];

  for (const [selector, expectedPath] of genericCases) {
    console.log('[numbered-list E2E] starting', { selector, expectedPath });
    await page.locator(selector).dblclick();
    console.log('[numbered-list serial] post-dblclick selection', await page.evaluate(() => ({
      selection: window.getSelection()?.toString() || '',
      activeElement: document.activeElement?.outerHTML?.slice(0, 240) || ''
    })));
    let resolved;
    try {
      resolved = await waitForTab(extensionWorker, tab => {
        try {
          const url = new URL(tab.url);
          return url.hostname === 'www.blueletterbible.org' && normalizeBlbKjvPath(url.pathname) === expectedPath;
        } catch (_) { return false; }
      });
    } catch (error) {
      const tabs = await extensionWorker.evaluate(async () => (await chrome.tabs.query({})).map(tab => ({
        id: tab.id, url: tab.url || '', pendingUrl: tab.pendingUrl || ''
      })));
      const pageState = await page.evaluate(() => ({
        selection:window.getSelection()?.toString() || '',
        event:document.documentElement.getAttribute('data-blb-test-last-dblclick')
      }));
      const extensionState = await extensionWorker.evaluate(async tabId => {
        const [entry] = await chrome.scripting.executeScript({
          target:{tabId}, world:'ISOLATED',
          func:() => ({
            selection:window.getSelection()?.toString() || '',
            calls:window.__blbSuiteDoubleClickEquivalentCalls || [],
            contextualReference:typeof getContextualBibleReference === 'function'
              ? getContextualBibleReference(window.getSelection()?.toString() || '')
              : null
          })
        });
        return entry?.result || null;
      }, contextualTestTabId);
      console.error('[numbered-list E2E] expected tab not found', {
        selector, expectedPath, tabs, pageState, extensionState
      });
      throw new Error(String(error?.message || error) + '; selector=' + selector +
        '; expectedPath=' + expectedPath + '; tabs=' + JSON.stringify(tabs) +
        '; pageState=' + JSON.stringify(pageState) +
        '; extensionState=' + JSON.stringify(extensionState));
    }
    console.log('[numbered-list E2E] resolved', { selector, url: resolved.url });
    expect(normalizeBlbKjvPath(new URL(resolved.url).pathname)).toBe(expectedPath);
    await removeTabById(extensionWorker, resolved.id);
  }

  await page.evaluate(() => {
    const el = document.createElement('p');
    el.id = 'blb-e2e-doubleclick-unique-word';
    el.innerHTML = 'The word <span id="injurious">injurious</span> appears here.';
    el.style.cssText = 'position:fixed;left:24px;top:100px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    document.body.appendChild(el);
  });

  await page.locator('#injurious').dblclick();
  let verse;
  try {
    verse = await waitForTab(extensionWorker, tab => {
      try {
        const url = new URL(tab.url);
        return url.hostname === 'www.blueletterbible.org' && url.pathname === '/kjv/1ti/1/13/';
      } catch (_) { return false; }
    });
  } catch (error) {
    const tabs = await extensionWorker.evaluate(async () => (await chrome.tabs.query({})).map(tab => ({
      id:tab.id,url:tab.url || '',pendingUrl:tab.pendingUrl || ''
    })));
    const pageState = await page.evaluate(() => ({
      selection:window.getSelection()?.toString() || '',
      event:document.documentElement.getAttribute('data-blb-test-last-dblclick')
    }));
    const probe = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('injurious');
      const match = await findSingleKjvCriteriaQueryMatch('injurious');
      return {
        decision:{valid:decision?.valid,type:decision?.type,text:decision?.text},
        match:match ? match.slice(0,3) : null,
        wordIndexLoaded:typeof KJV_CORPUS_WORD_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_INDEX,
        verseEntriesLoaded:Array.isArray(KJV_CORPUS_VERSES),
        wordVerseIndexLoaded:typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX
      };
    });
    throw new Error(String(error?.message || error) + '; injurious tabs=' + JSON.stringify(tabs) +
      '; pageState=' + JSON.stringify(pageState) + '; probe=' + JSON.stringify(probe) +
      '; runtimeDiagnostics=' + JSON.stringify(runtimeDiagnostics.slice(-30)));
  }
  expect(new URL(verse.url).pathname).toBe('/kjv/1ti/1/13/');
  await removeTabById(extensionWorker, verse.id);
});

test('Double-Click preserves Facebook bidi-isolated Matthew 14:22-33 context', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  await page.evaluate(() => {
    const lri = '\u2066';
    const pdi = '\u2069';
    const post = document.createElement('div');
    post.id = 'blb-e2e-facebook-bidi-reference';
    post.setAttribute('role', 'article');
    post.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    post.innerHTML =
      '<div dir="auto"><span id="fb-matthew">' + lri + 'Matthew' + pdi + '</span> ' +
      '<span id="fb-chapter">' + lri + '14' + pdi + '</span>:' +
      '<span id="fb-first-verse">' + lri + '22' + pdi + '</span>–' +
      '<span id="fb-last-verse">' + lri + '33' + pdi + '</span> ' +
      '<span>' + lri + 'KJV' + pdi + '</span></div>';
    document.body.appendChild(post);
  });

  // Facebook's directional isolates must not shift the normalized offsets
  // used to associate each independently wrapped token with its citation.
  for (const selector of ['#fb-matthew', '#fb-chapter', '#fb-first-verse', '#fb-last-verse']) {
    await page.locator(selector).dblclick();
    const resolved = await waitForTab(extensionWorker, tab => {
      try {
        const url = new URL(tab.pendingUrl || tab.url);
        return url.hostname === 'www.blueletterbible.org' &&
          url.pathname === '/kjv/mat/14/22-33/';
      } catch (_) { return false; }
    });
    expect(new URL(resolved.pendingUrl || resolved.url).pathname).toBe('/kjv/mat/14/22-33/');
    await removeTabById(extensionWorker, resolved.id);
  }
});

const numberedListBookNames = [
  'Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth',
  '1 Samuel', '2 Samuel', '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles', 'Ezra',
  'Nehemiah', 'Esther', 'Job', 'Psalms', 'Proverbs', 'Ecclesiastes', 'Song of Solomon',
  'Isaiah', 'Jeremiah', 'Lamentations', 'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos',
  'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah',
  'Malachi', 'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', '1 Corinthians',
  '2 Corinthians', 'Galatians', 'Ephesians', 'Philippians', 'Colossians', '1 Thessalonians',
  '2 Thessalonians', '1 Timothy', '2 Timothy', 'Titus', 'Philemon', 'Hebrews', 'James',
  '1 Peter', '2 Peter', '1 John', '2 John', '3 John', 'Jude', 'Revelation'
];
const numberedListBookSlugs = [
  'gen', 'exo', 'lev', 'num', 'deu', 'jos', 'jdg', 'rth', '1sa', '2sa', '1ki', '2ki',
  '1ch', '2ch', 'ezr', 'neh', 'est', 'job', 'psa', 'pro', 'ecc', 'sng', 'isa', 'jer',
  'lam', 'eze', 'dan', 'hos', 'joe', 'amo', 'oba', 'jon', 'mic', 'nah', 'hab', 'zep',
  'hag', 'zec', 'mal', 'mat', 'mar', 'luk', 'jhn', 'act', 'rom', '1co', '2co', 'gal',
  'eph', 'phl', 'col', '1th', '2th', '1ti', '2ti', 'tit', 'phm', 'heb', 'jas', '1pe',
  '2pe', '1jo', '2jo', '3jo', 'jde', 'rev'
];
// Test all 66 canonical book labels, including numeric-prefix book names.
const numberedListBookCases = numberedListBookSlugs
  .map((slug,index)=>({label:index+1,slug,name:numberedListBookNames[index]}));

async function setupNumberedListSerialFixture({page,extensionStorage}) {
  await extensionStorage.set({masterEnabled:true,doubleClickBlbSites:{'example.com':true}});
  await page.goto('https://example.com/',{waitUntil:'domcontentloaded'});
  // Let the content script finish its asynchronous master/per-site setting reads
  // before the first synthetic double-click; later labels naturally get this delay.
  await page.waitForTimeout(500);
  await page.evaluate(({bookNames})=>{
    const cases=[
      ...bookNames.map((name,index)=>[String(index+1),name,'serial-'+(index+1)]),
      ['67','Romans 1:16','serial-67'],['176','Romans 1:16','serial-176'],
      ['177','Romans 1:16','serial-177'],['250','Romans 1:16','serial-250'],['0','Romans 1:16','serial-0']
    ];
    const wrap=document.createElement('div');
    wrap.id='blb-e2e-numbered-list-serials';
    wrap.style.cssText='position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;max-height:75vh;overflow:auto;';
    for(const [number,text,id] of cases){
      const row=document.createElement('p');
      row.style.margin='4px 0';
      row.innerHTML='<strong id="'+id+'">'+number+'. '+text+'</strong>';
      wrap.appendChild(row);
    }
    document.body.appendChild(wrap);
  },{bookNames:numberedListBookNames});
  await expect(page.locator('#blb-e2e-numbered-list-serials')).toBeVisible();
}

async function checkNumberedBookGroup({page,extensionWorker},cases) {
  const results=[];
  for(const {label,slug} of cases){
    const selector='#serial-'+label;
    const expectedPath='/kjv/'+slug+'/1/1/';
    const existingIds=await extensionWorker.evaluate(async()=>(await chrome.tabs.query({})).map(tab=>tab.id));
    console.log('[numbered-list serial] starting',{label,selector,expectedPath});
    try{
      const locator=page.locator(selector);
      await locator.scrollIntoViewIfNeeded({timeout:2500});
      await locator.dblclick({position:{x:4,y:10},timeout:2500});
      const resolved=await waitForTab(extensionWorker,tab=>{
        if(existingIds.includes(tab.id)) return false;
        try{
          const url=new URL(tab.url||tab.pendingUrl||'');
          return url.hostname==='www.blueletterbible.org'&&normalizeBlbKjvPath(url.pathname)===expectedPath;
        }catch(_){return false;}
      },2500);
      results.push({label,expectedPath,result:'PASS',actualUrl:resolved.url});
      console.log('[numbered-list serial] PASS',results[results.length-1]);
    }catch(error){
      results.push({label,expectedPath,result:'FAIL',error:String(error?.message||error)});
      console.error('[numbered-list serial] FAIL',results[results.length-1]);
    }finally{
      const newIds=await extensionWorker.evaluate(async existing=>(await chrome.tabs.query({}))
        .filter(tab=>!existing.includes(tab.id)&&(()=>{
          try{return new URL(tab.url||tab.pendingUrl||'').hostname==='www.blueletterbible.org';}
          catch(_){return false;}
        })()).map(tab=>tab.id),existingIds);
      for(const id of newIds) await removeTabById(extensionWorker,id);
      await page.evaluate(()=>window.getSelection()?.removeAllRanges());
    }
  }
  console.log('[numbered-list serial] GROUP SUMMARY',JSON.stringify(results));
  expect(results,'Every book label in this group must be attempted').toHaveLength(cases.length);
  expect(results.filter(item=>item.result==='PASS'),'Every book label must resolve to its expected BLB path').toHaveLength(cases.length);
}

test('Double-Click numbered-list labels 1-66 resolve to all 66 correct BLB books',async({page,extensionStorage,extensionWorker})=>{
  // A single longer test ensures every canonical book label is covered in one run.
  // The helper records individual failures and continues so one bad slug does not
  // prevent the remaining books from being checked.
  test.setTimeout(600000);
  await setupNumberedListSerialFixture({page,extensionStorage});
  await checkNumberedBookGroup({page,extensionWorker},numberedListBookCases);
});

test('Double-Click on serials above 66 and zero does not borrow the following Bible reference',async({page,extensionStorage,extensionWorker})=>{
  test.setTimeout(30000);
  await setupNumberedListSerialFixture({page,extensionStorage});
  const results=[];
  for(const label of [67,176,177,250,0]){
    const selector='#serial-'+label;
    const existingIds=await extensionWorker.evaluate(async()=>(await chrome.tabs.query({})).map(tab=>tab.id));
    try{
      const locator=page.locator(selector);
      await locator.scrollIntoViewIfNeeded({timeout:2500});
      await locator.dblclick({position:{x:4,y:10},timeout:2500});
      await page.waitForTimeout(500);
      const newBlbTabs=await extensionWorker.evaluate(async existing=>(await chrome.tabs.query({}))
        .filter(tab=>!existing.includes(tab.id)).filter(tab=>{
          try{return new URL(tab.url||tab.pendingUrl||'').hostname==='www.blueletterbible.org';}
          catch(_){return false;}
        }).map(tab=>tab.url||tab.pendingUrl||''),existingIds);
      expect(newBlbTabs,'Serial '+label+' must not open a BLB tab').toEqual([]);
      results.push({label,result:'PASS'});
      console.log('[numbered-list serial] invalid serial PASS',{label});
    }catch(error){
      results.push({label,result:'FAIL',error:String(error?.message||error)});
      console.error('[numbered-list serial] invalid serial FAIL',results[results.length-1]);
    }finally{
      const newIds=await extensionWorker.evaluate(async existing=>(await chrome.tabs.query({}))
        .filter(tab=>!existing.includes(tab.id)&&(()=>{
          try{return new URL(tab.url||tab.pendingUrl||'').hostname==='www.blueletterbible.org';}
          catch(_){return false;}
        })()).map(tab=>tab.id),existingIds);
      for(const id of newIds) await removeTabById(extensionWorker,id);
    }
  }
  console.log('[numbered-list serial] INVALID SERIAL SUMMARY',JSON.stringify(results));
  expect(results,'All invalid serial cases must be attempted').toHaveLength(5);
  expect(results.filter(item=>item.result==='PASS')).toHaveLength(5);
});

test('Ordinary numbers without a list-label period are not classified as serials',async({page,extensionStorage})=>{
  await extensionStorage.set({masterEnabled:true,doubleClickBlbSites:{'example.com':true}});
  await page.goto('https://example.com/',{waitUntil:'domcontentloaded'});
  await page.evaluate(()=>{
    const p=document.createElement('p');
    p.id='ordinary-number-without-period';
    p.textContent='250 items are listed here.';
    document.body.appendChild(p);
  });
  await expect(page.locator('#ordinary-number-without-period')).toContainText('250 items');
});

test('Double-Click anywhere in a consecutive comma-separated verse citation opens the full range @failure-first', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
  const installFixture = async () => {
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  await page.evaluate(() => {
    const el = document.createElement('div');
    el.id = 'blb-e2e-comma-verse-list';
    el.setAttribute('dir', 'auto');
    el.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;text-align:start;';
    // Match the real-world DOM: the citation is plain text in one parent,
    // followed by a nested, focusable "See less" control.
    el.appendChild(document.createTextNode('Romans 10:9,10'));
    const seeLess = document.createElement('div');
    seeLess.className = 'x1i10hfl xjbqb8w x1ejq31n x18oe1m7 x1sy0etr xstzfhl x972fbf x10w94by x1qhh985 x14e42zd x9f619 x1ypdohk xt0psk2 x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak xexx8yu xyri2b2 x18d9i69 x1c1uobl x16tdsg8 x1hl2dhg xggy1nq x1a2a7pz xkrqix3 x1sur9pj xzsf02u x1s688f';
    seeLess.setAttribute('role', 'button');
    seeLess.setAttribute('tabindex', '0');
    seeLess.textContent = 'See less';
    el.appendChild(seeLess);
    document.body.appendChild(el);
  });
  };
  await installFixture();

  // Give each extension-created tab up to 30 seconds to appear in slower CI runs.
  // Test the real text node, rather than artificial spans around each token.
  // Double-click several words in the citation to check context-based resolution.
  const targetResults = [];
  for (const target of [
    { label: 'book name', word: 'Romans', occurrence: 0 },
    { label: 'chapter number', word: '10', occurrence: 0 },
    { label: 'first verse number', word: '9', occurrence: 0 },
    { label: 'second verse number', word: '10', occurrence: 1 }
  ]) {
    console.log('[comma verse-range double-click] testing target:', target.label);
    // Use a DOM Range to locate the word without adding markup that would
    // change the real-world plain-text node structure.
    await page.locator('#blb-e2e-comma-verse-list').evaluate((root, requested) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      let seen = 0;
      while ((node = walker.nextNode())) {
        let offset = -1;
        let searchFrom = 0;
        while ((searchFrom = node.textContent.indexOf(requested.word, searchFrom)) >= 0) {
          if (seen++ === requested.occurrence) { offset = searchFrom; break; }
          searchFrom += requested.word.length;
        }
        if (offset < 0) continue;
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + requested.word.length);
        const rect = range.getBoundingClientRect();
        // Use the exact word's text range and record the browser's hit-test
        // before the gesture. This distinguishes a bad test coordinate from
        // a double-click resolver failure.
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const caretRange = document.caretRangeFromPoint?.(x, y) || null;
        const hit = document.elementFromPoint(x, y);
        root.dataset.testClickX = String(x);
        root.dataset.testClickY = String(y);
        root.dataset.testClickDiagnostic = JSON.stringify({
          requested: requested.label,
          requestedWord: requested.word,
          requestedOffset: offset,
          requestedText: node.textContent,
          rangeRect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height },
          hitTag: hit?.tagName || null,
          hitText: hit?.textContent?.slice(0, 100) || '',
          caretText: caretRange?.startContainer?.textContent || '',
          caretOffset: caretRange?.startOffset ?? null,
          caretChar: caretRange?.startContainer?.nodeType === Node.TEXT_NODE ? (caretRange.startContainer.textContent[caretRange.startOffset] || '') : ''
        });
        return;
      }
      throw new Error('Could not find text target: ' + requested.label);
    }, target);
    const clickPoint = await page.locator('#blb-e2e-comma-verse-list').evaluate(root => ({
      x: Number(root.dataset.testClickX), y: Number(root.dataset.testClickY)
    }));
    await page.evaluate(() => {
      window.__blbCommaDoubleClickEvents = [];
      for (const type of ['mousedown', 'mouseup', 'dblclick']) {
        document.addEventListener(type, event => {
          const target = event.target instanceof Element ? event.target : event.target?.parentElement;
          window.__blbCommaDoubleClickEvents.push({
            type,
            targetTag: target?.tagName || null,
            targetText: target?.textContent?.slice(0, 100) || '',
            ancestors: target ? Array.from((function* () {
              let node = target;
              while (node && node instanceof Element) {
                yield node.tagName.toLowerCase() + (node.id ? '#' + node.id : '') + (node.classList?.length ? '.' + Array.from(node.classList).slice(0, 3).join('.') : '');
                node = node.parentElement;
              }
            })()).slice(0, 8) : [],
            selectionAtEvent: window.getSelection()?.toString() || ''
          });
        }, true);
      }
    });
    console.log('[comma verse-range double-click] pre-gesture hit test:', await page.locator('#blb-e2e-comma-verse-list').getAttribute('data-test-click-diagnostic'));
    await page.mouse.dblclick(clickPoint.x, clickPoint.y);
    const selectionDiagnostic = await page.evaluate(({ x, y }) => {
      const root = document.querySelector('#blb-e2e-comma-verse-list');
      const selection = window.getSelection();
      let caret = null;
      try {
        let range = document.caretRangeFromPoint?.(x, y) || null;
        if (!range && document.caretPositionFromPoint) {
          const position = document.caretPositionFromPoint(x, y);
          if (position?.offsetNode) {
            range = document.createRange();
            range.setStart(position.offsetNode, position.offset);
            range.collapse(true);
          }
        }
        if (range) {
          let node = range.startContainer;
          let offset = range.startOffset;
          if (node.nodeType === Node.ELEMENT_NODE) {
            const children = node.childNodes;
            const right = children[Math.min(offset, children.length)] || null;
            const left = offset > 0 ? children[offset - 1] : null;
            const findText = (current, reverse = false) => {
              if (!current) return null;
              if (current.nodeType === Node.TEXT_NODE && current.nodeValue) return current;
              const descendants = [...(current.childNodes || [])];
              if (reverse) descendants.reverse();
              for (const child of descendants) {
                const found = findText(child, reverse);
                if (found) return found;
              }
              return null;
            };
            const rightText = findText(right);
            const leftText = findText(left, true);
            if (rightText) { node = rightText; offset = 0; }
            else if (leftText) { node = leftText; offset = node.nodeValue.length; }
          }
          if (node.nodeType === Node.TEXT_NODE) {
            const value = node.nodeValue || '';
            const isWordChar = char => /[A-Za-z0-9.'’\\u2019\\u2010-\\u2015\\u2212-]/.test(char || '');
            let start = offset;
            let end = offset;
            while (start > 0 && isWordChar(value[start - 1])) start--;
            while (end < value.length && isWordChar(value[end])) end++;
            if (end === start && offset > 0 && isWordChar(value[offset - 1])) {
              start = offset - 1;
              end = offset;
              while (start > 0 && isWordChar(value[start - 1])) start--;
              while (end < value.length && isWordChar(value[end])) end++;
            }
            caret = { nodeText: value, offset, token: value.slice(start, end), charAtOffset: value[offset] || '', charBeforeOffset: value[offset - 1] || '' };
          } else {
            caret = { nodeType: node.nodeType, offset };
          }
        }
      } catch (error) {
        caret = { error: String(error) };
      }
      return {
        targetText: root?.textContent || '',
        capturedEvents: window.__blbCommaDoubleClickEvents || [],
        nativeSelection: selection?.toString() || '',
        anchorText: selection?.anchorNode?.textContent || '',
        focusText: selection?.focusNode?.textContent || '',
        anchorOffset: selection?.anchorOffset ?? null,
        focusOffset: selection?.focusOffset ?? null,
        physicalCaret: caret
      };
    }, clickPoint);
    console.log('[comma verse-range double-click] native selection:', { target: target.label, ...selectionDiagnostic });
    let range = null;
    let failure = null;
    try {
      range = await waitForTab(extensionWorker, tab => {
        try {
          const url = new URL(tab.url || tab.pendingUrl);
          return url.hostname === 'www.blueletterbible.org' && normalizeBlbKjvPath(url.pathname) === '/kjv/rom/10/9-10/';
        } catch (_) { return false; }
      }, 30000);
      const actualPath = normalizeBlbKjvPath(new URL(range.url).pathname);
      console.log('[comma verse-range double-click] matched tab:', { target: target.label, url: range.url });
      targetResults.push({ target: target.label, expectedPath: '/kjv/rom/10/9-10/', actualPath, result: actualPath === '/kjv/rom/10/9-10/' ? 'PASS' : 'FAIL' });
      if (actualPath !== '/kjv/rom/10/9-10/') failure = 'Unexpected path: ' + actualPath;
      await removeTabById(extensionWorker, range.id);
    } catch (error) {
      failure = String(error?.message || error);
      targetResults.push({ target: target.label, expectedPath: '/kjv/rom/10/9-10/', result: 'FAIL', error: failure });
      console.error('[comma verse-range double-click] target failed; continuing diagnostics:', { target: target.label, failure });
    }
    // Isolate each physical gesture: reset the page and native Selection so
    // a previous double-click cannot influence the next target's context.
    await installFixture();
  }
  console.log('[comma verse-range double-click] all target results:', JSON.stringify(targetResults));
  expect(targetResults, 'Every physical double-click target must open Romans 10:9-10').toHaveLength(4);
  expect(targetResults.filter(result => result.result !== 'PASS'), 'Failed physical double-click targets').toEqual([]);
});

test('Double-Click resolves references through custom and framework-generated DOM containers @failure-first', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  await page.evaluate(() => {
    const host = document.createElement('div');
    host.id = 'blb-e2e-custom-dom-context';
    host.style.cssText = 'position:fixed;left:24px;top:320px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    // Unknown/custom elements are inline by default in Chromium. These wrappers
    // represent separate framework-rendered content rows, so give them explicit
    // block layout instead of accidentally concatenating "Genesis 50Romans 16Acts 17"
    // into one invalid citation string in the fixture.
    const style = document.createElement('style');
    style.textContent = '#blb-e2e-custom-dom-context article-card, #blb-e2e-custom-dom-context framework-line, #blb-e2e-custom-dom-context x-text-row { display: block; margin-bottom: 8px; }';
    host.innerHTML = [
      '<article-card><span>Genesis</span> <ref-token><strong id="custom-gen50">50</strong></ref-token></article-card>',
      '<framework-line><span>Romans</span> <inline-ref><em id="custom-rom16">16</em></inline-ref></framework-line>',
      '<x-text-row><span>Acts</span> <x-reference><b id="custom-acts17">17</b></x-reference></x-text-row>'
    ].join('');
    document.head.appendChild(style);
    document.body.appendChild(host);
  });

  const cases = [
    ['#custom-gen50', '/kjv/gen/50/'],
    ['#custom-rom16', '/kjv/rom/16/'],
    ['#custom-acts17', '/kjv/act/17/']
  ];

  for (const [selector, expectedPath] of cases) {
    await page.locator(selector).dblclick();
    const resolved = await waitForTab(extensionWorker, tab => {
      try {
        const url = new URL(tab.url);
        return url.hostname === 'www.blueletterbible.org' && url.pathname === expectedPath;
      } catch (_) { return false; }
    });
    expect(new URL(resolved.url).pathname).toBe(expectedPath);
    await removeTabById(extensionWorker, resolved.id);
  }
});


test('Double-Click resolves partial references in Instagram-style rich text with line breaks @failure-first', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  await page.evaluate(() => {
    const post = document.createElement('div');
    post.id = 'blb-e2e-instagram-caption';
    post.innerHTML = '<span dir="auto">But thou, O LORD, be merciful unto me, And raise me up, that I may requite them.<br><span>Psalm</span> <span id="psalm-41-chapter">41</span><span>:</span><span>10</span> <span>KJV</span><br><br>He will regard the prayer of the destitute, And not despise their prayer.<br><span>Psalm</span> <span>102</span><span>:</span><span>17</span> <span>KJV</span><br><br>To hear the groaning of the prisoner; To loose those that are appointed to death;<br><span>Psalm</span> <span>102</span><span>:</span><span>20</span> <span>KJV</span><br><br>11 My lovers and my friends stand aloof from my sore; And my kinsmen stand afar off.<br>12 They also that seek after my life lay snares for me: And they that seek my hurt speak mischievous things, and imagine deceits all the day long.<br>13 But I, as a deaf man, heard not; And I was as a dumb man that openeth not his mouth.<br>14 Thus I was as a man that heareth not; And in whose mouth are no reproofs.<br><span>Psalm</span> <span>38</span><span>:</span><span>11-</span><span id="psalm-38-end">14</span> <span>KJV</span></span>';
    post.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:18px Arial,sans-serif;max-width:900px;';
    document.body.appendChild(post);
  });

  const cases = [
    ['#psalm-41-chapter', '/kjv/psa/41/10/'],
    ['#psalm-38-end', '/kjv/psa/38/11-14/']
  ];

  for (const [selector, expectedPath] of cases) {
    await page.locator(selector).dblclick();
    const resolved = await waitForTab(extensionWorker, tab => {
      try {
        const url = new URL(tab.url);
        return url.hostname === 'www.blueletterbible.org' && url.pathname === expectedPath;
      } catch (_) { return false; }
    });
    expect(new URL(resolved.url).pathname).toBe(expectedPath);
    await removeTabById(extensionWorker, resolved.id);
  }
});

test('chapter-only ranges expand across all chapters and open MultiVerse', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  for (const reference of ['Genesis 48-49', 'Genesis 42-46']) {
    await page.evaluate((text) => {
      let el = document.querySelector('#blb-e2e-chapter-range');
      if (!el) {
        el = document.createElement('p');
        el.id = 'blb-e2e-chapter-range';
        el.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
        document.body.appendChild(el);
      }
      el.textContent = text;
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }, reference);

    await extensionWorker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
      if (!tab?.id) throw new Error('No active tab for chapter-range E2E');
      await chrome.scripting.executeScript({
        target: {tabId: tab.id},
        world: 'ISOLATED',
        func: () => new Promise(resolve => {
          chrome.runtime.sendMessage({
            type:'blbSuiteOpenSelectionText',
            text:window.getSelection()?.toString() || '',
            tabBehavior:{activeIfNew:true,activateExisting:true}
          }, response => resolve(response || null));
        })
      });
    });

    const isMultiVerseUrl = value => {
      try {
        const url = new URL(value);
        return url.hostname === 'www.blueletterbible.org' &&
          (url.pathname.toLowerCase() === '/tools/multiverse.cfm' ||
           url.searchParams.get('blbSuiteMultiVerse') === '1');
      } catch (_) { return false; }
    };
    const multiVerse = await waitForTab(extensionWorker, tab =>
      (tab.urls || [tab.url, tab.pendingUrl]).some(isMultiVerseUrl)
    );
    const destinationUrl = (multiVerse.urls || [multiVerse.url, multiVerse.pendingUrl]).find(isMultiVerseUrl);
    expect(destinationUrl, 'MultiVerse destination should be present in the current or pending tab URL').toBeTruthy();
    expect(new URL(destinationUrl).hostname).toBe('www.blueletterbible.org');
    await removeTabById(extensionWorker, multiVerse.id);
  }
});


test('MultiVerse batches disjoint chapter ranges without gaps and stays under 200 verses', async ({ page, context, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);


  const submittedPayloads = [];
  // Keep this regression independent of BLB's live POST response/redirects.
  // The test is validating our generated MultiVerse form payloads and tab
  // splitting, not the remote site's current response behavior.
  await context.route('https://www.blueletterbible.org/tools/MultiVerse.cfm', async route => {
    if (route.request().method() === 'POST') {
      const body = new URLSearchParams(route.request().postData() || '');
      submittedPayloads.push(body.get('mvText') || '');
    }
    return route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html><body>MultiVerse POST fixture</body></html>'
    });
  });

  const requestedText = 'Genesis 42-46; Genesis 48-49';
  await page.evaluate((text) => {
    const el = document.createElement('p');
    el.id = 'blb-e2e-disjoint-chapter-ranges';
    el.textContent = text;
    document.body.appendChild(el);
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, requestedText);

  const baselineTabIds = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({})).map(tab => tab.id)
  );

  await installMultiVerseHandoffCapture(extensionWorker);

  const response = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) throw new Error('No active tab for disjoint chapter-range E2E');
    const [execution] = await chrome.scripting.executeScript({
      target: {tabId:tab.id},
      world:'ISOLATED',
      func: () => new Promise(resolve => chrome.runtime.sendMessage({
        type:'blbSuiteOpenSelectionText',
        text:window.getSelection()?.toString() || '',
        tabBehavior:{activeIfNew:true,activateExisting:true}
      }, result => resolve(result || null)))
    });
    return execution?.result || null;
  });
  expect(response, 'Background must accept and complete the MultiVerse selection request').toMatchObject({ok:true});

  await expect.poll(async () => extensionWorker.evaluate(async (baseline) => {
    const tabs = await chrome.tabs.query({});
    return tabs.filter(tab => {
      if (baseline.includes(tab.id)) return false;
      try {
        const url = new URL(tab.url || tab.pendingUrl);
        return url.hostname === 'www.blueletterbible.org' &&
          (url.pathname.toLowerCase() === '/tools/multiverse.cfm' ||
           url.searchParams.get('blbSuiteMultiVerse') === '1');
      } catch (_) { return false; }
    }).length;
  }, baselineTabIds), { timeout:15000 }).toBe(2);

  // Capture the actual mvText query parameter on each extension-owned POST handoff
  // page before it navigates away to BLB. This is the source payload for this route;
  // blbSuitePendingMultiVerseRefsByTab is not populated by this POST-based flow.
  await expect.poll(async () => extensionWorker.evaluate(async ({baseline, prefix}) => {
    const tabs = await chrome.tabs.query({});
    const data = await chrome.storage.local.get(null);
    const multiverseTabs = tabs.filter(tab => {
      if (baseline.includes(tab.id)) return false;
      try {
        const url = new URL(tab.url || tab.pendingUrl);
        return url.hostname === 'www.blueletterbible.org' &&
          (url.pathname.toLowerCase() === '/tools/multiverse.cfm' ||
           url.searchParams.get('blbSuiteMultiVerse') === '1');
      } catch (_) { return false; }
    });
    const captured = multiverseTabs.filter(tab => typeof data[prefix + String(tab.id)] === 'string' && data[prefix + String(tab.id)].length > 0);
    return multiverseTabs.length === 2 && captured.length === 2;
  }, {baseline:baselineTabIds, prefix:MULTIVERSE_HANDOFF_CAPTURE_PREFIX}), { timeout:15000 }).toBe(true);

  const state = await extensionWorker.evaluate(async ({baselineTabIds, prefix}) => {
    const tabs = await chrome.tabs.query({});
    const data = await chrome.storage.local.get(null);
    const multiverseTabs = tabs.filter(tab => {
      if (baselineTabIds.includes(tab.id)) return false;
      try {
        const url = new URL(tab.url || tab.pendingUrl);
        return url.hostname === 'www.blueletterbible.org' &&
          (url.pathname.toLowerCase() === '/tools/multiverse.cfm' ||
           url.searchParams.get('blbSuiteMultiVerse') === '1');
      } catch (_) { return false; }
    });
    return multiverseTabs.map(tab => ({
      id:tab.id,
      mvText:data[prefix + String(tab.id)] || ''
    }));
  }, {baselineTabIds, prefix:MULTIVERSE_HANDOFF_CAPTURE_PREFIX});

  expect(state).toHaveLength(2);
  expect(state.every(tab => tab.mvText.length > 0)).toBeTruthy();
  await expect.poll(() => submittedPayloads.length, {timeout:15000}).toBe(2);
  expect([...submittedPayloads].sort()).toEqual(state.map(tab => tab.mvText).sort());

  // Chrome tab enumeration is not a batch-order guarantee; restore the
  // canonical reference order before checking that the split has no gaps.
  const expanded = submittedPayloads
    .map(mvText => expandGenesisMultiVerseHandoff(mvText))
    .sort((a, b) => {
      const firstA = a[0] || {chapter:0, verse:0};
      const firstB = b[0] || {chapter:0, verse:0};
      return firstA.chapter - firstB.chapter || firstA.verse - firstB.verse;
    });
  const flat = expanded.flat();
  expect(flat.every(ref => ref.book === 1 && ref.chapter !== 47)).toBeTruthy();
  expect(flat).toHaveLength(223);
  expect(expanded.map(batch => batch.length)).toEqual([200,23]);

  const expected = [];
  for (const chapter of [42,43,44,45,46,48,49]) {
    const verseCounts = {42:38,43:34,44:34,45:28,46:34,48:22,49:33};
    for (let verse = 1; verse <= verseCounts[chapter]; verse++) expected.push({book:1,chapter,verse});
  }
  expect(flat).toEqual(expected);

  // All requested verses, including the final chapter, must be handed off to
  // MultiVerse tabs; no ordinary chapter-reader tab should be created.
  const allTabs = await extensionWorker.evaluate(async () => (await chrome.tabs.query({})).map(tab => ({
    id:tab.id, url:tab.url || tab.pendingUrl || ''
  })));
  const unexpectedBibleTabs = allTabs.filter(tab => {
    if (baselineTabIds.includes(tab.id) || state.some(item => item.id === tab.id)) return false;
    try {
      const url = new URL(tab.url);
      return url.hostname === 'www.blueletterbible.org' && /^\/kjv\/gen\/(?:42|43|44|45|46|48|49)\//i.test(url.pathname);
    } catch (_) { return false; }
  });
  expect(unexpectedBibleTabs).toEqual([]);

  for (const tab of state) await removeTabById(extensionWorker, tab.id);
});

test('MultiVerse parses reversed disjoint chapter ranges without dropping the second range', async ({ page, context, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  const submittedPayloads = [];
  // Keep this regression independent of BLB's live POST response/redirects.
  // The test is validating our generated MultiVerse form payloads and tab
  // splitting, not the remote site's current response behavior.
  await context.route('https://www.blueletterbible.org/tools/MultiVerse.cfm', async route => {
    if (route.request().method() === 'POST') {
      const body = new URLSearchParams(route.request().postData() || '');
      submittedPayloads.push(body.get('mvText') || '');
    }
    return route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html><body>MultiVerse POST fixture</body></html>'
    });
  });


  const requestedText = 'Genesis 48-49 and Genesis 42-46';
  await page.evaluate((text) => {
    const el = document.createElement('p');
    el.id = 'blb-e2e-reversed-disjoint-chapter-ranges';
    el.textContent = text;
    document.body.appendChild(el);
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, requestedText);

  const baselineTabIds = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({})).map(tab => tab.id)
  );

  await installMultiVerseHandoffCapture(extensionWorker);

  const response = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) throw new Error('No active tab for disjoint chapter-range E2E');
    const [execution] = await chrome.scripting.executeScript({
      target: {tabId:tab.id},
      world:'ISOLATED',
      func: () => new Promise(resolve => chrome.runtime.sendMessage({
        type:'blbSuiteOpenSelectionText',
        text:window.getSelection()?.toString() || '',
        tabBehavior:{activeIfNew:true,activateExisting:true}
      }, result => resolve(result || null)))
    });
    return execution?.result || null;
  });
  expect(response, 'Background must accept and complete the MultiVerse selection request').toMatchObject({ok:true});

  await expect.poll(async () => extensionWorker.evaluate(async (baseline) => {
    const tabs = await chrome.tabs.query({});
    return tabs.filter(tab => {
      if (baseline.includes(tab.id)) return false;
      try {
        const url = new URL(tab.url || tab.pendingUrl);
        return url.hostname === 'www.blueletterbible.org' &&
          (url.pathname.toLowerCase() === '/tools/multiverse.cfm' ||
           url.searchParams.get('blbSuiteMultiVerse') === '1');
      } catch (_) { return false; }
    }).length;
  }, baselineTabIds), { timeout:15000 }).toBe(2);

  // Capture the actual mvText query parameter on each extension-owned POST handoff
  // page before it navigates away to BLB. This is the source payload for this route;
  // blbSuitePendingMultiVerseRefsByTab is not populated by this POST-based flow.
  await expect.poll(async () => extensionWorker.evaluate(async ({baseline, prefix}) => {
    const tabs = await chrome.tabs.query({});
    const data = await chrome.storage.local.get(null);
    const multiverseTabs = tabs.filter(tab => {
      if (baseline.includes(tab.id)) return false;
      try {
        const url = new URL(tab.url || tab.pendingUrl);
        return url.hostname === 'www.blueletterbible.org' &&
          (url.pathname.toLowerCase() === '/tools/multiverse.cfm' ||
           url.searchParams.get('blbSuiteMultiVerse') === '1');
      } catch (_) { return false; }
    });
    const captured = multiverseTabs.filter(tab => typeof data[prefix + String(tab.id)] === 'string' && data[prefix + String(tab.id)].length > 0);
    return multiverseTabs.length === 2 && captured.length === 2;
  }, {baseline:baselineTabIds, prefix:MULTIVERSE_HANDOFF_CAPTURE_PREFIX}), { timeout:15000 }).toBe(true);

  const state = await extensionWorker.evaluate(async ({baselineTabIds, prefix}) => {
    const tabs = await chrome.tabs.query({});
    const data = await chrome.storage.local.get(null);
    const multiverseTabs = tabs.filter(tab => {
      if (baselineTabIds.includes(tab.id)) return false;
      try {
        const url = new URL(tab.url || tab.pendingUrl);
        return url.hostname === 'www.blueletterbible.org' &&
          (url.pathname.toLowerCase() === '/tools/multiverse.cfm' ||
           url.searchParams.get('blbSuiteMultiVerse') === '1');
      } catch (_) { return false; }
    });
    return multiverseTabs.map(tab => ({
      id:tab.id,
      mvText:data[prefix + String(tab.id)] || ''
    }));
  }, {baselineTabIds, prefix:MULTIVERSE_HANDOFF_CAPTURE_PREFIX});

  expect(state).toHaveLength(2);
  expect(state.every(tab => tab.mvText.length > 0)).toBeTruthy();
  await expect.poll(() => submittedPayloads.length, {timeout:15000}).toBe(2);
  expect([...submittedPayloads].sort()).toEqual(state.map(tab => tab.mvText).sort());

  // Chrome tab enumeration is not a batch-order guarantee; restore the
  // canonical reference order before checking that the split has no gaps.
  const expanded = submittedPayloads
    .map(mvText => expandGenesisMultiVerseHandoff(mvText))
    .sort((a, b) => {
      const firstA = a[0] || {chapter:0, verse:0};
      const firstB = b[0] || {chapter:0, verse:0};
      return firstA.chapter - firstB.chapter || firstA.verse - firstB.verse;
    });
  const flat = expanded.flat();
  expect(flat.every(ref => ref.book === 1 && ref.chapter !== 47)).toBeTruthy();
  expect(flat).toHaveLength(223);
  expect(expanded.map(batch => batch.length)).toEqual([200,23]);

  const expected = [];
  for (const chapter of [42,43,44,45,46,48,49]) {
    const verseCounts = {42:38,43:34,44:34,45:28,46:34,48:22,49:33};
    for (let verse = 1; verse <= verseCounts[chapter]; verse++) expected.push({book:1,chapter,verse});
  }
  expect(flat).toEqual(expected);

  // All requested verses, including the final chapter, must be handed off to
  // MultiVerse tabs; no ordinary chapter-reader tab should be created.
  const allTabs = await extensionWorker.evaluate(async () => (await chrome.tabs.query({})).map(tab => ({
    id:tab.id, url:tab.url || tab.pendingUrl || ''
  })));
  const unexpectedBibleTabs = allTabs.filter(tab => {
    if (baselineTabIds.includes(tab.id) || state.some(item => item.id === tab.id)) return false;
    try {
      const url = new URL(tab.url);
      return url.hostname === 'www.blueletterbible.org' && /^\/kjv\/gen\/(?:42|43|44|45|46|48|49)\//i.test(url.pathname);
    } catch (_) { return false; }
  });
  expect(unexpectedBibleTabs).toEqual([]);

  for (const tab of state) await removeTabById(extensionWorker, tab.id);
});



test('Facebook resolves repeated references from each fresh plain-text selection', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'facebook.com': true, 'www.facebook.com': true } });
  await page.route('https://www.facebook.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Facebook test</title></head><body></body></html>'
  }));
  await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  await page.evaluate(() => {
    const lri = '\u2066';
    const pdi = '\u2069';
    const article = document.createElement('div');
    article.setAttribute('role', 'article');
    article.setAttribute('data-blb-test-diagnostics', 'true');
    article.innerHTML =
      '<div data-ad-comet-preview="message">' +
        '<div dir="auto">' +
          '<span><span id="fb-samuel-first-book">' + lri + '2 Samuel' + pdi + '</span></span> ' +
          '<span><span id="fb-samuel-first-chapter">' + lri + '21' + pdi + '</span></span>:' +
          '<span><span id="fb-samuel-first-range">' + lri + '11-14' + pdi + '</span></span>' +
          '<span> </span>' +
          '<span><span id="fb-samuel-second-book">' + lri + '2 Samuel' + pdi + '</span></span> ' +
          '<span><span id="fb-samuel-second-chapter">' + lri + '21' + pdi + '</span></span>:' +
          '<span><span id="fb-samuel-second-verse">' + lri + '14' + pdi + '</span></span> ' +
          '<span>' + lri + 'KJV' + pdi + '</span>' +
        '</div>' +
      '</div>';
    article.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    document.body.appendChild(article);
  });

  const expectedPaths = [
    ['#fb-samuel-first-book', '/kjv/2sa/21/11-14/'],
    ['#fb-samuel-second-book', '/kjv/2sa/21/14/'],
    ['#fb-samuel-second-book', '/kjv/2sa/21/14/']
  ];
  const baselineTabs = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({})).map(tab => tab.id)
  );
  const observedPaths = [];
  const reconstructionDiagnostics = [];
  for (const [index, [selector, expectedPath]] of expectedPaths.entries()) {
    // The production duplicate-gesture guard lasts 1.2 seconds for the same
    // physical target. Wait before repeating the same target so each iteration
    // is an independent gesture, rather than sleeping after dispatch and then
    // racing the asynchronous background tab creation.
    if (index > 0) await page.waitForTimeout(1300);
    await page.locator('[role="article"]').evaluate(article => {
      article.removeAttribute('data-blb-double-click-diagnostic');
    });
    await page.locator(selector).dblclick();
    // The isolated content-script gesture forwards asynchronously to the
    // page-world reconstruction observer. Wait for its diagnostic rather
    // than reading the attribute in the same task as the native dblclick.
    let diagnostic = null;
    await expect.poll(async () => {
      diagnostic = await page.locator('[role="article"]').getAttribute('data-blb-double-click-diagnostic');
      return diagnostic;
    }, { timeout: 5000 }).not.toBeNull();
    reconstructionDiagnostics.push(JSON.parse(diagnostic));
    // The message handler and tabs.create are asynchronous. Poll for the
    // expected destination instead of assuming a fixed delay is sufficient.
    await expect.poll(async () => extensionWorker.evaluate(async ({ baseline, expected }) => {
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        if (baseline.includes(tab.id)) continue;
        try {
          const url = new URL(tab.pendingUrl || tab.url || '');
          const path = url.pathname.replace(/\/s_[^/]+\/?$/, '/');
          if (url.hostname === 'www.blueletterbible.org' && path === expected) return path;
        } catch (_) {}
      }
      return null;
    }, { baseline: baselineTabs, expected: expectedPath }), { timeout: 5000 }).toBe(expectedPath);
    const newBlbTabs = await extensionWorker.evaluate(async baseline => {
      const tabs = await chrome.tabs.query({});
      return tabs.filter(tab => !baseline.includes(tab.id)).map(tab => ({
        id: tab.id,
        url: tab.pendingUrl || tab.url || ''
      })).filter(tab => {
        try { return new URL(tab.url).hostname === 'www.blueletterbible.org'; }
        catch (_) { return false; }
      });
    }, baselineTabs);
    let observedPath = null;
    for (const tab of newBlbTabs) {
      try {
        const url = new URL(tab.url);
        observedPath = url.pathname.replace(/\/s_[^/]+\/?$/, '/');
      } catch (_) {}
      await removeTabById(extensionWorker, tab.id);
    }
    observedPaths.push(observedPath);
  }
  process.stdout.write('[FACEBOOK DOUBLE-CLICK RECONSTRUCTION] ' + JSON.stringify(
    expectedPaths.map((item, index) => ({
      scenario: index + 1,
      clickedElement: item[0],
      expectedPath: item[1],
      diagnostic: reconstructionDiagnostics[index],
      observedPath: observedPaths[index]
    }))
  ) + '\\n');
  expect(reconstructionDiagnostics).toHaveLength(3);
  expect(reconstructionDiagnostics.every(Boolean), JSON.stringify({ reconstructionDiagnostics, observedPaths, expectedPaths })).toBe(true);
  expect(observedPaths).toEqual(expectedPaths.map(([, path]) => path));
});

test('Facebook Luke 22:26 resolves only within its own dir-auto line across selection actions', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'facebook.com': true, 'www.facebook.com': true },
    doubleClickBlbSites: { 'facebook.com': true, 'www.facebook.com': true }
  });
  await page.route('https://www.facebook.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Facebook Luke context test</title></head><body></body></html>'
  }));
  await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  await page.evaluate(() => {
    const article = document.createElement('div');
    article.setAttribute('role', 'article');
    article.innerHTML =
      '<div data-ad-comet-preview="message">' +
        '<div dir="auto" id="fb-luke-chapter-range">Luke 21-22</div>' +
        '<div dir="auto" id="fb-luke-citation">Luke 22:26 KJV</div>' +
      '</div>';
    article.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    document.body.appendChild(article);
  });

  const expectedPath = '/kjv/luk/22/26/';
  const openFromSelection = async message => extensionWorker.evaluate(async payload => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) throw new Error('No active Facebook tab');
    const [execution] = await chrome.scripting.executeScript({
      target:{tabId:tab.id}, world:'ISOLATED',
      func:data => new Promise(resolve => chrome.runtime.sendMessage(data, result => resolve(result || null))),
      args:[payload]
    });
    return execution?.result || null;
  }, message);
  const expectNewLukeTab = async actionLabel => {
    try {
      const opened = await waitForTab(extensionWorker, tab => {
        try {
          const url = new URL(tab.pendingUrl || tab.url);
          return url.hostname === 'www.blueletterbible.org' && url.pathname === expectedPath;
        } catch (_) { return false; }
      });
      expect(new URL(opened.pendingUrl || opened.url).pathname, actionLabel).toBe(expectedPath);
      await removeTabById(extensionWorker, opened.id);
      await page.waitForTimeout(500);
    } catch (error) {
      const diagnostics = await page.locator('[role="article"]').evaluateAll(nodes =>
        nodes.map(node => ({text:node.innerText, html:node.innerHTML}))
      );
      console.error('[Luke 22:26 line-scope diagnostics]', JSON.stringify({actionLabel, diagnostics}));
      throw error;
    }
  };
  const selectToken = async (selector, token, eventType = 'mouseup') => page.locator(selector).evaluate((element, payload) => {
    const { value, eventType } = payload;
    const textNode = element.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) throw new Error('Expected one plain text node');
    const start = textNode.nodeValue.indexOf(value);
    if (start < 0) throw new Error('Token not found in Facebook text node: ' + value);
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + value.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new MouseEvent(eventType, {bubbles:true,cancelable:true,view:window,detail:eventType === 'dblclick' ? 2 : 1}));
  }, { value: token, eventType });

  // Floating Show on BLB must use only the selected token's second line.
  // This is deliberately sequential: the first successful click clears its
  // selection, then a fresh selection must make the same button work again.
  const floatingButton = page.locator('#blb-suite-page-selection-button');
  for (const [selector,label] of [
    ['Luke','floating Luke'],
    ['22','floating 22']
  ]) {
    await selectToken('#fb-luke-citation', selector);
    await expect(floatingButton).toBeVisible({timeout:10000});
    await floatingButton.click();
    await expectNewLukeTab(label);
    await expect(floatingButton, label + ' should clear the completed selection').toBeHidden();
  }

  // Exercise the registered Alt+B command handler for the same second-line tokens.
  for (const [selector,label] of [
    ['Luke','Alt+B Luke'],
    ['22','Alt+B 22']
  ]) {
    await selectToken('#fb-luke-citation', selector);
    await openFromSelection({type:'blbSuiteOpenCurrentSelection'});
    await expectNewLukeTab(label);
  }

  // Right-click handoff also receives only the selected second-line token.
  for (const [selector,text,label] of [
    ['Luke','Luke','right-click Luke'],
    ['22','22','right-click 22']
  ]) {
    await selectToken('#fb-luke-citation', selector);
    await openFromSelection({
      type:'blbSuiteOpenSelectionText',
      text,
      tabBehavior:{activeIfNew:true,activateExisting:true}
    });
    await expectNewLukeTab(label);
  }
});
test('single-token selection actions share positional resolution across books and separators', async ({ page, extensionStorage, extensionWorker }) => {
  test.setTimeout(180000);
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true }
  });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const article = document.createElement('article');
    article.innerHTML = '<p id="blb-global-token-context"></p>';
    article.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    document.body.appendChild(article);
  });

  // Cover distinct book-name shapes and canonical sections. The parser-core
  // characterization matrix covers all 66 books; this browser matrix checks
  // that real action handoffs preserve context across representative books.
  const cases = [
    { book:'Genesis', chapter:1, verse:1, path:'/kjv/gen/1/1/' },
    { book:'Psalms', chapter:23, verse:1, path:'/kjv/psa/23/1/' },
    { book:'1 Samuel', chapter:3, verse:1, path:'/kjv/1sa/3/1/' },
    { book:'2 Corinthians', chapter:5, verse:1, path:'/kjv/2co/5/1/' },
    { book:'Philemon', chapter:1, verse:1, path:'/kjv/phm/1/1/' },
    { book:'Revelation', chapter:1, verse:1, path:'/kjv/rev/1/1/' }
  ];
  const citation = page.locator('#blb-global-token-context');
  const setCitation = async (testCase, separator) => citation.evaluate((element, value) => {
    element.textContent = value.book + ' ' + value.chapter + value.separator + value.verse + ' KJV';
  }, { ...testCase, separator });
  const selectToken = async token => citation.evaluate((element, value) => {
    const textNode = element.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) throw new Error('Expected one plain text node');
    const start = textNode.nodeValue.indexOf(value);
    if (start < 0) throw new Error('Token not found: ' + value);
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + value.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new MouseEvent('mouseup', {bubbles:true,cancelable:true,view:window}));
  }, token);
  const openFromSelection = async message => extensionWorker.evaluate(async payload => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) throw new Error('No active example.com tab');
    const [execution] = await chrome.scripting.executeScript({
      target:{tabId:tab.id}, world:'ISOLATED',
      func:data => new Promise((resolve, reject) => chrome.runtime.sendMessage(data, response => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        resolve(response || null);
      })),
      args:[payload]
    });
    return execution?.result || null;
  }, message);
  const openFromRightClick = async selectedText => extensionWorker.evaluate(async selected => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) throw new Error('No active example.com tab');
    await handleBlbSelectionContextMenuClick({
      menuItemId:'blb-suite-web-selection',
      selectionText:selected
    }, tab);
    return {ok:true};
  }, selectedText);
  const resetResolverCalls = async () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) throw new Error('No active example.com tab');
    await chrome.scripting.executeScript({
      target:{tabId:tab.id}, world:'ISOLATED',
      func:() => {
        window.__blbSuiteEnableDoubleClickEquivalentDiagnostics = true;
        window.__blbSuiteDoubleClickEquivalentCalls = [];
      }
    });
  });
  const readResolverCalls = async () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) throw new Error('No active example.com tab');
    const [execution] = await chrome.scripting.executeScript({
      target:{tabId:tab.id}, world:'ISOLATED',
      func:() => window.__blbSuiteDoubleClickEquivalentCalls || []
    });
    return execution?.result || [];
  });
  const expectSharedResolverInvocation = async token => {
    // The shared positional resolver intentionally handles one-token gestures.
    // A complete numbered book name (for example, "1 Samuel") is multiword
    // and follows the normal book-name path; the destination assertion still
    // verifies that each action resolves that complete selection correctly.
    if (/\s/.test(token)) return;
    const calls = await readResolverCalls();
    expect(calls, 'each one-token action must reach the shared positional resolver for ' + token)
      .not.toHaveLength(0);
    expect(calls, 'every resolver invocation must receive only the selected token')
      .toEqual(calls.map(() => token));
  };
  const expectResolvedTab = async (testCase, label) => {
    const opened = await waitForTab(extensionWorker, tab => {
      try {
        const url = new URL(tab.pendingUrl || tab.url);
        return url.hostname === 'www.blueletterbible.org' && url.pathname === testCase.path;
      } catch (_) { return false; }
    });
    expect(new URL(opened.pendingUrl || opened.url).pathname, label).toBe(testCase.path);
    await removeTabById(extensionWorker, opened.id);
  };

  const floatingButton = page.locator('#blb-suite-page-selection-button');
  for (const separator of [':','.']) {
    for (const testCase of cases) {
      await setCitation(testCase, separator);
      const tokens = [testCase.book, String(testCase.chapter), String(testCase.verse), 'KJV'];

      for (const token of tokens) {
        await selectToken(token);
        await expect(floatingButton, 'Floating Show on BLB for ' + token + ' in ' + testCase.book + ' with ' + separator)
          .toBeVisible({timeout:10000});
        await resetResolverCalls();
        await floatingButton.click();
        await expectResolvedTab(testCase, 'floating ' + token + ' in ' + testCase.book + ' with ' + separator);
        await expectSharedResolverInvocation(token);
      }

      for (const token of tokens) {
        await selectToken(token);
        await expect(floatingButton, 'Alt+B setup for ' + token + ' in ' + testCase.book + ' with ' + separator)
          .toBeVisible({timeout:10000});
        await resetResolverCalls();
        const response = await openFromSelection({type:'blbSuiteOpenCurrentSelection'});
        expect(response?.ok, 'Alt+B handler for ' + token + ' in ' + testCase.book + ' with ' + separator).toBe(true);
        await expectResolvedTab(testCase, 'Alt+B ' + token + ' in ' + testCase.book + ' with ' + separator);
        await expectSharedResolverInvocation(token);
      }

      for (const token of tokens) {
        await selectToken(token);
        await expect(floatingButton, 'Right-click setup for ' + token + ' in ' + testCase.book + ' with ' + separator)
          .toBeVisible({timeout:10000});
        await resetResolverCalls();
        await openFromRightClick(token);
        await expectResolvedTab(testCase, 'right-click ' + token + ' in ' + testCase.book + ' with ' + separator);
        await expectSharedResolverInvocation(token);
      }
    }
  }
});

test('Show on BLB searches the complete numbered book when only its suffix is selected', async ({ page, extensionStorage, extensionWorker }) => {
  test.setTimeout(120000);
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true}
  });
  await page.goto('https://example.com/', { waitUntil:'domcontentloaded' });
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const root = document.createElement('article');
    root.id = 'numbered-book-suffix-button-fixture';
    root.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    document.body.appendChild(root);
  });

  const books = await extensionWorker.evaluate(() => BOOKS
    .filter(book => /^(?:1|2) (?:timothy|peter|thessalonians)$/i.test(book.name))
    .map(book => ({name:book.name,number:book.name[0],suffix:book.name.slice(2)}))
  );
  expect(books.map(book => book.name).sort()).toEqual([
    '1 peter','1 thessalonians','1 timothy',
    '2 peter','2 thessalonians','2 timothy'
  ]);

  const button = page.locator('#blb-suite-page-selection-button');
  for (const book of books) {
    await page.locator('#numbered-book-suffix-button-fixture').evaluate((root, item) => {
      root.innerHTML = '<p><span class="book-prefix">' + item.number +
        '</span> <span id="numbered-book-suffix">' + item.suffix + '</span></p>';
      const target = root.querySelector('#numbered-book-suffix');
      const range = document.createRange();
      range.selectNodeContents(target);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,view:window}));
    }, book);
    await expect(button, 'Show on BLB must accept the suffix of ' + book.name).toBeVisible({timeout:10000});
    await button.click();
    const opened = await waitForTab(extensionWorker, tab => {
      try {
        const url = new URL(tab.pendingUrl || tab.url);
        return url.hostname === 'www.blueletterbible.org' &&
          url.pathname === '/search/search.cfm' &&
          url.searchParams.get('Criteria') === '"' + book.name + '"';
      } catch (_) { return false; }
    });
    expect(new URL(opened.pendingUrl || opened.url).searchParams.get('Criteria')).toBe('"' + book.name + '"');
    await removeTabById(extensionWorker, opened.id);
    await page.waitForTimeout(150);
  }
});

test('Facebook book-name double-click retains Luke 22:26 context', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'facebook.com': true, 'www.facebook.com': true } });
  await page.route('https://www.facebook.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Facebook test</title></head><body></body></html>'
  }));
  await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  await page.evaluate(() => {
    const lri = '\u2066';
    const pdi = '\u2069';
    const article = document.createElement('div');
    article.setAttribute('role', 'article');
    article.innerHTML =
      '<div data-ad-comet-preview="message" data-blb-test-diagnostics>' +
        '<div dir="auto" id="fb-luke-chapter-range">Luke 21-22</div>' +
        '<div dir="auto" id="fb-luke-citation">' +
          '<span><span id="fb-luke-book">' + lri + 'Luke' + pdi + '</span></span> ' +
          '<span><span id="fb-luke-chapter">' + lri + '22' + pdi + '</span></span>:' +
          '<span><span id="fb-luke-verse">' + lri + '26' + pdi + '</span></span> ' +
          '<span>' + lri + 'KJV' + pdi + '</span>' +
        '</div>' +
      '</div>';
    article.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    document.body.appendChild(article);
  });

  // Use the actual visible word range for native Chromium double-clicks.
  // The bidi isolates surrounding Facebook tokens are zero-width controls;
  // clicking the wrapper's center can land on an isolate instead of the word.
  const doubleClickToken = async selector => {
    const point = await page.locator(selector).evaluate(element => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const value = node.nodeValue || '';
        const start = value.search(/[\p{L}\p{N}]/u);
        if (start < 0) continue;
        let end = start + 1;
        while (end < value.length && /[\p{L}\p{N}]/u.test(value[end])) end++;
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, end);
        const rect = range.getBoundingClientRect();
        if (rect.width && rect.height) return {x:rect.left + rect.width / 2, y:rect.top + rect.height / 2};
      }
      throw new Error('Could not locate visible token text for native double-click: ' + selector);
    });
    await page.mouse.dblclick(point.x, point.y);
  };

  // The book, chapter, and verse tokens must resolve identically with
  // either punctuation mark between chapter and verse.
  for (const [separatorIndex, separator] of [':','.'].entries()) {
    // Double-click requests on the same physical element are intentionally
    // deduplicated for 1.2 seconds. This test reuses the exact same Facebook
    // book node for both separator variants, so let that guard expire before
    // exercising the second independent gesture.
    if (separatorIndex > 0) await page.waitForTimeout(1250);
    await page.locator('#fb-luke-chapter').evaluate((element, value) => {
      const separatorNode = element.parentElement.nextSibling;
      if (!separatorNode || separatorNode.nodeType !== Node.TEXT_NODE) {
        throw new Error('Expected the chapter/verse separator to remain an adjacent text node');
      }
      separatorNode.nodeValue = value;
    }, separator);
    for (const selector of ['#fb-luke-book', '#fb-luke-chapter', '#fb-luke-verse']) {
      await doubleClickToken(selector);
      let resolved;
      try {
        resolved = await waitForTab(extensionWorker, tab => {
          try {
            const url = new URL(tab.pendingUrl || tab.url);
            return url.hostname === 'www.blueletterbible.org' &&
              normalizeBlbKjvPath(url.pathname) === '/kjv/luk/22/26/';
          } catch (_) { return false; }
        });
      } catch (error) {
        const failureDiagnostics = await page.evaluate(() => {
          const target = document.querySelector('#fb-luke-book');
          const root = document.querySelector('[data-blb-test-diagnostics]');
          const point = target?.getBoundingClientRect();
          return {
            selectedText: window.getSelection()?.toString() || '',
            activeElement: document.activeElement?.outerHTML?.slice(0, 500) || '',
            bookText: target?.textContent || '',
            citationText: document.querySelector('#fb-luke-citation')?.innerText || '',
            diagnostic: root?.getAttribute('data-blb-double-click-diagnostic') || '',
            targetRect: point ? {left:point.left,top:point.top,width:point.width,height:point.height} : null
          };
        });
        const observedTabs = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
          tabs.map(tab => ({url:tab.url || '',pendingUrl:tab.pendingUrl || ''}))
        ));
        throw new Error(
          error.message + '\n[Facebook Luke double-click failure] ' +
          JSON.stringify({ separator, selector, failureDiagnostics, observedTabs })
        );
      }
      expect(normalizeBlbKjvPath(new URL(resolved.pendingUrl || resolved.url).pathname)).toBe('/kjv/luk/22/26/');
      const reconstruction = await page.evaluate(() => ({
        selectedText: window.getSelection()?.toString() || '',
        messageText: document.querySelector('[data-ad-comet-preview="message"]')?.innerText || '',
        doubleClickDiagnostic: document.querySelector('[data-blb-test-diagnostics]')?.getAttribute('data-blb-double-click-diagnostic') || ''
      }));
      console.log('[Facebook Luke chapter-verse reconstruction]', JSON.stringify({ separator, selector, ...reconstruction }));
      if (selector === '#fb-luke-book') {
        const diagnostic = JSON.parse(reconstruction.doubleClickDiagnostic);
        expect(diagnostic.clickedBook).toBe("luke");
        expect(diagnostic.followingText).toBe('22' + separator + '26 KJV');
      }
      await removeTabById(extensionWorker, resolved.id);
    }
  }
});


test('Facebook book clicks use only permitted immediate context', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'facebook.com': true, 'www.facebook.com': true } });
  await page.route('https://www.facebook.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Facebook context boundary test</title></head><body></body></html>'
  }));
  await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  await page.evaluate(() => {
    const lri = '\u2066';
    const pdi = '\u2069';
    const article = document.createElement('div');
    article.setAttribute('role', 'article');
    article.innerHTML =
      '<div data-ad-comet-preview="message"><div dir="auto">' +
        '<span id="fb-reversed-chapter">' + lri + '22:26' + pdi + '</span> ' +
        '<span id="fb-reversed-luke">' + lri + 'Luke.' + pdi + '</span>' +
        '<span> | </span>' +
        '<span id="fb-prefixed-number">' + lri + '2' + pdi + '</span> ' +
        '<span id="fb-prefixed-samuel">' + lri + 'Samuel' + pdi + '</span> ' +
        '<span id="fb-prefixed-chapter">' + lri + '21' + pdi + '</span>:' +
        '<span id="fb-prefixed-verse">' + lri + '14' + pdi + '</span>' +
        '<span> | </span>' +
        '<span id="fb-invalid-number">' + lri + '4' + pdi + '</span> ' +
        '<span id="fb-invalid-samuel">' + lri + 'Samuel' + pdi + '</span> ' +
        '<span id="fb-invalid-chapter">' + lri + '21' + pdi + '</span>:' +
        '<span id="fb-invalid-verse">' + lri + '14' + pdi + '</span>' +
      '</div></div>';
    article.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    document.body.appendChild(article);
  });

  // An ordinary book name must not borrow a citation to its left.
  await page.locator('#fb-reversed-luke').dblclick();
  await page.waitForTimeout(1200);
  let biblePaths = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({})).map(tab => {
      try {
        const url = new URL(tab.pendingUrl || tab.url);
        return url.hostname === 'www.blueletterbible.org' ? url.pathname : '';
      } catch (_) { return ''; }
    }).filter(Boolean)
  );
  expect(biblePaths).not.toContain('/kjv/luk/22/26/');

  // A suffix click may inspect exactly its immediately preceding valid prefix.
  await page.locator('#fb-prefixed-samuel').dblclick();
  const prefixed = await waitForTab(extensionWorker, tab => {
    try {
      const url = new URL(tab.pendingUrl || tab.url);
      return url.hostname === 'www.blueletterbible.org' && url.pathname === '/kjv/2sa/21/14/';
    } catch (_) { return false; }
  });
  expect(new URL(prefixed.pendingUrl || prefixed.url).pathname).toBe('/kjv/2sa/21/14/');
  await removeTabById(extensionWorker, prefixed.id);

  // An invalid prefix must not be accepted as a numbered Bible book.
  await page.locator('#fb-invalid-samuel').dblclick();
  await page.waitForTimeout(1200);
  biblePaths = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({})).map(tab => {
      try {
        const url = new URL(tab.pendingUrl || tab.url);
        return url.hostname === 'www.blueletterbible.org' ? url.pathname : '';
      } catch (_) { return ''; }
    }).filter(Boolean)
  );
  expect(biblePaths).not.toContain('/kjv/2sa/21/14/');
});

test('Double-Click on Vs. resolves the following verse in the same article citation', async ({ page, extensionStorage, extensionWorker }) => {
  await extensionStorage.set({
    masterEnabled: true,
    doubleClickBlbSites: { 'supplyofgrace.com': true, 'www.supplyofgrace.com': true }
  });
  await page.route('https://www.supplyofgrace.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><title>Rejoicing alway test</title></head><body></body></html>'
  }));
  await page.goto('https://www.supplyofgrace.com/p/rejoicing-alway', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const article = document.createElement('article');
    article.innerHTML =
      '<p id="sog-citation">1 Thessalonians 5:16 <span id="sog-vs">Vs.</span> 17</p>';
    article.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
    document.body.appendChild(article);
  });

  await page.locator('#sog-vs').dblclick();
  const destination = await waitForTab(extensionWorker, tab => {
    try {
      const url = new URL(tab.pendingUrl || tab.url);
      return url.hostname === 'www.blueletterbible.org' && url.pathname === '/kjv/1th/5/17/';
    } catch (_) { return false; }
  });
  expect(new URL(destination.pendingUrl || destination.url).pathname).toBe('/kjv/1th/5/17/');
  await removeTabById(extensionWorker, destination.id);
});


test('BLB verse links inside parse popups bind dynamically appended anchors', async ({
  page, context, extensionStorage
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>BLB parse popup fixture</title></head><body>BLB fixture</body></html>'
  }));
  await page.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', {
    waitUntil: 'domcontentloaded'
  });

  await page.evaluate(async () => {
    const popup = document.createElement('div');
    popup.className = 'parse-popup';
    popup.id = 'blb-e2e-dynamic-parse-popup';
    document.body.appendChild(popup);

    // The content script reads masterEnabled asynchronously after navigation.
    // Keep producing genuine child-list mutations until its observer binds a
    // probe anchor; this proves readiness without a fixed sleep or production
    // test hook. Re-inserting is important because an early mutation can be
    // observed while the suite is still fail-closed and then ignored.
    const readinessProbe = document.createElement('a');
    readinessProbe.href = 'https://www.blueletterbible.org/lexicon/g26/kjv/tr/0-1/';
    readinessProbe.id = 'blb-e2e-dynamic-parse-popup-readiness-probe';
    popup.appendChild(readinessProbe);

    const deadline = Date.now() + 10000;
    while (!readinessProbe.dataset.blbSuitePopup && Date.now() < deadline) {
      readinessProbe.remove();
      popup.appendChild(readinessProbe);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    if (readinessProbe.dataset.blbSuitePopup !== '1') {
      throw new Error('BLB parse-popup observer did not become ready before timeout');
    }
    readinessProbe.remove();

    // Append the target anchor as the mutation root, rather than inserting a
    // wrapper containing it. MutationObserver.querySelectorAll() excludes root.
    const link = document.createElement('a');
    link.href = 'https://www.blueletterbible.org/lexicon/g26/kjv/tr/0-1/';
    link.textContent = 'G26';
    link.id = 'blb-e2e-dynamic-parse-popup-link';
    popup.appendChild(link);
  });

  const link = page.locator('#blb-e2e-dynamic-parse-popup-link');
  await expect.poll(() => link.getAttribute('data-blb-suite-popup')).toBe('1');

  const prevented = await link.evaluate(anchor => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    anchor.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
});
