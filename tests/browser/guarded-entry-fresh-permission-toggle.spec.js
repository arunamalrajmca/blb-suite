'use strict';

const {test, expect} = require('./fixtures');

const scenarios = [
  // Exercise the exact social-feed origins where the guarded artifact
  // previously lost Bible-reference actions.
  {host:'youtube.com', kind:'youtube', url:'https://www.youtube.com/watch?v=guarded-entry-regression'},
  {host:'instagram.com', kind:'instagram', url:'https://www.instagram.com/p/guarded-entry-regression/'}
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
    const pageTitle = scenario.kind === 'youtube' ? 'YouTube comments' :
      scenario.kind === 'instagram' ? 'Instagram post' : 'Grace Life Bible Church';
    const pageBody = scenario.kind === 'youtube'
      ? '<ytd-app><ytd-watch-flexy><ytd-comments><ytd-comment-thread-renderer><ytd-comment-view-model><div id="comment-host"><div id="content-text" class="style-scope ytd-comment-view-model">English YouTube comment content.</div></div></ytd-comment-view-model></ytd-comment-thread-renderer></ytd-comments></ytd-watch-flexy></ytd-app>'
      : scenario.kind === 'instagram'
        ? '<main><article><div id="comment-host" role="article"><div dir="auto">English Instagram caption content.</div></div></article></main>'
        : '<main><h1>Grace Life Bible Church</h1><p>English article content for the fresh-toggle activation regression.</p></main>';
    await page.route(url, route => route.fulfill({
      status:200,
      contentType:'text/html',
      body:'<!doctype html><html lang="en"><head><title>' + pageTitle + '</title></head><body>' + pageBody + '</body></html>'
    }));
    await page.goto(url, {waitUntil:'domcontentloaded'});
    const navigationStartEpochMs = await page.evaluate(() => performance.timeOrigin);
    await expect(page.locator('body')).toBeVisible();
    await page.waitForTimeout(1000);
    // Match the established browser-action fixture: append the article only
    // after the site's document and content script have finished loading.
    await page.evaluate(() => {
      const article = document.createElement('article');
      article.id = 'fresh-toggle-article';
      article.className = 'article-content';
      const verse = document.createElement('p');
      const cue = document.createElement('span');
      cue.id = 'verse-cue';
      cue.textContent = 'John';
      verse.append(cue, document.createTextNode(' 3:16'));
      article.appendChild(verse);
      const host = document.querySelector('#comment-host') || document.body;
      host.appendChild(article);
    });
    await expect(page.locator('#verse-cue')).toHaveText('John');
    await expect(page.locator('#verse-cue').locator('..')).toHaveText('John 3:16');

    // Reset diagnostics before toggling so the first user action is measured
    // without storage reads or other asynchronous work after popup closure.
    await extensionWorker.evaluate(() => chrome.storage.local.set({
      guardedEntryTabManagerTrace:[], guardedEntryTraceEvents:[]
    }));
    const traceBoot = await extensionWorker.evaluate(async () =>
      (await chrome.storage.local.get({guardedEntryTraceBoot:null})).guardedEntryTraceBoot
    );
    const traceEnabled = traceBoot?.runtimeId === extensionId;
    const isHistoricalGuardAblation = /legacy-current-tab-guard[\\/]*$/.test(
      String(process.env.BLB_EXTENSION_PATH || '')
    );
    if (isHistoricalGuardAblation) {
      // The historical guard adds an asynchronous worker bridge. Keep this
      // deterministic delay test-only so a social comment can re-render while
      // the first physical gesture is waiting to be replayed.
      await extensionWorker.evaluate(() => chrome.storage.local.set({guardedEntryTestDelayMs:750}));
    }
    const isLegacyBaseline = /baseline-unpacked-build[\\/]*$/.test(
      String(process.env.BLB_EXTENSION_PATH || '')
    );
    if (traceBoot && !traceEnabled) {
      throw new Error('Diagnostic startup marker belongs to a different extension worker');
    }
    if (!isLegacyBaseline && !traceEnabled) {
      throw new Error('Guarded test build did not write its diagnostic startup marker');
    }
    // Install the observer before toggling so no setup work is needed between
    // popup closure and the first real double-click.
    await page.evaluate(() => {
      window.__blbFreshToggleFirstDblClickEvent = null;
      document.addEventListener('dblclick', event => {
        const target = event.target?.closest?.('#verse-cue') || event.target;
        window.__blbFreshToggleFirstDblClickEvent = {
          target:target?.outerHTML || '',
          selection:window.getSelection()?.toString() || '',
          handlerReady:document.documentElement?.getAttribute('data-blb-test-double-click-handler-ready') === 'true',
          targetReplaced:false
        };
        // Model a React-style social-comment refresh after the gesture. The
        // baseline/current direct handler sees the connected target; the
        // historical guard must not discard the queued gesture when that
        // original comment node is replaced during its asynchronous bridge.
        if (target instanceof Element && target.matches('#verse-cue')) {
          const replacement = target.cloneNode(true);
          globalThis.setTimeout(() => {
            if (target.isConnected) target.replaceWith(replacement);
            if (window.__blbFreshToggleFirstDblClickEvent) {
              window.__blbFreshToggleFirstDblClickEvent.targetReplaced = !target.isConnected;
            }
          }, 100);
        }
      }, true);
    });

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
      // Enable both features back-to-back. Do not wait for either async
      // activation-completion marker: a real browser-action popup can be
      // closed while the background is still registering/injecting scripts.
      await popup.locator('#pageSetting .slider').click();
      await popup.locator('#doubleSetting .slider').click();
      try {
        await expect.poll(() => extensionWorker.evaluate(async host => {
          const data = await chrome.storage.local.get({
            pageSelectionButtonSites:{}, doubleClickBlbSites:{}
          });
          return data.pageSelectionButtonSites?.[host] === true &&
            data.doubleClickBlbSites?.[host] === true;
        }, host), {timeout:10000, intervals:[50,100,200]}).toBe(true);
      } catch (error) {
        const [popupState, workerState] = await Promise.all([
          popup.evaluate(async () => ({
            status:document.querySelector('#status')?.textContent || '',
            pageChecked:document.querySelector('#pageButton')?.checked,
            doubleClickChecked:document.querySelector('#doubleClick')?.checked,
            pageDisabled:document.querySelector('#pageButton')?.disabled,
            doubleClickDisabled:document.querySelector('#doubleClick')?.disabled,
            siteState:await getState().catch(reason => ({error:String(reason)})),
            siteOrigin:currentSiteOrigin,
            siteKey:currentSiteKey
          })).catch(reason => ({error:String(reason)})),
          extensionWorker.evaluate(async ({host,originPattern}) => {
            const data = await chrome.storage.local.get({
              pageSelectionButtonSites:{}, doubleClickBlbSites:{},
              pendingSiteFeatureToggles:{}
            });
            return {
              pageChoice:data.pageSelectionButtonSites?.[host] ?? null,
              doubleClickChoice:data.doubleClickBlbSites?.[host] ?? null,
              pending:data.pendingSiteFeatureToggles,
              permission:await chrome.permissions.contains({origins:[originPattern]})
            };
          }, {host,originPattern})
        ]);
        throw new Error(error.message + '\\nBLB_FRESH_TOGGLE_PREFERENCE_DIAGNOSTICS ' +
          JSON.stringify({host,popupState,workerState}));
      }
      await expect(popup.locator('#pageButton')).toBeChecked();
      await expect(popup.locator('#doubleClick')).toBeChecked();
      const popupActivationState = await popup.locator('html').evaluate(root => ({
        pageButtonComplete:root.getAttribute('data-blb-test-page-button-toggle-complete'),
        doubleClickComplete:root.getAttribute('data-blb-test-double-click-toggle-complete')
      }));
      await page.evaluate(state => {
        document.documentElement.dataset.blbTestPopupActivationState = JSON.stringify(state);
      }, popupActivationState);

      // A native browser-action popup closes after the user changes settings.
      // This harness hosts popup.html in a separate tab, so close that tab and
      // restore the website as foreground before testing real input events.
      // Restore the worker's real tab query before closing the popup. The
      // popup page retains its own test-only active-tab mapping until destroyed.
      await extensionWorker.evaluate(() => {
        const originalQuery = globalThis.__blbFreshToggleOriginalTabsQuery;
        if (typeof originalQuery === 'function') {
          chrome.tabs.query = originalQuery;
          delete globalThis.__blbFreshToggleOriginalTabsQuery;
        }
      });
      // Close immediately after the two durable choices are written. Do not
      // wait for activation completion or inspect readiness before the first
      // user action; that would erase the race this test is meant to exercise.
      await popup.close();
      await page.bringToFront();
      // Allow only the normal pointer transition from popup to comment. Do
      // not wait for handler readiness: the first physical gesture must work
      // even if the feature initializer is still completing.
      await page.waitForTimeout(150);
      const firstGestureAtEpochMs = Date.now();
      const navigationToGestureMs = Number((firstGestureAtEpochMs - navigationStartEpochMs).toFixed(3));
      console.log('BLB_GUARDED_TRACE_CAPABILITY ' + JSON.stringify({
        extensionId, traceEnabled, traceRuntimeId:traceBoot?.runtimeId || null,
        navigationToGestureMs, isHistoricalGuardAblation
      }));
      // The first real interaction after fresh toggle activation must be
      // Double-click itself. Do this before selection/Show-on-BLB can trigger
      // another activation path and accidentally warm the feature bundle.
      await page.locator('#verse-cue').dblclick({position:{x:5,y:8}});
      await expect.poll(() => page.evaluate(() =>
        window.__blbFreshToggleFirstDblClickEvent?.targetReplaced === true
      ), {timeout:2000, intervals:[20,50,100]}).toBe(true);
      const firstDestinationUrl = 'https://www.blueletterbible.org/kjv/jhn/3/16/';
      let firstDestinationReached = false;
      try {
        await expect.poll(async () => extensionWorker.evaluate(async () =>
          (await chrome.storage.local.get({guardedEntryTraceEvents:[]})).guardedEntryTraceEvents.some(event =>
            event.stage === 'open-destination-enter' && String(event.url || '').includes('/kjv/jhn/3/16')
          )
        ), {timeout:10000, intervals:[50,100,200]}).toBe(true);
        await expect.poll(async () => extensionWorker.evaluate(async () =>
          (await chrome.storage.local.get({guardedEntryTabManagerTrace:[]})).guardedEntryTabManagerTrace.some(event =>
            (event.stage === 'create-call' || event.stage === 'create-result' || event.stage === 'reuse-remembered' || event.stage === 'activate-existing') &&
            String(event.target || '').includes('/kjv/jhn/3/16')
          )
        ), {timeout:10000, intervals:[50,100,200]}).toBe(true);
        firstDestinationReached = true;
      } catch (_) {
        // Preserve diagnostics below; the historical regression may mean no
        // feature handler reached the background on this first interaction.
      }
      const firstClickDiagnostics = await page.evaluate(() => {
        const root = document.querySelector('#fresh-toggle-article');
        return {
          event:window.__blbFreshToggleFirstDblClickEvent,
          diagnostic:root?.getAttribute('data-blb-verse-context-diagnostic'),
          resolution:root?.getAttribute('data-blb-verse-context-resolution'),
          dispatch:root?.getAttribute('data-blb-verse-context-dispatch'),
          response:root?.getAttribute('data-blb-verse-context-response'),
          sendError:root?.getAttribute('data-blb-verse-context-send-error'),
          gateState:document.documentElement?.getAttribute('data-blb-guarded-double-click-gates'),
          popupActivationState:(() => {
            try { return JSON.parse(document.documentElement.dataset.blbTestPopupActivationState || '{}'); }
            catch (_) { return {}; }
          })(),
          handlerReadyAtGesture:window.__blbFreshToggleFirstDblClickEvent?.handlerReady === true
        };
      });
      const firstStoredChoices = await extensionWorker.evaluate(async host => {
        const data = await chrome.storage.local.get({
          masterEnabled:true, pageSelectionButtonSites:{}, doubleClickBlbSites:{},
          siteHostAccessRevokedSites:{}
        });
        return {
          masterEnabled:data.masterEnabled,
          pageButton:data.pageSelectionButtonSites?.[host] === true,
          doubleClick:data.doubleClickBlbSites?.[host] === true,
          revoked:data.siteHostAccessRevokedSites?.[host] === true
        };
      }, host);
      const firstBackgroundTrace = await extensionWorker.evaluate(async () =>
        (await chrome.storage.local.get({guardedEntryTraceEvents:[]})).guardedEntryTraceEvents
      );
      const firstTabManagerTrace = await extensionWorker.evaluate(async () =>
        (await chrome.storage.local.get({guardedEntryTabManagerTrace:[]})).guardedEntryTabManagerTrace
      );
      const firstActionAtEpochMs = firstBackgroundTrace.find(event =>
        event.stage === 'open-destination-enter' && String(event.url || '').includes('/kjv/jhn/3/16')
      )?.at || null;
      const firstActionTiming = {
        navigationToGestureMs,
        gestureToFirstActionMs:firstActionAtEpochMs
          ? Number((firstActionAtEpochMs - firstGestureAtEpochMs).toFixed(3)) : null,
        navigationToFirstActionMs:firstActionAtEpochMs
          ? Number((firstActionAtEpochMs - navigationStartEpochMs).toFixed(3)) : null,
        handlerReadyAtGesture:firstClickDiagnostics.handlerReadyAtGesture
      };
      console.log('BLB_FRESH_TOGGLE_FIRST_ACTION_TIMING ' + JSON.stringify({host,...firstActionTiming}));
      console.log('BLB_FRESH_TOGGLE_FIRST_INTERACTION_DIAGNOSTICS ' + JSON.stringify({
        host, firstClickDiagnostics, firstStoredChoices, firstBackgroundTrace, firstTabManagerTrace
      }));
      // Verify the extension's destination-creation request directly. The
      // BLB website can load slowly, so waiting for its page URL would conflate
      // extension behavior with external network latency.
      expect(firstDestinationReached, 'BLB_FRESH_TOGGLE_FIRST_INTERACTION_DIAGNOSTICS ' + JSON.stringify({host, firstClickDiagnostics, firstStoredChoices, firstBackgroundTrace, firstTabManagerTrace})).toBe(true);
      expect(firstBackgroundTrace.some(event =>
        event.stage === 'open-destination-enter' && String(event.url || '').includes('/kjv/jhn/3/16')
      )).toBe(true);
      expect(firstTabManagerTrace.some(event =>
        (event.stage === 'create-call' || event.stage === 'create-result' || event.stage === 'reuse-remembered' || event.stage === 'activate-existing') &&
        String(event.target || '').includes('/kjv/jhn/3/16')
      )).toBe(true);

      // Double-click may activate an already-existing BLB tab. Return to
      // the source page before simulating a fresh selection for Show on BLB;
      // background-page animation frames and selection observers are throttled.
      await page.bringToFront();
      await expect.poll(() => page.evaluate(() => document.visibilityState))
        .toBe('visible');

      // Both features must become active on the already-open document. No
      // reload is issued anywhere in this scenario.
      await page.evaluate(() => {
        const target = document.querySelector('#verse-cue');
        target.textContent = 'John 3:17';
        const range = document.createRange();
        range.selectNodeContents(target);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      });
      // Match the established passing selection-action tests: the content
      // listener observes the completed selection from the page's body mouseup.
      await page.dispatchEvent('body', 'mouseup');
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
        await expect.poll(async () => extensionWorker.evaluate(async () =>
          (await chrome.storage.local.get({guardedEntryTraceEvents:[]})).guardedEntryTraceEvents.some(event =>
            event.stage === 'open-destination-enter' &&
            String(event.url || '').includes('/kjv/jhn/3/17')
          )
        ), {timeout:10000, intervals:[50,100,200]}).toBe(true);
        await expect.poll(async () => extensionWorker.evaluate(async () =>
          (await chrome.storage.local.get({guardedEntryTabManagerTrace:[]})).guardedEntryTabManagerTrace.some(event =>
            (event.stage === 'create-call' || event.stage === 'create-result' || event.stage === 'reuse-remembered' || event.stage === 'activate-existing') &&
            String(event.target || '').includes('/kjv/jhn/3/17')
          )
        ), {timeout:10000, intervals:[50,100,200]}).toBe(true);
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

      console.log('BLB_FRESH_PERMISSION_TOGGLE_PASS ' + JSON.stringify({
        host, pageButton:true, doubleClick:true, pageReloads:0
      }));
    } finally {
      await popup.close();
      await page.goto('about:blank').catch(() => {});
    }
  }
});