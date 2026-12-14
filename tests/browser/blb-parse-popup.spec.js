const { test, expect } = require('./fixtures');

const HOME_URL = 'https://www.blueletterbible.org/';

async function getBlbTabs(extensionWorker) {
  return extensionWorker.evaluate(async () => chrome.tabs.query({ url: 'https://www.blueletterbible.org/*' }));
}

test('parse-popup reinjection owns one click handler and cleanup releases its markers', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html><body>
      <div class="parse-popup"><a id="popup-link" href="https://www.blueletterbible.org/dictionary/hebrew/1234/">Strong's entry</a></div>
    </body></html>`
  }));
  await page.goto(HOME_URL, { waitUntil: 'domcontentloaded' });

  const tabId = await extensionWorker.evaluate(async url =>
    (await chrome.tabs.query({ url }))[0]?.id
  , HOME_URL);
  expect(Number.isInteger(tabId)).toBe(true);

  const result = await extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: id },
      world: 'ISOLATED',
      func: () => {
        const dependencies = {
          BLB_HOSTNAME: 'blueletterbible.org',
          BLBShared: { urls: { blbSearch: 'https://www.blueletterbible.org/search/' } },
          isSuiteEnabledNow: () => true,
          isModifiedLinkActivation: () => false,
          openBlbDestinationFromContent: () => {
            globalThis.__blbParsePopupOpenCount = (globalThis.__blbParsePopupOpenCount || 0) + 1;
          }
        };
        globalThis.__blbParsePopupInstances = [];
        for (let index = 0; index < 3; index += 1) {
          globalThis.__blbParsePopupInstances.push(globalThis.BLBParsePopupModule.initialize(dependencies));
        }
        const link = document.querySelector('#popup-link');
        const dynamicLink = document.createElement('a');
        dynamicLink.id = 'dynamic-popup-link';
        dynamicLink.href = 'https://www.blueletterbible.org/dictionary/greek/5678/';
        dynamicLink.textContent = 'Dynamic entry';
        link.closest('.parse-popup').appendChild(dynamicLink);
        return Promise.resolve().then(() => {
          const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
          event.preventDefault();
          link.dispatchEvent(event);
          const dynamicEvent = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
          dynamicEvent.preventDefault();
          dynamicLink.dispatchEvent(dynamicEvent);
          const afterDuplicateInitialization = globalThis.__blbParsePopupOpenCount || 0;
          globalThis.__blbParsePopupInstances[2].cleanup();
          const markerReleased = !link.hasAttribute('data-blb-suite-popup') &&
            !dynamicLink.hasAttribute('data-blb-suite-popup');
          const cleanupRegistryReleased = !('__blbParsePopupCleanup' in globalThis);
        const afterCleanup = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        afterCleanup.preventDefault();
        link.dispatchEvent(afterCleanup);
          const afterCleanupOpenCount = globalThis.__blbParsePopupOpenCount || 0;
          delete globalThis.__blbParsePopupInstances;
          delete globalThis.__blbParsePopupOpenCount;
          return { afterDuplicateInitialization, markerReleased, cleanupRegistryReleased, afterCleanupOpenCount };
        });
      }
    });
    return injected.result;
  }, tabId);

  expect(result).toEqual({
    afterDuplicateInitialization: 2,
    markerReleased: true,
    cleanupRegistryReleased: true,
    afterCleanupOpenCount: 2
  });
});

test('parse-popup click routing opens canonical BLB and lexicon criteria destinations while respecting disabled and modified activations', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await context.route(HOME_URL, route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: `<!doctype html><html><body>
      <div class="parse-popup">
        <a id="lexical" href="https://www.blueletterbible.org/lexicon/g5678/">Lexicon</a>
        <a id="modified" href="https://www.blueletterbible.org/lexicon/h1234/">Modified</a>
        <a id="disabled" href="https://www.blueletterbible.org/dictionary/hebrew/9999/">Disabled</a>
      </div>
    </body></html>`
  }));
  await page.goto(HOME_URL, { waitUntil: 'domcontentloaded' });
  const tabId = await extensionWorker.evaluate(async url => {
    const tab = (await chrome.tabs.query({})).find(item => item.url === url || item.pendingUrl === url);
    if (!Number.isInteger(tab?.id)) throw new Error('Could not locate the BLB parse-popup fixture tab');
    return tab.id;
  }, HOME_URL);
  const result = await extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: id },
      world: 'ISOLATED',
      func: async () => {
        let enabled = true;
        const opened = [];
        const instance = globalThis.BLBParsePopupModule.initialize({
          BLB_HOSTNAME: 'blueletterbible.org',
          BLBShared: { urls: { blbSearch: 'https://www.blueletterbible.org/search/' } },
          isSuiteEnabledNow: () => enabled,
          isModifiedLinkActivation: event => event.ctrlKey || event.metaKey,
          openBlbDestinationFromContent: url => opened.push(url)
        });
        const click = (link, modifiers = {}) => {
          const event = new MouseEvent('click', {
            bubbles: true, cancelable: true, button: 0, ...modifiers
          });
          event.preventDefault();
          link.dispatchEvent(event);
        };
        const lexical = document.querySelector('#lexical');
        const modified = document.querySelector('#modified');
        const disabled = document.querySelector('#disabled');
        click(lexical);
        const afterLexical = [...opened];
        click(modified, { ctrlKey: true });
        const afterModified = opened.length;
        enabled = false;
        click(disabled);
        const afterDisabled = opened.length;
        enabled = true;
        const dynamic = document.createElement('a');
        dynamic.id = 'dynamic-root-link';
        dynamic.href = 'https://www.blueletterbible.org/dictionary/greek/2222/';
        document.querySelector('.parse-popup').appendChild(dynamic);
        await new Promise(resolve => setTimeout(resolve, 0));
        const dynamicMarked = dynamic.dataset.blbSuitePopup === '1';
        click(dynamic);
        const afterDynamic = [...opened];
        const links = [lexical, modified, disabled, dynamic];
        const markersBeforeCleanup = links.every(link => link.dataset.blbSuitePopup === '1');
        instance.cleanup();
        const markersAfterCleanup = links.every(link => !link.dataset.blbSuitePopup);
        click(lexical);
        return {
          afterLexical, afterModified, afterDisabled, afterDynamic,
          dynamicMarked, markersBeforeCleanup, markersAfterCleanup,
          afterCleanup: opened.length
        };
      }
    });
    return injected?.result ?? null;
  }, tabId);
  expect(result).toEqual({
    afterLexical: [
      'https://www.blueletterbible.org/lexicon/g5678/',
      'https://www.blueletterbible.org/search/?Criteria=g5678'
    ],
    afterModified: 2,
    afterDisabled: 2,
    afterDynamic: [
      'https://www.blueletterbible.org/lexicon/g5678/',
      'https://www.blueletterbible.org/search/?Criteria=g5678',
      'https://www.blueletterbible.org/dictionary/greek/2222/'
    ],
    dynamicMarked: true,
    markersBeforeCleanup: true,
    markersAfterCleanup: true,
    afterCleanup: 3
  });
});


test('parse-popup audit measures detached anchors retained by the cleanup registry during dynamic churn', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><body></body></html>'
  }));
  await page.goto(HOME_URL, { waitUntil: 'domcontentloaded' });

  const tabId = await extensionWorker.evaluate(async url =>
    (await chrome.tabs.query({ url }))[0]?.id
  , HOME_URL);
  expect(Number.isInteger(tabId)).toBe(true);

  const measurement = await extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId: id },
      world: 'ISOLATED',
      func: async () => {
        const popup = document.createElement('div');
        popup.className = 'parse-popup';
        const initial = document.createElement('a');
        initial.href = 'https://www.blueletterbible.org/dictionary/greek/1/';
        popup.appendChild(initial);
        document.body.appendChild(popup);

        const NativeMap = globalThis.Map;
        let trackedMap = null;
        globalThis.Map = class AuditTrackedMap extends NativeMap {
          constructor(...args) {
            super(...args);
            trackedMap = this;
          }
        };
        const opened = [];
        let instance;
        try {
          instance = globalThis.BLBParsePopupModule.initialize({
            BLB_HOSTNAME: 'blueletterbible.org',
            BLBShared: { urls: { blbSearch: 'https://www.blueletterbible.org/search/' } },
            isSuiteEnabledNow: () => true,
            isModifiedLinkActivation: () => false,
            openBlbDestinationFromContent: url => opened.push(url)
          });
        } finally {
          globalThis.Map = NativeMap;
        }
        if (!trackedMap || !instance) throw new Error('Could not capture parse-popup cleanup registry');

        const churned = [];
        for (let index = 0; index < 40; index++) {
          const link = document.createElement('a');
          link.href = 'https://www.blueletterbible.org/dictionary/greek/' + (index + 2) + '/';
          popup.appendChild(link);
          churned.push(link);
        }
        await new Promise(resolve => setTimeout(resolve, 0));
        const registrySizeAfterInsert = trackedMap.size;
        const markedAfterInsert = churned.filter(link => link.dataset.blbSuitePopup === '1').length;

        for (const link of churned) link.remove();
        await new Promise(resolve => setTimeout(resolve, 0));
        const registrySizeAfterRemoval = trackedMap.size;
        const detachedReferencesRetained = churned.filter(link => trackedMap.has(link)).length;
        const detachedMarkersReleased = churned.every(link => !link.dataset.blbSuitePopup);

        // Reinsert a released anchor and verify that its previous listener was
        // aborted before a fresh listener is attached.
        popup.appendChild(churned[0]);
        await new Promise(resolve => setTimeout(resolve, 0));
        const registrySizeAfterReinsert = trackedMap.size;
        const reinsertedMarkerRestored = churned[0].dataset.blbSuitePopup === '1';
        const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        click.preventDefault();
        churned[0].dispatchEvent(click);
        const reinsertedOpenCount = opened.length;

        instance.cleanup();
        const registrySizeAfterCleanup = trackedMap.size;
        popup.remove();
        return {
          churnedLinkCount: churned.length,
          markedAfterInsert,
          registrySizeAfterInsert,
          registrySizeAfterRemoval,
          detachedReferencesRetained,
          detachedMarkersReleased,
          registrySizeAfterReinsert,
          reinsertedMarkerRestored,
          reinsertedOpenCount,
          registrySizeAfterCleanup
        };
      }
    });
    return injected.result;
  }, tabId);

  expect(measurement).toEqual({
    churnedLinkCount: 40,
    markedAfterInsert: 40,
    registrySizeAfterInsert: 41,
    registrySizeAfterRemoval: 1,
    detachedReferencesRetained: 0,
    detachedMarkersReleased: true,
    registrySizeAfterReinsert: 2,
    reinsertedMarkerRestored: true,
    reinsertedOpenCount: 1,
    registrySizeAfterCleanup: 0
  });
  console.log('BLB_PARSE_POPUP_DETACHED_NODE_RETENTION ' + JSON.stringify(measurement));
});


test('repeated Strong parse-popup clicks reuse the existing lexicon and Strong search tabs', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await context.route(HOME_URL, route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html><body>
      <div class="parse-popup"><a id="strong" href="https://www.blueletterbible.org/lexicon/g25/kjv/tr/0-1/">Strong's G25</a></div>
    </body></html>`
  }));
  await page.goto(HOME_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  const sourceUrl = page.url();

  for (let click = 0; click < 2; click += 1) {
    await page.locator('#strong').click();
    await expect.poll(async () => {
      const tabs = await getBlbTabs(extensionWorker);
      return {
        lexicon: tabs.filter(tab => /\/lexicon\/g25(?:\/|$)/i.test(new URL(tab.url || tab.pendingUrl || 'https://invalid/').pathname)).length,
        search: tabs.filter(tab => {
          const url = new URL(tab.url || tab.pendingUrl || 'https://invalid/');
          return url.pathname.toLowerCase() === '/search/search.cfm' &&
            (url.searchParams.get('Criteria') || '').toLowerCase() === 'g25';
        }).length
      };
    }, { timeout: 10000 }).toEqual({ lexicon: 1, search: 1 });
    if (click === 0) {
      // BLB can shorten the same entry URL after its first navigation.
      await page.locator('#strong').evaluate(link => {
        link.href = 'https://www.blueletterbible.org/lexicon/g25/';
      });
    }
    await expect(page).toHaveURL(sourceUrl);
  }
});
