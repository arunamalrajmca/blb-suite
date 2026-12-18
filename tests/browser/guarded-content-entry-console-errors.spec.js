const { test, expect } = require('./fixtures');

const cases = [
  {
    name: 'GotQuestions source-page collector',
    url: 'https://www.gotquestions.org/get-right-with-God.html',
    origin: 'https://www.gotquestions.org',
    expectsFeatureBundle: true
  },
  {
    name: 'BibleRef redirect-only page',
    url: 'https://www.bibleref.com/bible-questions.html',
    origin: 'https://www.bibleref.com',
    expectsFeatureBundle: false,
    expectsGuard: false
  },
  {
    name: 'Bible Study Tools candidate MAIN-world click guard',
    url: 'https://www.biblestudytools.com/bible/',
    origin: 'https://www.biblestudytools.com',
    expectsFeatureBundle: true,
    expectsMainWorld: true
  },
  {
    name: 'YouVersion candidate MAIN-world click guard',
    url: 'https://www.youversion.com/bible/',
    origin: 'https://www.youversion.com',
    expectsFeatureBundle: true,
    expectsMainWorld: true
  },
  {
    name: 'Christianity.com source-page collector',
    url: 'https://www.christianity.com/bible/niv/romans/8',
    origin: 'https://www.christianity.com',
    expectsFeatureBundle: true
  }
];

test('guarded and direct activation load the shared URL policy once without duplicate-declaration errors', async ({
  page, context, extensionWorker, extensionStorage
}) => {
  const extensionErrors = [];
  page.on('console', message => {
    if (message.type() === 'error') extensionErrors.push(message.text());
  });
  page.on('pageerror', error => extensionErrors.push(error.stack || error.message));

  await extensionStorage.set({
    masterEnabled: true,
    redirectEnabled: true,
    pageSelectionButtonSites: {
      'gotquestions.org': true,
      'christianity.com': true
    },
    doubleClickBlbSites: {
      'gotquestions.org': true,
      'christianity.com': true
    }
  });

  for (const item of cases) {
    await page.route(item.origin + '/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>Guarded-entry fixture</title></head><body><p>John 3:16</p></body></html>'
    }));
    await page.goto(item.url, { waitUntil: 'domcontentloaded' });

    await expect.poll(async () => extensionWorker.evaluate(async url => {
      const tabs = await chrome.tabs.query({url});
      if (!tabs[0]?.id) return null;
      const [result] = await chrome.scripting.executeScript({
        target: {tabId: tabs[0].id, frameIds: [0]},
        world: 'ISOLATED',
        func: () => ({
          sharedPolicyLoaded: Boolean(globalThis.BLBShared),
          guardRequested: globalThis.__blbSuiteGuardedEntryRequestedV1 === true,
          contentBundleStarted: window.__blbSuiteContentScriptFileExecutedV3 === true
        })
      });
      return result?.result || null;
    }, item.url), { message: item.name + ' did not finish the expected script activation' }).toMatchObject({
      sharedPolicyLoaded: true
    });
    if (item.expectsFeatureBundle) {
      await expect.poll(async () => extensionWorker.evaluate(async url => {
        const tabs = await chrome.tabs.query({url});
        if (!tabs[0]?.id) return null;
        const [result] = await chrome.scripting.executeScript({
          target: {tabId: tabs[0].id, frameIds: [0]},
          world: 'ISOLATED',
          func: () => ({
            guardRequested: globalThis.__blbSuiteGuardedEntryRequestedV1 === true,
            contentBundleStarted: window.__blbSuiteContentScriptFileExecutedV3 === true
          })
        });
        return result?.result || null;
      }, item.url), {message:item.name + ' did not activate by guard or direct current-tab injection'})
        .toSatisfy(state => state?.guardRequested === true || state?.contentBundleStarted === true);
    } else {
      expect(item.expectsGuard === false).toBe(true);
    }
    if (item.expectsMainWorld) {
      await expect.poll(async () => page.evaluate(() =>
        document.documentElement?.dataset.blbGuardedMainReadyMs != null
      ), { message: item.name + ' MAIN-world collector did not initialize' }).toBe(true);
    }
    if (item.expectsFeatureBundle) {
      await expect.poll(async () => extensionWorker.evaluate(async url => {
        const tabs = await chrome.tabs.query({url});
        if (!tabs[0]?.id) return false;
        const [result] = await chrome.scripting.executeScript({
          target: {tabId: tabs[0].id, frameIds: [0]}, world: 'ISOLATED',
          func: () => window.__blbSuiteContentScriptFileExecutedV3 === true
        });
        return result?.result === true;
      }, item.url), { message: item.name + ' feature bundle did not initialize' }).toBe(true);
    }
  }

  const duplicateErrors = extensionErrors.filter(message =>
    /Identifier ['"]BLB_SENSITIVE_SITE_URL_KEYWORDS['"] has already been declared/.test(message)
  );
  expect(duplicateErrors, extensionErrors.join('\\n')).toEqual([]);
});
