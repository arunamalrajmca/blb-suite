const { test, expect } = require('./fixtures');

test('a real MV3 service-worker termination is recovered by a content-script selection request', async ({ page, context, extensionStorage, extensionWorker, extensionId }) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{}
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => !!document.documentElement);

  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  // Install a one-shot bridge in the content script's isolated world before
  // terminating the worker. The later page event makes that resident content
  // script call the real chrome.runtime.sendMessage API after worker shutdown.
  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => {
        document.addEventListener('blb-suite-test-wake-worker', async () => {
          document.documentElement.dataset.blbServiceWorkerWakeEvent = 'received';
          try {
            const response = await Promise.race([
              new Promise((resolve, reject) => {
                chrome.runtime.sendMessage({
                  type:'blbSuiteOpenSelectionText',
                  requestId:'e2e-real-worker-wake-john-3-16',
                  text:'John 3:16',
                  contextualReferenceResolved:true
                }, result => {
                  if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                    return;
                  }
                  resolve(result ?? null);
                });
              }),
              new Promise(resolve => setTimeout(() => resolve({__timeout:true}), 8000))
            ]);
            document.documentElement.dataset.blbServiceWorkerWakeResult = JSON.stringify(response ?? null);
          } catch (error) {
            document.documentElement.dataset.blbServiceWorkerWakeResult = JSON.stringify({
              __error:String(error?.stack || error)
            });
          }
        }, {once:true});
      }
    });
  }, tabId);

  const browser = context.browser();
  expect(browser, 'persistent context must expose its Chromium browser').not.toBeNull();
  const cdp = await browser.newBrowserCDPSession();
  try {
    await cdp.send('Target.setDiscoverTargets', {discover:true});
    const {targetInfos} = await cdp.send('Target.getTargets');
    const workerTarget = targetInfos.find(target =>
      target.type === 'service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    );
    expect(workerTarget, 'extension service-worker target must be discoverable').toBeTruthy();

    const closed = await cdp.send('Target.closeTarget', {targetId:workerTarget.targetId});
    expect(closed.success).toBe(true);

    await expect.poll(async () => {
      const {targetInfos:currentTargets} = await cdp.send('Target.getTargets');
      return currentTargets.some(target => target.targetId === workerTarget.targetId);
    }, {timeout:5000}).toBe(false);

    await page.evaluate(() => document.dispatchEvent(new Event('blb-suite-test-wake-worker')));
    await page.waitForFunction(() =>
      document.documentElement.dataset.blbServiceWorkerWakeEvent === 'received'
    , null, {timeout:3000});

    await page.waitForFunction(() => {
      return Object.prototype.hasOwnProperty.call(
        document.documentElement.dataset,
        'blbServiceWorkerWakeResult'
      );
    }, null, {timeout:10000});
    const response = await page.evaluate(() =>
      JSON.parse(document.documentElement.dataset.blbServiceWorkerWakeResult)
    );
    expect(response).toMatchObject({ok:true});

    // The original service-worker target was confirmed closed above. A
    // successful response to this real runtime message proves Chromium woke
    // a fresh worker to dispatch and complete the selection request.
  } finally {
    await cdp.detach();
  }
});


test('a real Chrome alarm wakes a terminated MV3 worker and auto-stops an inactive Study recording', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  // The test intentionally leaves the worker stopped until its 65-second alarm is due.
  // Allow the alarm event and persisted-state assertion to complete beyond Playwright's 60s default.
  test.setTimeout(150000);
  await extensionStorage.set({
    masterEnabled:true,
    studyAutoStopMinutes:5
  });
  const topic = 'MV3 alarm wake regression ' + Date.now();
  const normalizedTopic = topic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');
  const started = await extensionWorker.evaluate(value =>
    startStudyTopicFromPopup(value, 'Preserve this note across worker wake'), topic
  );
  expect(started).toMatchObject({ok:true, recording:true, topic:normalizedTopic});

  await extensionStorage.set({
    studyLastActivityAt:Date.now() - 6 * 60 * 1000
  });
  // Replace the normal periodic alarm with a one-shot alarm far enough in the
  // future to first prove that the worker has terminated. Chrome may clamp
  // short alarm delays to its minimum; the test waits for the actual alarm
  // event rather than calling checkStudyAutoStop directly.
  await extensionWorker.evaluate(() => chrome.alarms.create(STUDY_AUTOSTOP_ALARM, {
    when:Date.now() + 65000
  }));
  const alarm = await extensionWorker.evaluate(() =>
    chrome.alarms.get(STUDY_AUTOSTOP_ALARM)
  );
  expect(alarm).toBeTruthy();

  const browser = context.browser();
  expect(browser, 'persistent context must expose its Chromium browser').not.toBeNull();
  const cdp = await browser.newBrowserCDPSession();
  let observer;
  try {
    await cdp.send('Target.setDiscoverTargets', {discover:true});
    const {targetInfos} = await cdp.send('Target.getTargets');
    const workerTarget = targetInfos.find(target =>
      target.type === 'service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    );
    expect(workerTarget, 'extension service-worker target must be discoverable').toBeTruthy();

    const closed = await cdp.send('Target.closeTarget', {targetId:workerTarget.targetId});
    expect(closed.success).toBe(true);
    await expect.poll(async () => {
      const {targetInfos:currentTargets} = await cdp.send('Target.getTargets');
      return currentTargets.some(target => target.targetId === workerTarget.targetId);
    }, {timeout:5000}).toBe(false);

    // Let the one-shot alarm become due while no extension page is open to
    // restart the worker. Only then open the storage observer; loading popup
    // UI before termination can itself wake/retain the worker and invalidate
    // the lifecycle assertion.
    await new Promise(resolve => setTimeout(resolve, 70000));
    observer = await context.newPage();
    await observer.goto('chrome-extension://' + extensionId + '/popup.html');

    // A storage-only read from the extension page observes the alarm handler's
    // result without issuing a runtime message to wake the worker.
    await expect.poll(async () => observer.evaluate(async expectedTopic => {
      const data = await chrome.storage.local.get({
        currentStudySessionId:null,
        studyPauseReason:'',
        studyPausedTopic:'',
        studySessions:[]
      });
      return {
        stopped:data.currentStudySessionId === null,
        reason:data.studyPauseReason,
        topic:data.studyPausedTopic,
        note:data.studySessions.some(session => session.title === expectedTopic &&
          session.notes.includes('Preserve This Note Across Worker Wake'))
      };
    }, normalizedTopic), {timeout:50000, intervals:[250,500,1000,2000]}).toEqual({
      stopped:true,
      reason:'inactivity',
      topic:normalizedTopic,
      note:true
    });
  } finally {
    await cdp.detach();
    if (observer) await observer.close();
  }
});

test('a real MV3 service-worker termination is recovered by an actual Double-click selection', async ({
  page, context, extensionStorage, extensionId
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{'example.com':true}
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await page.evaluate(() => {
    const target=document.createElement('p');
    target.id='double-click-worker-wake-reference';
    target.textContent='John 3:16';
    document.body.appendChild(target);
  });
  await page.waitForTimeout(500);

  const browser=context.browser();
  expect(browser, 'persistent context must expose its Chromium browser').not.toBeNull();
  const cdp=await browser.newBrowserCDPSession();
  try {
    await cdp.send('Target.setDiscoverTargets',{discover:true});
    const {targetInfos}=await cdp.send('Target.getTargets');
    const workerTarget=targetInfos.find(target =>
      target.type==='service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    );
    expect(workerTarget,'extension service-worker target must be discoverable').toBeTruthy();

    // Chrome can acknowledge Target.closeTarget before the worker target is
    // actually gone. Reissue the close while observing the same target within
    // the original five-second termination budget; do not extend the deadline.
    const destroyedTargets=new Set();
    cdp.on('Target.targetDestroyed', ({targetId}) => destroyedTargets.add(targetId));
    await expect.poll(async () => {
      const {targetInfos:current}=await cdp.send('Target.getTargets');
      const stillRunning=current.some(target => target.targetId===workerTarget.targetId);
      if (stillRunning && !destroyedTargets.has(workerTarget.targetId)) {
        await cdp.send('Target.closeTarget',{targetId:workerTarget.targetId});
      }
      return stillRunning && !destroyedTargets.has(workerTarget.targetId);
    },{timeout:5000}).toBe(false);

    // This is the real page gesture and the dedicated Double-click message
    // path, not a direct call into the background handler.
    await page.locator('#double-click-worker-wake-reference').dblclick();

    await expect.poll(async () => {
      const {targetInfos:current}=await cdp.send('Target.getTargets');
      return current.some(target =>
        target.type==='page' &&
        (() => { try { const url=new URL(target.url); return url.hostname==='www.blueletterbible.org' && url.pathname==='/kjv/jhn/3/16/'; } catch (_) { return false; } })()
      );
    },{timeout:15000,intervals:[100,200,500,1000]}).toBe(true);

    const {targetInfos:recoveredTargets}=await cdp.send('Target.getTargets');
    const recoveredWorker=recoveredTargets.find(target =>
      target.type==='service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    );
    expect(recoveredWorker,'Double-click must wake the extension service worker').toBeTruthy();
  } finally {
    await cdp.detach();
  }
});

test('a real MV3 service-worker termination is recovered by the Alt+B command message', async ({
  page, context, extensionStorage, extensionWorker, extensionId
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{}
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await page.evaluate(() => {
    const target=document.createElement('p');
    target.id='alt-b-worker-wake-reference';
    target.textContent='John 3:16';
    document.body.appendChild(target);
    const range=document.createRange();
    range.selectNodeContents(target);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });

  const tabId=await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);

  // The registered Alt+B command uses this runtime message to hand the
  // current page selection to the service worker. Install a one-shot bridge
  // before termination so the same message can be sent after the worker dies.
  await extensionWorker.evaluate(async id => {
    await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => {
        window.addEventListener('blb-suite-test-alt-b-wake', async () => {
          const response=await new Promise((resolve,reject) => {
            chrome.runtime.sendMessage({type:'blbSuiteOpenCurrentSelection'}, result => {
              if(chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
              resolve(result ?? null);
            });
          });
          document.documentElement.dataset.blbAltBWorkerWakeResult=JSON.stringify(response);
        },{once:true});
      }
    });
  },tabId);

  const browser=context.browser();
  expect(browser,'persistent context must expose its Chromium browser').not.toBeNull();
  const cdp=await browser.newBrowserCDPSession();
  try {
    await cdp.send('Target.setDiscoverTargets',{discover:true});
    const {targetInfos}=await cdp.send('Target.getTargets');
    const workerTarget=targetInfos.find(target =>
      target.type==='service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    );
    expect(workerTarget,'extension service-worker target must be discoverable').toBeTruthy();

    // Chrome can acknowledge Target.closeTarget before the worker target is
    // actually gone. Reissue the close while observing the same target within
    // the original five-second termination budget; do not extend the deadline.
    const destroyedTargets=new Set();
    cdp.on('Target.targetDestroyed', ({targetId}) => destroyedTargets.add(targetId));
    await expect.poll(async () => {
      const {targetInfos:current}=await cdp.send('Target.getTargets');
      const stillRunning=current.some(target => target.targetId===workerTarget.targetId);
      if (stillRunning && !destroyedTargets.has(workerTarget.targetId)) {
        await cdp.send('Target.closeTarget',{targetId:workerTarget.targetId});
      }
      return stillRunning && !destroyedTargets.has(workerTarget.targetId);
    },{timeout:5000}).toBe(false);

    // Send the exact runtime handoff used by the registered Alt+B command.
    await page.evaluate(() => window.dispatchEvent(new Event('blb-suite-test-alt-b-wake')));

    await page.waitForFunction(() =>
      Object.prototype.hasOwnProperty.call(
        document.documentElement.dataset,'blbAltBWorkerWakeResult'
      ),null,{timeout:10000}
    );
    const response=await page.evaluate(() =>
      JSON.parse(document.documentElement.dataset.blbAltBWorkerWakeResult)
    );
    expect(response).toMatchObject({ok:true});

    const {targetInfos:recoveredTargets}=await cdp.send('Target.getTargets');
    expect(recoveredTargets.some(target =>
      target.type==='page' &&
      (() => {
        try {
          const url=new URL(target.url);
          return url.hostname==='www.blueletterbible.org' &&
            url.pathname==='/kjv/jhn/3/16/';
        } catch (_) { return false; }
      })()
    ),'Alt+B command handoff must open the expected BLB passage').toBe(true);
    expect(recoveredTargets.some(target =>
      target.type==='service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    ),'Alt+B command handoff must wake the extension service worker').toBe(true);
  } finally {
    await cdp.detach();
  }
});

test('a real MV3 service-worker termination is recovered by the actual Floating Show on BLB action', async ({
  page, context, extensionStorage, extensionId
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{}
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const target=document.createElement('p');
    target.id='floating-button-worker-wake-reference';
    target.textContent='John 3:16';
    document.body.appendChild(target);
    const range=document.createRange();
    range.selectNodeContents(target);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  });

  const floatingButton=page.locator('#blb-suite-page-selection-button');
  await expect(floatingButton).toBeVisible({timeout:10000});

  const browser=context.browser();
  expect(browser,'persistent context must expose its Chromium browser').not.toBeNull();
  const cdp=await browser.newBrowserCDPSession();
  try {
    await cdp.send('Target.setDiscoverTargets',{discover:true});
    const {targetInfos}=await cdp.send('Target.getTargets');
    const workerTarget=targetInfos.find(target =>
      target.type==='service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    );
    expect(workerTarget,'extension service-worker target must be discoverable').toBeTruthy();

    const closed=await cdp.send('Target.closeTarget',{targetId:workerTarget.targetId});
    expect(closed.success).toBe(true);
    await expect.poll(async () => {
      const {targetInfos:current}=await cdp.send('Target.getTargets');
      return current.some(target => target.targetId===workerTarget.targetId);
    },{timeout:5000}).toBe(false);

    // Click the real floating control after the worker is confirmed stopped.
    // Its content-script message must wake a fresh worker and open the passage.
    await floatingButton.click();

    await expect.poll(async () => {
      const {targetInfos:current}=await cdp.send('Target.getTargets');
      return current.some(target =>
        target.type==='page' &&
        (() => {
          try {
            const url=new URL(target.url);
            return url.hostname==='www.blueletterbible.org' &&
              url.pathname==='/kjv/jhn/3/16/';
          } catch (_) { return false; }
        })()
      );
    },{timeout:15000,intervals:[100,200,500,1000]}).toBe(true);

    const {targetInfos:recoveredTargets}=await cdp.send('Target.getTargets');
    const recoveredWorker=recoveredTargets.find(target =>
      target.type==='service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    );
    expect(recoveredWorker,'Floating Show on BLB must wake the extension service worker').toBeTruthy();  } finally {
    await cdp.detach();
  }
});


test('a real MV3 service-worker termination is recovered by navigation on a configured site', async ({
  page, context, extensionStorage, extensionId
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{}
  });
  await page.goto('https://example.com/?blb-worker-recovery=initial', {waitUntil:'domcontentloaded'});

  const selectReferenceAndShowFloatingAction = async () => {
    await page.evaluate(() => {
      const target=document.createElement('p');
      target.id='navigation-worker-wake-reference';
      target.textContent='John 3:16';
      document.body.appendChild(target);
      const range=document.createRange();
      range.selectNodeContents(target);
      const selection=window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
    });
    await expect(page.locator('#blb-suite-page-selection-button')).toBeVisible({timeout:10000});
  };

  // The floating action is selection-dependent: first prove that the site's
  // saved Show on BLB preference is active before terminating the worker.
  await selectReferenceAndShowFloatingAction();

  const browser=context.browser();
  expect(browser,'persistent context must expose its Chromium browser').not.toBeNull();
  const cdp=await browser.newBrowserCDPSession();
  try {
    await cdp.send('Target.setDiscoverTargets',{discover:true});
    const {targetInfos}=await cdp.send('Target.getTargets');
    const workerTarget=targetInfos.find(target =>
      target.type==='service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    );
    expect(workerTarget,'extension service-worker target must be discoverable').toBeTruthy();

    const closed=await cdp.send('Target.closeTarget',{targetId:workerTarget.targetId});
    expect(closed.success).toBe(true);
    await expect.poll(async () => {
      const {targetInfos:current}=await cdp.send('Target.getTargets');
      return current.some(target => target.targetId===workerTarget.targetId);
    },{timeout:5000}).toBe(false);

    // A real top-level navigation emits tabs.onUpdated while the extension
    // worker is stopped. Verify that this event wakes a fresh worker before
    // exercising the selection-dependent content-script UI on the new page.
    await page.goto('https://example.com/?blb-worker-recovery=navigated', {waitUntil:'domcontentloaded'});
    await expect.poll(async () => {
      const {targetInfos:current}=await cdp.send('Target.getTargets');
      return current.some(target =>
        target.type==='service_worker' &&
        target.url.startsWith(`chrome-extension://${extensionId}/`)
      );
    },{timeout:15000,intervals:[100,200,500,1000]}).toBe(true);

    await selectReferenceAndShowFloatingAction();
  } finally {
    await cdp.detach();
  }
});

test('a replaced MV3 tab migrates extension-owned destination and MultiVerse state', async ({extensionWorker}) => {
  const result = await extensionWorker.evaluate(async () => {
    const addedTabId = 940001;
    const removedTabId = 940002;
    const logicalKey = 'lifecycle-replaced-tab-test';
    const scriptTaggerKey = 'script-tagger|lifecycle-replaced-tab-test';
    const storageKeys = ['blbSuiteMultiVerseTabSets', 'blbSuitePendingMultiVerseRefsByTab'];
    const previousStorage = await chrome.storage.local.get(storageKeys);
    const hadTracked = Object.prototype.hasOwnProperty.call(previousStorage, storageKeys[0]);
    const hadPending = Object.prototype.hasOwnProperty.call(previousStorage, storageKeys[1]);
    const previousLogical = blbLogicalTabRegistry.get(logicalKey);
    const hadLogical = blbLogicalTabRegistry.has(logicalKey);
    const previousIntentional = intentionalNewBlbTabs.has(removedTabId);
    const previousScriptTagger = scriptTaggerDestinationTabs.get(scriptTaggerKey);
    const hadScriptTagger = scriptTaggerDestinationTabs.has(scriptTaggerKey);
    const previousGetLiveTabById = getLiveTabById;

    const currentRef = {book:'John', chapter:3, from:16, to:16};
    const retainedRef = {book:'Acts', chapter:2, from:1, to:1};
    const migratedRef = {book:'Romans', chapter:8, from:1, to:2};
    try {
      // This test uses synthetic tab IDs to exercise state migration without
      // opening browser tabs. Treat the destination as live for the new
      // post-migration liveness guard.
      getLiveTabById = async tabId => tabId === addedTabId
        ? {id:addedTabId,url:'https://example.com/'}
        : previousGetLiveTabById(tabId);
      blbLogicalTabRegistry.set(logicalKey, removedTabId);
      intentionalNewBlbTabs.add(removedTabId);
      scriptTaggerDestinationTabs.set(scriptTaggerKey, removedTabId);
      await chrome.storage.local.set({
        blbSuiteMultiVerseTabSets: {
          [String(removedTabId)]: {destination:'multiverse', batch:3}
        },
        blbSuitePendingMultiVerseRefsByTab: {
          [String(removedTabId)]: [currentRef, migratedRef],
          [String(addedTabId)]: [currentRef, retainedRef]
        }
      });

      await handleReplacedTabIdentity(addedTabId, removedTabId);
      const stored = await chrome.storage.local.get(storageKeys);
      return {
        logicalTabId: blbLogicalTabRegistry.get(logicalKey),
        intentionalNew: intentionalNewTabState(),
        scriptTaggerTabId: scriptTaggerDestinationTabs.get(scriptTaggerKey),
        tracked: stored.blbSuiteMultiVerseTabSets,
        pending: stored.blbSuitePendingMultiVerseRefsByTab
      };
      function intentionalNewTabState() {
        return intentionalNewBlbTabs.has(addedTabId) && !intentionalNewBlbTabs.has(removedTabId);
      }
    } finally {
      getLiveTabById = previousGetLiveTabById;
      if (hadLogical) blbLogicalTabRegistry.set(logicalKey, previousLogical);
      else blbLogicalTabRegistry.delete(logicalKey);
      if (previousIntentional) intentionalNewBlbTabs.add(removedTabId);
      else intentionalNewBlbTabs.delete(removedTabId);
      intentionalNewBlbTabs.delete(addedTabId);
      if (hadScriptTagger) scriptTaggerDestinationTabs.set(scriptTaggerKey, previousScriptTagger);
      else scriptTaggerDestinationTabs.delete(scriptTaggerKey);
      if (hadTracked) await chrome.storage.local.set({blbSuiteMultiVerseTabSets:previousStorage.blbSuiteMultiVerseTabSets});
      else await chrome.storage.local.remove(storageKeys[0]);
      if (hadPending) await chrome.storage.local.set({blbSuitePendingMultiVerseRefsByTab:previousStorage.blbSuitePendingMultiVerseRefsByTab});
      else await chrome.storage.local.remove(storageKeys[1]);
    }
  });

  expect(result.logicalTabId).toBe(940001);
  expect(result.intentionalNew).toBe(true);
  expect(result.scriptTaggerTabId).toBe(940001);
  expect(result.tracked).toEqual({
    '940001': {destination:'multiverse', batch:3}
  });
  expect(result.pending).toEqual({
    '940001': [
      {book:'John', chapter:3, from:16, to:16},
      {book:'Acts', chapter:2, from:1, to:1},
      {book:'Romans', chapter:8, from:1, to:2}
    ]
  });
});
  
test('replaced-tab recovery initializes the real surviving document', async ({
  context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{'example.com':true}
  });
  const sourcePage = await context.newPage();
  const destinationPage = await context.newPage();
  await sourcePage.goto('https://example.com/?replacement-source=1', {waitUntil:'domcontentloaded'});
  await destinationPage.goto('https://example.com/?replacement-destination=1', {waitUntil:'domcontentloaded'});
  const [sourceTabId,destinationTabId] = await Promise.all([
    extensionWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({url:'https://example.com/*'});
      return tabs.find(tab => tab.url.includes('replacement-source=1'))?.id ?? null;
    }),
    extensionWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({url:'https://example.com/*'});
      return tabs.find(tab => tab.url.includes('replacement-destination=1'))?.id ?? null;
    })
  ]);
  expect(Number.isInteger(sourceTabId)).toBe(true);
  expect(Number.isInteger(destinationTabId)).toBe(true);
  expect(destinationTabId).not.toBe(sourceTabId);

  try {
    // Exercise migration and activation against a live destination tab. This
    // does not synthesize Chrome's tabs.onReplaced event.
    await extensionWorker.evaluate(async ({sourceId,destinationId}) => {
      await handleReplacedTabIdentity(destinationId,sourceId);
    }, {sourceId:sourceTabId,destinationId:destinationTabId});

    await expect.poll(() => contentScriptLoaded(extensionWorker,destinationTabId), {
      message:'replacement recovery must initialize the surviving document, not merely request activation'
    }).toMatchObject({fileExecuted:true,initialized:true,doubleClickBound:true});
  } finally {
    await Promise.all([
      sourcePage.close().catch(() => {}),
      destinationPage.close().catch(() => {})
    ]);
    await extensionStorage.set({
      pageSelectionButtonSites:{'example.com':false},
      doubleClickBlbSites:{'example.com':false}
    });
    await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations().catch(() => {}));
  }
});


test('closing multiple MultiVerse tabs concurrently removes every persisted tab record', async ({extensionWorker}) => {
  const result = await extensionWorker.evaluate(async () => {
    const keys = ['blbSuiteMultiVerseTabSets', 'blbSuitePendingMultiVerseRefsByTab'];
    const previous = await chrome.storage.local.get(keys);
    const hadTracked = Object.prototype.hasOwnProperty.call(previous, keys[0]);
    const hadPending = Object.prototype.hasOwnProperty.call(previous, keys[1]);
    const sentinelId = '940099';
    const created = [];
    try {
      const first = await chrome.tabs.create({url:'about:blank', active:false});
      const second = await chrome.tabs.create({url:'about:blank', active:false});
      created.push(first.id, second.id);
      const firstId = String(first.id);
      const secondId = String(second.id);
      await chrome.storage.local.set({
        blbSuiteMultiVerseTabSets: {
          [firstId]: {key:'concurrent-close-first', batch:1},
          [secondId]: {key:'concurrent-close-second', batch:2},
          [sentinelId]: {key:'unrelated-live-tab', batch:3}
        },
        blbSuitePendingMultiVerseRefsByTab: {
          [firstId]: [{book:'John', chapter:3, from:16, to:16}],
          [secondId]: [{book:'Romans', chapter:8, from:1, to:2}],
          [sentinelId]: [{book:'Acts', chapter:2, from:1, to:1}]
        }
      });

      await Promise.all(created.map(tabId => chrome.tabs.remove(tabId)));
      const deadline = Date.now() + 5000;
      let stored;
      do {
        stored = await chrome.storage.local.get(keys);
        const tracked = stored.blbSuiteMultiVerseTabSets || {};
        const pending = stored.blbSuitePendingMultiVerseRefsByTab || {};
        if (!tracked[firstId] && !tracked[secondId] && !pending[firstId] && !pending[secondId]) break;
        await new Promise(resolve => setTimeout(resolve, 25));
      } while (Date.now() < deadline);

      return {
        tracked: stored.blbSuiteMultiVerseTabSets,
        pending: stored.blbSuitePendingMultiVerseRefsByTab,
        removedIds: created
      };
    } finally {
      await Promise.all(created.map(tabId => chrome.tabs.remove(tabId).catch(() => {})));
      if (hadTracked) await chrome.storage.local.set({blbSuiteMultiVerseTabSets:previous.blbSuiteMultiVerseTabSets});
      else await chrome.storage.local.remove(keys[0]);
      if (hadPending) await chrome.storage.local.set({blbSuitePendingMultiVerseRefsByTab:previous.blbSuitePendingMultiVerseRefsByTab});
      else await chrome.storage.local.remove(keys[1]);
    }
  });

  expect(result.tracked).toEqual({
    '940099': {key:'unrelated-live-tab', batch:3}
  });
  expect(result.pending).toEqual({
    '940099': [{book:'Acts', chapter:2, from:1, to:1}]
  });
});


test('content-script requests are rejected when their originating document navigates during authorization', async ({
  page, context, extensionWorker, extensionStorage
}) => {
  await extensionStorage.set({masterEnabled:true});
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><body><p>BLB message lifecycle fixture</p></body></html>'
  }));
  await page.goto('https://www.blueletterbible.org/', {waitUntil:'domcontentloaded'});
  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.id
  );
  expect(Number.isInteger(tabId)).toBe(true);
  const originalDocumentId = await extensionWorker.evaluate(async id => {
    const [result] = await chrome.scripting.executeScript({
      target:{tabId:id},
      func:() => true
    });
    return result.documentId;
  }, tabId);
  expect(originalDocumentId).toBeTruthy();

  await extensionWorker.evaluate(documentId => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    globalThis.__blbMessageLifecycleTest = {
      started:false,
      authorizationFinished:false,
      liveDocumentResult:null,
      targetDocumentId:documentId,
      recordCalls:0,
      release,
      originalPermissionCheck:hasSelectionActionPermissionForTab,
      originalRecordStudyRefs:recordStudyRefs,
      originalLiveDocumentCheck:isLiveContentScriptSenderDocument
    };
    hasSelectionActionPermissionForTab = async () => {
      globalThis.__blbMessageLifecycleTest.started = true;
      await gate;
      globalThis.__blbMessageLifecycleTest.authorizationFinished = true;
      return true;
    };
    isLiveContentScriptSenderDocument = async sender => {
      const result = await globalThis.__blbMessageLifecycleTest.originalLiveDocumentCheck(sender);
      if (sender.documentId === globalThis.__blbMessageLifecycleTest.targetDocumentId) {
        globalThis.__blbMessageLifecycleTest.liveDocumentResult = result;
      }
      return result;
    };
    recordStudyRefs = async refs => {
      globalThis.__blbMessageLifecycleTest.recordCalls += 1;
      return refs.length;
    };
  }, originalDocumentId);

  try {
    await extensionWorker.evaluate(async id => {
      await chrome.scripting.executeScript({
        target:{tabId:id},
        world:'ISOLATED',
        func:() => {
          void chrome.runtime.sendMessage({
            type:'blbSuiteCaptureStudyRefs',
            refs:[{book:'John',chapter:3,from:16,to:16}]
          }).then(response => {
            document.documentElement.dataset.blbStaleDocumentMessageResponse = JSON.stringify(response);
          }).catch(error => {
            document.documentElement.dataset.blbStaleDocumentMessageResponse = String(error);
          });
          return true;
        }
      });
    }, tabId);

    await expect.poll(() => extensionWorker.evaluate(() =>
      globalThis.__blbMessageLifecycleTest.started
    )).toBe(true);

    // Reload the same URL while the background permission check is held.
    // The URL and tab ID remain unchanged, but the original document ID does not.
    await page.reload({waitUntil:'domcontentloaded'});
    await extensionWorker.evaluate(() => globalThis.__blbMessageLifecycleTest.release());

    await expect.poll(() => extensionWorker.evaluate(() =>
      globalThis.__blbMessageLifecycleTest.liveDocumentResult
    )).toBe(false);
    const outcome = await extensionWorker.evaluate(() => ({
      authorizationFinished:globalThis.__blbMessageLifecycleTest.authorizationFinished,      liveDocumentResult:globalThis.__blbMessageLifecycleTest.liveDocumentResult,
      recordCalls:globalThis.__blbMessageLifecycleTest.recordCalls
    }));
    expect(outcome).toEqual({
      authorizationFinished:true,
      liveDocumentResult:false,
      recordCalls:0
    });
  } finally {
    await extensionWorker.evaluate(() => {
      const state = globalThis.__blbMessageLifecycleTest;
      if (!state) return;
      hasSelectionActionPermissionForTab = state.originalPermissionCheck;
      recordStudyRefs = state.originalRecordStudyRefs;
      isLiveContentScriptSenderDocument = state.originalLiveDocumentCheck;
      delete globalThis.__blbMessageLifecycleTest;
    });
  }
});

test('content-script messages from subframes are rejected even when the frame has a live document', async ({
  page, context, extensionWorker, extensionStorage
}) => {
  await extensionStorage.set({masterEnabled:true});
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><body><iframe src="https://www.blueletterbible.org/frame"></iframe></body></html>'
  }));
  await page.goto('https://www.blueletterbible.org/', {waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => document.querySelector('iframe')?.contentDocument?.readyState === 'complete');
  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.id
  );
  const frames = await extensionWorker.evaluate(async id =>
    chrome.scripting.executeScript({
      target:{tabId:id,allFrames:true},
      func:() => ({isTop:window.top===window,href:location.href})
    }), tabId);
  const frame = frames.find(result => result.frameId !== 0);
  expect(frame?.documentId).toBeTruthy();

  const authorized = await extensionWorker.evaluate(async ({id,url,frameId,documentId}) =>
    isAuthorizedContentScriptSender({
      id:chrome.runtime.id,
      tab:{id,url},
      url,
      frameId,
      documentId
    }), {
      id:tabId,
      url:'https://www.blueletterbible.org/frame',
      frameId:frame.frameId,
      documentId:frame.documentId
    }
  );
  expect(authorized).toBe(false);
});

test('asynchronous content-script handlers keep sendResponse open until delayed work completes', async ({
  page, context, extensionWorker, extensionStorage
}) => {
  await extensionStorage.set({masterEnabled:true});
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><body><p>Async response fixture</p></body></html>'
  }));
  await page.goto('https://www.blueletterbible.org/', {waitUntil:'domcontentloaded'});
  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.id
  );

  await extensionWorker.evaluate(() => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    globalThis.__blbAsyncResponseTest = {
      started:false,
      release,
      originalRecordStudyRefs:recordStudyRefs
    };
    recordStudyRefs = async refs => {
      globalThis.__blbAsyncResponseTest.started = true;
      await gate;
      return refs.length;
    };
  });

  try {
    await extensionWorker.evaluate(async id => {
      await chrome.scripting.executeScript({
        target:{tabId:id},
        world:'ISOLATED',
        func:() => {
          void chrome.runtime.sendMessage({
            type:'blbSuiteCaptureStudyRefs',
            sessionId:'async-response-session',
            refs:[{book:'John',chapter:3,from:16,to:16}]
          }).then(response => {
            document.documentElement.dataset.blbAsyncResponseResult = JSON.stringify(response);
          }).catch(error => {
            document.documentElement.dataset.blbAsyncResponseResult = String(error);
          });
          return true;
        }
      });
    }, tabId);

    await expect.poll(() => extensionWorker.evaluate(() =>
      globalThis.__blbAsyncResponseTest.started
    )).toBe(true);
    await page.waitForTimeout(100);
    expect(await page.locator('html').getAttribute('data-blb-async-response-result')).toBeNull();

    await extensionWorker.evaluate(() => globalThis.__blbAsyncResponseTest.release());
    await expect.poll(() => page.locator('html').getAttribute('data-blb-async-response-result'))
      .toEqual(JSON.stringify({ok:true,added:1,stale:false}));
  } finally {
    await extensionWorker.evaluate(() => {
      const state = globalThis.__blbAsyncResponseTest;
      if (!state) return;
      recordStudyRefs = state.originalRecordStudyRefs;
      delete globalThis.__blbAsyncResponseTest;
    });
  }
});


test('every asynchronous message type has an explicit trusted sender category', async ({extensionWorker}) => {
  const result = await extensionWorker.evaluate(() => ({
    unclassified:Array.from(ASYNC_MESSAGE_TYPES).filter(type =>
      !EXTENSION_PAGE_MESSAGE_SOURCES.has(type) && !CONTENT_SCRIPT_MESSAGE_TYPES.has(type)
    ),
    popupMessageAccepted:isAuthorizedExtensionPageMessage(
      {type:'blbSuiteGetStudyUiState'},
      {id:chrome.runtime.id,url:chrome.runtime.getURL('popup.html')}
    ),
    popupMessageRejectedFromWrongPage:isAuthorizedExtensionPageMessage(
      {type:'blbSuiteGetStudyUiState'},
      {id:chrome.runtime.id,url:chrome.runtime.getURL('Tutorial.html')}
    ),
    unregisteredMessageAccepted:isAuthorizedExtensionPageMessage(
      {type:'blbSuiteUnregisteredMessage'},
      {id:chrome.runtime.id,url:chrome.runtime.getURL('popup.html')}
    )
  }));

  expect(result).toEqual({
    unclassified:[],
    popupMessageAccepted:true,
    popupMessageRejectedFromWrongPage:false,
    unregisteredMessageAccepted:false
  });
});


test('content-script requests are rejected when their originating tab closes during authorization', async ({
  page, context, extensionWorker, extensionStorage
}) => {
  await extensionStorage.set({masterEnabled:true});
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><body><p>Closed-tab message lifecycle fixture</p></body></html>'
  }));
  await page.goto('https://www.blueletterbible.org/', {waitUntil:'domcontentloaded'});
  const tabId = await extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.id
  );

  await extensionWorker.evaluate(() => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    globalThis.__blbClosedTabMessageTest = {
      started:false,
      liveDocumentResult:null,
      recordCalls:0,
      release,
      originalPermissionCheck:hasSelectionActionPermissionForTab,
      originalRecordStudyRefs:recordStudyRefs,
      originalLiveDocumentCheck:isLiveContentScriptSenderDocument
    };
    hasSelectionActionPermissionForTab = async () => {
      globalThis.__blbClosedTabMessageTest.started = true;
      await gate;
      return true;
    };
    isLiveContentScriptSenderDocument = async sender => {
      const result = await globalThis.__blbClosedTabMessageTest.originalLiveDocumentCheck(sender);
      globalThis.__blbClosedTabMessageTest.liveDocumentResult = result;
      return result;
    };
    recordStudyRefs = async refs => {
      globalThis.__blbClosedTabMessageTest.recordCalls += 1;
      return refs.length;
    };
  });

  try {
    await extensionWorker.evaluate(async id => {
      await chrome.scripting.executeScript({
        target:{tabId:id},
        world:'ISOLATED',
        func:() => {
          void chrome.runtime.sendMessage({
            type:'blbSuiteCaptureStudyRefs',
            refs:[{book:'John',chapter:3,from:16,to:16}]
          }).catch(() => {});
          return true;
        }
      });
    }, tabId);

    await expect.poll(() => extensionWorker.evaluate(() =>
      globalThis.__blbClosedTabMessageTest.started
    )).toBe(true);
    await page.close();
    await extensionWorker.evaluate(() => globalThis.__blbClosedTabMessageTest.release());

    await expect.poll(() => extensionWorker.evaluate(() =>
      globalThis.__blbClosedTabMessageTest.liveDocumentResult
    )).toBe(false);
    const outcome = await extensionWorker.evaluate(() => ({
      liveDocumentResult:globalThis.__blbClosedTabMessageTest.liveDocumentResult,
      recordCalls:globalThis.__blbClosedTabMessageTest.recordCalls
    }));
    expect(outcome).toEqual({liveDocumentResult:false,recordCalls:0});
  } finally {
    await extensionWorker.evaluate(() => {
      const state = globalThis.__blbClosedTabMessageTest;
      if (!state) return;
      hasSelectionActionPermissionForTab = state.originalPermissionCheck;
      recordStudyRefs = state.originalRecordStudyRefs;
      isLiveContentScriptSenderDocument = state.originalLiveDocumentCheck;
      delete globalThis.__blbClosedTabMessageTest;
    });
  }
});

test('selection request deduplication is scoped to the originating tab and document', async ({extensionWorker}) => {
  const result = await extensionWorker.evaluate(() => {
    const requestId = 'cross-tab-collision-' + Date.now();
    const firstKey = 'request|940101|document-a|' + requestId;
    const secondKey = 'request|940102|document-b|' + requestId;
    const replacementDocumentKey = 'request|940101|document-a-reloaded|' + requestId;
    try {
      return {
        firstTab:shouldAcceptSelectionOpenRequest(940101, 'John 3:16', requestId, 'document-a'),
        secondTab:shouldAcceptSelectionOpenRequest(940102, 'Romans 8:28', requestId, 'document-b'),
        duplicateFirstDocument:shouldAcceptSelectionOpenRequest(940101, 'John 3:16', requestId, 'document-a'),
        replacementDocument:shouldAcceptSelectionOpenRequest(940101, 'John 3:16', requestId, 'document-a-reloaded')
      };
    } finally {
      recentSelectionOpenRequests.delete(firstKey);
      recentSelectionOpenRequests.delete(secondKey);
      recentSelectionOpenRequests.delete(replacementDocumentKey);
    }
  });

  expect(result).toEqual({
    firstTab:true,
    secondTab:true,
    duplicateFirstDocument:false,
    replacementDocument:true
  });
});

test('a terminated worker reconciles stale host registrations and expires pending intents on its next real activation', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  const pattern = 'https://example.com/*';
  const pendingOrigin = 'https://no-permission.example/*';
  const requestId = 'worker-restart-expired-intent-' + Date.now();
  const requestKey = pendingOrigin + '|pageButton';
  const previous = await extensionWorker.evaluate(() => chrome.storage.local.get({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{},
    pendingSiteFeatureToggles:{},
    siteFeaturePreferenceRequestIds:{},
    siteHostAccessRevokedSites:{}
  }));
  let observer;
  let cdp;
  try {
    await extensionStorage.set({
      masterEnabled:true,
      redirectEnabled:false,
      pageSelectionButtonSites:{'example.com':false},
      doubleClickBlbSites:{},
      pendingSiteFeatureToggles:{
        [pendingOrigin]:{
          feature:'pageButton',
          requestedAt:Date.now()-6*60*1000,
          requestId
        }
      },
      siteFeaturePreferenceRequestIds:{[requestKey]:requestId}
    });
    const registrationId = await extensionWorker.evaluate(async value => {      const id = runtimeContentScriptIdForPattern(value);
      await chrome.scripting.registerContentScripts([{
        id,
        matches:[value],
        js:['content.js'],
        runAt:'document_start',
        persistAcrossSessions:true
      }]);
      return id;
    }, pattern);
    await expect.poll(() => extensionWorker.evaluate(async id =>
      (await chrome.scripting.getRegisteredContentScripts({ids:[id]})).length === 1,
      registrationId
    )).toBe(true);

    const browser = context.browser();
    expect(browser, 'persistent context must expose its Chromium browser').not.toBeNull();
    cdp = await browser.newBrowserCDPSession();
    await cdp.send('Target.setDiscoverTargets',{discover:true});
    const {targetInfos} = await cdp.send('Target.getTargets');
    const originalWorker = targetInfos.find(target =>
      target.type==='service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    );
    expect(originalWorker,'extension service-worker target must be discoverable').toBeTruthy();

    const closed = await cdp.send('Target.closeTarget',{targetId:originalWorker.targetId});
    expect(closed.success).toBe(true);
    await expect.poll(async () => {
      const {targetInfos:current} = await cdp.send('Target.getTargets');
      return current.some(target => target.targetId===originalWorker.targetId);
    },{timeout:5000}).toBe(false);

    // A successful response to a real extension-page message proves that
    // Chromium started a worker after the original target was confirmed closed.
    // Do not depend on Playwright's serviceworker event: Chromium can omit that
    // event for a restarted worker in an already-running persistent context.
    observer = await context.newPage();
    await observer.goto(`chrome-extension://${extensionId}/popup.html`);
    const response = await observer.evaluate(() =>
      chrome.runtime.sendMessage({type:'blbSuiteGetStudyUiState'})
    );
    expect(response?.ok).toBe(true);

    // Observe cleanup through the extension page after the real runtime message
    // has woken the worker; this verifies startup recovery without calling its
    // helper directly or relying on a Playwright worker-event notification.
    await expect.poll(() => observer.evaluate(async id => {
      const [registered] = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
      const saved = await chrome.storage.local.get({
        pageSelectionButtonSites:{},
        pendingSiteFeatureToggles:{},
        siteFeaturePreferenceRequestIds:{}
      });
      return {
        registrationPresent:Boolean(registered),
        pagePreference:saved.pageSelectionButtonSites['example.com'],
        pending:saved.pendingSiteFeatureToggles,
        requestIds:saved.siteFeaturePreferenceRequestIds
      };
    },registrationId),{timeout:10000,intervals:[100,250,500,1000]}).toEqual({
      registrationPresent:false,
      pagePreference:false,
      pending:{},
      requestIds:{}
    });
  } finally {
    if (observer) {
      await observer.evaluate(async ({origin,settings}) => {
        const id = runtimeContentScriptIdForPattern(origin);
        await chrome.scripting.unregisterContentScripts({ids:[id]}).catch(() => {});
        await chrome.storage.local.set(settings);
        await chrome.alarms.clear('site-feature-permission-pending-cleanup');
      },{origin:pattern,settings:previous}).catch(() => {});
      await observer.close().catch(() => {});
    } else if (extensionWorker.isClosed?.() !== true) {
      await extensionWorker.evaluate(settings => chrome.storage.local.set(settings),previous).catch(() => {});
    }
    await cdp?.detach().catch(() => {});
  }
});


test('browser restart reconciles persisted host registrations and pending permission intents using the same profile', async ({
  extensionPath
}) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const {chromium} = require('@playwright/test');
  const profilePath = fs.mkdtempSync(path.join(os.tmpdir(),'blb-worker-browser-restart-'));
  const launch = () => chromium.launchPersistentContext(profilePath,{
    channel:'chromium',
    headless:true,
    args:[
      '--headless=new',
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--no-first-run',
      '--no-default-browser-check'
    ]
  });
  let browserContext;
  let restartedContext;
  try {
    browserContext = await launch();
    let [worker] = browserContext.serviceWorkers();
    if (!worker) worker = await browserContext.waitForEvent('serviceworker');
    const extensionId = worker.url().split('/')[2];
    const pattern = 'https://example.com/*';
    const pendingOrigin = 'https://no-permission.example/*';
    const requestId = 'browser-restart-expired-intent-' + Date.now();
    const requestKey = pendingOrigin + '|pageButton';

    const registrationId = await worker.evaluate(async ({value,request,tokenKey,token}) => {
      // This fixture deliberately seeds a stale registration for an opted-out
      // host. Suppress the production storage-change reconciliation only while
      // constructing that persisted pre-restart state; otherwise the normal
      // listener correctly removes the registration before the restart test
      // can exercise startup reconciliation.
      const originalReconcile = reconcileRuntimeContentScriptRegistrations;
      let resolveSeedStorageChange;
      const seedStorageChange = new Promise(resolve => {
        resolveSeedStorageChange = resolve;
      });
      const observeSeedStorageChange = (changes, area) => {
        if (area !== 'local' || !changes.pageSelectionButtonSites) return;
        chrome.storage.onChanged.removeListener(observeSeedStorageChange);
        resolveSeedStorageChange();
      };
      reconcileRuntimeContentScriptRegistrations = () => Promise.resolve();
      chrome.storage.onChanged.addListener(observeSeedStorageChange);
      try {
        await chrome.storage.local.set({
          masterEnabled:true,
          redirectEnabled:false,
          pageSelectionButtonSites:{'example.com':false},
          doubleClickBlbSites:{},
          pendingSiteFeatureToggles:{
            [request]:{
              feature:'pageButton',
              requestedAt:Date.now()-6*60*1000,
              requestId:token
            }
          },
          siteFeaturePreferenceRequestIds:{[tokenKey]:token}
        });
        await seedStorageChange;
        const id = runtimeContentScriptIdForPattern(value);
        await chrome.scripting.registerContentScripts([{
          id,
          matches:[value],
          js:['content.js'],
          runAt:'document_start',
          persistAcrossSessions:true
        }]);
        return id;
      } finally {
        chrome.storage.onChanged.removeListener(observeSeedStorageChange);
        reconcileRuntimeContentScriptRegistrations = originalReconcile;
      }
    },{value:pattern,request:pendingOrigin,tokenKey:requestKey,token:requestId});
    await expect.poll(() => worker.evaluate(async id =>
      (await chrome.scripting.getRegisteredContentScripts({ids:[id]})).length===1,
      registrationId
    )).toBe(true);

    // Close the whole browser context, not just its worker. The explicit user
    // data directory is reused below to exercise persisted Chrome state.
    await browserContext.close();
    browserContext = null;

    restartedContext = await launch();
    let [restartedWorker] = restartedContext.serviceWorkers();
    if (!restartedWorker) restartedWorker = await restartedContext.waitForEvent('serviceworker');
    expect(restartedWorker.url().split('/')[2]).toBe(extensionId);

    await expect.poll(() => restartedWorker.evaluate(async id => {
      const [registered] = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
      const saved = await chrome.storage.local.get({
        pageSelectionButtonSites:{},
        pendingSiteFeatureToggles:{},
        siteFeaturePreferenceRequestIds:{}
      });
      return {
        registrationPresent:Boolean(registered),
        pagePreference:saved.pageSelectionButtonSites['example.com'],
        pending:saved.pendingSiteFeatureToggles,
        requestIds:saved.siteFeaturePreferenceRequestIds
      };
    },registrationId),{timeout:15000,intervals:[100,250,500,1000]}).toEqual({
      registrationPresent:false,
      pagePreference:false,
      pending:{},
      requestIds:{}
    });
  } finally {
    await restartedContext?.close().catch(() => {});
    await browserContext?.close().catch(() => {});
    fs.rmSync(profilePath,{recursive:true,force:true});
  }
});

test('browser startup reconciles multiple stale registrations and mixed expired, valid, and ungranted permission intents', async ({
  extensionPath
}) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const {chromium} = require('@playwright/test');
  const profilePath = fs.mkdtempSync(path.join(os.tmpdir(),'blb-mixed-permission-startup-'));
  const launch = () => chromium.launchPersistentContext(profilePath,{
    channel:'chromium',
    headless:true,
    args:[
      '--headless=new',
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--no-first-run',
      '--no-default-browser-check'
    ]
  });
  let browserContext;
  let restartedContext;
  try {
    browserContext = await launch();
    let [worker] = browserContext.serviceWorkers();
    if (!worker) worker = await browserContext.waitForEvent('serviceworker');
    const extensionId = worker.url().split('/')[2];

    // The browser fixture adds these hosts to the test extension's granted
    // host_permissions. The final origin is intentionally absent from that
    // list so its still-valid permission intent must remain pending.
    const validPattern = 'https://www.dailyverses.net/*';
    const expiredPattern = 'https://www.gotquestions.org/*';
    const stalePatternTwo = 'https://www.facebook.com/*';
    const stalePatternThree = 'https://www.supplyofgrace.com/*';
    const missingPermissionPattern = 'https://no-permission-startup.invalid/*';
    const validRequestId = 'startup-valid-' + Date.now();
    const expiredRequestId = 'startup-expired-' + Date.now();
    const missingRequestId = 'startup-missing-' + Date.now();
    const validRequestKey = validPattern + '|pageButton';
    const expiredRequestKey = expiredPattern + '|doubleClick';
    const missingRequestKey = missingPermissionPattern + '|pageButton';

    const seeded = await worker.evaluate(async values => {
      const hasMissingPermission = await chrome.permissions.contains({
        origins:[values.missingPermissionPattern]
      });
      if (hasMissingPermission) throw new Error('The missing-permission test origin unexpectedly has host access');

      // The storage-change listener normally reconciles registrations as
      // soon as these opt-out settings are written. Suppress only that
      // pre-restart notification while constructing the persisted legacy
      // state; restore the real reconciler before closing and restarting Chrome.
      const originalReconcile = reconcileRuntimeContentScriptRegistrations;
      let observeStorageChange;
      const storageChangeObserved = new Promise(resolve => {
        observeStorageChange = (changes, area) => {
          if (area === 'local' && changes.pageSelectionButtonSites) {
            chrome.storage.onChanged.removeListener(observeStorageChange);
            resolve();
          }
        };
        chrome.storage.onChanged.addListener(observeStorageChange);
      });
      reconcileRuntimeContentScriptRegistrations = async () => {};
      try {
        await chrome.storage.local.set({
          masterEnabled:true,
          redirectEnabled:false,
          pageSelectionButtonSites:{
            'dailyverses.net':false,
            'example.com':false,
            'facebook.com':false,
            'supplyofgrace.com':false
          },
          doubleClickBlbSites:{},
          pendingSiteFeatureToggles:{
            [values.validPattern]:{
              feature:'pageButton',
              requestedAt:Date.now(),
              requestId:values.validRequestId
            },
            [values.expiredPattern]:{
              feature:'doubleClick',
              requestedAt:Date.now()-6*60*1000,
              requestId:values.expiredRequestId
            },
            [values.missingPermissionPattern]:{
              feature:'pageButton',
              requestedAt:Date.now(),
              requestId:values.missingRequestId
            }
          },
          siteFeaturePreferenceRequestIds:{
            [values.validRequestKey]:values.validRequestId,
            [values.expiredRequestKey]:values.expiredRequestId,
            [values.missingRequestKey]:values.missingRequestId
          },
          siteHostAccessRevokedSites:{}
        });
        await storageChangeObserved;
      } finally {
        reconcileRuntimeContentScriptRegistrations = originalReconcile;
        chrome.storage.onChanged.removeListener(observeStorageChange);
      }

      const patterns = [
        values.validPattern,
        values.expiredPattern,
        values.stalePatternTwo,
        values.stalePatternThree
      ];
      const registrations = [];
      for (const pattern of patterns) {
        const id = runtimeContentScriptIdForPattern(pattern);
        await chrome.scripting.registerContentScripts([{
          id,
          matches:[pattern],
          js:['content.js'],
          runAt:'document_start',
          persistAcrossSessions:true
        }]);
        registrations.push({pattern,id});
      }
      const saved = await chrome.storage.local.get({
        pendingSiteFeatureToggles:{},
        siteFeaturePreferenceRequestIds:{},
        pageSelectionButtonSites:{}
      });
      return {registrations,saved,hasMissingPermission};
    },{
      validPattern,expiredPattern,stalePatternTwo,stalePatternThree,
      missingPermissionPattern,validRequestId,expiredRequestId,missingRequestId,
      validRequestKey,expiredRequestKey,missingRequestKey
    });
    expect(seeded.hasMissingPermission).toBe(false);
    expect(seeded.registrations).toHaveLength(4);
    await expect.poll(() => worker.evaluate(async ids => {
      const all = await chrome.scripting.getRegisteredContentScripts();
      return all.filter(entry => ids.includes(entry.id)).length;
    },seeded.registrations.map(entry => entry.id))).toBe(4);

    // Reuse the same profile so Chrome must recover the persistent
    // registrations and storage state through a genuine browser restart.
    await browserContext.close();
    browserContext = null;

    restartedContext = await launch();
    let [restartedWorker] = restartedContext.serviceWorkers();
    if (!restartedWorker) restartedWorker = await restartedContext.waitForEvent('serviceworker');
    expect(restartedWorker.url().split('/')[2]).toBe(extensionId);

    const ids = seeded.registrations.map(entry => entry.id);
    const validId = seeded.registrations.find(entry => entry.pattern===validPattern).id;
    const staleIds = seeded.registrations.filter(entry => entry.pattern!==validPattern).map(entry => entry.id);

    let lastStartupSnapshot = null;
    try {
      await expect.poll(async () => {
        lastStartupSnapshot = await restartedWorker.evaluate(async values => {
          const registrations = await chrome.scripting.getRegisteredContentScripts();
          const saved = await chrome.storage.local.get({
            pageSelectionButtonSites:{},
            doubleClickBlbSites:{},
            pendingSiteFeatureToggles:{},
            siteFeaturePreferenceRequestIds:{}
          });
          const validTab = {url:values.validPattern.replace(/\\*$/, '')};
          return {
            registeredIds:registrations.filter(entry => values.ids.includes(entry.id)).map(entry => entry.id).sort(),
            validHostPermission:await chrome.permissions.contains({origins:[values.validPattern]}),
            validEligible:await shouldInjectContentScriptForTab(validTab,saved),
            validFiles:contentScriptFilesForTab(validTab,saved),
            allRuntimeRegistrations:registrations.filter(entry => entry.id.startsWith('blb-suite-runtime-')).map(entry => ({id:entry.id,matches:entry.matches})),
            pagePreference:saved.pageSelectionButtonSites['dailyverses.net'],
            expiredPendingPresent:Object.prototype.hasOwnProperty.call(saved.pendingSiteFeatureToggles,values.expiredPattern),
            validPendingPresent:Object.prototype.hasOwnProperty.call(saved.pendingSiteFeatureToggles,values.validPattern),
            missingPending:saved.pendingSiteFeatureToggles[values.missingPermissionPattern],
            expiredRequestPresent:Object.prototype.hasOwnProperty.call(saved.siteFeaturePreferenceRequestIds,values.expiredRequestKey),
            validRequestId:saved.siteFeaturePreferenceRequestIds[values.validRequestKey],
            missingRequestId:saved.siteFeaturePreferenceRequestIds[values.missingRequestKey]
          };
        },{
          ids,validPattern,expiredPattern,missingPermissionPattern,
          expiredRequestKey,validRequestKey,missingRequestKey
        });
        return lastStartupSnapshot;
      },{timeout:15000,intervals:[100,250,500,1000]}).toMatchObject({
      registeredIds:[validId],
      pagePreference:true,
      expiredPendingPresent:false,
      validPendingPresent:false,
      missingPending:{
        feature:'pageButton',
        requestedAt:expect.any(Number),
        requestId:missingRequestId
      },
      expiredRequestPresent:false,
      validRequestId,
      missingRequestId
      });
    } catch (error) {
      throw new Error(
        'Mixed permission startup diagnostics: ' + JSON.stringify(lastStartupSnapshot, null, 2),
        {cause:error}
      );
    }

    const finalRegistrations = await restartedWorker.evaluate(async idsToCheck => {
      const registered = await chrome.scripting.getRegisteredContentScripts();
      return registered.filter(entry => idsToCheck.includes(entry.id)).map(entry => entry.id);
    },ids);
    expect(finalRegistrations).toEqual([validId]);
    expect(staleIds).toHaveLength(3);
  } finally {
    await restartedContext?.close().catch(() => {});
    await browserContext?.close().catch(() => {});
    fs.rmSync(profilePath,{recursive:true,force:true});
  }
});



test('startup registration reconciliation remains correct when tabs open and navigate across mixed permission states', async ({
  context, extensionStorage, extensionWorker
}) => {
  const permittedPattern = 'https://example.com/*';
  const deniedPattern = 'https://www.wikipedia.org/*';
  const permittedUrl = 'https://example.com/';
  const deniedUrl = 'https://www.wikipedia.org/';
  const registrationId = await extensionWorker.evaluate(pattern => runtimeContentScriptIdForPattern(pattern), permittedPattern);

  // example.com is a required fixture permission; wikipedia.org is
  // deliberately outside its optional host grants, giving this test a real
  // no-permission tab without attempting to remove a required permission.
  expect(await extensionWorker.evaluate(async pattern =>
    chrome.permissions.contains({origins:[pattern]})
  , permittedPattern)).toBe(true);
  expect(await extensionWorker.evaluate(async pattern =>
    chrome.permissions.contains({origins:[pattern]})
  , deniedPattern)).toBe(false);

  // Prevent the preference write's ordinary storage listener from completing
  // activation before the test installs its registration gate.
  await extensionWorker.evaluate(async () => {
    globalThis.__multiTabStartupOriginalReconcile = reconcileRuntimeContentScriptRegistrations;
    globalThis.__multiTabStartupOriginalInject = injectConfiguredTabsAfterExtensionUpdate;
    reconcileRuntimeContentScriptRegistrations = async () => {};
    injectConfiguredTabsAfterExtensionUpdate = async () => ({eligibleTabIds:[],activatedTabIds:[],failedTabIds:[]});
    await chrome.storage.local.set({
      masterEnabled:true,
      redirectEnabled:false,
      pageSelectionButtonSites:{
        'example.com':true
      },
      doubleClickBlbSites:{}
    });
    reconcileRuntimeContentScriptRegistrations = globalThis.__multiTabStartupOriginalReconcile;
    injectConfiguredTabsAfterExtensionUpdate = globalThis.__multiTabStartupOriginalInject;
    delete globalThis.__multiTabStartupOriginalReconcile;
    delete globalThis.__multiTabStartupOriginalInject;
    await unregisterRuntimeContentScriptForPattern('https://example.com/*');
  });

  let firstPage;
  let secondPage;
  let deniedPage;
  try {
    firstPage = await context.newPage();
    secondPage = await context.newPage();
    deniedPage = await context.newPage();

    await extensionWorker.evaluate(pattern => {
      const api = chrome.scripting;
      const original = api.registerContentScripts;
      let release;
      let entered;
      const gate = new Promise(resolve => { release = resolve; });
      const started = new Promise(resolve => { entered = resolve; });
      api.registerContentScripts = async function(scripts) {
        if ((scripts || []).some(script => (script.matches || []).includes(pattern))) {
          entered();
          await gate;
        }
        return original.call(api, scripts);
      };
      globalThis.__multiTabStartupRegistrationGate = {
        started, release:() => release(), restore:() => { api.registerContentScripts = original; }
      };
    }, permittedPattern);

    // Explicitly begin the startup-style reconciliation and pause its
    // registration operation. Navigations in both already-open and newly
    // opened tabs must queue behind that operation instead of racing it.
    const reconciliationStarted = await extensionWorker.evaluate(() => {
      globalThis.__multiTabStartupRecoveryPromise = recoverConfiguredTabsOnStartup().catch(error => {
        globalThis.__multiTabStartupReconciliationError = String(error);
        throw error;
      });
      return true;
    });
    expect(reconciliationStarted).toBe(true);
    await extensionWorker.evaluate(() => globalThis.__multiTabStartupRegistrationGate.started);

    await Promise.all([
      firstPage.goto(permittedUrl, {waitUntil:'domcontentloaded'}),
      secondPage.goto(permittedUrl, {waitUntil:'domcontentloaded'}),
      deniedPage.goto(deniedUrl, {waitUntil:'domcontentloaded'}).catch(() => {})
    ]);

    await extensionWorker.evaluate(() => globalThis.__multiTabStartupRegistrationGate.release());
    await extensionWorker.evaluate(async () => {
      // Await the startup recovery that was started before the tab
      // navigations, so the registration gate overlaps the real orchestration.
      await globalThis.__multiTabStartupRecoveryPromise;
      delete globalThis.__multiTabStartupRecoveryPromise;
      if (globalThis.__multiTabStartupReconciliationError) {
        throw new Error(globalThis.__multiTabStartupReconciliationError);
      }
    });

    const state = await extensionWorker.evaluate(async ({registrationId,permittedPattern,deniedPattern}) => {
      const registrations = await chrome.scripting.getRegisteredContentScripts();
      const tabs = await chrome.tabs.query({});
      const inspect = async tab => {
        if (!tab?.id || !/^https?:/.test(tab.url || '')) return null;
        try {
          const [{result}] = await chrome.scripting.executeScript({
            target:{tabId:tab.id},
            world:'ISOLATED',
            func:() => Boolean(window.__blbSuiteContentScriptFileExecutedV3)
          });
          return {url:tab.url,loaded:result === true};
        } catch (_) {
          return {url:tab.url,loaded:false};
        }
      };
      const inspected = await Promise.all(tabs.filter(tab =>
        tab.url?.startsWith('https://example.com/') || tab.url?.startsWith('https://www.wikipedia.org/')
      ).map(inspect));
      return {
        registration:registrations.find(entry => entry.id === registrationId) || null,
        permitted:await chrome.permissions.contains({origins:[permittedPattern]}),
        denied:await chrome.permissions.contains({origins:[deniedPattern]}),
        tabs:inspected
      };
    }, {registrationId,permittedPattern,deniedPattern});

    expect(state.permitted).toBe(true);
    expect(state.denied).toBe(false);
    expect(state.registration?.matches).toContain(permittedPattern);
    expect(state.tabs.filter(tab => tab?.url?.startsWith(permittedUrl) && tab.loaded).length).toBeGreaterThanOrEqual(2);
    expect(state.tabs.filter(tab => tab?.url?.startsWith(deniedUrl) && tab.loaded)).toEqual([]);
  } finally {
    await extensionWorker.evaluate(() => {
      const gate = globalThis.__multiTabStartupRegistrationGate;
      gate?.release();
      gate?.restore();
      delete globalThis.__multiTabStartupRegistrationGate;
    }).catch(() => {});
    await Promise.all([firstPage,secondPage,deniedPage].filter(Boolean).map(page => page.close().catch(() => {})));
    await extensionWorker.evaluate(async pattern => {
      await chrome.storage.local.set({
        pageSelectionButtonSites:{'example.com':false},
        doubleClickBlbSites:{}
      });
      await reconcileRuntimeContentScriptRegistrations().catch(() => {});
      await unregisterRuntimeContentScriptForPattern(pattern).catch(() => {});
    }, permittedPattern).catch(() => {});
  }
});


test('startup recovery includes tabs created after registration reconciliation has started', async ({
  context, extensionStorage, extensionWorker
}) => {
  const pattern = 'https://example.com/*';
  const url = 'https://example.com/';
  // Create the initial matching tab while the feature is disabled. Once
  // startup recovery begins, its registration attempt is guaranteed to reach
  // the gate before a second matching tab is created.
  const firstPage = await context.newPage();
  await firstPage.goto(url,{waitUntil:'domcontentloaded'});
  let secondPage;
  // Suppress the ordinary storage-change reconciliation while configuring the
  // test. Otherwise it can race the explicit startup-recovery call below and
  // consume the registration before the gate is installed.
  await extensionWorker.evaluate(async value => {
    globalThis.__createdDuringStartupOriginalReconcile = reconcileRuntimeContentScriptRegistrations;
    globalThis.__createdDuringStartupOriginalInject = injectConfiguredTabsAfterExtensionUpdate;
    reconcileRuntimeContentScriptRegistrations = async () => {};
    injectConfiguredTabsAfterExtensionUpdate = async () => ({eligibleTabIds:[],activatedTabIds:[],failedTabIds:[]});
    await chrome.storage.local.set({
      masterEnabled:true,redirectEnabled:false,
      pageSelectionButtonSites:{'example.com':true},doubleClickBlbSites:{}
    });
    reconcileRuntimeContentScriptRegistrations = globalThis.__createdDuringStartupOriginalReconcile;
    injectConfiguredTabsAfterExtensionUpdate = globalThis.__createdDuringStartupOriginalInject;
    delete globalThis.__createdDuringStartupOriginalReconcile;
    delete globalThis.__createdDuringStartupOriginalInject;
    await unregisterRuntimeContentScriptForPattern(value);
    const api = chrome.scripting;
    const original = api.registerContentScripts;
    let release, entered;
    const gate = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    api.registerContentScripts = async function(scripts) {
      if ((scripts || []).some(script => (script.matches || []).includes(value))) {
        entered();
        await gate;
      }
      return original.call(api, scripts);
    };
    globalThis.__createdDuringStartupGate = {
      started, release:() => release(),
      restore:() => { api.registerContentScripts = original; }
    };
  },pattern);
  try {
    await extensionWorker.evaluate(() => {
      globalThis.__createdDuringStartupRecovery = recoverConfiguredTabsOnStartup();
      return true;
    });
    await extensionWorker.evaluate(() => globalThis.__createdDuringStartupGate.started);
    // This tab is created only after the real registration attempt is held.
    secondPage = await context.newPage();
    await secondPage.goto(url,{waitUntil:'domcontentloaded'});
    await extensionWorker.evaluate(() => globalThis.__createdDuringStartupGate.release());
    await extensionWorker.evaluate(async () => {
      await globalThis.__createdDuringStartupRecovery;
      delete globalThis.__createdDuringStartupRecovery;
    });
    const loaded = await extensionWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({url:'https://example.com/*'});
      const results = await Promise.all(tabs.map(async tab => {
        if (!tab?.id) return false;
        try {
          const [{result}] = await chrome.scripting.executeScript({
            target:{tabId:tab.id},world:'ISOLATED',
            func:() => Boolean(window.__blbSuiteContentScriptFileExecutedV3)
          });
          return result === true;
        } catch (_) { return false; }
      }));
      return results;
    });
    expect(loaded.filter(Boolean).length).toBeGreaterThanOrEqual(2);
  } finally {
    await extensionWorker.evaluate(() => {
      globalThis.__createdDuringStartupGate?.release();
      globalThis.__createdDuringStartupGate?.restore();
      delete globalThis.__createdDuringStartupGate;
      delete globalThis.__createdDuringStartupRecovery;
    }).catch(() => {});
    await Promise.all([firstPage,secondPage].filter(Boolean).map(page => page.close().catch(() => {})));
    await extensionWorker.evaluate(async pattern => {
      await chrome.storage.local.set({
        pageSelectionButtonSites:{'example.com':false},
        doubleClickBlbSites:{}
      });
      await reconcileRuntimeContentScriptRegistrations().catch(() => {});
      await unregisterRuntimeContentScriptForPattern(pattern).catch(() => {});
    }, pattern).catch(() => {});
  }
});

test('a tab closed during asynchronous eligibility checks is not injected during startup recovery', async ({
  context, extensionStorage, extensionWorker
}) => {
  const pattern = 'https://example.com/*';
  await extensionStorage.set({
    masterEnabled:true,redirectEnabled:false,
    // Keep navigation from starting an activation before the eligibility gate.
    pageSelectionButtonSites:{'example.com':false},doubleClickBlbSites:{}
  });
  const page = await context.newPage();
  await page.goto('https://example.com/',{waitUntil:'domcontentloaded'});
  let installed = false;
  try {
    const tabId = await extensionWorker.evaluate(() =>
      chrome.tabs.query({url:'https://example.com/*'}).then(tabs => tabs[0]?.id)
    );
    expect(tabId).toBeTruthy();
    await extensionWorker.evaluate(id => {
      const original = shouldInjectContentScriptForTab;
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      let first = true;
      globalThis.__closedTabEligibilityGate = {
        started:false,
        release:() => release(),
        restore:() => { shouldInjectContentScriptForTab = original; }
      };
      shouldInjectContentScriptForTab = async (tab, data) => {
        if (first && tab?.id === id) {
          first = false;
          globalThis.__closedTabEligibilityGate.started = true;
          await gate;
        }
        return original(tab,data);
      };
    },tabId);
    installed = true;
    await extensionStorage.set({pageSelectionButtonSites:{'example.com':true}});
    await extensionWorker.evaluate(id => {
      globalThis.__closedTabActivationPromise = ensureContentScriptInTab(id);
      return true;
    },tabId);
    await expect.poll(() =>
      extensionWorker.evaluate(() => globalThis.__closedTabEligibilityGate?.started === true)
    ).toBe(true);
    await page.close();
    await extensionWorker.evaluate(() => globalThis.__closedTabEligibilityGate.release());
    expect(await extensionWorker.evaluate(() => globalThis.__closedTabActivationPromise)).toBe(false);
    await extensionWorker.evaluate(() => { delete globalThis.__closedTabActivationPromise; });
  } finally {
    if (installed) await extensionWorker.evaluate(() => {
      globalThis.__closedTabEligibilityGate?.release();
      globalThis.__closedTabEligibilityGate?.restore();
      delete globalThis.__closedTabEligibilityGate;
    }).catch(() => {});
    await extensionWorker.evaluate(async value => {
      await chrome.storage.local.set({pageSelectionButtonSites:{'example.com':false}});
      await reconcileRuntimeContentScriptRegistrations().catch(() => {});
      await unregisterRuntimeContentScriptForPattern(value).catch(() => {});
    },pattern).catch(() => {});
  }
});


test('a redirect during eligibility checks cannot inject the previous host bundle into the new document', async ({
  context, extensionStorage, extensionWorker
}) => {
  const permittedPattern = 'https://example.com/*';
  const deniedPattern = 'https://www.wikipedia.org/*';
  await extensionStorage.set({
    masterEnabled:true,redirectEnabled:false,
    // Prevent navigation-time activation from completing before the gate exists.
    pageSelectionButtonSites:{'example.com':false},doubleClickBlbSites:{}
  });
  const page = await context.newPage();
  await page.goto('https://example.com/',{waitUntil:'domcontentloaded'});
  let installed = false;
  try {
    const tabId = await extensionWorker.evaluate(() =>
      chrome.tabs.query({}).then(tabs => tabs.find(tab => {
        try { return new URL(tab.url || '').hostname === 'example.com'; }
        catch (_) { return false; }
      })?.id)
    );
    expect(tabId).toBeDefined();
    // Let any navigation-time activation started while the site was disabled
    // finish before installing the gate, so this test owns the in-flight lock.
    await expect.poll(() => extensionWorker.evaluate(id =>
      !contentScriptInjectionLocks.has(id),tabId
    ),{timeout:10000,intervals:[50,100,250,500]}).toBe(true);
    await extensionWorker.evaluate(id => {
      const original = shouldInjectContentScriptForTab;
      const originalGet = chrome.tabs.get.bind(chrome.tabs);
      const originalSendMessage = chrome.tabs.sendMessage.bind(chrome.tabs);
      const originalExecuteScript = chrome.scripting.executeScript.bind(chrome.scripting);
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      let first = true;
      globalThis.__redirectTabActivationTrace = [];
      chrome.tabs.get = async tabId => {
        const tab = await originalGet(tabId);
        if (tabId === id) globalThis.__redirectTabActivationTrace.push({
          event:'tabs.get',url:tab?.url || '',pendingUrl:tab?.pendingUrl || ''
        });
        return tab;
      };
      chrome.tabs.sendMessage = async (tabId,message,...args) => {
        const response = await originalSendMessage(tabId,message,...args);
        if (tabId === id) globalThis.__redirectTabActivationTrace.push({
          event:'tabs.sendMessage',type:message?.type || '',response:response || null
        });
        return response;
      };
      chrome.scripting.executeScript = async details => {
        if (details?.target?.tabId === id) globalThis.__redirectTabActivationTrace.push({
          event:'executeScript',files:details.files || [],world:details.world || 'ISOLATED'
        });
        return originalExecuteScript(details);
      };
      globalThis.__redirectTabEligibilityGate = {
        started:false, enteredUrl:'', eligibilityResult:null,
        release:() => release(), restore:() => {
          shouldInjectContentScriptForTab = original;
          chrome.tabs.get = originalGet;
          chrome.tabs.sendMessage = originalSendMessage;
          chrome.scripting.executeScript = originalExecuteScript;
        }
      };
      shouldInjectContentScriptForTab = async (tab,data) => {
        if (first && tab?.id === id) {
          first = false;
          globalThis.__redirectTabEligibilityGate.started = true;
          globalThis.__redirectTabEligibilityGate.enteredUrl = tab?.url || '';
          await gate;
        }
        const result = await original(tab,data);
        if (tab?.id === id) globalThis.__redirectTabEligibilityGate.eligibilityResult = result;
        return result;
      };
    },tabId);
    installed = true;
    // Match the closed-tab race test: install the gate before enabling the site.
    await extensionStorage.set({pageSelectionButtonSites:{'example.com':true}});
    await extensionWorker.evaluate(id => {
      globalThis.__redirectTabActivationPromise = ensureContentScriptInTab(id);
      return true;
    },tabId);
    await expect.poll(() =>
      extensionWorker.evaluate(() => globalThis.__redirectTabEligibilityGate?.started === true)
    ).toBe(true);
    await page.goto('https://www.wikipedia.org/',{waitUntil:'domcontentloaded'}).catch(() => {});
    // Playwright's navigation completion can precede Chrome's tabs API URL
    // update. Do not release eligibility until the worker sees the new host.
    await expect.poll(() => extensionWorker.evaluate(async id => {
      try { return (await chrome.tabs.get(id)).url || ''; }
      catch (_) { return ''; }
    },tabId),{timeout:10000,intervals:[50,100,250,500]}).toContain('wikipedia.org');
    await extensionWorker.evaluate(() => globalThis.__redirectTabEligibilityGate.release());
    const activationDiagnostics = await extensionWorker.evaluate(async id => ({
      activationResult:await globalThis.__redirectTabActivationPromise,
      gate:{...globalThis.__redirectTabEligibilityGate,release:undefined,restore:undefined},
      trace:[...(globalThis.__redirectTabActivationTrace || [])],
      currentTabUrl:(await chrome.tabs.get(id)).url
    }),tabId);
    expect(activationDiagnostics, 'Redirect activation diagnostics: ' + JSON.stringify(activationDiagnostics)).toMatchObject({activationResult:false});
    await extensionWorker.evaluate(() => { delete globalThis.__redirectTabActivationPromise; });
    const redirectedTab = await extensionWorker.evaluate(async id => {
      const current = await chrome.tabs.get(id);
      return current?.url || '';
    },tabId);
    expect(redirectedTab).toContain('wikipedia.org');
    expect(await extensionWorker.evaluate(pattern =>
      chrome.permissions.contains({origins:[pattern]}),deniedPattern)).toBe(false);
  } finally {
    if (installed) await extensionWorker.evaluate(() => {
      globalThis.__redirectTabEligibilityGate?.release();
      globalThis.__redirectTabEligibilityGate?.restore();
      delete globalThis.__redirectTabEligibilityGate;
    }).catch(() => {});
    await page.close().catch(() => {});
    await extensionWorker.evaluate(async value => {
      await chrome.storage.local.set({pageSelectionButtonSites:{'example.com':false}});
      await reconcileRuntimeContentScriptRegistrations().catch(() => {});
      await unregisterRuntimeContentScriptForPattern(value).catch(() => {});
    },permittedPattern).catch(() => {});
  }
});


test('a real pending site-permission cleanup alarm wakes a terminated MV3 worker and prunes only expired feature intents', async ({
  context, extensionId, extensionWorker
}) => {
  // Chrome enforces a minimum alarm delay. The first intent expires in 65s;
  // a second feature remains valid so the alarm must reschedule itself.
  test.setTimeout(150000);
  const origin = 'https://ungranted-pending-cleanup.example/*';
  const expiredOrigin = 'https://expired-matching-cleanup.example/*';
  const futureOrigin = 'https://future-dated-cleanup.example/*';
  const pageRequestKey = origin + '|pageButton';
  const doubleClickRequestKey = origin + '|doubleClick';
  const expiredRequestKey = expiredOrigin + '|pageButton';
  const futureRequestKey = futureOrigin + '|pageButton';
  const currentRequestId = 'real-alarm-current-double-click';
  const newerRequestId = 'real-alarm-newer-page-button-request';
  const previous = await extensionWorker.evaluate(() => chrome.storage.local.get({
    pendingSiteFeatureToggles:{},
    siteFeaturePreferenceRequestIds:{}
  }));
  const previousAlarm = await extensionWorker.evaluate(() =>
    chrome.alarms.get('site-feature-permission-pending-cleanup')
  );
  await extensionWorker.evaluate(async value => {
    const now = Date.now();
    const expiredAt = now - SITE_FEATURE_PERMISSION_PENDING_TTL_MS + 65000;
    const currentAt = now;
    const expiredOrigin = 'https://expired-matching-cleanup.example/*';
    const futureOrigin = 'https://future-dated-cleanup.example/*';
    await chrome.storage.local.set({
      pendingSiteFeatureToggles:{
        [value]:{
          features:{
            pageButton:{requestedAt:expiredAt,requestId:'real-alarm-expired-page-button'},
            doubleClick:{requestedAt:currentAt,requestId:'real-alarm-current-double-click'}
          }
        },
        [expiredOrigin]:{
          feature:'pageButton',
          requestedAt:expiredAt,
          requestId:'real-alarm-matching-expired-request'
        },
        [futureOrigin]:{
          feature:'pageButton',
          requestedAt:now + 120000,
          requestId:'real-alarm-future-dated-request'
        }
      },
      siteFeaturePreferenceRequestIds:{
        [value + '|pageButton']:'real-alarm-newer-page-button-request',
        [value + '|doubleClick']:'real-alarm-current-double-click',
        [expiredOrigin + '|pageButton']:'real-alarm-matching-expired-request',
        [futureOrigin + '|pageButton']:'real-alarm-future-dated-request'
      }
    });
    await schedulePendingSiteFeatureToggleCleanup();
    return {expiredAt,currentAt};
  }, origin);
  expect(await extensionWorker.evaluate(value =>
    chrome.permissions.contains({origins:[value]}) , origin)).toBe(false);
  const alarm = await extensionWorker.evaluate(() =>
    chrome.alarms.get(SITE_FEATURE_PERMISSION_PENDING_CLEANUP_ALARM)
  );
  expect(alarm).toBeTruthy();
  expect(alarm.scheduledTime).toBeGreaterThan(Date.now());

  const browser = context.browser();
  expect(browser, 'persistent context must expose its Chromium browser').not.toBeNull();
  const cdp = await browser.newBrowserCDPSession();
  let observer;
  let cleanupPage;
  try {
    await cdp.send('Target.setDiscoverTargets', {discover:true});
    const {targetInfos} = await cdp.send('Target.getTargets');
    const workerTarget = targetInfos.find(target =>
      target.type === 'service_worker' &&
      target.url.startsWith(`chrome-extension://${extensionId}/`)
    );
    expect(workerTarget, 'extension service-worker target must be discoverable').toBeTruthy();

    const closed = await cdp.send('Target.closeTarget', {targetId:workerTarget.targetId});
    expect(closed.success).toBe(true);
    await expect.poll(async () => {
      const {targetInfos:currentTargets} = await cdp.send('Target.getTargets');
      return currentTargets.some(target => target.targetId === workerTarget.targetId);
    }, {timeout:5000}).toBe(false);

    // No extension page is opened during the wait. The later storage-only
    // observer verifies the alarm handler's result without waking the worker
    // through a runtime message.
    await new Promise(resolve => setTimeout(resolve, 70000));
    observer = await context.newPage();
    await observer.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect.poll(() => observer.evaluate(async ({origin,expiredOrigin,futureOrigin,pageRequestKey,doubleClickRequestKey,expiredRequestKey,futureRequestKey}) => {
      const data = await chrome.storage.local.get({
        pendingSiteFeatureToggles:{},
        siteFeaturePreferenceRequestIds:{}
      });
      const remaining = data.pendingSiteFeatureToggles[origin];
      return {
        remainingFeatures:remaining?.features ?? remaining ?? null,
        expiredOriginPresent:Object.prototype.hasOwnProperty.call(data.pendingSiteFeatureToggles,expiredOrigin),
        futureOriginPresent:Object.prototype.hasOwnProperty.call(data.pendingSiteFeatureToggles,futureOrigin),
        futureRequestId:data.siteFeaturePreferenceRequestIds[futureRequestKey] ?? null,
        newerPageRequestId:data.siteFeaturePreferenceRequestIds[pageRequestKey] ?? null,
        currentDoubleClickRequestId:data.siteFeaturePreferenceRequestIds[doubleClickRequestKey] ?? null,
        matchingExpiredRequestId:data.siteFeaturePreferenceRequestIds[expiredRequestKey] ?? null
      };
    }, {origin,expiredOrigin,futureOrigin,pageRequestKey,doubleClickRequestKey,expiredRequestKey,futureRequestKey}), {
      timeout:15000,intervals:[250,500,1000]
    }).toEqual({
      remainingFeatures:{
        feature:'doubleClick',
        requestedAt:expect.any(Number),
        requestId:currentRequestId
      },
      expiredOriginPresent:false,
      futureOriginPresent:false,
      futureRequestId:null,
      newerPageRequestId:newerRequestId,
      currentDoubleClickRequestId:currentRequestId,
      matchingExpiredRequestId:null
    });

    const rescheduledAlarm = await observer.evaluate(() =>
      chrome.alarms.get('site-feature-permission-pending-cleanup')
    );
    expect(rescheduledAlarm, 'the remaining valid intent must retain a cleanup alarm').toBeTruthy();
    expect(rescheduledAlarm.scheduledTime).toBeGreaterThan(Date.now() + 120000);
  } finally {
    await cdp.detach().catch(() => {});
    cleanupPage = observer || await context.newPage().catch(() => null);
    if (cleanupPage) {
      if (!observer) await cleanupPage.goto(`chrome-extension://${extensionId}/popup.html`).catch(() => {});
      await cleanupPage.evaluate(async ({previous,previousAlarm}) => {
        await chrome.storage.local.set(previous);
        if (previousAlarm) {
          await chrome.alarms.create('site-feature-permission-pending-cleanup',{when:previousAlarm.scheduledTime});
        } else {
          await chrome.alarms.clear('site-feature-permission-pending-cleanup');
        }
      }, {previous,previousAlarm}).catch(() => {});
      if (cleanupPage !== observer) await cleanupPage.close().catch(() => {});
    }
    await observer?.close().catch(() => {});
  }
});

// First-load and destination-tab readiness regressions.


async function getTabIdForUrl(extensionWorker, urlPattern) {
  return extensionWorker.evaluate(async pattern => {
    const tabs = await chrome.tabs.query({url:pattern});
    return tabs.find(tab => Number.isInteger(tab.id))?.id ?? null;
  }, urlPattern);
}

async function contentScriptLoaded(extensionWorker, tabId) {
  return extensionWorker.evaluate(async id => {
    try {
      const [injection] = await chrome.scripting.executeScript({
        target:{tabId:id},
        world:'ISOLATED',
        func:() => ({
          fileExecuted:window.__blbSuiteContentScriptFileExecutedV3 === true,
          initialized:window.__blbSuiteContentScriptLoadedV2 === true,
          doubleClickBound:typeof window.__blbSuiteDoubleClickBoundV2 === 'function',
          bundleEvaluationCount:Number(globalThis.__blbSuiteContentBundleEvaluationCountV1 || 0)
        })
      });
      return injection?.result || null;
    } catch (_) {
      return null;
    }
  }, tabId);
}

async function hasBlbPassage(extensionWorker, path) {
  return extensionWorker.evaluate(async expectedPath => {
    const tabs = await chrome.tabs.query({});
    return tabs.some(tab => {
      try {
        const url = new URL(tab.pendingUrl || tab.url || '');
        if (url.hostname !== 'www.blueletterbible.org') return false;
        // Normalize both slash-present and slash-absent BLB URLs. A trailing
        // slash replacement alone does not add a slash when none is present.
        const actualPath = url.pathname.replace(/\/+$/, '') + '/';
        const expectedBase = expectedPath.replace(/\/+$/, '');
        // BLB may append a verse-source identifier to a canonical passage URL.
        // Accept only that one extra segment, not arbitrary deeper paths.
        const sourceSuffix = actualPath.match(/\/s_[^/]+\/$/)?.[0] || '';
        return actualPath === expectedBase + '/' ||
          (!!sourceSuffix && actualPath === expectedBase + sourceSuffix);
      } catch (_) {
        return false;
      }
    });
  }, path);
}

async function closeBlbTabs(extensionWorker) {
  await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({url:'https://www.blueletterbible.org/*'});
    await Promise.all(tabs.map(tab =>
      Number.isInteger(tab.id) ? chrome.tabs.remove(tab.id).catch(() => {}) : Promise.resolve()
    ));
  });
}

test('shared activation retries transient readiness failures while the same document remains eligible', async ({
  extensionWorker
}) => {
  const result=await extensionWorker.evaluate(async () => {
    // Use a synthetic tab ID so real tabs.onCreated/onUpdated activation work
    // cannot race the retry counter. The test is specifically about the retry
    // loop: keep the same eligible document and make readiness succeed on try 3.
    const syntheticTabId=2147483000;
    const syntheticUrl='https://example.com/activation-retry';
    const tabs=chrome.tabs;
    const local=chrome.storage.local;
    const tabsGet=tabs.get.bind(tabs);
    const tabsGetDescriptor=Object.getOwnPropertyDescriptor(tabs,'get');
    const localGetDescriptor=Object.getOwnPropertyDescriptor(local,'get');
    const shouldInject=shouldInjectContentScriptForTab;
    const hasHostAccess=hasHostAccessForTab;
    const ensure=ensureContentScriptInTab;
    let attempts=0;
    try {
      tabs.get=async tabId => tabId===syntheticTabId
        ? {id:syntheticTabId,url:syntheticUrl}
        : tabsGet(tabId);
      Object.defineProperty(local,'get',{
        configurable:true,
        value:async defaults => ({
          ...defaults,
          masterEnabled:true,
          redirectEnabled:false,
          pageSelectionButtonSites:{'example.com':true},
          doubleClickBlbSites:{'example.com':true}
        })
      });
      shouldInjectContentScriptForTab=async () => true;
      hasHostAccessForTab=async () => true;
      ensureContentScriptInTab=async tabId => tabId===syntheticTabId && ++attempts>=3;
      return {
        ok:await ensureContentScriptInTabWithRetry(syntheticTabId,syntheticUrl),
        attempts
      };
    } finally {
      if(tabsGetDescriptor) Object.defineProperty(tabs,'get',tabsGetDescriptor);
      else tabs.get=tabsGet;
      if(localGetDescriptor) Object.defineProperty(local,'get',localGetDescriptor);
      else delete local.get;
      shouldInjectContentScriptForTab=shouldInject;
      hasHostAccessForTab=hasHostAccess;
      ensureContentScriptInTab=ensure;
    }
  });
  expect(result).toEqual({ok:true,attempts:3});
});

test('GitHub and all subdomains are excluded before any content-script injection, even with redirects enabled', async ({
  extensionWorker, extensionStorage
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:true,
    pageSelectionButtonSites:{'github.com':true},
    doubleClickBlbSites:{'github.com':true}
  });
  const results = await extensionWorker.evaluate(async () => {
    const settings = await chrome.storage.local.get({
      masterEnabled:true,
      redirectEnabled:false,
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{}
    });
    return await Promise.all([
      'https://github.com/arunamalrajmca/blb-suite/tree/main',
      'https://www.github.com/arunamalrajmca/blb-suite',
      'https://docs.github.com/en'
    ].map(async url => ({
      url,
      sensitive:isSensitiveSiteUrl(url),
      files:contentScriptFilesForTab({url},settings),
      registrationAttempt:await registerRuntimeContentScriptForPattern({url},['redirect-scripttagger.js'])
    })));
  });
  for (const result of results) {
    expect(result.sensitive, result.url).toBe(true);
    expect(result.files, result.url).toEqual([]);
    expect(result.registrationAttempt, result.url).toBe(false);
  }
});

test('persistent registration failure keeps current and subsequent same-tab documents independently activatable', async ({
  page, extensionStorage, extensionWorker
}) => {
  const host='example.com';
  const pattern='https://example.com/*';
  const registrationId=await extensionWorker.evaluate(value => runtimeContentScriptIdForPattern(value),pattern);
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{[host]:false},
    doubleClickBlbSites:{[host]:false}
  });
  await extensionWorker.evaluate(async value => {
    const settleRegistrationWork = async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 0));
        const reconciliation = runtimeContentScriptReconciliationQueue;
        const pending = [...runtimeContentScriptRegistrationLocks.values()];
        await Promise.all([
          reconciliation.catch(() => {}),
          ...pending.map(operation => operation.catch(() => {}))
        ]);
        if (reconciliation === runtimeContentScriptReconciliationQueue &&
            pending.length === 0 &&
            runtimeContentScriptRegistrationLocks.size === 0) return;
      }
      throw new Error('Runtime content-script registration work did not settle before failure injection');
    };
    await settleRegistrationWork();
    await unregisterRuntimeContentScriptForPattern(value);
    const remaining = await chrome.scripting.getRegisteredContentScripts({
      ids:[runtimeContentScriptIdForPattern(value)]
    });
    if (remaining.length) throw new Error('Pre-test cleanup left a persistent content-script registration');
    const api=chrome.scripting;
    const originalDescriptor=Object.getOwnPropertyDescriptor(api,'registerContentScripts');
    const original=api.registerContentScripts;
    globalThis.__registrationFailureAudit={originalDescriptor,original,attempts:0,hookInstalled:false};
    Object.defineProperty(api,'registerContentScripts',{
      configurable:true,
      enumerable:originalDescriptor?.enumerable ?? true,
      writable:true,
      value:async function(scripts) {
        if((scripts||[]).some(script => (script.matches||[]).includes('https://example.com/*'))) {
          globalThis.__registrationFailureAudit.attempts++;
          throw new Error('simulated persistent registration rejection');
        }
        return original.call(api,scripts);
      }
    });
    globalThis.__registrationFailureAudit.hookInstalled=api.registerContentScripts!==original;
    if (!globalThis.__registrationFailureAudit.hookInstalled) {
      throw new Error('Could not install the persistent-registration failure interceptor');
    }
    await chrome.storage.local.set({
      masterEnabled:true,
      redirectEnabled:false,
      pageSelectionButtonSites:{[new URL(value).hostname]:true},
      doubleClickBlbSites:{[new URL(value).hostname]:true}
    });
    await settleRegistrationWork();
    const seeded=await registerRuntimeContentScriptForPattern({url:value},BLB_CONTENT_SCRIPT_FILES);
    globalThis.__registrationFailureAudit.seededFailure=seeded===false &&
      globalThis.__registrationFailureAudit.attempts>0;
    if (!globalThis.__registrationFailureAudit.seededFailure) {
      throw new Error('The simulated registration rejection was not exercised before navigation');
    }
  },'https://example.com/');
  await page.route('https://example.com/**',route=>route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Registration failure audit</title></head><body><p id="reference">John 3:16</p></body></html>'
  }));

  try {
    const hookState=await extensionWorker.evaluate(()=>({
      installed:globalThis.__registrationFailureAudit?.hookInstalled===true,
      methodOverridden:chrome.scripting.registerContentScripts!==globalThis.__registrationFailureAudit?.original
    }));
    expect(hookState.installed,'registration failure interceptor must replace the extension worker API method').toBe(true);
    expect(hookState.methodOverridden).toBe(true);
    await page.goto('https://example.com/registration-failure-first',{waitUntil:'domcontentloaded'});
    const tabId=await getTabIdForUrl(extensionWorker,pattern);
    expect(Number.isInteger(tabId)).toBe(true);
    await expect.poll(()=>contentScriptLoaded(extensionWorker,tabId),{
      message:'current-document fallback must initialize the core content script after persistent registration fails'
    }).toMatchObject({fileExecuted:true,initialized:true,doubleClickBound:true});

    const firstState=await extensionWorker.evaluate(async ({id,tabId})=>({
      attempts:globalThis.__registrationFailureAudit?.attempts||0,
      registered:(await chrome.scripting.getRegisteredContentScripts({ids:[id]})).length>0,
      tab:(await chrome.tabs.get(tabId)).url
    }),{id:registrationId,tabId});
    expect(firstState.attempts).toBeGreaterThan(0);
    expect(firstState.registered).toBe(false);
    expect(firstState.tab).toContain('/registration-failure-first');

    await page.goto('https://example.com/registration-failure-next',{waitUntil:'domcontentloaded'});
    await expect.poll(()=>contentScriptLoaded(extensionWorker,tabId),{
      message:'the committed next document must independently activate despite the still-failing persistent registration'
    }).toMatchObject({fileExecuted:true,initialized:true,doubleClickBound:true});
    const secondState=await extensionWorker.evaluate(async id=>({
      attempts:globalThis.__registrationFailureAudit?.attempts||0,
      registered:(await chrome.scripting.getRegisteredContentScripts({ids:[id]})).length>0
    }),registrationId);
    expect(secondState.attempts).toBeGreaterThan(firstState.attempts);
    expect(secondState.registered).toBe(false);
  } finally {
    await extensionWorker.evaluate(async value=>{
      const audit=globalThis.__registrationFailureAudit;
      if(audit?.originalDescriptor) Object.defineProperty(chrome.scripting,'registerContentScripts',audit.originalDescriptor);
      delete globalThis.__registrationFailureAudit;
      await unregisterRuntimeContentScriptForPattern(value).catch(()=>{});
    },pattern).catch(()=>{});
    await extensionStorage.set({
      pageSelectionButtonSites:{[host]:false},
      doubleClickBlbSites:{}
    });
    await extensionWorker.evaluate(()=>reconcileRuntimeContentScriptRegistrations().catch(()=>{}));
  }
});

test('optional redirect-script failure cannot block core selection activation on a first-load page', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:true,
    pageSelectionButtonSites:{'supplyofgrace.com':true},
    doubleClickBlbSites:{'supplyofgrace.com':true}
  });
  await extensionWorker.evaluate(async () => {
    globalThis.__blbOriginalEnsureRuntimeRegistration = ensureRuntimeContentScriptRegistered;
    globalThis.__blbOriginalExecuteScript = chrome.scripting.executeScript.bind(chrome.scripting);
    ensureRuntimeContentScriptRegistered = async () => false;
    await unregisterRuntimeContentScriptForPattern('https://www.supplyofgrace.com/*');
    chrome.scripting.executeScript = async details => {
      if ((details.files || []).some(file =>
        file === 'redirect-scripttagger.js' || file === 'redirect-bibleref-ranges.js'
      )) throw new Error('simulated optional redirect resource failure');
      return globalThis.__blbOriginalExecuteScript(details);
    };
  });
  await page.route('https://www.supplyofgrace.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Optional redirect failure fixture</title></head><body><p id="reference">John 3:16</p></body></html>'
  }));

  try {
    await page.goto('https://www.supplyofgrace.com/first-load-optional-failure',{waitUntil:'domcontentloaded'});
    const tabId=await getTabIdForUrl(extensionWorker,'https://www.supplyofgrace.com/*');
    expect(Number.isInteger(tabId)).toBe(true);
    await expect.poll(() => contentScriptLoaded(extensionWorker,tabId),{
      message:'core content must initialize even when optional redirect handlers fail to inject'
    }).toMatchObject({fileExecuted:true,initialized:true,doubleClickBound:true});

    await page.locator('#reference').evaluate(element => {
      const range=document.createRange();
      range.selectNodeContents(element);
      const selection=window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
    });
    await expect(page.locator('#blb-suite-page-selection-button')).toBeVisible();
    await page.locator('#blb-suite-page-selection-button').click();
    await expect.poll(() => hasBlbPassage(extensionWorker,'/kjv/jhn/3/16/')).toBe(true);
    await page.bringToFront();
    await page.locator('#reference').evaluate(element => {
      element.innerHTML='Romans 8:<span id="optional-failure-verse">28</span>';
    });
    await page.locator('#optional-failure-verse').dblclick();
    await expect.poll(() => hasBlbPassage(extensionWorker,'/kjv/rom/8/28/')).toBe(true);
  } finally {
    await closeBlbTabs(extensionWorker);
    await extensionWorker.evaluate(() => {
      if (globalThis.__blbOriginalEnsureRuntimeRegistration) {
        ensureRuntimeContentScriptRegistered=globalThis.__blbOriginalEnsureRuntimeRegistration;
        delete globalThis.__blbOriginalEnsureRuntimeRegistration;
      }
      if (globalThis.__blbOriginalExecuteScript) {
        chrome.scripting.executeScript=globalThis.__blbOriginalExecuteScript;
        delete globalThis.__blbOriginalExecuteScript;
      }
    });
    await extensionStorage.set({
      redirectEnabled:false,
      pageSelectionButtonSites:{'supplyofgrace.com':false},
      doubleClickBlbSites:{'supplyofgrace.com':false}
    });
    await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
  }
});

test('a newer site opt-in recovers from an older in-flight OFF activation without reloading', async ({
  page, extensionStorage, extensionWorker
}) => {
  const host='supplyofgrace.com';
  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{[host]:false},
    doubleClickBlbSites:{[host]:false}
  });
  await page.route('https://www.supplyofgrace.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>Stale activation snapshot</title></head><body><p id="reference">John 3:16</p></body></html>'
  }));
  await page.goto('https://www.supplyofgrace.com/activation-race.html', {waitUntil:'domcontentloaded'});
  const tabId=await getTabIdForUrl(extensionWorker,'https://www.supplyofgrace.com/*');
  expect(Number.isInteger(tabId)).toBe(true);

  await extensionWorker.evaluate(async () => {
    const local=chrome.storage.local;
    const originalGet=local.get.bind(local);
    const staleSnapshot=await originalGet({
      masterEnabled:true,
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{},
      redirectEnabled:false
    });
    let release;
    let started;
    const startedPromise=new Promise(resolve => {started=resolve;});
    const gate=new Promise(resolve => {release=resolve;});
    let intercepted=false;
    Object.defineProperty(local,'get',{
      configurable:true,
      value:async (...args) => {
        const keys=args[0];
        if(!intercepted && keys && typeof keys==='object' &&
           'pageSelectionButtonSites' in keys && 'doubleClickBlbSites' in keys) {
          intercepted=true;
          started();
          await gate;
          return staleSnapshot;
        }
        return originalGet(...args);
      }
    });
    globalThis.__staleSiteActivationGate={startedPromise,release,originalGet};
  });
  try {
    const olderActivation=extensionWorker.evaluate(tabId => ensureContentScriptInTab(tabId),tabId);
    await extensionWorker.evaluate(async () => { await globalThis.__staleSiteActivationGate.startedPromise; });
    await extensionStorage.set({
      pageSelectionButtonSites:{[host]:true},
      doubleClickBlbSites:{[host]:true}
    });
    const newerActivation=extensionWorker.evaluate(tabId => ensureContentScriptInTabWithRetry(tabId),tabId);
    await extensionWorker.evaluate(() => globalThis.__staleSiteActivationGate.release());
    await olderActivation;
    const recovered=await newerActivation;
    await expect.poll(() => contentScriptLoaded(extensionWorker,tabId), {
      message:'a newer ON choice must not inherit an older OFF activation result or require reloading the page'
    }).toMatchObject({fileExecuted:true,initialized:true,doubleClickBound:true});
    expect(recovered).toBe(true);

    // Verify real actions after the recovery, not only the initialization marker.
    await page.locator('#reference').evaluate(element => {
      const range=document.createRange();
      range.selectNodeContents(element);
      const selection=window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
    });
    const floatingButton=page.locator('#blb-suite-page-selection-button');
    await expect(floatingButton).toBeVisible();
    await floatingButton.click();
    await expect.poll(() => hasBlbPassage(extensionWorker,'/kjv/jhn/3/16/')).toBe(true);
    // The handoff can activate a BLB tab; restore the source tab before
    // exercising its real browser double-click gesture.
    await page.bringToFront();
    await extensionWorker.evaluate(async id => chrome.tabs.update(id,{active:true}),tabId);
    await expect.poll(() => extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.id
    )).toBe(tabId);
    await page.evaluate(() => {
      document.querySelector('#reference').innerHTML='Romans 8:<span id="verse-number">28</span>';
    });
    await page.locator('#verse-number').dblclick();
    await expect.poll(() => hasBlbPassage(extensionWorker,'/kjv/rom/8/28/')).toBe(true);
  } finally {
    await extensionWorker.evaluate(() => {
      const gate=globalThis.__staleSiteActivationGate;
      if(gate) Object.defineProperty(chrome.storage.local,'get',{configurable:true,value:gate.originalGet});
      gate?.release?.();
      delete globalThis.__staleSiteActivationGate;
    });
    await extensionStorage.set({
      pageSelectionButtonSites:{[host]:false},
      doubleClickBlbSites:{[host]:false}
    });
    await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
  }
});


test('unrelated Supply of Grace pages activate selection features on first load and in a newly opened tab', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'supplyofgrace.com':true},
    doubleClickBlbSites:{'supplyofgrace.com':true}
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
  await context.route('https://www.supplyofgrace.com/**', route => {
    const url = new URL(route.request().url());
    const body = url.pathname === '/'
      ? '<!doctype html><html><head><title>Supply of Grace source</title></head><body><a id="open-supply-target" target="_blank" href="https://www.supplyofgrace.com/articles/reference-test">Open article</a><p id="first-reference">John 3:16</p></body></html>'
      : '<!doctype html><html><head><title>Supply of Grace article</title></head><body><p id="target-reference">Romans 8:28</p></body></html>';
    return route.fulfill({status:200,contentType:'text/html',body});
  });

  await page.goto('https://www.supplyofgrace.com/',{waitUntil:'domcontentloaded'});
  const firstTabId = await getTabIdForUrl(extensionWorker,'https://www.supplyofgrace.com/*');
  expect(Number.isInteger(firstTabId)).toBe(true);
  await expect.poll(() => contentScriptLoaded(extensionWorker,firstTabId),{
    message:'the shared first-load activation path must initialize Supply of Grace without reloading'
  }).toMatchObject({fileExecuted:true,initialized:true,doubleClickBound:true});

  await page.locator('#first-reference').evaluate(element => {
    const range=document.createRange();
    range.selectNodeContents(element);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  });
  const firstFloating=page.locator('#blb-suite-page-selection-button');
  await expect(firstFloating).toBeVisible();
  await firstFloating.click();
  await expect.poll(() => hasBlbPassage(extensionWorker,'/kjv/jhn/3/16/')).toBe(true);

  // Exercise the context-menu action through the same eligibility and click
  // handlers used by the native right-click menu.
  await page.bringToFront();
  await page.locator('#first-reference').evaluate(element => {
    element.textContent='Romans 8:28';
    const range=document.createRange();
    range.selectNodeContents(element);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  });
  const firstTab={id:firstTabId,url:'https://www.supplyofgrace.com/',title:'Supply of Grace'};
  await expect.poll(() => extensionWorker.evaluate(tab =>
    shouldShowBlbContextMenu(tab,'Romans 8:28'),firstTab)).toBe(true);
  await extensionWorker.evaluate(tab => handleBlbSelectionContextMenuClick({
    menuItemId:'blb-suite-web-selection',
    selectionText:'Romans 8:28'
  },tab),firstTab);
  await expect.poll(() => hasBlbPassage(extensionWorker,'/kjv/rom/8/28/')).toBe(true);

  // Alt+B uses the shared command handler and the selected live document text.
  await page.bringToFront();
  await page.locator('#first-reference').evaluate(element => {
    element.textContent='Acts 4:12';
    const range=document.createRange();
    range.selectNodeContents(element);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  });
  const altBResult=await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
  expect(altBResult?.ok).toBe(true);
  await expect.poll(() => hasBlbPassage(extensionWorker,'/kjv/act/4/12/')).toBe(true);

  // Double-click must resolve a different reference on the same first-load page.
  await page.bringToFront();
  await page.locator('#first-reference').evaluate(element => {
    element.innerHTML='Philippians 4:<span id="supply-first-verse">6</span>';
  });
  await page.locator('#supply-first-verse').dblclick();
  await expect.poll(() => hasBlbPassage(extensionWorker,'/kjv/phl/4/6/')).toBe(true);

  // Bind the popup wait to this source page. The earlier selection actions
  // can asynchronously open BLB tabs, so a context-wide 'page' wait can capture
  // one of those unrelated pages instead of the target=_blank article.
  const destinationPromise=page.waitForEvent('popup');
  await page.locator('#open-supply-target').click();
  const destination=await destinationPromise;
  await destination.waitForLoadState('domcontentloaded');
  const destinationTabId=await getTabIdForUrl(extensionWorker,'https://www.supplyofgrace.com/articles/reference-test');
  expect(Number.isInteger(destinationTabId)).toBe(true);
  await expect.poll(() => contentScriptLoaded(extensionWorker,destinationTabId),{
    message:'a newly opened Supply of Grace tab must initialize on its first document without a manual reload'
  }).toMatchObject({fileExecuted:true,initialized:true,doubleClickBound:true});
  // A target=_blank page is not guaranteed to be the active tab in headed CI.
  // Activate it before testing the user-facing selection action.
  // The destination page can be exercised through Playwright even when Chromium
  // reports another tab as active in headed CI; focus is not part of this test.

  await destination.locator('#target-reference').evaluate(element => {
    const range=document.createRange();
    range.selectNodeContents(element);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  });
  const destinationDiagnostics=[];
  destination.on('console',message => destinationDiagnostics.push({type:message.type(),text:message.text()}));
  destination.on('pageerror',error => destinationDiagnostics.push({type:'pageerror',text:String(error)}));
  const destinationFloating=destination.locator('#blb-suite-page-selection-button');
  await expect(destinationFloating).toBeVisible();
  await destinationFloating.click();
  await expect.poll(async () => ({
    opened:await hasBlbPassage(extensionWorker,'/kjv/rom/8/28/'),
    diagnostics:destinationDiagnostics.slice(-8)
  }),{message:'new-tab Floating Button action must open Romans 8:28; inspect content-script diagnostics if it does not'}).toMatchObject({opened:true});

  // DOM double-click dispatch is scoped to this page; avoid coupling it to
  // lastFocusedWindow tab bookkeeping in headed CI.
  await extensionWorker.evaluate(async id => chrome.scripting.executeScript({
    target:{tabId:id},
    world:'ISOLATED',
    func:() => {
      window.__blbSuiteEnableDoubleClickEquivalentDiagnostics=true;
      window.__blbSuiteDoubleClickEquivalentCalls=[];
    }
  }),destinationTabId);
  await destination.locator('#target-reference').evaluate(element => {
    element.innerHTML='Acts 4:<span id="supply-target-verse">12</span>';
  });
  await destination.locator('#supply-target-verse').dblclick({delay:100});
  await expect.poll(() => extensionWorker.evaluate(async id => {
    const [result]=await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:() => window.__blbSuiteDoubleClickEquivalentCalls || []
    });
    return result?.result || [];
  },destinationTabId)).toContain('12');
  await expect.poll(() => hasBlbPassage(extensionWorker,'/kjv/act/4/12/')).toBe(true);
  await destination.close();
  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    pageSelectionButtonSites:{'supplyofgrace.com':false},
    doubleClickBlbSites:{'supplyofgrace.com':false}
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
});

test('first X.com document activates Floating Button and Double-click without a manual reload', async ({
  page, extensionStorage, extensionWorker
}) => {
  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'x.com':false},
    doubleClickBlbSites:{'x.com':false}
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
  await extensionStorage.set({
    pageSelectionButtonSites:{'x.com':true},
    doubleClickBlbSites:{'x.com':true}
  });

  // Keep the test deterministic while retaining the real x.com origin,
  // optional-host permission check, runtime registration, and tabs.onUpdated
  // current-document injection path.
  await page.route('https://x.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>X first-load regression</title></head><body><p id="reference">John 3:16</p></body></html>'
  }));
  await page.goto('https://x.com/', {waitUntil:'domcontentloaded'});

  const tabId = await getTabIdForUrl(extensionWorker, 'https://x.com/*');
  expect(Number.isInteger(tabId)).toBe(true);

  await expect.poll(() => contentScriptLoaded(extensionWorker, tabId), {
    message:'the first x.com document must receive and initialize the runtime bundle, including the Double-click handler, without reloading'
  }).toMatchObject({fileExecuted:true, initialized:true, doubleClickBound:true});
  expect(await contentScriptLoaded(extensionWorker, tabId)).toMatchObject({
    bundleEvaluationCount:1
  });

  // Exercise the actual floating action on the first document.
  await page.evaluate(() => {
    const target = document.querySelector('#reference');
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
  });
  const floatingButton = page.locator('#blb-suite-page-selection-button');
  await expect(floatingButton).toBeVisible();
  await floatingButton.click();
  await expect.poll(() => hasBlbPassage(extensionWorker, '/kjv/jhn/3/16/')).toBe(true);

  // The Floating Button opens and activates a BLB tab; return to the original
  // x.com document before exercising Double-click on that same document.
  await page.bringToFront();
  await page.evaluate(() => {
    const target = document.querySelector('#reference');
    target.innerHTML = 'Romans 8:<span id="verse-number">28</span>';
  });
  await page.locator('#verse-number').dblclick();
  await expect.poll(() => hasBlbPassage(extensionWorker, '/kjv/rom/8/28/')).toBe(true);

  expect(await contentScriptLoaded(extensionWorker, tabId)).toMatchObject({
    fileExecuted:true,
    initialized:true
  });

  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    pageSelectionButtonSites:{'x.com':false},
    doubleClickBlbSites:{'x.com':false}
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
});

test('an already-open X.com document activates Floating Button and Double-click after site opt-in without a reload', async ({
  page, extensionStorage, extensionWorker
}) => {
  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'x.com':false},
    doubleClickBlbSites:{'x.com':false}
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());

  await page.route('https://x.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>X.com live activation regression</title></head><body><p id="reference">John 3:16</p></body></html>'
  }));
  await page.goto('https://x.com/', {waitUntil:'domcontentloaded'});
  const tabId = await getTabIdForUrl(extensionWorker, 'https://x.com/*');
  expect(Number.isInteger(tabId)).toBe(true);

  await page.evaluate(() => { window.__blbSameDocumentActivationToken = 'same-x-com-document'; });
  await expect.poll(() => contentScriptLoaded(extensionWorker, tabId)).toMatchObject({
    fileExecuted:false,
    initialized:false,
    doubleClickBound:false
  });

  // Enable both features after the page has already loaded. The storage-change
  // activation path must inject and initialize into this existing document.
  await extensionStorage.set({
    pageSelectionButtonSites:{'x.com':true},
    doubleClickBlbSites:{'x.com':true}
  });
  await expect.poll(() => contentScriptLoaded(extensionWorker, tabId), {
    message:'enabling X.com features must activate the existing document without a page reload'
  }).toMatchObject({fileExecuted:true, initialized:true, doubleClickBound:true});

  await page.evaluate(() => {
    const target = document.querySelector('#reference');
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
  });
  const floatingButton = page.locator('#blb-suite-page-selection-button');
  await expect(floatingButton).toBeVisible();
  await floatingButton.click();
  await expect.poll(() => hasBlbPassage(extensionWorker, '/kjv/jhn/3/16/')).toBe(true);

  await page.bringToFront();
  await page.evaluate(() => {
    document.querySelector('#reference').innerHTML = 'Romans 8:<span id="verse-number">28</span>';
  });
  await page.locator('#verse-number').dblclick();
  await expect.poll(() => hasBlbPassage(extensionWorker, '/kjv/rom/8/28/')).toBe(true);
  expect(await page.evaluate(() => window.__blbSameDocumentActivationToken))
    .toBe('same-x-com-document');

  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    pageSelectionButtonSites:{'x.com':false},
    doubleClickBlbSites:{'x.com':false}
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
});

test('a BLB bVerse link opened in a new tab activates destination links on the first load', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({masterEnabled:true});
  await context.route('https://www.blueletterbible.org/**', route => {
    const url = new URL(route.request().url());
    const body = url.pathname.toLowerCase() === '/kjv/rom/8/28/'
      ? '<!doctype html><html><head><title>BLB destination</title></head><body><div id="bVerse_1"><p>Romans 8:28</p></div></body></html>'
      : '<!doctype html><html><head><title>BLB source</title></head><body><div id="bVerse_1"><a id="new-tab-verse" href="https://www.blueletterbible.org/kjv/rom/8/28/">Romans 8:28</a></div></body></html>';
    return route.fulfill({status:200,contentType:'text/html',body});
  });

  await page.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', {waitUntil:'domcontentloaded'});
  // This specifically exercises the bVerse handler, not just passive targets.
  await expect(page.locator('#new-tab-verse')).toHaveAttribute('target','_blank');
  const popupPromise = context.waitForEvent('page');
  await page.locator('#new-tab-verse').click();
  const newTab = await popupPromise;
  await newTab.waitForLoadState('domcontentloaded');

  const newTabId = await getTabIdForUrl(
    extensionWorker,
    'https://www.blueletterbible.org/kjv/rom/8/28/*'
  );
  expect(Number.isInteger(newTabId)).toBe(true);
  await expect.poll(() => contentScriptLoaded(extensionWorker, newTabId), {
    message:'a BLB bVerse destination opened in a new tab must initialize without a manual reload'
  }).toMatchObject({fileExecuted:true, initialized:true});

  // Insert a second bVerse reference after the destination document is live.
  // Its target must be applied by the mutation observer, without reloading.
  await newTab.evaluate(() => {
    const container=document.createElement('div');
    container.id='bVerse_2';
    container.innerHTML='<a id="dynamic-bverse-next" href="https://www.blueletterbible.org/kjv/1co/13/4/">1 Corinthians 13:4</a>';
    document.body.appendChild(container);
  });
  await expect(newTab.locator('#dynamic-bverse-next')).toHaveAttribute('target','_blank');

  const secondPopupPromise = context.waitForEvent('page');
  await newTab.locator('#dynamic-bverse-next').click();
  const secondTab = await secondPopupPromise;
  await secondTab.waitForLoadState('domcontentloaded');
  expect(secondTab.url()).toContain('/kjv/1co/13/4/');
  const secondTabId = await getTabIdForUrl(
    extensionWorker,
    'https://www.blueletterbible.org/kjv/1co/13/4/*'
  );
  expect(Number.isInteger(secondTabId)).toBe(true);
  await expect.poll(() => contentScriptLoaded(extensionWorker, secondTabId), {
    message:'a second-level bVerse destination must initialize without a manual reload'
  }).toMatchObject({fileExecuted:true, initialized:true});

  await closeBlbTabs(extensionWorker);
});

test('a MultiVerse link opened from BLB in a new tab defaults to Tool View on first load', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({masterEnabled:true});
  await context.route('https://www.blueletterbible.org/**', route => {
    const url = new URL(route.request().url());
    const body = url.pathname.toLowerCase() === '/tools/multiverse.cfm'
      ? '<!doctype html><html><head><title>MultiVerse destination</title></head><body><button id="formatButton" class="byVerseResults">Tool View</button><script>document.querySelector("#formatButton").addEventListener("click",function(){this.className=this.classList.contains("byVerseResults")?"multiVerseResults":"byVerseResults";});</script></body></html>'
      : '<!doctype html><html><head><title>BLB source</title></head><body><a id="open-multiverse" target="_blank" href="https://www.blueletterbible.org/tools/MultiVerse.cfm">Open MultiVerse</a></body></html>';
    return route.fulfill({status:200,contentType:'text/html',body});
  });

  await page.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', {waitUntil:'domcontentloaded'});
  const popupPromise = context.waitForEvent('page');
  await page.locator('#open-multiverse').click();
  const newTab = await popupPromise;
  await newTab.waitForLoadState('load');
  await expect(newTab.locator('#formatButton.multiVerseResults')).toBeVisible({timeout:10000});
  await closeBlbTabs(extensionWorker);
});


test('an X.com link opened in a new tab activates Floating Button and Double-click on first load', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'x.com':true},
    doubleClickBlbSites:{'x.com':true}
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
  await context.route('https://x.com/**', route => {
    const url = new URL(route.request().url());
    const body = url.pathname === '/'
      ? '<!doctype html><html><head><title>X source</title></head><body><a id="open-x-target" target="_blank" href="https://x.com/i/status/123">Open post</a></body></html>'
      : '<!doctype html><html><head><title>X destination</title></head><body><p id="x-reference">John 3:16</p></body></html>';
    return route.fulfill({status:200,contentType:'text/html',body});
  });

  await page.goto('https://x.com/', {waitUntil:'domcontentloaded'});
  const sourceTabId = await getTabIdForUrl(extensionWorker, 'https://x.com/');
  expect(Number.isInteger(sourceTabId)).toBe(true);
  await expect.poll(() => contentScriptLoaded(extensionWorker, sourceTabId)).toMatchObject({
    fileExecuted:true, initialized:true, doubleClickBound:true
  });

  const popupPromise = context.waitForEvent('page');
  await page.locator('#open-x-target').click();
  const destination = await popupPromise;
  await destination.waitForLoadState('domcontentloaded');
  const destinationTabId = await getTabIdForUrl(extensionWorker, 'https://x.com/i/status/123');
  expect(Number.isInteger(destinationTabId)).toBe(true);
  await expect.poll(() => contentScriptLoaded(extensionWorker, destinationTabId), {
    message:'the newly opened X.com destination must initialize the extension on its first document, without a reload'
  }).toMatchObject({fileExecuted:true, initialized:true, doubleClickBound:true});

  await destination.locator('#x-reference').evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  });
  const floatingButton = destination.locator('#blb-suite-page-selection-button');
  await expect(floatingButton).toBeVisible();
  await floatingButton.click();
  await expect.poll(() => hasBlbPassage(extensionWorker, '/kjv/jhn/3/16/')).toBe(true);

  await destination.bringToFront();
  await destination.locator('#x-reference').evaluate(element => {
    element.innerHTML = 'Romans 8:<span id="x-verse-number">28</span>';
  });
  await destination.locator('#x-verse-number').dblclick();
  await expect.poll(() => hasBlbPassage(extensionWorker, '/kjv/rom/8/28/')).toBe(true);

  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    pageSelectionButtonSites:{'x.com':false},
    doubleClickBlbSites:{'x.com':false}
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
});


test('PDF selection exposes only the PDF context-menu action, without a duplicate web item', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'__blb_pdf_viewer__':true}
  });

  const result = await extensionWorker.evaluate(async () => {
    const tab = {
      id:940961,
      url:'https://example.com/reference.pdf',
      title:'reference.pdf'
    };
    await installPdfSelectionContextMenu();
    const webEligible = await shouldShowBlbContextMenu(tab, 'John 3:16');
    const pdfEligible = await shouldShowPdfSelectionContextMenu(tab);
    return {webEligible, pdfEligible};
  });

  expect(result).toEqual({webEligible:false, pdfEligible:true});
});

test('selection destination activation retries only Chrome transient tab-drag failures', async ({
  extensionWorker
}) => {
  const result = await extensionWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
    if (!Number.isInteger(tab?.id)) throw new Error('Expected an active browser tab');
    let attempts = 0;
    const activated = await activateTabWithTransientRetry(tab.id, async (id, properties) => {
      attempts++;
      if (attempts === 1) {
        throw new Error('Tabs cannot be edited right now (user may be dragging a tab).');
      }
      return {id, ...properties};
    });
    return {attempts, activatedId:activated.id};
  });

  expect(result).toEqual({attempts:2, activatedId:expect.any(Number)});
});


test('selection runtime messages survive repeated transient No SW dispatch failures', async ({
  page, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'example.com':true},
    doubleClickBlbSites:{}
  });
  await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
  const tabId = await getTabIdForUrl(extensionWorker, 'https://example.com/');
  expect(Number.isInteger(tabId)).toBe(true);
  await expect.poll(() => contentScriptLoaded(extensionWorker, tabId)).toMatchObject({
    fileExecuted:true,
    initialized:true
  });

  const result = await extensionWorker.evaluate(async id => {
    const [injected] = await chrome.scripting.executeScript({
      target:{tabId:id},
      world:'ISOLATED',
      func:async () => {
        let attempts = 0;
        const response = await sendRuntimeMessageWithRetry({
          type:'blbSuiteOpenSelectionText',
          requestId:'no-sw-retry-regression-john-3-16',
          text:'John 3:16'
        }, async () => {
          attempts++;
          if (attempts < 5) throw new Error('No SW');
          return {ok:true};
        });
        return {attempts, response};
      }
    });
    return injected?.result;
  }, tabId);

  expect(result).toEqual({attempts:5, response:{ok:true}});
});


test('extension-update recovery activates an already-open configured page without manual reload', async ({
  page, extensionStorage, extensionWorker
}) => {
  const host = 'supplyofgrace.com';
  const pattern = 'https://www.supplyofgrace.com/*';
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{[host]:true},
    doubleClickBlbSites:{[host]:true}
  });
  await extensionWorker.evaluate(async () => {
    await reconcileRuntimeContentScriptRegistrations();
    globalThis.__blbUpdateRecoveryOriginalEnsure = ensureContentScriptInTabWithRetry;
    ensureContentScriptInTabWithRetry = async () => false;
    await unregisterRuntimeContentScriptForPattern('https://www.supplyofgrace.com/*');
  });
  await page.route('https://www.supplyofgrace.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>Extension update recovery</title></head><body><p id="reference">John 3:16</p></body></html>'
  }));

  try {
    await page.goto('https://www.supplyofgrace.com/extension-update-recovery.html', {
      waitUntil:'domcontentloaded'
    });
    const tabId = await getTabIdForUrl(extensionWorker, pattern);
    expect(Number.isInteger(tabId)).toBe(true);
    expect(await contentScriptLoaded(extensionWorker, tabId)).toMatchObject({
      fileExecuted:false,
      initialized:false,
      doubleClickBound:false
    });

    const recovery = await extensionWorker.evaluate(async () => {
      ensureContentScriptInTabWithRetry = globalThis.__blbUpdateRecoveryOriginalEnsure;
      delete globalThis.__blbUpdateRecoveryOriginalEnsure;
      return injectConfiguredTabsAfterExtensionUpdate();
    });
    expect(recovery.eligibleTabIds).toContain(tabId);
    expect(recovery.activatedTabIds).toContain(tabId);
    await expect.poll(() => contentScriptLoaded(extensionWorker, tabId), {
      message:'extension-update reconciliation must restore the current document without requiring page.reload()'
    }).toMatchObject({
      fileExecuted:true,
      initialized:true,
      doubleClickBound:true
    });
  } finally {
    await extensionWorker.evaluate(() => {
      if (globalThis.__blbUpdateRecoveryOriginalEnsure) {
        ensureContentScriptInTabWithRetry = globalThis.__blbUpdateRecoveryOriginalEnsure;
        delete globalThis.__blbUpdateRecoveryOriginalEnsure;
      }
    });
    await extensionStorage.set({
      pageSelectionButtonSites:{[host]:false},
      doubleClickBlbSites:{[host]:false}
    });
    await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
  }
});


// Repeatedly alternate between first-navigation registration races and
// activation of an already-open X.com document. The test intentionally does
// not reconcile registrations after opting in: that is the asynchronous path
// used by the popup when a site feature is enabled.
test('X.com first-load and existing-document activation survive repeated opt-in races', async ({
  context, extensionStorage, extensionWorker
}) => {
  await closeBlbTabs(extensionWorker);
  await context.route('https://x.com/**', route => route.fulfill({
    status:200,
    contentType:'text/html',
    body:'<!doctype html><html><head><title>X.com activation race</title></head><body><p id="reference">John 3:16</p></body></html>'
  }));

  const openedPages = [];
  try {
    for (let cycle = 0; cycle < 4; cycle++) {
      await extensionStorage.set({
        masterEnabled:true,
        redirectEnabled:false,
        pageSelectionButtonSites:{'x.com':false},
        doubleClickBlbSites:{'x.com':false}
      });
      await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());

      const targetPage = await context.newPage();
      openedPages.push(targetPage);

      if (cycle % 2 === 0) {
        // Existing-document path: load X.com with both site features OFF,
        // then opt in without navigating or refreshing the document.
        await targetPage.goto('https://x.com/', {waitUntil:'domcontentloaded'});
        const tabId = await getTabIdForUrl(extensionWorker, 'https://x.com/*');
        expect(Number.isInteger(tabId)).toBe(true);
        await expect.poll(() => contentScriptLoaded(extensionWorker, tabId)).toMatchObject({
          fileExecuted:false,
          initialized:false,
          doubleClickBound:false
        });
        await extensionStorage.set({
          pageSelectionButtonSites:{'x.com':true},
          doubleClickBlbSites:{'x.com':true}
        });
        await expect.poll(() => contentScriptLoaded(extensionWorker, tabId), {
          message:`X.com existing-document activation failed without reload on cycle ${cycle + 1}`
        }).toMatchObject({fileExecuted:true, initialized:true, doubleClickBound:true});
        const token = `xcom-existing-${cycle}`;
        await targetPage.evaluate(value => { window.__xcomActivationToken = value; }, token);
        expect(await targetPage.evaluate(() => window.__xcomActivationToken)).toBe(token);
      } else {
        // First-navigation path: opt in and navigate immediately. Do not wait
        // for runtime registration; tabs.onUpdated/current-document injection
        // must recover if navigation overlaps registration.
        await extensionStorage.set({
          pageSelectionButtonSites:{'x.com':true},
          doubleClickBlbSites:{'x.com':true}
        });
        await targetPage.goto('https://x.com/', {waitUntil:'domcontentloaded'});
        const tabId = await getTabIdForUrl(extensionWorker, 'https://x.com/*');
        expect(Number.isInteger(tabId)).toBe(true);
        await expect.poll(() => contentScriptLoaded(extensionWorker, tabId), {
          message:`X.com first-document activation failed during registration race on cycle ${cycle + 1}`
        }).toMatchObject({fileExecuted:true, initialized:true, doubleClickBound:true});
      }

      await targetPage.close();
      openedPages.pop();
    }
  } finally {
    for (const targetPage of openedPages) await targetPage.close().catch(() => {});
    await extensionStorage.set({
      pageSelectionButtonSites:{'x.com':false},
      doubleClickBlbSites:{'x.com':false}
    });
    await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
    await closeBlbTabs(extensionWorker);
  }
});


test('live Supply of Grace Substack page supports Show on BLB and Double-click without reload', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  test.setTimeout(90000);
  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{'supplyofgrace.com':true},
    doubleClickBlbSites:{'supplyofgrace.com':true}
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());

  const pageErrors=[];
  page.on('pageerror',error => pageErrors.push(String(error)));
  page.on('console',message => {
    if (message.type()==='error') pageErrors.push(message.text());
  });

  // Use the actual Substack-hosted publication, not a route.fulfill HTML mock.
  await page.goto('https://www.supplyofgrace.com/',{waitUntil:'domcontentloaded',timeout:45000});
  const tabId=await getTabIdForUrl(extensionWorker,'https://www.supplyofgrace.com/*');
  expect(Number.isInteger(tabId)).toBe(true);
  await expect.poll(() => contentScriptLoaded(extensionWorker,tabId),{
    timeout:20000,
    message:'the real Supply of Grace Substack document must initialize on first load'
  }).toMatchObject({fileExecuted:true,initialized:true,doubleClickBound:true});

  // Put a controlled reference inside the live page's main/article region.
  // This preserves Substack's real scripts, CSS, overlays, and event listeners
  // while making the selected text deterministic across changing articles.
  await page.evaluate(() => {
    const host=document.querySelector('main') ||
      document.querySelector('[data-testid*="post"]') ||
      document.body;
    const fixture=document.createElement('article');
    fixture.id='blb-suite-live-site-reference-fixture';
    fixture.style.cssText='display:block;position:relative;margin:24px;padding:16px;background:#fff;color:#111;z-index:1;';
    fixture.innerHTML='<p id="blb-suite-live-show-reference">John 3:16</p><p id="blb-suite-live-double-reference">Romans 8:<span id="blb-suite-live-verse">28</span></p>';
    host.appendChild(fixture);
  });

  await page.locator('#blb-suite-live-show-reference').evaluate(element => {
    const range=document.createRange();
    range.selectNodeContents(element);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  });
  const floating=page.locator('#blb-suite-page-selection-button');
  await expect(floating,{message:'Show on BLB must appear for a selected reference on the live Substack page'}).toBeVisible({timeout:10000});
  await floating.click();
  await expect.poll(() => hasBlbPassage(extensionWorker,'/kjv/jhn/3/16/'),{
    message:'Show on BLB must open John 3:16 from the live Substack page'
  }).toBe(true);

  await page.bringToFront();
  await page.locator('#blb-suite-live-double-reference').evaluate(element => {
    element.innerHTML='Romans 8:<span id="blb-suite-live-verse">28</span>';
  });
  // Substack's onboarding overlay intercepts physical pointer events in CI.
  // Dispatch the same DOM double-click sequence directly at the controlled
  // reference so the extension listener is exercised without depending on
  // unrelated site overlay hit-testing.
  await page.locator('#blb-suite-live-verse').evaluate(element => {
    const options={bubbles:true,cancelable:true,view:window,detail:2};
    element.dispatchEvent(new MouseEvent('mousedown',options));
    element.dispatchEvent(new MouseEvent('mouseup',options));
    element.dispatchEvent(new MouseEvent('click',options));
    element.dispatchEvent(new MouseEvent('mousedown',options));
    element.dispatchEvent(new MouseEvent('mouseup',options));
    element.dispatchEvent(new MouseEvent('click',options));
    element.dispatchEvent(new MouseEvent('dblclick',options));
  });
  await expect.poll(() => hasBlbPassage(extensionWorker,'/kjv/rom/8/28/'),{
    timeout:10000,
    message:'Double-click must open Romans 8:28 on the live Substack page without a reload'
  }).toBe(true);

  // Third-party Substack console errors are outside this extension regression;
  // retain them in diagnostics without making them a blanket pass condition.
  await page.evaluate(() => document.querySelector('#blb-suite-live-site-reference-fixture')?.remove());
  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    pageSelectionButtonSites:{'supplyofgrace.com':false},
    doubleClickBlbSites:{'supplyofgrace.com':false}
  });
  await extensionWorker.evaluate(() => reconcileRuntimeContentScriptRegistrations());
});

test('BLB bVerse links clicked immediately on first paint initialize new tabs without waiting for target processing', async ({
  page, context, extensionStorage, extensionWorker
}) => {
  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({masterEnabled:true,redirectEnabled:false});
  await context.route('https://www.blueletterbible.org/**', route => {
    const url = new URL(route.request().url());
    const isFirstDestination = url.pathname.toLowerCase() === '/kjv/rom/8/28/';
    const body = isFirstDestination
      ? '<!doctype html><html><head><title>Immediate BLB destination</title></head><body><div id="bVerse_1"><p>Romans 8:28</p></div></body></html>'
      : '<!doctype html><html><head><title>Immediate BLB source</title></head><body><div id="bVerse_1"><a id="immediate-first-link" target="_blank" href="https://www.blueletterbible.org/kjv/rom/8/28/">Romans 8:28</a></div></body></html>';
    return route.fulfill({status:200,contentType:'text/html',body});
  });

  // Do not wait for the extension's bVerse target pass or settings-ready
  // callback. The page's native target is already _blank, so this isolates
  // destination-tab startup from source-link target mutation timing.
  await page.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', {waitUntil:'domcontentloaded'});
  const firstPopupPromise = context.waitForEvent('page');
  await page.locator('#immediate-first-link').click();
  const firstDestination = await firstPopupPromise;
  await firstDestination.waitForLoadState('domcontentloaded');

  const firstTabId = await getTabIdForUrl(
    extensionWorker,
    'https://www.blueletterbible.org/kjv/rom/8/28/*'
  );
  expect(Number.isInteger(firstTabId)).toBe(true);
  await expect.poll(() => contentScriptLoaded(extensionWorker, firstTabId), {
    message:'an immediately clicked BLB bVerse destination must initialize on its first document without waiting or reloading'
  }).toMatchObject({fileExecuted:true,initialized:true});

  // Insert a native _blank bVerse link into the already-live destination and
  // click it immediately. This covers a second navigation without waiting for
  // the extension's MutationObserver/animation-frame target pass.
  await firstDestination.evaluate(() => {
    const container=document.createElement('div');
    container.id='bVerse_2';
    container.innerHTML='<a id="immediate-second-link" target="_blank" href="https://www.blueletterbible.org/kjv/1co/13/4/">1 Corinthians 13:4</a>';
    document.body.appendChild(container);
  });
  const secondPopupPromise = context.waitForEvent('page');
  await firstDestination.locator('#immediate-second-link').click();
  const secondDestination = await secondPopupPromise;
  await secondDestination.waitForLoadState('domcontentloaded');
  expect(secondDestination.url()).toContain('/kjv/1co/13/4/');

  const secondTabId = await getTabIdForUrl(
    extensionWorker,
    'https://www.blueletterbible.org/kjv/1co/13/4/*'
  );
  expect(Number.isInteger(secondTabId)).toBe(true);
  await expect.poll(() => contentScriptLoaded(extensionWorker, secondTabId), {
    message:'an immediately clicked dynamically inserted BLB bVerse destination must initialize without a manual reload'
  }).toMatchObject({fileExecuted:true,initialized:true});

  await closeBlbTabs(extensionWorker);
});

test('BLB destination activation is retried after an overlapping same-origin activation settles', async ({
  page, context, extensionWorker, extensionStorage
}) => {
  await closeBlbTabs(extensionWorker);
  await extensionStorage.set({
    masterEnabled:true,
    redirectEnabled:false,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{}
  });
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    body:'<!doctype html><html><head><title>BLB overlapping activation</title></head><body><p>John 3:16</p></body></html>'
  }));

  await page.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', {waitUntil:'load'});
  const tabId = await getTabIdForUrl(extensionWorker, 'https://www.blueletterbible.org/*');
  expect(Number.isInteger(tabId)).toBe(true);
  await expect.poll(() => contentScriptLoaded(extensionWorker, tabId))
    .toMatchObject({fileExecuted:true, initialized:true});

  await extensionWorker.evaluate(id => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const originalRetry = ensureContentScriptInTabWithRetry;
    const originalHostAccess = hasHostAccessForTab;
    const state = {release, originalRetry, originalHostAccess, retryCalls:0, lockObserved:false, thenObserved:false, catchObservations:[], thenObservation:null, recoveryPromise:null};
    const trackedLock = {
      then: (onFulfilled, onRejected) => {
        state.thenObserved = true;
        state.thenObservation = {
          stack:new Error('trackedLock.then').stack || '',
          mapIdentity:contentScriptInjectionLocks.get(id) === trackedLock,
          fulfilledType:typeof onFulfilled,
          rejectedType:typeof onRejected
        };
        return gate.then(onFulfilled, onRejected);
      },
      catch: onRejected => {
        state.lockObserved = true;
        state.catchObservations.push({
          stack:new Error('trackedLock.catch').stack || '',
          mapIdentity:contentScriptInjectionLocks.get(id) === trackedLock
        });
        return gate.catch(onRejected);
      }
    };
    globalThis.__blbOverlappingActivation = state;
    ensureContentScriptInTabWithRetry = async (...args) => {
      state.retryCalls += 1;
      return originalRetry(...args);
    };
    hasHostAccessForTab = async () => false;
    contentScriptInjectionLocks.set(id, trackedLock);
    state.recoveryPromise = ensureContentScriptInTab(id);
  }, tabId);

  try {
    await page.goto('https://www.blueletterbible.org/kjv/rom/8/28/', {waitUntil:'load'});
    expect(page.url()).toContain('/kjv/rom/8/28/');
    await expect.poll(() => extensionWorker.evaluate(async id => {
      const tab = await chrome.tabs.get(id);
      const state = globalThis.__blbOverlappingActivation;
      return tab.status === 'complete' && state.lockObserved === true &&
        state.thenObserved === true && state.catchObservations.length > 0;
    }, tabId), {timeout:10000}).toBe(true);

    // Capture the actual production callsites, not merely a same-named Map write.
    // The async listener's return must assimilate the thenable; its catch path
    // must originate at the earlierActivation read in the same listener.
    const consumerTrace = await extensionWorker.evaluate(() => {
      const state = globalThis.__blbOverlappingActivation;
      return {thenObservation:state.thenObservation, catchObservations:state.catchObservations};
    });
    expect(consumerTrace.thenObservation.mapIdentity).toBe(true);
    expect(consumerTrace.thenObservation.fulfilledType).toBe('function');
    expect(consumerTrace.thenObservation.rejectedType).toBe('function');
    // V8 does not guarantee exact source line frames for calls made from
    // async event listeners. Assert both production catch consumers invoked
    // the same Map-owned thenable, and retain the captured stacks as diagnostics.
    expect(consumerTrace.catchObservations.length).toBeGreaterThanOrEqual(2);
    expect(consumerTrace.catchObservations.every(observation =>
      observation.mapIdentity === true
    )).toBe(true);
    expect(consumerTrace.catchObservations.every(observation =>
      observation.stack.includes('background.js')
    )).toBe(true);

    await extensionWorker.evaluate(id => {
      const state = globalThis.__blbOverlappingActivation;
      contentScriptInjectionLocks.delete(id);
      // The destination recovery must run with the tab's real permission state.
      // The temporary denial above only keeps the outgoing activation stale;
      // leaving it in place would make the follow-up retry correctly refuse injection.
      hasHostAccessForTab = state.originalHostAccess;
      state.release();
    }, tabId);

    await expect.poll(() => extensionWorker.evaluate(() =>
      globalThis.__blbOverlappingActivation.retryCalls
    ), {timeout:15000}).toBeGreaterThan(0);
    await expect.poll(() => contentScriptLoaded(extensionWorker, tabId), {
      timeout:15000,
      message:'the destination document must be initialized by the follow-up activation, not by the outgoing promise'
    }).toMatchObject({fileExecuted:true, initialized:true});
  } finally {
    await extensionWorker.evaluate(async id => {
      const state = globalThis.__blbOverlappingActivation;
      if (state) {
        contentScriptInjectionLocks.delete(id);
        state.release();
        if (state.recoveryPromise) await state.recoveryPromise;
        ensureContentScriptInTabWithRetry = state.originalRetry;
        hasHostAccessForTab = state.originalHostAccess;
        delete globalThis.__blbOverlappingActivation;
      }
    }, tabId).catch(() => {});
    await closeBlbTabs(extensionWorker);
  }
});
