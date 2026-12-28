const { test, expect } = require('./fixtures');

const TOOL_URL = 'https://www.blueletterbible.org/tools/MultiVerse.cfm';
const VERSE_URL = 'https://www.blueletterbible.org/kjv/jhn/3/16/';

async function installToolViewFixture(context) {
  await context.route('https://www.blueletterbible.org/**', route => {
    const url = new URL(route.request().url());
    const body = url.pathname.toLowerCase() === '/tools/multiverse.cfm'
      ? '<!doctype html><html><head><title>MultiVerse fixture</title></head><body><button id="formatButton" class="byVerseResults">Tool View</button><a id="tool-view-verse" href="' + VERSE_URL + '">John 3:16</a><script>document.querySelector("#formatButton").addEventListener("click", function () { this.className = this.classList.contains("byVerseResults") ? "multiVerseResults" : "byVerseResults"; });</script></body></html>'
      : '<!doctype html><html><head><title>John 3:16 fixture</title></head><body><main>John 3:16</main></body></html>';
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
  });
}

async function getBlbTabs(extensionWorker) {
  return extensionWorker.evaluate(async () => chrome.tabs.query({ url: 'https://www.blueletterbible.org/*' }));
}

test('MultiVerse KJV verse-link click opens the destination in a separate tab when enabled', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await installToolViewFixture(context);
  await page.goto(TOOL_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);

  const sourceTabs = await getBlbTabs(extensionWorker);
  const sourceTab = sourceTabs.find(tab => new URL(tab.url || tab.pendingUrl || '').pathname.toLowerCase() === '/tools/multiverse.cfm');
  expect(sourceTab).toBeTruthy();

  await page.locator('#tool-view-verse').click();

  await expect.poll(async () => {
    const tabs = await getBlbTabs(extensionWorker);
    return tabs.some(tab =>
      !sourceTabs.some(source => source.id === tab.id) &&
      new URL(tab.url || tab.pendingUrl || '').pathname.toLowerCase() === '/kjv/jhn/3/16/'
    );
  }, { timeout: 10000 }).toBe(true);

  expect(page.url()).toBe(TOOL_URL);
});

test('MultiVerse KJV verse links retain native same-tab navigation when the Suite is disabled', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await installToolViewFixture(context);
  await page.goto(TOOL_URL, { waitUntil: 'domcontentloaded' });
  // Prove the enabled document first applies passive new-tab behavior, then
  // turn the Suite OFF and require both link routing and target hints to update
  // in that same document without a manual reload.
  await expect(page.locator('#tool-view-verse')).toHaveAttribute('target', '_blank');
  await expect(page.locator('#formatButton.multiVerseResults')).toBeVisible({ timeout: 10000 });
  await extensionStorage.set({ masterEnabled: false });
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({ masterEnabled: true })).masterEnabled
  )).toBe(false);
  await expect(page.locator('#tool-view-verse')).not.toHaveAttribute('target', '_blank');

  const stored = await extensionWorker.evaluate(async () => chrome.storage.local.get({ masterEnabled: true }));
  expect(stored.masterEnabled).toBe(false);

  const sourceTabs = await getBlbTabs(extensionWorker);
  const sourceTab = sourceTabs.find(tab => new URL(tab.url || tab.pendingUrl || '').pathname.toLowerCase() === '/tools/multiverse.cfm');
  expect(sourceTab).toBeTruthy();

  await page.locator('#tool-view-verse').click();

  await expect(page).toHaveURL(VERSE_URL);
  await expect.poll(async () => {
    const tabs = await getBlbTabs(extensionWorker);
    return tabs.some(tab =>
      tab.id === sourceTab.id &&
      new URL(tab.url || tab.pendingUrl || '').pathname.toLowerCase() === '/kjv/jhn/3/16/'
    );
  }, { timeout: 10000 }).toBe(true);
});


test('direct MultiVerse visits default to Tool View even when Suite features are disabled', async ({
  page, context, extensionStorage
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: false });
  await installToolViewFixture(context);

  await page.goto(TOOL_URL, { waitUntil: 'load' });
  await expect(page.locator('#formatButton.multiVerseResults')).toBeVisible({ timeout: 10000 });

  // The extension applies the default once; it must not fight a later manual
  // switch back to MultiVerse View.
  await page.locator('#formatButton.multiVerseResults').click();
  await expect(page.locator('#formatButton.byVerseResults')).toBeVisible();
  await page.waitForTimeout(750);
  await expect(page.locator('#formatButton.byVerseResults')).toBeVisible();
});

test('Suite-created MultiVerse URLs also default to Tool View', async ({
  page, context, extensionStorage
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await installToolViewFixture(context);

  await page.goto(TOOL_URL + '?blbSuiteMultiVerse=1', { waitUntil: 'load' });
  await expect(page.locator('#formatButton.multiVerseResults')).toBeVisible({ timeout: 10000 });
});

async function installMultiVerseCopyFixture(context) {
  await context.route('https://www.blueletterbible.org/**', route => {
    const url = new URL(route.request().url());
    const body = url.pathname.toLowerCase() === '/tools/multiverse.cfm'
      ? `<!doctype html><html><head><title>MultiVerse copy fixture</title></head><body>
        <button id="formatButton" class="byVerseResults">Tool View</button>
        <button id="copyButton" data-clipboard-text="(John 3:16)">Copy</button>
        <a href="${VERSE_URL}">John 3:16</a>
        <script>
          document.querySelector("#copyButton").addEventListener("click", () => {
            const clipboardData = new DataTransfer();
            const event = new ClipboardEvent("copy", {bubbles:true, cancelable:true, clipboardData});
            document.dispatchEvent(event);
            window.__multiVerseCopyResult = {
              prevented:event.defaultPrevented,
              plain:clipboardData.getData("text/plain"),
              html:clipboardData.getData("text/html")
            };
          });
        </script>
      </body></html>`
      : '<!doctype html><html><head><title>BLB verse</title></head><body>John 3:16</body></html>';
    return route.fulfill({status:200, contentType:'text/html; charset=utf-8', body});
  });
}

test('MultiVerse clipboard enhancement resumes on the same page after the master switch is re-enabled', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  // Keep Master ON during navigation so the resident content script is
  // definitely initialized before this test exercises the OFF -> ON transition.
  await extensionStorage.set({masterEnabled:true});
  await installMultiVerseCopyFixture(context);
  await page.goto(TOOL_URL, {waitUntil:'domcontentloaded'});
  // The initial OFF assertion is meaningful only after content.js and its
  // MultiVerse copy listener have completed their startup handshake.
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) return false;
    try {
      const response = await chrome.tabs.sendMessage(tab.id,{type:'blbSuiteRefreshSiteFeatures'});
      return response?.ok === true;
    } catch (_) {
      return false;
    }
  }), {timeout:10000}).toBe(true);

  // Toggle OFF in the already-initialized document. Starting the navigation
  // with Master OFF can leave no resident content script to acknowledge the
  // refresh message, so that setup tested injection absence rather than the
  // same-page toggle behavior this regression is intended to cover.
  await extensionStorage.set({masterEnabled:false});
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) return null;
    const [injected] = await chrome.scripting.executeScript({
      target:{tabId:tab.id}, world:'ISOLATED',
      func:() => ({
        suiteEnabled:typeof suiteEnabled === 'boolean' ? suiteEnabled : null,
        settingsReady:typeof suiteSettingsReady === 'boolean' ? suiteSettingsReady : null,
        effectiveEnabled:typeof isSuiteEffectivelyEnabledNow === 'function'
          ? isSuiteEffectivelyEnabledNow() : null
      })
    });
    return injected?.result || null;
  }), {timeout:10000}).toMatchObject({suiteEnabled:false,settingsReady:true,effectiveEnabled:false});

  await page.locator('#copyButton').click();
  const whileOff = await page.evaluate(() => window.__multiVerseCopyResult);
  expect(whileOff.prevented).toBe(false);
  expect(whileOff.html).toBe('');

  await extensionStorage.set({masterEnabled:true});
  // Read the authoritative feature state from the content script's isolated
  // world before testing the clipboard event. This distinguishes a storage
  // propagation failure from a copy-listener/event-routing failure.
  const enabledState = await expect.poll(async () => extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!tab?.id) return null;
    const [injected] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      world:'ISOLATED',
      func:() => ({
        suiteEnabled:typeof suiteEnabled === 'boolean' ? suiteEnabled : null,
        settingsReady:typeof suiteSettingsReady === 'boolean' ? suiteSettingsReady : null,
        effectiveEnabled:typeof isSuiteEffectivelyEnabledNow === 'function'
          ? isSuiteEffectivelyEnabledNow() : null,
        copyCleanupInstalled:typeof globalThis.__blbMultiVerseCopyCleanup === 'function'
      })
    });
    return injected?.result || null;
  }), {timeout:10000}).toMatchObject({
    suiteEnabled:true,
    settingsReady:true,
    effectiveEnabled:true,
    copyCleanupInstalled:true
  });
  expect(enabledState).toBeTruthy();
  // Wait on observable behavior instead of assuming storage.onChanged has
  // propagated within a fixed sleep. Each poll makes a fresh native Copy attempt.
  try {
    await expect.poll(async () => {
      await page.locator('#copyButton').click();
      return await page.evaluate(() => window.__multiVerseCopyResult?.prevented === true);
    }, {timeout:10000, intervals:[50,100,250]}).toBe(true);
  } catch (error) {
    // Preserve the failed storage.onChanged observation, then capture whether
    // an explicit refresh can recover the same document for diagnosis.
    const diagnostic = await extensionWorker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
      const settings = await chrome.storage.local.get({masterEnabled:false});
      if (!tab?.id) return {settings, tabFound:false};
      try {
        const response = await chrome.tabs.sendMessage(tab.id,{type:'blbSuiteRefreshSiteFeatures'});
        return {settings, tabFound:true, refreshResponse:response};
      } catch (refreshError) {
        return {settings, tabFound:true, refreshError:String(refreshError)};
      }
    });
    throw new Error(error.message + '\\nMaster re-enable diagnostic: ' + JSON.stringify(diagnostic));
  }
  const afterReenable = await page.evaluate(() => window.__multiVerseCopyResult);
  expect(afterReenable.prevented).toBe(true);
  expect(afterReenable.plain).toBe('(John 3:16)');
  expect(afterReenable.html).toContain('href="https://www.blueletterbible.org/kjv/jhn/3/16/"');
});


test('MultiVerse tool-view reinjection cancels the prior retry interval and click handler', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await installToolViewFixture(context);
  await page.goto(TOOL_URL, { waitUntil: 'load' });

  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  const result = await extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: id },
      world: 'ISOLATED',
      func: () => {
        const originalSetInterval = window.setInterval.bind(window);
        const originalClearInterval = window.clearInterval.bind(window);
        const liveIntervals = new Set();
        window.setInterval = (callback, delay, ...args) => {
          const timer = originalSetInterval(callback, delay, ...args);
          liveIntervals.add(timer);
          return timer;
        };
        window.clearInterval = timer => {
          liveIntervals.delete(timer);
          return originalClearInterval(timer);
        };

        const originalAddEventListener = document.addEventListener.bind(document);
        const activeClickHandlers = new Set();
        document.addEventListener = (type, listener, options) => {
          if (type === 'click' && typeof listener === 'function') {
            activeClickHandlers.add(listener);
            options?.signal?.addEventListener('abort', () => activeClickHandlers.delete(listener), { once: true });
          }
          return originalAddEventListener(type, listener, options);
        };

        document.querySelector('#formatButton')?.remove();
        delete document.documentElement.dataset.blbSuiteDefaultToolViewApplied;
        const dependencies = {
          BLB_HOSTNAME: 'blueletterbible.org',
          isSuiteEnabledNow: () => true,
          isModifiedLinkActivation: () => false,
          safeRuntimeSendMessage: async () => ({ ok: true })
        };
        globalThis.BLBMultiVerseToolViewModule.initialize(dependencies);
        globalThis.BLBMultiVerseToolViewModule.initialize(dependencies);

        return {
          activeIntervals: liveIntervals.size,
          activeClickHandlers: activeClickHandlers.size,
          cleanupInstalled: typeof globalThis.__blbMultiVerseToolViewCleanup === 'function',
        };
      }
    });
    return injected.result;
  }, tabId);

  expect(result.activeIntervals).toBe(1);
  expect(result.activeClickHandlers).toBe(1);
  expect(result.cleanupInstalled).toBe(true);

  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target: { tabId: id },
    world: 'ISOLATED',
    func: () => {
      const button = document.createElement('button');
      button.id = 'formatButton';
      button.className = 'byVerseResults';
      button.addEventListener('click', () => {
        window.__toolViewClicks = (window.__toolViewClicks || 0) + 1;
        button.className = 'multiVerseResults';
      });
      document.body.appendChild(button);
    }
  }), tabId);

  await expect(page.locator('#formatButton.multiVerseResults')).toBeVisible({ timeout: 3000 });
  const finalState = await extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: id },
      world: 'ISOLATED',
      func: () => ({
        clicks: window.__toolViewClicks || 0,
        applied: document.documentElement.dataset.blbSuiteDefaultToolViewApplied === '1'
      })
    });
    return injected.result;
  }, tabId);
  expect(finalState).toEqual({ clicks: 1, applied: true });
});
