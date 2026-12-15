const { test, expect } = require('./fixtures');

const SITE = 'example.com';

async function preparePopup(page, extensionId, extensionStorage, extensionWorker, {
  pageButton,
  doubleClick,
  permission = true
} = {}) {
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: pageButton === undefined ? {} : { [SITE]: pageButton },
    doubleClickBlbSites: doubleClick === undefined ? {} : { [SITE]: doubleClick },
    pendingSiteFeatureToggles: {}
  });

  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect.poll(() => page.locator('body').evaluate(body =>
    !body.classList.contains('popup-loading')
  )).toBe(true);
  await page.evaluate(async permissionResult => {
    const originalQuery = chrome.tabs.query.bind(chrome.tabs);
    Object.defineProperty(chrome.tabs, 'query', {
      configurable: true,
      value: async queryInfo => queryInfo?.active
        ? [{ id: 987654, url: 'https://example.com/', title: 'Example' }]
        : originalQuery(queryInfo)
    });
    Object.defineProperty(chrome.permissions, 'request', {
      configurable: true,
      value: async () => permissionResult
    });
    // These tests isolate preference independence. The active-tab ID above is
    // deliberately synthetic, so acknowledge the activation request here;
    // real tab injection success/failure is covered by lifecycle integration
    // tests rather than by this popup preference fixture.
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable: true,
      value: message => message?.type === 'blbSuiteEnsureContentScript'
        ? Promise.resolve({ok:true})
        : originalSendMessage(message)
    });
    render(await getState());
  }, permission);
  // The checkbox inputs are intentionally visually hidden; interact with
  // their visible switch surfaces, matching the real popup UI.
  await expect(page.locator('#pageSetting')).toBeVisible();
  await expect(page.locator('#doubleSetting')).toBeVisible();
  await expect(page.locator('#pageButton')).toBeEnabled();
  await expect(page.locator('#doubleClick')).toBeEnabled();

  const stored = await extensionWorker.evaluate(() => chrome.storage.local.get({
    pageSelectionButtonSites: {},
    doubleClickBlbSites: {}
  }));
  expect(stored.pageSelectionButtonSites[SITE]).toBe(pageButton);
  expect(stored.doubleClickBlbSites[SITE]).toBe(doubleClick);
}

async function readSitePreferences(extensionWorker) {
  return extensionWorker.evaluate(() => chrome.storage.local.get({
    pageSelectionButtonSites: {},
    doubleClickBlbSites: {},
    pendingSiteFeatureToggles: {},
    siteFeaturePreferenceRequestIds: {}
  }));
}

test('a delayed activation failure cannot roll back a newer preference from another popup', async ({
  page, context, extensionId, extensionStorage, extensionWorker
}) => {
  await preparePopup(page, extensionId, extensionStorage, extensionWorker, {
    pageButton:false,
    doubleClick:false
  });

  await page.evaluate(() => {
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.__activationStarted = false;
    window.__resolveActivation = null;
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => message?.type === 'blbSuiteEnsureContentScript'
        ? new Promise(resolve => {
            window.__activationStarted = true;
            window.__resolveActivation = resolve;
          })
        : originalSendMessage(message)
    });
  });

  // Popup A commits ON, then remains suspended while content-script
  // activation is pending.
  await page.locator('#pageSetting .slider').click();
  await expect.poll(() => page.evaluate(() => window.__activationStarted)).toBe(true);
  await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
    pageSelectionButtonSites:{[SITE]:true}
  });

  // Popup B observes the shared preference, changes it OFF, then ON again.
  // Its second ON request is now the latest durable user intent.
  const secondPopup = await context.newPage();
  await secondPopup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect.poll(() => secondPopup.locator('body').evaluate(body =>
    !body.classList.contains('popup-loading')
  )).toBe(true);
  await secondPopup.evaluate(async () => {
    const originalQuery = chrome.tabs.query.bind(chrome.tabs);
    Object.defineProperty(chrome.tabs, 'query', {
      configurable:true,
      value:queryInfo => queryInfo?.active
        ? Promise.resolve([{id:987654,url:'https://example.com/',title:'Example'}])
        : originalQuery(queryInfo)
    });
    window.__permissionRequested = false;
    window.__grantPermission = null;
    Object.defineProperty(chrome.permissions, 'request', {
      configurable:true,
      value:() => new Promise(resolve => {
        window.__permissionRequested = true;
        window.__grantPermission = resolve;
      })
    });
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => message?.type === 'blbSuiteEnsureContentScript'
        ? Promise.resolve({ok:true})
        : originalSendMessage(message)
    });
    render(await getState());
  });
  await expect(secondPopup.locator('#pageButton')).toBeChecked();
  await secondPopup.locator('#pageSetting .slider').click();
  await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
    pageSelectionButtonSites:{[SITE]:false}
  });
  await secondPopup.locator('#pageSetting .slider').click();
  await expect.poll(() => secondPopup.evaluate(() => window.__permissionRequested)).toBe(true);
  await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
    pageSelectionButtonSites:{[SITE]:false},
    pendingSiteFeatureToggles:{'https://example.com/*':{feature:'pageButton'}}
  });

  // Popup B has claimed the newer pending ON intent, but its permission
  // prompt has not resolved. Popup A's older activation failure must not
  // cancel or roll back that newer intent.
  await page.evaluate(() => window.__resolveActivation?.({ok:false}));
  await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
    pageSelectionButtonSites:{[SITE]:false},
    pendingSiteFeatureToggles:{'https://example.com/*':{feature:'pageButton'}}
  });

  await secondPopup.evaluate(() => window.__grantPermission?.(true));
  await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
    pageSelectionButtonSites:{[SITE]:true},
    pendingSiteFeatureToggles:{}
  });
  await secondPopup.close();
});

for (const otherState of ['on', 'off', 'unset']) {
  test(`popup Show on grant preserves Double-click when its prior state is ${otherState}`, async ({
    page, extensionId, extensionStorage, extensionWorker
  }) => {
    const doubleClick = otherState === 'on' ? true : otherState === 'off' ? false : undefined;
    await preparePopup(page, extensionId, extensionStorage, extensionWorker, {
      pageButton: false,
      doubleClick
    });

    await page.locator('#pageSetting .slider').click();
    await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
      pageSelectionButtonSites: { [SITE]: true },
      doubleClickBlbSites: doubleClick === undefined ? {} : { [SITE]: doubleClick },
      pendingSiteFeatureToggles: {}
    });
    const stored = await readSitePreferences(extensionWorker);
    expect(Object.hasOwn(stored.doubleClickBlbSites, SITE)).toBe(doubleClick !== undefined);
    expect(stored.doubleClickBlbSites[SITE]).toBe(doubleClick);
  });

  test(`popup Double-click grant preserves Show on when its prior state is ${otherState}`, async ({
    page, extensionId, extensionStorage, extensionWorker
  }) => {
    const pageButton = otherState === 'on' ? true : otherState === 'off' ? false : undefined;
    await preparePopup(page, extensionId, extensionStorage, extensionWorker, {
      pageButton,
      doubleClick: false
    });

    await page.locator('#doubleSetting .slider').click();
    await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
      doubleClickBlbSites: { [SITE]: true },
      pageSelectionButtonSites: pageButton === undefined ? {} : { [SITE]: pageButton },
      pendingSiteFeatureToggles: {}
    });
    const stored = await readSitePreferences(extensionWorker);
    expect(Object.hasOwn(stored.pageSelectionButtonSites, SITE)).toBe(pageButton !== undefined);
    expect(stored.pageSelectionButtonSites[SITE]).toBe(pageButton);
  });
}

for (const feature of ['pageButton', 'doubleClick']) {
  test(`turning popup ${feature} OFF preserves the other enabled site feature`, async ({
    page, extensionId, extensionStorage, extensionWorker
  }) => {
    await preparePopup(page, extensionId, extensionStorage, extensionWorker, {
      pageButton: true,
      doubleClick: true
    });

    await page.locator(feature === 'pageButton' ? '#pageSetting .slider' : '#doubleSetting .slider').click();
    await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
      pageSelectionButtonSites: { [SITE]: feature !== 'pageButton' },
      doubleClickBlbSites: { [SITE]: feature !== 'doubleClick' },
      pendingSiteFeatureToggles: {}
    });
  });
}

for (const feature of ['pageButton', 'doubleClick']) {
  test(`denying the popup ${feature} permission leaves the other site feature unchanged`, async ({
    page, extensionId, extensionStorage, extensionWorker
  }) => {
    await preparePopup(page, extensionId, extensionStorage, extensionWorker, {
      pageButton: feature === 'doubleClick',
      doubleClick: feature === 'pageButton',
      permission: false
    });

    await page.locator(feature === 'pageButton' ? '#pageSetting .slider' : '#doubleSetting .slider').click();
    await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
      pageSelectionButtonSites: { [SITE]: feature === 'doubleClick' },
      doubleClickBlbSites: { [SITE]: feature === 'pageButton' },
      pendingSiteFeatureToggles: {}
    });
  });
}

for (const feature of ['pageButton', 'doubleClick']) {
  test(`closing and reopening the popup during the ${feature} permission request preserves the pending choice`, async ({
    page, context, extensionId, extensionStorage, extensionWorker
  }) => {
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { [SITE]: feature === 'doubleClick' },
      doubleClickBlbSites: { [SITE]: feature === 'pageButton' },
      pendingSiteFeatureToggles: {}
    });

    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect.poll(() => page.locator('body').evaluate(body =>
      !body.classList.contains('popup-loading')
    )).toBe(true);
    await page.evaluate(async () => {
      const originalQuery = chrome.tabs.query.bind(chrome.tabs);
      Object.defineProperty(chrome.tabs, 'query', {
        configurable: true,
        value: async queryInfo => queryInfo?.active
          ? [{ id: 987654, url: 'https://example.com/', title: 'Example' }]
          : originalQuery(queryInfo)
      });
      window.__sitePermissionRequested = false;
      Object.defineProperty(chrome.permissions, 'request', {
        configurable: true,
        value: () => new Promise(() => {
          window.__sitePermissionRequested = true;
        })
      });
      render(await getState());
    });
    await expect(page.locator(feature === 'pageButton' ? '#pageSetting' : '#doubleSetting')).toBeVisible();
    await page.locator(feature === 'pageButton' ? '#pageSetting .slider' : '#doubleSetting .slider').click();
    await expect.poll(() => page.evaluate(() => window.__sitePermissionRequested)).toBe(true);

    await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
      pendingSiteFeatureToggles: {
        'https://example.com/*': { feature }
      }
    });
    await page.close();

    // Reopening the popup must not discard or rewrite the unresolved intent.
    const reopenedPopup = await context.newPage();
    await reopenedPopup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect.poll(() => reopenedPopup.locator('body').evaluate(body =>
      !body.classList.contains('popup-loading')
    )).toBe(true);
    const duringReopen = await readSitePreferences(extensionWorker);
    expect(duringReopen.pendingSiteFeatureToggles['https://example.com/*']?.feature).toBe(feature);
    expect(duringReopen.pageSelectionButtonSites[SITE]).toBe(feature === 'doubleClick');
    expect(duringReopen.doubleClickBlbSites[SITE]).toBe(feature === 'pageButton');
    await reopenedPopup.close();

    const beforeGrant = await readSitePreferences(extensionWorker);
    expect(beforeGrant.pageSelectionButtonSites[SITE]).toBe(feature === 'doubleClick');
    expect(beforeGrant.doubleClickBlbSites[SITE]).toBe(feature === 'pageButton');

    const committed = await extensionWorker.evaluate(() =>
      commitPendingSiteFeatureTogglesForGrantedOrigins(['https://example.com/*'])
    );
    expect(committed.committed).toEqual([{ origin: 'https://example.com/*', feature }]);

    const afterGrant = await readSitePreferences(extensionWorker);
    expect(afterGrant.pageSelectionButtonSites[SITE]).toBe(true);
    expect(afterGrant.doubleClickBlbSites[SITE]).toBe(true);
    expect(afterGrant.pendingSiteFeatureToggles).toEqual({});
  });
}


for (const feature of ['pageButton', 'doubleClick']) {
  test(`turning the global master OFF during a pending popup permission request blocks a later grant for ${feature}`, async ({
    page, extensionId, extensionStorage, extensionWorker
  }) => {
    await extensionStorage.set({
      masterEnabled:true,
      pageSelectionButtonSites:{[SITE]:false},
      doubleClickBlbSites:{[SITE]:false},
      pendingSiteFeatureToggles:{}
    });

    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect.poll(() => page.locator('body').evaluate(body =>
      !body.classList.contains('popup-loading')
    )).toBe(true);
    await page.evaluate(async () => {
      const originalQuery = chrome.tabs.query.bind(chrome.tabs);
      Object.defineProperty(chrome.tabs, 'query', {
        configurable:true,
        value:async queryInfo => queryInfo?.active
          ? [{id:987654,url:'https://example.com/',title:'Example'}]
          : originalQuery(queryInfo)
      });
      window.__resolveSitePermissionRequest = null;
      Object.defineProperty(chrome.permissions, 'request', {
        configurable:true,
        value:() => new Promise(resolve => {
          window.__resolveSitePermissionRequest = () => resolve(true);
        })
      });
      render(await getState());
    });

    const featureSelector = feature === 'pageButton' ? '#pageSetting .slider' : '#doubleSetting .slider';
    await expect(page.locator(featureSelector)).toBeVisible();
    await page.locator(featureSelector).click();

    await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
      pendingSiteFeatureToggles:{
        'https://example.com/*':{feature}
      }
    });
    await expect.poll(() => page.evaluate(() =>
      typeof window.__resolveSitePermissionRequest === 'function'
    )).toBe(true);

    // The host permission prompt is still unresolved when the user closes
    // the global gate from the same popup.
    await page.locator('label.master-switch .slider').click();
    await expect.poll(async () => extensionWorker.evaluate(async () =>
      (await chrome.storage.local.get({masterEnabled:true})).masterEnabled
    )).toBe(false);

    // Simulate Chrome resolving the outstanding prompt after global OFF.
    await page.evaluate(() => window.__resolveSitePermissionRequest());
    const grantResult = await extensionWorker.evaluate(() =>
      commitPendingSiteFeatureTogglesForGrantedOrigins(['https://example.com/*'])
    );
    expect(grantResult.committed).toEqual([]);

    await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
      pageSelectionButtonSites:{[SITE]:false},
      doubleClickBlbSites:{[SITE]:false},
      pendingSiteFeatureToggles:{}
    });
  });
}


for (const feature of ['pageButton','doubleClick']) {
  test(`an explicit OFF while ${feature} permission is pending wins over a later grant`, async ({
    page, extensionId, extensionStorage, extensionWorker
  }) => {
    await extensionStorage.set({
      masterEnabled:true,
      pageSelectionButtonSites:{[SITE]:false},
      doubleClickBlbSites:{[SITE]:false},
      pendingSiteFeatureToggles:{}
    });
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect.poll(() => page.locator('body').evaluate(body => !body.classList.contains('popup-loading'))).toBe(true);
    await page.evaluate(async () => {
      const originalQuery = chrome.tabs.query.bind(chrome.tabs);
      Object.defineProperty(chrome.tabs,'query',{configurable:true,value:async info =>
        info?.active ? [{id:987654,url:'https://example.com/',title:'Example'}] : originalQuery(info)});
      window.__resolvePermission = null;
      Object.defineProperty(chrome.permissions,'request',{configurable:true,value:() =>
        new Promise(resolve => { window.__resolvePermission = resolve; })});
      render(await getState());
    });
    const selector = feature==='pageButton' ? '#pageSetting .slider' : '#doubleSetting .slider';
    await page.locator(selector).click();
    await expect.poll(async () => (await readSitePreferences(extensionWorker)).pendingSiteFeatureToggles)
      .toMatchObject({'https://example.com/*':{feature}});
    await expect.poll(() => page.evaluate(() => typeof window.__resolvePermission)).toBe('function');

    // The second click is an explicit OFF while the first permission request
    // remains unresolved. It must cancel only this feature's pending intent.
    await page.locator(selector).click();
    await expect.poll(async () => (await readSitePreferences(extensionWorker)).pendingSiteFeatureToggles).toEqual({});
    await page.evaluate(() => window.__resolvePermission(true));

    await expect.poll(async () => {
      const stored = await readSitePreferences(extensionWorker);
      return {
        page:stored.pageSelectionButtonSites[SITE],
        double:stored.doubleClickBlbSites[SITE],
        pending:stored.pendingSiteFeatureToggles
      };
    }).toEqual({page:false,double:false,pending:{}});
  });
}

for (const feature of ['pageButton','doubleClick']) {
  test(`a denied ${feature} permission resolving after global OFF leaves both site preferences unchanged`, async ({
    page, extensionId, extensionStorage, extensionWorker
  }) => {
    await extensionStorage.set({
      masterEnabled:true,
      pageSelectionButtonSites:{[SITE]:feature==='doubleClick'},
      doubleClickBlbSites:{[SITE]:feature==='pageButton'},
      pendingSiteFeatureToggles:{}
    });
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect.poll(() => page.locator('body').evaluate(body => !body.classList.contains('popup-loading'))).toBe(true);
    await page.evaluate(async () => {
      const originalQuery = chrome.tabs.query.bind(chrome.tabs);
      Object.defineProperty(chrome.tabs,'query',{configurable:true,value:async info =>
        info?.active ? [{id:987654,url:'https://example.com/',title:'Example'}] : originalQuery(info)});
      window.__resolvePermission = null;
      Object.defineProperty(chrome.permissions,'request',{configurable:true,value:() =>
        new Promise(resolve => { window.__resolvePermission = resolve; })});
      render(await getState());
    });
    const selector = feature==='pageButton' ? '#pageSetting .slider' : '#doubleSetting .slider';
    await page.locator(selector).click();
    await expect.poll(async () => (await readSitePreferences(extensionWorker)).pendingSiteFeatureToggles)
      .toMatchObject({'https://example.com/*':{feature}});
    await page.locator('label.master-switch .slider').click();
    await expect.poll(async () => extensionWorker.evaluate(async () =>
      (await chrome.storage.local.get({masterEnabled:true})).masterEnabled
    )).toBe(false);
    await page.evaluate(() => window.__resolvePermission(true));

    await expect.poll(async () => {
      const stored = await readSitePreferences(extensionWorker);
      return {
        master:(await extensionWorker.evaluate(async () =>
          (await chrome.storage.local.get({masterEnabled:true})).masterEnabled)),
        page:stored.pageSelectionButtonSites[SITE],
        double:stored.doubleClickBlbSites[SITE],
        pending:stored.pendingSiteFeatureToggles
      };
    }).toEqual({
      master:false,
      page:feature==='doubleClick',
      double:feature==='pageButton',
      pending:{}
    });
  });
}

test('same-origin Show on and Double-click permission intents survive either preparation order and commit independently', async ({
  page, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{[SITE]:false},
    doubleClickBlbSites:{[SITE]:false},
    pendingSiteFeatureToggles:{}
  });
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  for (const order of [['pageButton','doubleClick'],['doubleClick','pageButton']]) {
    await extensionStorage.set({
      pageSelectionButtonSites:{[SITE]:false},
      doubleClickBlbSites:{[SITE]:false},
      pendingSiteFeatureToggles:{}
    });
    const prepared = await page.evaluate(async features => {
      const results = [];
      for (const feature of features) {
        results.push(await chrome.runtime.sendMessage({
          type:'blbSuitePrepareSiteFeatureToggle',
          origin:'https://example.com/*',
          feature
        }));
      }
      return results;
    }, order);
    expect(prepared).toEqual([
      {ok:true,pending:true,requestId:expect.any(String)},
      {ok:true,pending:true,requestId:expect.any(String)}
    ]);
    expect(prepared[0].requestId).not.toBe(prepared[1].requestId);
    const pending = await readSitePreferences(extensionWorker);
    expect(pending.pendingSiteFeatureToggles['https://example.com/*'].features).toEqual({
      [order[0]]:expect.objectContaining({requestedAt:expect.any(Number)}),
      [order[1]]:expect.objectContaining({requestedAt:expect.any(Number)})
    });

    const committed = await extensionWorker.evaluate(() =>
      commitPendingSiteFeatureTogglesForGrantedOrigins(['https://example.com/*'])
    );
    expect(committed.committed).toHaveLength(2);
    expect(committed.committed.map(item => item.feature).sort()).toEqual(['doubleClick','pageButton']);
    const stored = await readSitePreferences(extensionWorker);
    expect(stored.pageSelectionButtonSites[SITE]).toBe(true);
    expect(stored.doubleClickBlbSites[SITE]).toBe(true);
    expect(stored.pendingSiteFeatureToggles).toEqual({});
  }
});


for (const feature of ['pageButton','doubleClick']) {
  test(`an explicit ${feature} OFF is durable if the popup closes before a later permission grant`, async ({
    page, extensionId, extensionStorage, extensionWorker
  }) => {
    await extensionStorage.set({
      masterEnabled:true,
      pageSelectionButtonSites:{[SITE]:false},
      doubleClickBlbSites:{[SITE]:false},
      pendingSiteFeatureToggles:{}
    });
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect.poll(() => page.locator('body').evaluate(body => !body.classList.contains('popup-loading'))).toBe(true);
    await page.evaluate(async () => {
      const originalQuery = chrome.tabs.query.bind(chrome.tabs);
      Object.defineProperty(chrome.tabs,'query',{configurable:true,value:async info =>
        info?.active ? [{id:987654,url:'https://example.com/',title:'Example'}] : originalQuery(info)});
      Object.defineProperty(chrome.permissions,'request',{configurable:true,value:() => new Promise(() => {})});
      render(await getState());
    });
    const selector = feature==='pageButton' ? '#pageSetting .slider' : '#doubleSetting .slider';
    await page.locator(selector).click();
    await expect.poll(async () => (await readSitePreferences(extensionWorker)).pendingSiteFeatureToggles)
      .toMatchObject({'https://example.com/*':{feature}});
    await page.locator(selector).click();

    await expect.poll(async () => {
      const stored = await readSitePreferences(extensionWorker);
      return {
        page:stored.pageSelectionButtonSites[SITE],
        double:stored.doubleClickBlbSites[SITE],
        pending:stored.pendingSiteFeatureToggles
      };
    }).toEqual({page:false,double:false,pending:{}});
    await page.close();

    // Model the eventual permissions.onAdded callback after the popup is gone.
    const lateGrant = await extensionWorker.evaluate(() =>
      commitPendingSiteFeatureTogglesForGrantedOrigins(['https://example.com/*'])
    );
    expect(lateGrant.committed).toEqual([]);
    const afterGrant = await readSitePreferences(extensionWorker);
    expect(afterGrant.pageSelectionButtonSites[SITE]).toBe(false);
    expect(afterGrant.doubleClickBlbSites[SITE]).toBe(false);
    expect(afterGrant.pendingSiteFeatureToggles).toEqual({});
  });
}


for (const resolutionOrder of [['pageButton','doubleClick'],['doubleClick','pageButton']]) {
  test(`independent same-origin permission requests commit correctly when resolved ${resolutionOrder.join(' then ')}`, async ({
    page, extensionId, extensionStorage, extensionWorker
  }) => {
    await extensionStorage.set({
      masterEnabled:true,
      pageSelectionButtonSites:{[SITE]:false},
      doubleClickBlbSites:{[SITE]:false},
      pendingSiteFeatureToggles:{}
    });
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect.poll(() => page.locator('body').evaluate(body => !body.classList.contains('popup-loading'))).toBe(true);
    await page.evaluate(async () => {
      const originalQuery = chrome.tabs.query.bind(chrome.tabs);
      Object.defineProperty(chrome.tabs,'query',{configurable:true,value:async info =>
        info?.active ? [{id:987654,url:'https://example.com/',title:'Example'}] : originalQuery(info)});
      // This test exercises independent permission-intent commits, not
      // current-document injection. The synthetic tab ID must not make the
      // popup's post-grant activation request fail and roll back the choice.
      const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
      Object.defineProperty(chrome.runtime,'sendMessage',{configurable:true,value:message =>
        message?.type==='blbSuiteEnsureContentScript'
          ? Promise.resolve({ok:true})
          : originalSendMessage(message)});
      window.__permissionResolvers = {};
      let requestIndex = 0;
      const requestFeatures = ['pageButton','doubleClick'];
      Object.defineProperty(chrome.permissions,'request',{configurable:true,value:() => {
        const feature = requestFeatures[requestIndex++];
        return new Promise(resolve => { window.__permissionResolvers[feature] = resolve; });
      }});
      render(await getState());
    });

    await page.locator('#pageSetting .slider').click();
    await expect.poll(() => page.evaluate(() =>
      typeof window.__permissionResolvers.pageButton === 'function'
    )).toBe(true);
    await page.locator('#doubleSetting .slider').click();
    await expect.poll(() => page.evaluate(() =>
      typeof window.__permissionResolvers.doubleClick === 'function'
    )).toBe(true);
    await expect.poll(async () => (await readSitePreferences(extensionWorker))
      .pendingSiteFeatureToggles['https://example.com/*']?.features
    ).toMatchObject({
      pageButton:{requestedAt:expect.any(Number)},
      doubleClick:{requestedAt:expect.any(Number)}
    });

    for (const feature of resolutionOrder) {
      await page.evaluate(name => window.__permissionResolvers[name](true), feature);
      const key = feature==='pageButton' ? 'pageSelectionButtonSites' : 'doubleClickBlbSites';
      await expect.poll(async () => (await readSitePreferences(extensionWorker))[key][SITE]).toBe(true);
    }
    const stored = await readSitePreferences(extensionWorker);
    expect(stored.pageSelectionButtonSites[SITE]).toBe(true);
    expect(stored.doubleClickBlbSites[SITE]).toBe(true);
    expect(stored.pendingSiteFeatureToggles).toEqual({});
  });
}


for (const feature of ['pageButton', 'doubleClick']) {
  test(`failed popup ${feature} content-script activation rolls its saved preference back to OFF`, async ({
    page, extensionId, extensionStorage, extensionWorker
  }) => {
    await preparePopup(page, extensionId, extensionStorage, extensionWorker, {
      pageButton: false,
      doubleClick: false
    });
    await page.evaluate(() => {
      const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
      Object.defineProperty(chrome.runtime, 'sendMessage', {
        configurable: true,
        value: message => message?.type === 'blbSuiteEnsureContentScript'
          ? Promise.resolve({ok:false, reason:'injection-failed'})
          : originalSendMessage(message)
      });
    });

    await page.locator(feature === 'pageButton' ? '#pageSetting .slider' : '#doubleSetting .slider').click();
    await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
      pageSelectionButtonSites: { [SITE]: false },
      doubleClickBlbSites: { [SITE]: false }
    });
    await expect(page.locator(feature === 'pageButton' ? '#pageButton' : '#doubleClick')).not.toBeChecked();
    await expect(page.locator('#studyStatus')).toContainText(
      feature === 'pageButton'
        ? 'Show on BLB activation failed'
        : 'Double-click activation failed'
    );
  });
}


test('concurrent popup preference commits preserve both host entries', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{},
    pendingSiteFeatureToggles:{}
  });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect.poll(() => page.locator('body').evaluate(body =>
    !body.classList.contains('popup-loading')
  )).toBe(true);

  const responses = await page.evaluate(async () => {
    const intents = await Promise.all([
      chrome.runtime.sendMessage({
        type:'blbSuitePrepareSiteFeatureToggle',
        origin:'https://example.com/*',
        feature:'pageButton'
      }),
      chrome.runtime.sendMessage({
        type:'blbSuitePrepareSiteFeatureToggle',
        origin:'https://another.example/*',
        feature:'pageButton'
      })
    ]);
    return Promise.all(intents.map((intent,index) => chrome.runtime.sendMessage({
      type:'blbSuiteSetSiteFeaturePreference',
      origin:index === 0 ? 'https://example.com/*' : 'https://another.example/*',
      feature:'pageButton',
      enabled:true,
      requestId:intent.requestId
    })));
  });
  expect(responses).toEqual([{ok:true},{ok:true}]);
  const stored = await extensionWorker.evaluate(() => chrome.storage.local.get({
    pageSelectionButtonSites:{},doubleClickBlbSites:{},pendingSiteFeatureToggles:{}
  }));
  expect(stored.pageSelectionButtonSites).toEqual({
    'example.com':true,
    'another.example':true
  });
  expect(stored.doubleClickBlbSites).toEqual({});
  expect(stored.pendingSiteFeatureToggles).toEqual({});
  await page.close();
});


test('a stale permission grant cannot override a newer OFF or ON choice', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{},
    pendingSiteFeatureToggles:{}
  });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect.poll(() => page.locator('body').evaluate(body =>
    !body.classList.contains('popup-loading')
  )).toBe(true);

  const result = await page.evaluate(async () => {
    const first = await chrome.runtime.sendMessage({
      type:'blbSuitePrepareSiteFeatureToggle',
      origin:'https://example.com/*',
      feature:'pageButton'
    });
    const turnedOff = await chrome.runtime.sendMessage({
      type:'blbSuiteSetSiteFeaturePreference',
      origin:'https://example.com/*',
      feature:'pageButton',
      enabled:false
    });
    const second = await chrome.runtime.sendMessage({
      type:'blbSuitePrepareSiteFeatureToggle',
      origin:'https://example.com/*',
      feature:'pageButton'
    });
    const staleCommit = await chrome.runtime.sendMessage({
      type:'blbSuiteSetSiteFeaturePreference',
      origin:'https://example.com/*',
      feature:'pageButton',
      enabled:true,
      requestId:first.requestId
    });
    const latestCommit = await chrome.runtime.sendMessage({
      type:'blbSuiteSetSiteFeaturePreference',
      origin:'https://example.com/*',
      feature:'pageButton',
      enabled:true,
      requestId:second.requestId
    });
    return {first,turnedOff,second,staleCommit,latestCommit};
  });
  expect(result.first.ok).toBe(true);
  expect(result.turnedOff.ok).toBe(true);
  expect(result.second.ok).toBe(true);
  expect(result.first.requestId).not.toBe(result.second.requestId);
  expect(result.staleCommit).toEqual({ok:false});
  expect(result.latestCommit).toEqual({ok:true});

  const stored = await extensionWorker.evaluate(() => chrome.storage.local.get({
    pageSelectionButtonSites:{},pendingSiteFeatureToggles:{}
  }));
  expect(stored.pageSelectionButtonSites).toEqual({'example.com':true});
  expect(stored.pendingSiteFeatureToggles).toEqual({});
  await page.close();
});


test('popup commit accepts a site preference already applied by the permission grant event', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{},
    pendingSiteFeatureToggles:{}
  });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect.poll(() => page.locator('body').evaluate(body =>
    !body.classList.contains('popup-loading')
  )).toBe(true);

  const result = await page.evaluate(async () => {
    const intent = await chrome.runtime.sendMessage({
      type:'blbSuitePrepareSiteFeatureToggle',
      origin:'https://example.com/*',
      feature:'pageButton'
    });
    return {intent};
  });
  expect(result.intent.ok).toBe(true);
  const committed = await extensionWorker.evaluate(() =>
    commitPendingSiteFeatureTogglesForGrantedOrigins(['https://example.com/*'])
  );
  expect(committed.committed).toEqual([{origin:'https://example.com/*',feature:'pageButton'}]);

  const popupCommit = await page.evaluate(requestId => chrome.runtime.sendMessage({
    type:'blbSuiteSetSiteFeaturePreference',
    origin:'https://example.com/*',
    feature:'pageButton',
    enabled:true,
    requestId
  }), result.intent.requestId);
  expect(popupCommit).toEqual({ok:true});
  const stored = await extensionWorker.evaluate(() => chrome.storage.local.get({
    pageSelectionButtonSites:{},pendingSiteFeatureToggles:{}
  }));
  expect(stored.pageSelectionButtonSites).toEqual({'example.com':true});
  expect(stored.pendingSiteFeatureToggles).toEqual({});
  await page.close();
});


test('failed popup site-feature OFF persistence is reported and does not pretend the setting changed', async ({
  page, extensionId, extensionStorage, extensionWorker
}) => {
  await preparePopup(page, extensionId, extensionStorage, extensionWorker, {
    pageButton:true,
    doubleClick:false
  });
  await page.evaluate(() => {
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => message?.type === 'blbSuiteSetSiteFeaturePreference' && message.enabled === false
        ? Promise.resolve({ok:false, reason:'simulated-storage-failure'})
        : originalSendMessage(message)
    });
  });

  await page.locator('#pageSetting .slider').click();
  await expect(page.locator('#pageButton')).toBeChecked();
  await expect(page.locator('#studyStatus')).toContainText(
    'Unable to turn Show on BLB OFF for this page.'
  );
  await expect.poll(async () => readSitePreferences(extensionWorker)).toMatchObject({
    pageSelectionButtonSites:{[SITE]:true},
    doubleClickBlbSites:{[SITE]:false}
  });
});



test('PDF popup Show on BLB toggle saves local and browser-viewer preferences and enables right-click', async ({
  page, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    pageSelectionButtonSites:{'__blb_local_pdf__':false,'__blb_pdf_viewer__':false},
    doubleClickBlbSites:{},
    pendingSiteFeatureToggles:{}
  });
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect.poll(() => page.locator('body').evaluate(body =>
    !body.classList.contains('popup-loading')
  )).toBe(true);
  await page.evaluate(async () => {
    const originalQuery = chrome.tabs.query.bind(chrome.tabs);
    window.__activePdfTab = {id:987654,url:'file:///C:/Bible/notes.pdf',title:'notes.pdf'};
    Object.defineProperty(chrome.tabs,'query',{
      configurable:true,
      value:query => query?.active
        ? Promise.resolve([window.__activePdfTab])
        : originalQuery(query)
    });
    render(await getState());
  });

  const cases = [
    {siteKey:'__blb_local_pdf__',url:'file:///C:/Bible/notes.pdf',title:'notes.pdf'},
    {siteKey:'__blb_pdf_viewer__',url:'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html?file=file%3A%2F%2F%2FC%3A%2FBible%2Fnotes.pdf',title:'PDF Viewer'},
    {siteKey:'__blb_pdf_viewer__',url:'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html?file=https%3A%2F%2Fstorage.snappages.site%2F75QP7C%2Fassets%2Ffiles%2FThe-Big-Picture.pdf',title:'PDF Viewer'},
  ];
  for (const item of cases) {
    await extensionStorage.set({pageSelectionButtonSites:{[item.siteKey]:false}});
    await page.evaluate(async tab => {
      window.__activePdfTab = {id:987654,url:tab.url,title:tab.title};
      render(await getState());
    }, item);
    await expect(page.locator('#pageButton')).toBeEnabled();
    await expect(page.locator('#pageButton')).not.toBeChecked();

    await page.locator('#pageSetting .slider').click();
    await expect(page.locator('#pageButton')).toBeChecked();
    await expect.poll(async () => extensionWorker.evaluate(() => chrome.storage.local.get({
      pageSelectionButtonSites:{}
    }))).toMatchObject({
      pageSelectionButtonSites:{[item.siteKey]:true}
    });

    const eligibility = await extensionWorker.evaluate(async tab => ({
      pdfMenuVisible:await shouldShowPdfSelectionContextMenu(tab),
      webMenuVisible:await shouldShowBlbContextMenu(tab,'John 3:16'),
      enabled:await isPageButtonEnabledForHostname(pageSelectionSettingKeyFromTab(tab))
    }), {id:987654,url:item.url,title:item.title});
    expect(eligibility).toEqual({pdfMenuVisible:true,webMenuVisible:false,enabled:true});

    // OFF must persist for both browser-managed and direct HTTP(S) PDFs.
    await page.locator('#pageSetting .slider').click();
    await expect(page.locator('#pageButton')).not.toBeChecked();
    await expect.poll(async () => extensionWorker.evaluate(() => chrome.storage.local.get({
      pageSelectionButtonSites:{}
    }))).toMatchObject({
      pageSelectionButtonSites:{[item.siteKey]:false}
    });
    await expect(page.locator('#studyStatus')).not.toContainText(
      'Unable to turn Show on BLB OFF for this page.'
    );

    const offEligibility = await extensionWorker.evaluate(async tab => {
      const pdfMenuVisible = await shouldShowPdfSelectionContextMenu(tab);
      const webMenuVisible = await shouldShowBlbContextMenu(tab,'John 3:16');
      const enabled = await isPageButtonEnabledForHostname(pageSelectionSettingKeyFromTab(tab));
      return {pdfMenuVisible,webMenuVisible,enabled};
    }, {id:987654,url:item.url,title:item.title});
    expect(offEligibility).toEqual({pdfMenuVisible:false,webMenuVisible:false,enabled:false});

    // The click handler must re-read the durable OFF preference; a stale
    // visible native menu must not permit the PDF selection action.
    const clickWasAllowed = await extensionWorker.evaluate(async tab => {
      const originalOpen = openBlbPageSelection;
      let opened = false;
      openBlbPageSelection = async () => {
        opened = true;
        return {ok:true};
      };
      try {
        await handleBlbSelectionContextMenuClick({
          menuItemId:'blb-suite-pdf-selection',
          selectionText:'Revelation 21:4'
        },tab);
        return opened;
      } finally {
        openBlbPageSelection = originalOpen;
      }
    }, {id:987654,url:item.url,title:item.title});
    expect(clickWasAllowed, 'PDF OFF must block the actual right-click action').toBe(false);
  }
});

test('failed pending-permission cleanup alarm rolls back only its own stored intent', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.set({
    masterEnabled:true,
    pendingSiteFeatureToggles:{},
    siteFeaturePreferenceRequestIds:{}
  });
  await extensionWorker.evaluate(() => {
    chrome.alarms.create = async () => { throw new Error('simulated-alarm-failure'); };
  });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect.poll(() => page.locator('body').evaluate(body =>
    !body.classList.contains('popup-loading')
  )).toBe(true);

  const response = await page.evaluate(() => chrome.runtime.sendMessage({
    type:'blbSuitePrepareSiteFeatureToggle',
    origin:'https://example.com/*',
    feature:'pageButton'
  }));
  expect(response.ok).toBe(false);
  expect(response.error).toContain('simulated-alarm-failure');
  const stored = await extensionWorker.evaluate(() => chrome.storage.local.get({
    pendingSiteFeatureToggles:{},siteFeaturePreferenceRequestIds:{}
  }));
  expect(stored.pendingSiteFeatureToggles).toEqual({});
  expect(stored.siteFeaturePreferenceRequestIds).toEqual({});
  await page.close();
});
