const { test, expect } = require('./fixtures');

// Both tests share the worker-scoped extension context and storage. Keep their
// opposite master-toggle states from racing each other.
test.describe.configure({ mode: 'serial' });

const HOME_URL = 'https://www.blueletterbible.org/';
const BVERSE_URL = 'https://www.blueletterbible.org/lexicon/g25/kjv/tr/0-1/';
const NOWRAP_URL = 'https://www.blueletterbible.org/lexicon/g3056/kjv/tr/0-1/';

async function waitForBlbRuntimeBundle(extensionWorker, page) {
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.scripting.getRegisteredContentScripts()).some(script =>
      (script.matches || []).includes('https://www.blueletterbible.org/*') &&
      (script.js || []).includes('content.js')
    )
  ), {timeout:15000}).toBe(true);
  const tabId = await extensionWorker.evaluate(async url =>
    (await chrome.tabs.query({url}))[0]?.id, page.url()
  );
  expect(Number.isInteger(tabId)).toBe(true);
  await expect.poll(async () => extensionWorker.evaluate(async id => {
    const [probe] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => globalThis.__blbSuiteContentScriptLoadedV2 === true
    });
    return probe?.result === true;
  }, tabId), {timeout:15000}).toBe(true);
}

async function serveBlbFixture(context) {
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html><head><title>BLB verse-link fixture</title></head><body>
      <div id="bVerse_1">
        <a id="verse-in-bverse" href="${BVERSE_URL}">Strong's G25</a>
        <a id="verse-in-bverse-self" target="_self" href="${BVERSE_URL}">Strong's G25 original self target</a>
      </div>
      <a id="nowrap-link" class="nowrap" href="${NOWRAP_URL}">Strong's G3056</a>
      <h3>The Deity of Jesus Christ</h3>
      <a id="range-cross-reference" class="nowrap" href="https://www.blueletterbible.org/kjv/gen/1/1-31/">Gen 1:1—2:3</a>
    </body></html>`
  }));
}

test('enabled Suite targets bVerse links and routes ordinary nowrap links through the background', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await serveBlbFixture(context);
  await page.goto(HOME_URL, { waitUntil: 'domcontentloaded' });
  await waitForBlbRuntimeBundle(extensionWorker, page);

  await expect(page.locator('#verse-in-bverse')).toHaveAttribute('target', '_blank');
  await expect(page.locator('#verse-in-bverse-self')).toHaveAttribute('target', '_blank');

  await page.evaluate(url => {
    const container = document.createElement('div');
    container.id = 'bVerse_2';
    container.innerHTML = '<a id="dynamic-bverse-link" href="' + url + '">Strong\'s G3056</a>';
    document.body.appendChild(container);
  }, NOWRAP_URL);
  await expect(page.locator('#dynamic-bverse-link')).toHaveAttribute('target', '_blank');

  // Adding an anchor inside an already-existing bVerse container must process
  // its ancestor container, not only descendants of the added anchor.
  await page.evaluate(url => {
    const link = document.createElement('a');
    link.id = 'nested-dynamic-bverse-link';
    link.href = url;
    link.textContent = "Nested dynamic Strong's link";
    document.querySelector('#bVerse_1').appendChild(link);
  }, NOWRAP_URL);
  await expect(page.locator('#nested-dynamic-bverse-link')).toHaveAttribute('target', '_blank');

  const sourceUrl = page.url();
  const tabsBefore = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({ url: 'https://www.blueletterbible.org/*' })).map(tab => tab.id)
  );
  await page.locator('#nowrap-link').click();

  await expect.poll(async () => extensionWorker.evaluate(async previousIds => {
    const tabs = await chrome.tabs.query({ url: 'https://www.blueletterbible.org/*' });
    return tabs.some(tab =>
      !previousIds.includes(tab.id) &&
      new URL(tab.url || tab.pendingUrl || '').pathname === '/lexicon/g3056/kjv/tr/0-1/'
    );
  }, tabsBefore), { timeout: 10000 }).toBe(true);
  expect(page.url()).toBe(sourceUrl);
});

test('a BLB verse link clicked in the same task as insertion opens a new tab', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await serveBlbFixture(context);
  await page.goto(HOME_URL, { waitUntil: 'domcontentloaded' });
  await waitForBlbRuntimeBundle(extensionWorker, page);

  // Insert and click before the MutationObserver callback or its scheduled
  // animation frame can assign target="_blank". The capture listener must
  // establish the target synchronously before the browser's default action.
  const popupPromise = context.waitForEvent('page');
  await page.evaluate(url => {
    const link = document.createElement('a');
    link.id = 'same-task-bverse-link';
    link.href = url;
    link.textContent = "Immediate Strong's link";
    document.querySelector('#bVerse_1').appendChild(link);
    link.click();
  }, BVERSE_URL);
  const destination = await popupPromise;
  await expect(destination).toHaveURL(BVERSE_URL);
  await destination.close();
});

test('global Suite OFF leaves bVerse targets and ordinary nowrap navigation unchanged', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await serveBlbFixture(context);
  await page.goto(HOME_URL, { waitUntil: 'domcontentloaded' });
  await waitForBlbRuntimeBundle(extensionWorker, page);
  // Prove the active document first receives the enabled bVerse-link target
  // behavior, then turn the Suite OFF and require the same document to restore
  // the link's native target without a manual reload.
  await expect(page.locator('#verse-in-bverse')).toHaveAttribute('target', '_blank');
  await extensionStorage.set({ masterEnabled: false });
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({ masterEnabled: true })).masterEnabled
  )).toBe(false);
  await expect(page.locator('#verse-in-bverse')).not.toHaveAttribute('target', '_blank');
  await expect(page.locator('#verse-in-bverse-self')).toHaveAttribute('target', '_self');

  // Re-enable and disable again in the same document to verify both refresh
  // directions, including restoration of the site's original target.
  await extensionStorage.set({ masterEnabled: true });
  await expect(page.locator('#verse-in-bverse')).toHaveAttribute('target', '_blank');
  await expect(page.locator('#verse-in-bverse-self')).toHaveAttribute('target', '_blank');
  await extensionStorage.set({ masterEnabled: false });
  await expect(page.locator('#verse-in-bverse')).not.toHaveAttribute('target', '_blank');
  await expect(page.locator('#verse-in-bverse-self')).toHaveAttribute('target', '_self');

  const sourceTabs = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({ url: 'https://www.blueletterbible.org/*' })).map(tab => ({ id: tab.id, url: tab.url }))
  );
  const sourceTab = sourceTabs.find(tab => tab.url === HOME_URL);
  expect(sourceTab).toBeTruthy();

  await page.locator('#nowrap-link').click();
  await expect(page).toHaveURL(NOWRAP_URL);

  await expect.poll(async () => extensionWorker.evaluate(async sourceId =>
    (await chrome.tabs.query({ url: 'https://www.blueletterbible.org/*' })).some(tab =>
      tab.id === sourceId && new URL(tab.url || tab.pendingUrl || '').pathname === '/lexicon/g3056/kjv/tr/0-1/'
    ), sourceTab.id), { timeout: 10000 }).toBe(true);
});


test('a bVerse link clicked before settings resolve opens through the background when enabled', async ({
  page, context, extensionWorker, extensionStorage
}) => {
  await extensionStorage.set({masterEnabled:true});
  await serveBlbFixture(context);
  await page.goto(HOME_URL, {waitUntil:'domcontentloaded'});
  const tabId = await extensionWorker.evaluate(async sourceUrl =>
    (await chrome.tabs.query({url:'https://www.blueletterbible.org/*'}))
      .find(tab => (tab.url || tab.pendingUrl) === sourceUrl)?.id,
  HOME_URL);
  expect(Number.isInteger(tabId)).toBe(true);

  const result = await extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target:{tabId:id}, world:'ISOLATED',
      func:async () => {
        const state = {enabled:false,opened:[]};
        let resolveSettings;
        const pendingSettings = new Promise(resolve => { resolveSettings = resolve; });
        const navigation = globalThis.BLBVerseLinkNavigationModule.initialize({
          BLB_HOSTNAME:'blueletterbible.org',
          isSuiteEnabledNow:() => state.enabled,
          isModifiedLinkActivation:() => false,
          openBlbDestinationFromContent:url => {
            state.opened.push(url);
            return Promise.resolve(true);
          },
          suiteSettingsReadyPromise:pendingSettings
        });
        const link = document.getElementById('verse-in-bverse');
        const earlyEvent = new MouseEvent('click',{bubbles:true,cancelable:true,view:window});
        link.dispatchEvent(earlyEvent);
        const earlyClickPrevented = earlyEvent.defaultPrevented;
        const earlyOpened = [...state.opened];
        state.enabled = true;
        resolveSettings();
        await new Promise(resolve => setTimeout(resolve, 0));
        const openedAfterSettings = [...state.opened];
        navigation.cleanup();
        return {earlyClickPrevented,earlyOpened,openedAfterSettings};
      }
    });
    return injected.result;
  }, tabId);

  expect(result.earlyClickPrevented).toBe(true);
  expect(result.earlyOpened).toEqual([]);
  expect(result.openedAfterSettings).toEqual([BVERSE_URL]);
});

test('BLB links are not intercepted until the master setting is ready', async ({
  page, context, extensionWorker, extensionStorage
}) => {
  await extensionStorage.set({masterEnabled:true});
  await serveBlbFixture(context);
  await page.goto(HOME_URL, {waitUntil:'domcontentloaded'});
  const tabId = await extensionWorker.evaluate(async sourceUrl =>
    (await chrome.tabs.query({url:'https://www.blueletterbible.org/*'}))
      .find(tab => (tab.url || tab.pendingUrl) === sourceUrl)?.id,
  HOME_URL);
  expect(Number.isInteger(tabId)).toBe(true);

  const result = await extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target:{tabId:id}, world:'ISOLATED',
      func:async () => {
        const state = {enabled:false,opened:[]};
        let resolveSettings;
        const pendingSettings = new Promise(resolve => { resolveSettings = resolve; });
        const navigation = globalThis.BLBVerseLinkNavigationModule.initialize({
          BLB_HOSTNAME:'blueletterbible.org',
          isSuiteEnabledNow:() => state.enabled,
          isModifiedLinkActivation:() => false,
          openBlbDestinationFromContent:url => state.opened.push(url),
          suiteSettingsReadyPromise:pendingSettings
        });
        const link = document.getElementById('range-cross-reference');
        const earlyEvent = new MouseEvent('click',{bubbles:true,cancelable:true,view:window});
        link.dispatchEvent(earlyEvent);
        const earlyClickPrevented = earlyEvent.defaultPrevented;
        const earlyOpened = [...state.opened];
        state.enabled = true;
        resolveSettings();
        await new Promise(resolve => setTimeout(resolve, 0));
        const readyEvent = new MouseEvent('click',{bubbles:true,cancelable:true,view:window});
        link.dispatchEvent(readyEvent);
        const readyClickPrevented = readyEvent.defaultPrevented;
        const readyOpened = [...state.opened];
        navigation.cleanup();
        return {earlyClickPrevented,earlyOpened,readyClickPrevented,readyOpened};
      }
    });
    return injected.result;
  }, tabId);

  expect(result.earlyClickPrevented).toBe(false);
  expect(result.earlyOpened).toEqual([]);
  expect(result.readyClickPrevented).toBe(true);
  expect(result.readyOpened).toEqual([
    'https://www.blueletterbible.org/kjv/gen/1/1-31/'
  ]);
});

test('verse-link navigation registry releases removed links and restores them before reinsertion', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await serveBlbFixture(context);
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
        const NativeMap = globalThis.Map;
        let trackedMap = null;
        globalThis.Map = class AuditTrackedMap extends NativeMap {
          constructor(...args) { super(...args); trackedMap = this; }
        };
        let instance;
        try {
          instance = globalThis.BLBVerseLinkNavigationModule.initialize({
            BLB_HOSTNAME: 'blueletterbible.org',
            isSuiteEnabledNow: () => true,
            isModifiedLinkActivation: () => false,
            openBlbDestinationFromContent: () => {},
            suiteSettingsReadyPromise: Promise.resolve()
          });
        } finally {
          globalThis.Map = NativeMap;
        }
        if (!trackedMap || !instance) throw new Error('Could not capture verse-link registry');
        const baselineSize = trackedMap.size;
        const container = document.createElement('div');
        container.id = 'bVerse_retention_audit';
        const links = [];
        for (let index = 0; index < 24; index++) {
          const link = document.createElement('a');
          link.href = 'https://www.blueletterbible.org/lexicon/g' + (index + 1) + '/';
          if (index === 0) link.setAttribute('target', '_self');
          link.textContent = 'Strong ' + (index + 1);
          container.appendChild(link);
          links.push(link);
        }
        document.body.appendChild(container);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const registrySizeAfterInsert = trackedMap.size;
        const markedAfterInsert = links.filter(link => link.getAttribute('target') === '_blank').length;
        container.remove();
        await new Promise(resolve => setTimeout(resolve, 0));
        const registrySizeAfterRemoval = trackedMap.size;
        const detachedReferencesRetained = links.filter(link => trackedMap.has(link)).length;
        const originalTargetsRestored = links.every((link, index) =>
          link.getAttribute('target') === (index === 0 ? '_self' : null)
        );
        document.body.appendChild(container);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const registrySizeAfterReinsert = trackedMap.size;
        const targetsRestoredAfterReinsert = links.every(link => link.getAttribute('target') === '_blank');
        instance.cleanup();
        return {
          linkCount: links.length, baselineSize, registrySizeAfterInsert,
          markedAfterInsert, registrySizeAfterRemoval, detachedReferencesRetained,
          originalTargetsRestored, registrySizeAfterReinsert, targetsRestoredAfterReinsert
        };
      }
    });
    return injected.result;
  }, tabId);

  expect(measurement.linkCount).toBe(24);
  expect(measurement.registrySizeAfterInsert).toBe(measurement.baselineSize + 24);
  expect(measurement.markedAfterInsert).toBe(24);
  expect(measurement.registrySizeAfterRemoval).toBe(measurement.baselineSize);
  expect(measurement.detachedReferencesRetained).toBe(0);
  expect(measurement.originalTargetsRestored).toBe(true);
  expect(measurement.registrySizeAfterReinsert).toBe(measurement.baselineSize + 24);
  expect(measurement.targetsRestoredAfterReinsert).toBe(true);
});

test('ordinary nowrap links navigate to their destination when background opening fails', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  await serveBlbFixture(context);
  await page.goto(HOME_URL,{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(1000);
  const tabId=await extensionWorker.evaluate(async url =>
    (await chrome.tabs.query({url}))[0]?.id, HOME_URL);
  expect(Number.isInteger(tabId)).toBe(true);
  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},world:'ISOLATED',func:() => Object.defineProperty(chrome.runtime,'sendMessage',{
      configurable:true,value:() => Promise.reject(new Error('simulated runtime disconnect'))
    })
  }),tabId);
  await page.locator('#nowrap-link').click();
  await expect(page).toHaveURL(NOWRAP_URL);
});


test('verse-link pending fallback is canceled when its listener is replaced', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  await serveBlbFixture(context);
  await page.goto(HOME_URL,{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(1000);
  const tabId=await extensionWorker.evaluate(async url =>
    (await chrome.tabs.query({url}))[0]?.id, HOME_URL);
  expect(Number.isInteger(tabId)).toBe(true);

  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},world:'ISOLATED',func:() => {
      globalThis.__blbVerseFallbackResolvers = [];
      globalThis.__blbVerseFallbackSendMessageDescriptor =
        Object.getOwnPropertyDescriptor(chrome.runtime,'sendMessage');
      Object.defineProperty(chrome.runtime,'sendMessage',{
        configurable:true,
        value:() => new Promise(resolve => globalThis.__blbVerseFallbackResolvers.push(resolve))
      });
    }
  }),tabId);

  await page.locator('#nowrap-link').click();
  await expect.poll(async () => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => globalThis.__blbVerseFallbackResolvers?.length || 0
    });
    return result.result;
  },tabId)).toBe(1);

  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},world:'ISOLATED',func:() => {
      globalThis.BLBVerseLinkNavigationModule.initialize({
        BLB_HOSTNAME:'blueletterbible.org',
        isSuiteEnabledNow:() => true,
        isModifiedLinkActivation:() => false,
        openBlbDestinationFromContent:() => Promise.resolve(true),
        suiteSettingsReadyPromise:Promise.resolve()
      });
      for (const resolve of globalThis.__blbVerseFallbackResolvers.splice(0)) {
        resolve({ok:false});
      }
      const descriptor = globalThis.__blbVerseFallbackSendMessageDescriptor;
      if (descriptor) Object.defineProperty(chrome.runtime,'sendMessage',descriptor);
      else delete chrome.runtime.sendMessage;
      delete globalThis.__blbVerseFallbackSendMessageDescriptor;
    }
  }),tabId);

  await page.waitForTimeout(500);
  await expect(page).toHaveURL(HOME_URL);
});

  page, context, extensionWorker, extensionStorage
}) => {
  await extensionStorage.set({masterEnabled:true});
  await serveBlbFixture(context);
  await page.goto(HOME_URL, {waitUntil:'domcontentloaded'});
  const tabId = await extensionWorker.evaluate(async sourceUrl =>
    (await chrome.tabs.query({url:'https://www.blueletterbible.org/*'}))
      .find(tab => (tab.url || tab.pendingUrl) === sourceUrl)?.id,
  HOME_URL);
  expect(Number.isInteger(tabId)).toBe(true);

  const result = await extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target:{tabId:id}, world:'ISOLATED',
      func:async () => {
        const state = {enabled:false,opened:[]};
        let resolveSettings;
        const pendingSettings = new Promise(resolve => { resolveSettings = resolve; });
        const navigation = globalThis.BLBVerseLinkNavigationModule.initialize({
          BLB_HOSTNAME:'blueletterbible.org',
          isSuiteEnabledNow:() => state.enabled,
          isModifiedLinkActivation:() => false,
          openBlbDestinationFromContent:url => state.opened.push(url),
          suiteSettingsReadyPromise:pendingSettings
        });
        const link = document.getElementById('range-cross-reference');
        const earlyEvent = new MouseEvent('click',{bubbles:true,cancelable:true,view:window});
        link.dispatchEvent(earlyEvent);
        const earlyClickPrevented = earlyEvent.defaultPrevented;
        const earlyOpened = [...state.opened];
        state.enabled = true;
        resolveSettings();
        await new Promise(resolve => setTimeout(resolve, 0));
        const readyEvent = new MouseEvent('click',{bubbles:true,cancelable:true,view:window});
        link.dispatchEvent(readyEvent);
        const readyClickPrevented = readyEvent.defaultPrevented;
        const readyOpened = [...state.opened];
        navigation.cleanup();
        return {earlyClickPrevented,earlyOpened,readyClickPrevented,readyOpened};
      }
    });
    return injected.result;
  }, tabId);

  expect(result.earlyClickPrevented).toBe(false);
  expect(result.earlyOpened).toEqual([]);
  expect(result.readyClickPrevented).toBe(true);
  expect(result.readyOpened).toEqual([
    'https://www.blueletterbible.org/kjv/gen/1/1-31/'
  ]);
});

test('verse-link navigation registry releases removed links and restores them before reinsertion', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({ masterEnabled: true });
  await serveBlbFixture(context);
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
        const NativeMap = globalThis.Map;
        let trackedMap = null;
        globalThis.Map = class AuditTrackedMap extends NativeMap {
          constructor(...args) { super(...args); trackedMap = this; }
        };
        let instance;
        try {
          instance = globalThis.BLBVerseLinkNavigationModule.initialize({
            BLB_HOSTNAME: 'blueletterbible.org',
            isSuiteEnabledNow: () => true,
            isModifiedLinkActivation: () => false,
            openBlbDestinationFromContent: () => {},
            suiteSettingsReadyPromise: Promise.resolve()
          });
        } finally {
          globalThis.Map = NativeMap;
        }
        if (!trackedMap || !instance) throw new Error('Could not capture verse-link registry');
        const baselineSize = trackedMap.size;
        const container = document.createElement('div');
        container.id = 'bVerse_retention_audit';
        const links = [];
        for (let index = 0; index < 24; index++) {
          const link = document.createElement('a');
          link.href = 'https://www.blueletterbible.org/lexicon/g' + (index + 1) + '/';
          if (index === 0) link.setAttribute('target', '_self');
          link.textContent = 'Strong ' + (index + 1);
          container.appendChild(link);
          links.push(link);
        }
        document.body.appendChild(container);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const registrySizeAfterInsert = trackedMap.size;
        const markedAfterInsert = links.filter(link => link.getAttribute('target') === '_blank').length;
        container.remove();
        await new Promise(resolve => setTimeout(resolve, 0));
        const registrySizeAfterRemoval = trackedMap.size;
        const detachedReferencesRetained = links.filter(link => trackedMap.has(link)).length;
        const originalTargetsRestored = links.every((link, index) =>
          link.getAttribute('target') === (index === 0 ? '_self' : null)
        );
        document.body.appendChild(container);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const registrySizeAfterReinsert = trackedMap.size;
        const targetsRestoredAfterReinsert = links.every(link => link.getAttribute('target') === '_blank');
        instance.cleanup();
        return {
          linkCount: links.length, baselineSize, registrySizeAfterInsert,
          markedAfterInsert, registrySizeAfterRemoval, detachedReferencesRetained,
          originalTargetsRestored, registrySizeAfterReinsert, targetsRestoredAfterReinsert
        };
      }
    });
    return injected.result;
  }, tabId);

  expect(measurement.linkCount).toBe(24);
  expect(measurement.registrySizeAfterInsert).toBe(measurement.baselineSize + 24);
  expect(measurement.markedAfterInsert).toBe(24);
  expect(measurement.registrySizeAfterRemoval).toBe(measurement.baselineSize);
  expect(measurement.detachedReferencesRetained).toBe(0);
  expect(measurement.originalTargetsRestored).toBe(true);
  expect(measurement.registrySizeAfterReinsert).toBe(measurement.baselineSize + 24);
  expect(measurement.targetsRestoredAfterReinsert).toBe(true);
});

test('ordinary nowrap links navigate to their destination when background opening fails', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  await serveBlbFixture(context);
  await page.goto(HOME_URL,{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(1000);
  const tabId=await extensionWorker.evaluate(async url =>
    (await chrome.tabs.query({url}))[0]?.id, HOME_URL);
  expect(Number.isInteger(tabId)).toBe(true);
  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},world:'ISOLATED',func:() => Object.defineProperty(chrome.runtime,'sendMessage',{
      configurable:true,value:() => Promise.reject(new Error('simulated runtime disconnect'))
    })
  }),tabId);
  await page.locator('#nowrap-link').click();
  await expect(page).toHaveURL(NOWRAP_URL);
});


test('verse-link pending fallback is canceled when its listener is replaced', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({masterEnabled:true});
  await serveBlbFixture(context);
  await page.goto(HOME_URL,{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(1000);
  const tabId=await extensionWorker.evaluate(async url =>
    (await chrome.tabs.query({url}))[0]?.id, HOME_URL);
  expect(Number.isInteger(tabId)).toBe(true);

  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},world:'ISOLATED',func:() => {
      globalThis.__blbVerseFallbackResolvers = [];
      globalThis.__blbVerseFallbackSendMessageDescriptor =
        Object.getOwnPropertyDescriptor(chrome.runtime,'sendMessage');
      Object.defineProperty(chrome.runtime,'sendMessage',{
        configurable:true,
        value:() => new Promise(resolve => globalThis.__blbVerseFallbackResolvers.push(resolve))
      });
    }
  }),tabId);

  await page.locator('#nowrap-link').click();
  await expect.poll(async () => extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},world:'ISOLATED',
      func:() => globalThis.__blbVerseFallbackResolvers?.length || 0
    });
    return result.result;
  },tabId)).toBe(1);

  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},world:'ISOLATED',func:() => {
      globalThis.BLBVerseLinkNavigationModule.initialize({
        BLB_HOSTNAME:'blueletterbible.org',
        isSuiteEnabledNow:() => true,
        isModifiedLinkActivation:() => false,
        openBlbDestinationFromContent:() => Promise.resolve(true),
        suiteSettingsReadyPromise:Promise.resolve()
      });
      for (const resolve of globalThis.__blbVerseFallbackResolvers.splice(0)) {
        resolve({ok:false});
      }
      const descriptor = globalThis.__blbVerseFallbackSendMessageDescriptor;
      if (descriptor) Object.defineProperty(chrome.runtime,'sendMessage',descriptor);
      else delete chrome.runtime.sendMessage;
      delete globalThis.__blbVerseFallbackSendMessageDescriptor;
    }
  }),tabId);

  await page.waitForTimeout(500);
  await expect(page).toHaveURL(HOME_URL);
});
