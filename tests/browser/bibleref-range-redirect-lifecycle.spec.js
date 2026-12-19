const { test, expect } = require('./fixtures');

test('enabling global redirects activates BibleRef visible-range routing on an already-open tab', async ({
  page,
  extensionStorage,
  extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{}
  });

  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>BibleRef range redirect test</title></head><body><main>Article</main></body></html>'
  }));
  await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>BLB destination</title></head><body>BLB</body></html>'
  }));

  await page.goto('https://example.com/article', {waitUntil:'domcontentloaded'});
  const sourceTabId = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    return tab?.id;
  });
  const rangeHandlerLoaded = async () => extensionWorker.evaluate(async tabId => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId},
      world:'ISOLATED',
      func:() => globalThis.__blbSuiteBibleRefRangeRedirectReady === true
    });
    return result?.result === true;
  }, sourceTabId);

  expect(await rangeHandlerLoaded()).toBe(false);

  const readCoreBundleEvaluationCount = () => extensionWorker.evaluate(async tabId => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId},
      world:'ISOLATED',
      func:() => Number(globalThis.__blbSuiteContentBundleEvaluationCountV1 || 0)
    });
    return result?.result ?? 0;
  }, sourceTabId);
  const coreBundleEvaluationCountBeforeRedirectEnable = await readCoreBundleEvaluationCount();

  // This storage change must activate the redirect-only content scripts in
  // tabs that were already open when the global redirect setting was OFF.
  await extensionStorage.set({redirectEnabled:true});
  await expect.poll(rangeHandlerLoaded, {timeout:10000}).toBe(true);

  // Redirect-only activation must not evaluate the core classic-script
  // dependency bundle in addition to whatever was already resident.
  expect(await readCoreBundleEvaluationCount())
    .toBe(coreBundleEvaluationCountBeforeRedirectEnable);

  await page.evaluate(() => {
    const link = document.createElement('a');
    link.id = 'bibleref-visible-range';
    link.href = 'https://www.bibleref.com/John/3/John-3-16.html';
    link.target = '_blank';
    link.textContent = 'John 3:16-17';
    document.body.appendChild(link);
  });

  await page.locator('#bibleref-visible-range').click();

  await expect.poll(() => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const destination = tabs.find(tab =>
      /blueletterbible\.org/i.test(tab.url || tab.pendingUrl || '') &&
      /\/kjv\/jhn\/3\/16-17\//i.test(tab.url || tab.pendingUrl || '')
    );
    return destination?.url || destination?.pendingUrl || '';
  }), {timeout:10000}).toContain('/kjv/jhn/3/16-17/');

  const result = await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const destination = tabs.find(tab =>
      /blueletterbible\.org/i.test(tab.url || tab.pendingUrl || '') &&
      /\/kjv\/jhn\/3\/16-17\//i.test(tab.url || tab.pendingUrl || '')
    );
    return destination ? {
      url:destination.url || destination.pendingUrl,
      title:destination.title || ''
    } : null;
  });

  expect(result).not.toBeNull();
  expect(new URL(result.url).pathname).toBe('/kjv/jhn/3/16-17/');
});


test('BibleRef range handler remains available but inert across OFF and ON changes in the same document', async ({
  page,
  extensionStorage,
  extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{}
  });

  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>BibleRef toggle-cycle source</title></head><body><a id="bibleref-toggle-cycle" target="_blank" href="https://www.bibleref.com/John/3/John-3-16.html">John 3:16-17</a></body></html>'
  }));
  await page.route('https://www.bibleref.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Original BibleRef destination</title></head><body>Original destination</body></html>'
  }));
  await page.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>BLB destination</title></head><body>BLB</body></html>'
  }));

  await page.goto('https://example.com/toggle-cycle', {waitUntil:'domcontentloaded'});
  const sourceTabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  const rangeHandlerLoaded = () => extensionWorker.evaluate(async tabId => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId},
      world:'ISOLATED',
      func:() => globalThis.__blbSuiteBibleRefRangeRedirectReady === true
    });
    return result?.result === true;
  }, sourceTabId);
  await expect.poll(rangeHandlerLoaded, {timeout:10000}).toBe(true);

  // OFF must stop interception without destroying the document-lifetime
  // listener: the same already-open document must be able to reactivate on ON.
  await extensionStorage.set({redirectEnabled:false});
  const originalPopupPromise = page.waitForEvent('popup');
  await page.locator('#bibleref-toggle-cycle').click();
  const originalPopup = await originalPopupPromise;
  await expect(originalPopup).toHaveURL(/bibleref\.com\/John\/3\/John-3-16\.html/);
  await originalPopup.close();
  expect(await rangeHandlerLoaded()).toBe(true);

  await extensionStorage.set({redirectEnabled:true});
  await page.locator('#bibleref-toggle-cycle').click();
  await expect.poll(() => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const destination = tabs.find(tab =>
      /blueletterbible\.org/i.test(tab.url || tab.pendingUrl || '') &&
      /\/kjv\/jhn\/3\/16-17\//i.test(tab.url || tab.pendingUrl || '')
    );
    return destination?.url || destination?.pendingUrl || '';
  }), {timeout:10000}).toContain('/kjv/jhn/3/16-17/');
});


test('redirectEnabled storage changes install and remove the two BLB DNR fallback rules', async ({
  extensionStorage,
  extensionWorker
}) => {
  await extensionStorage.set({masterEnabled:true,redirectEnabled:false});

  const readRuleIds = () => extensionWorker.evaluate(async () =>
    (await chrome.declarativeNetRequest.getDynamicRules())
      .map(rule => rule.id)
      .sort((a,b) => a-b)
  );

  await expect.poll(readRuleIds).toEqual([]);

  await extensionStorage.set({redirectEnabled:true});
  await expect.poll(readRuleIds).toEqual([1,2]);

  const enabledRules = await extensionWorker.evaluate(async () =>
    chrome.declarativeNetRequest.getDynamicRules()
  );
  expect(enabledRules).toHaveLength(2);
  expect(enabledRules.every(rule =>
    rule.action?.type === 'redirect' &&
    rule.condition?.resourceTypes?.includes('main_frame')
  )).toBe(true);

  await extensionStorage.set({redirectEnabled:false});
  await expect.poll(readRuleIds).toEqual([]);
});


test('BibleRef range link falls back to its original destination when runtime messaging rejects', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{}
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>BibleRef fallback source</title></head><body><a id="bibleref-fallback" href="https://www.bibleref.com/John/3/John-3-16.html">John 3:16-17</a></body></html>'
  }));
  await page.route('https://www.bibleref.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Original BibleRef destination</title></head><body>Original destination</body></html>'
  }));
  await page.goto('https://example.com/fallback', {waitUntil:'domcontentloaded'});

  const sourceTabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [{result}] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => globalThis.__blbSuiteBibleRefRangeRedirectReady === true
    });
    return result === true;
  }, sourceTabId), {timeout:15000}).toBe(true);
  await extensionWorker.evaluate(async tabId => {
    await chrome.scripting.executeScript({
      target:{tabId},
      world:'ISOLATED',
      func:() => {
        Object.defineProperty(chrome.runtime, 'sendMessage', {
          configurable:true,
          value:() => Promise.reject(new Error('simulated runtime message disconnect'))
        });
      }
    });
  }, sourceTabId);
  await page.locator('#bibleref-fallback').click();

  await expect(page).toHaveURL(/bibleref\.com\/John\/3\/John-3-16\.html/);
  await expect(page).toHaveTitle('Original BibleRef destination');
});



test('BibleRef range link falls back when runtime messaging throws synchronously', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{}
  });
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>BibleRef synchronous fallback source</title></head><body><a id="bibleref-sync-fallback" href="https://www.bibleref.com/John/3/John-3-16.html">John 3:16-17</a></body></html>'
  }));
  await page.route('https://www.bibleref.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Original BibleRef destination</title></head><body>Original destination</body></html>'
  }));
  await page.goto('https://example.com/synchronous-fallback', {waitUntil:'domcontentloaded'});

  const sourceTabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id
  );
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [{result}] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => globalThis.__blbSuiteBibleRefRangeRedirectReady === true
    });
    return result === true;
  }, sourceTabId), {timeout:15000}).toBe(true);
  await extensionWorker.evaluate(async tabId => {
    await chrome.scripting.executeScript({
      target:{tabId},
      world:'ISOLATED',
      func:() => {
        Object.defineProperty(chrome.runtime, 'sendMessage', {
          configurable:true,
          value:() => { throw new Error('simulated synchronous extension-context failure'); }
        });
      }
    });
  }, sourceTabId);
  await page.locator('#bibleref-sync-fallback').click();

  await expect(page).toHaveURL(/bibleref\.com\/John\/3\/John-3-16\.html/);
  await expect(page).toHaveTitle('Original BibleRef destination');
});

test('BibleRef fallback does not override a newer same-document route change', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({masterEnabled:true,redirectEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{}});
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,contentType:'text/html',
    body:'<!doctype html><html><body><a id="bibleref-stale" href="https://www.bibleref.com/John/3/John-3-16.html">John 3:16-17</a></body></html>'
  }));
  await page.goto('https://example.com/stale-bibleref', {waitUntil:'domcontentloaded'});
  const tabId=await extensionWorker.evaluate(async () => (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id);
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [{result}] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => globalThis.__blbSuiteBibleRefRangeRedirectReady === true
    });
    return result === true;
  }, tabId), {timeout:15000}).toBe(true);
  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({target:{tabId:id},world:'ISOLATED',func:() => {
    globalThis.__rejectDelayedRedirect = null;
    Object.defineProperty(chrome.runtime,'sendMessage',{configurable:true,value:() => new Promise((_,reject) => {
      globalThis.__rejectDelayedRedirect=reject;
    })});
  }}),tabId);
  await page.locator('#bibleref-stale').click();
  await expect.poll(() => extensionWorker.evaluate(async tabId => {
    const [{result}] = await chrome.scripting.executeScript({target:{tabId},world:'ISOLATED',func:() => typeof globalThis.__rejectDelayedRedirect});
    return result;
  }, tabId)).toBe('function');
  await page.evaluate(() => history.pushState({},'', '/newer-user-route'));
  await extensionWorker.evaluate(async tabId => chrome.scripting.executeScript({
    target:{tabId},world:'ISOLATED',func:() => globalThis.__rejectDelayedRedirect(new Error('late disconnect'))
  }), tabId);
  await expect(page).toHaveURL('https://example.com/newer-user-route');
});

test('ScriptTagger fallback does not override a newer same-document route change', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({masterEnabled:true,redirectEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{}});
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,contentType:'text/html',
    body:'<!doctype html><html><body><a id="scripttagger-stale" class="BLBST_a" href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a></body></html>'
  }));
  await page.goto('https://example.com/stale-scripttagger', {waitUntil:'domcontentloaded'});
  const tabId=await extensionWorker.evaluate(async () => (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id);
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [{result}] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => globalThis.__blbSuiteScriptTaggerRedirectReady === true
    });
    return result === true;
  }, tabId), {timeout:15000}).toBe(true);
  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({target:{tabId:id},world:'ISOLATED',func:() => {
    globalThis.__rejectDelayedRedirect = null;
    Object.defineProperty(chrome.runtime,'sendMessage',{configurable:true,value:() => new Promise((_,reject) => {
      globalThis.__rejectDelayedRedirect=reject;
    })});
  }}),tabId);
  await page.locator('#scripttagger-stale').click();
  await expect.poll(() => extensionWorker.evaluate(async tabId => {
    const [{result}] = await chrome.scripting.executeScript({target:{tabId},world:'ISOLATED',func:() => typeof globalThis.__rejectDelayedRedirect});
    return result;
  }, tabId)).toBe('function');
  await page.evaluate(() => history.pushState({},'', '/newer-user-route'));
  await extensionWorker.evaluate(async tabId => chrome.scripting.executeScript({
    target:{tabId},world:'ISOLATED',func:() => globalThis.__rejectDelayedRedirect(new Error('late disconnect'))
  }), tabId);
  await expect(page).toHaveURL('https://example.com/newer-user-route');
});


test('BibleRef fallback does not override a newer click in the same document', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({masterEnabled:true,redirectEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{}});
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,contentType:'text/html',
    body:'<!doctype html><html><body><a id="bibleref-pending" href="https://www.bibleref.com/John/3/John-3-16.html">John 3:16-17</a><button id="newer-click">Stay here</button></body></html>'
  }));
  await page.goto('https://example.com/stale-bibleref-click', {waitUntil:'domcontentloaded'});
  const tabId=await extensionWorker.evaluate(async () => (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id);
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [{result}] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => globalThis.__blbSuiteBibleRefRangeRedirectReady === true
    });
    return result === true;
  }, tabId), {timeout:15000}).toBe(true);
  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({target:{tabId:id},world:'ISOLATED',func:() => {
    globalThis.__rejectDelayedRedirect = null;
    Object.defineProperty(chrome.runtime,'sendMessage',{configurable:true,value:() => new Promise((_,reject) => {
      globalThis.__rejectDelayedRedirect=reject;
    })});
  }}),tabId);
  await page.locator('#bibleref-pending').click();
  await page.locator('#newer-click').click();
  await extensionWorker.evaluate(async tabId => chrome.scripting.executeScript({
    target:{tabId},world:'ISOLATED',func:() => globalThis.__rejectDelayedRedirect(new Error('late disconnect'))
  }), tabId);
  await expect(page).toHaveURL('https://example.com/stale-bibleref-click');
});

test('ScriptTagger fallback does not override a newer click in the same document', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({masterEnabled:true,redirectEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{}});
  await page.route('https://example.com/**', route => route.fulfill({
    status:200,contentType:'text/html',
    body:'<!doctype html><html><body><a id="scripttagger-pending" class="BLBST_a" href="https://www.blueletterbible.org/kjv/jhn/3/16/">John 3:16</a><button id="newer-click">Stay here</button></body></html>'
  }));
  await page.goto('https://example.com/stale-scripttagger-click', {waitUntil:'domcontentloaded'});
  const tabId=await extensionWorker.evaluate(async () => (await chrome.tabs.query({active:true,currentWindow:true}))[0]?.id);
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [{result}] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => globalThis.__blbSuiteScriptTaggerRedirectReady === true
    });
    return result === true;
  }, tabId), {timeout:15000}).toBe(true);
  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({target:{tabId:id},world:'ISOLATED',func:() => {
    globalThis.__rejectDelayedRedirect = null;
    Object.defineProperty(chrome.runtime,'sendMessage',{configurable:true,value:() => new Promise((_,reject) => {
      globalThis.__rejectDelayedRedirect=reject;
    })});
  }}),tabId);
  await page.locator('#scripttagger-pending').click();
  await page.locator('#newer-click').click();
  await extensionWorker.evaluate(async tabId => chrome.scripting.executeScript({
    target:{tabId},world:'ISOLATED',func:() => globalThis.__rejectDelayedRedirect(new Error('late disconnect'))
  }), tabId);
  await expect(page).toHaveURL('https://example.com/stale-scripttagger-click');
});
