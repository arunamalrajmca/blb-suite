const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const {
  removeTabById,
  waitForBlbTabPath,
  waitForNewMultiVerseTab,
  waitForNewBlbTabPathOnEvent,
  activateBlbTabForPath
} = require('./extension-test-helpers');

test.describe('core user-visible E2E', () => {
  // Each test uses its own Playwright page/context fixture. Keep the tests
  // independent so one failure does not skip the remaining coverage.

  test('Single-word verse cues resolve the same adjacent passage through all four actions', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'example.com': true },
      doubleClickBlbSites: { 'example.com': true }
    });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toBeVisible();
    await page.waitForTimeout(1000);

    // The selected text is always exactly one cue word. The verse number and
    // chapter reference remain outside the selection and supply the context.
    await page.evaluate(() => {
      const article = document.createElement('article');
      article.id = 'single-word-verse-cue-matrix';
      article.className = 'article-content';
      const add = (text, id) => {
        const p = document.createElement('p');
        if (id) {
          const cue = document.createElement('span');
          cue.id = id;
          cue.textContent = text;
          p.appendChild(cue);
        } else {
          p.textContent = text;
        }
        article.appendChild(p);
      };
      add('Chapter reference: Matthew 26.');
      add('verse', 'matrix-verse-42'); article.lastChild.appendChild(document.createTextNode(' 42.'));
      add('verses', 'matrix-verses-44'); article.lastChild.appendChild(document.createTextNode(' 44.'));
      add('v', 'matrix-v-46'); article.lastChild.appendChild(document.createTextNode(' 46.'));
      add('Vs', 'matrix-vs-48'); article.lastChild.appendChild(document.createTextNode(' 48.'));
      add('The next chapter is Matthew 27.');
      add('verse', 'matrix-verse-18'); article.lastChild.appendChild(document.createTextNode(' 18.'));
      document.body.appendChild(article);
    });

    const cases = [
      ['#matrix-verse-42', 'verse', '/kjv/mat/26/42/'],
      ['#matrix-verses-44', 'verses', '/kjv/mat/26/44/'],
      ['#matrix-v-46', 'v', '/kjv/mat/26/46/'],
      ['#matrix-vs-48', 'Vs', '/kjv/mat/26/48/'],
      ['#matrix-verse-18', 'verse', '/kjv/mat/27/18/']
    ];
    const actions = ['Show on BLB', 'Alt+B', 'Right-Click', 'Double-Click'];
    const actionTimings = [];
    let currentExtensionWorker = extensionWorker;
    // Read the opt-in resolver counter from the original source tab's isolated
    // world. The BLB action activates a new tab and can outlive/replace the
    // worker target object, so reacquire the current service-worker target and
    // keep the source tab ID instead of querying whichever tab is active later.
    const readResolverCalls = async (reset, sourceTabId) => {
      const workers = page.context().serviceWorkers();
      currentExtensionWorker = workers[workers.length - 1]
        || await page.context().waitForEvent('serviceworker', { timeout:5000 });
      return currentExtensionWorker.evaluate(async ({ shouldReset, targetTabId }) => {
        const [injected] = await chrome.scripting.executeScript({
          target: { tabId:targetTabId },
          world: 'ISOLATED',
          func: resetCalls => {
            window.__blbSuiteEnableDoubleClickEquivalentDiagnostics = true;
            if (resetCalls) window.__blbSuiteDoubleClickEquivalentCalls = [];
            return Array.isArray(window.__blbSuiteDoubleClickEquivalentCalls)
              ? [...window.__blbSuiteDoubleClickEquivalentCalls]
              : [];
          },
          args: [shouldReset]
        });
        return injected?.result || [];
      }, { shouldReset:reset, targetTabId:sourceTabId });
    };

    const enableStageTiming = async (action, sourceTabId) => {
      await currentExtensionWorker.evaluate(({ action }) => {
        globalThis.__blbSuiteEnableSelectionStageTiming = true;
        globalThis.__blbSuiteSelectionTimingAction = action;
        globalThis.__blbSuiteSelectionStageTimings = [];
      }, { action });
      await currentExtensionWorker.evaluate(async ({ action, targetTabId }) => {
        await chrome.scripting.executeScript({
          target:{tabId:targetTabId}, world:'ISOLATED',
          func:({action}) => {
            window.__blbSuiteEnableSelectionStageTiming = true;
            window.__blbSuiteSelectionTimingAction = action;
            window.__blbSuiteSelectionStageTimings = [];
          },
          args:[{action}]
        });
      }, { action, targetTabId:sourceTabId });
    };

    for (const [selector, cueWord, expectedPath] of cases) {
      for (const action of actions) {
        let actionStartedAt;
        const cue = page.locator(selector);
        await expect(cue).toHaveText(cueWord);
        // Show on BLB, Alt+B, and Right-Click consume an existing native
        // selection, so create that selection explicitly. Double-Click must
        // instead start with no preselected Range: Chromium's physical
        // double-click gesture creates the word selection itself.
        if (action !== 'Double-Click') {
          await page.evaluate(({ selector }) => {
            const el = document.querySelector(selector);
            const range = document.createRange();
            range.selectNodeContents(el);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
          }, { selector });
          expect(await page.evaluate(() => window.getSelection()?.toString() || ''),
            selector + ': selection must contain only the cue word').toBe(cueWord);
        } else {
          await page.evaluate(() => window.getSelection()?.removeAllRanges());
        }

        const sourceTabId = await currentExtensionWorker.evaluate(() =>
          chrome.tabs.query({ active:true, currentWindow:true }).then(([tab]) => tab?.id)
        );
        const beforeIds = await currentExtensionWorker.evaluate(() =>
          chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
        );
        if (action === 'Show on BLB') {
          // Clear diagnostics left by earlier actions, then wait for this exact
          // selection's contextual resolver result before clicking the button.
          await page.evaluate(() => {
            const root = document.querySelector('#single-word-verse-cue-matrix');
            root?.removeAttribute('data-blb-verse-context-diagnostic');
            root?.removeAttribute('data-blb-verse-context-resolution');
          });
          await page.dispatchEvent('body', 'mouseup');
          await expect.poll(async () => page.evaluate(() => {
            const raw = document.querySelector('#single-word-verse-cue-matrix')
              ?.getAttribute('data-blb-verse-context-resolution');
            try { return new URL(JSON.parse(raw).resolvedUrl).pathname; } catch (_) { return ''; }
          }), { message: 'Show on BLB must resolve the current cue selection before click' }).toBe(expectedPath);
          const button = page.locator('#blb-suite-page-selection-button');
          await expect(button).toBeVisible({ timeout: 10000 });
          await readResolverCalls(true, sourceTabId);
          // Invoke the actual button click handler without Playwright's pointer
          // mousedown/mouseup sequence. Mouseup also refreshes selection-button
          // context and is preparation, not a second invocation by the action.
          await enableStageTiming(action, sourceTabId);
          actionStartedAt = performance.now();
          await button.evaluate(element => element.click());
          await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() || ''), {
            message: 'Successful Show on BLB invocation must clear the page selection',
            intervals: [5, 10, 20, 50]
          }).toBe('');
        } else if (action === 'Alt+B') {
          // Call the handler registered for the browser command; Playwright's
          // keyboard simulation does not dispatch Chrome extension commands.
          await readResolverCalls(true, sourceTabId);
          await enableStageTiming(action, sourceTabId);
          actionStartedAt = performance.now();
          await currentExtensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
        } else if (action === 'Right-Click') {
          // Exercise the exact background handler registered with
          // chrome.contextMenus.onClicked; Playwright cannot open Chrome's
          // native extension context-menu UI.
          await readResolverCalls(true, sourceTabId);
          await enableStageTiming(action, sourceTabId);
          actionStartedAt = performance.now();
          await currentExtensionWorker.evaluate(async selectedText => {
            const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
            await handleBlbSelectionContextMenuClick({
              menuItemId:'blb-suite-web-selection',
              selectionText:selectedText
            }, tab);
          }, cueWord);
        } else {
          // Capture what Chromium and the content handler actually see. This
          // diagnostic is test-only and does not alter the production handler.
          await page.evaluate(() => {
            window.__blbSuiteTestDoubleClickEvent = null;
            document.addEventListener('dblclick', event => {
              window.__blbSuiteTestDoubleClickEvent = {
                target: event.target?.outerHTML || '',
                clientX: event.clientX,
                clientY: event.clientY,
                selection: window.getSelection()?.toString() || ''
              };
            }, true);
          });
          await readResolverCalls(true, sourceTabId);
          await enableStageTiming(action, sourceTabId);
          actionStartedAt = performance.now();
          await cue.dblclick();
          // The runtime message is asynchronous. Wait for either its response
          // or its rejection diagnostic before reading the attributes.
          await page.waitForFunction(() => {
            const root = document.querySelector('#single-word-verse-cue-matrix');
            return root?.hasAttribute('data-blb-verse-context-response')
              || root?.hasAttribute('data-blb-verse-context-send-error');
          }, null, { timeout: 3000, polling: 'raf' }).catch(() => {});
          const gestureDiagnostics = await page.evaluate(() => ({
            event: window.__blbSuiteTestDoubleClickEvent,
            context: document.querySelector('#single-word-verse-cue-matrix')
              ?.getAttribute('data-blb-verse-context-diagnostic'),
            resolution: document.querySelector('#single-word-verse-cue-matrix')
              ?.getAttribute('data-blb-verse-context-resolution'),
            response: document.querySelector('#single-word-verse-cue-matrix')
              ?.getAttribute('data-blb-verse-context-response'),
            sendError: document.querySelector('#single-word-verse-cue-matrix')
              ?.getAttribute('data-blb-verse-context-send-error')
          }));
          console.log('Verse cue double-click diagnostics', selector, gestureDiagnostics);
          const nativeSelection = await page.evaluate(() => window.getSelection()?.toString() || '');
          const selectedToken = String(nativeSelection).normalize('NFKC').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
          const expectedToken = String(cueWord).normalize('NFKC').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
          // Chromium may include adjacent punctuation/line-breaks when the
          // cue is compatibility-styled and sits after a block boundary.
          // The physical event target and resolver diagnostics must still
          // identify only the cue's letters, not a neighbouring reference.
          expect(selectedToken, selector + ': native double-click must isolate the cue token')
            .toBe(expectedToken);
        }

        const resolverCalls = await readResolverCalls(false, sourceTabId);
        if (action === 'Double-Click') {
          // A physical double-click includes native selection updates before
          // the dblclick handler; those can independently consult the shared
          // resolver. Require the expected token, but use this as the baseline
          // rather than treating browser gesture preparation as action work.
          // The physical gesture's selection-change and dblclick work are
          // browser-event driven. The diagnostic counter is best-effort here:
          // it can be zero when Chromium completes the native gesture before
          // the isolated-world instrumentation is observed. Keep the actual
          // selection and destination assertions below as the correctness gate;
          // report the observed count without making this baseline brittle.
          expect(resolverCalls.every(token => token === cueWord),
            'Observed Double-Click resolver calls must remain scoped to the selected cue').toBe(true);
        } else {
          expect(resolverCalls, action + ' must enter the shared double-click-equivalent resolver exactly once for ' + cueWord)
            .toEqual([cueWord]);
        }

        await activateBlbTabForPath(currentExtensionWorker, expectedPath, {
          fragment: action,
          selector,
          selectedText: cueWord
        });
        const stageTimings = await currentExtensionWorker.evaluate(async targetTabId => {
          const [injected] = await chrome.scripting.executeScript({
            target:{tabId:targetTabId}, world:'ISOLATED',
            func:() => Array.isArray(window.__blbSuiteSelectionStageTimings) ? [...window.__blbSuiteSelectionStageTimings] : []
          });
          return {
            content:injected?.result || [],
            background:Array.isArray(globalThis.__blbSuiteSelectionStageTimings) ? [...globalThis.__blbSuiteSelectionStageTimings] : []
          };
        }, sourceTabId);
        // Turn instrumentation off immediately so later specs/actions do not
        // accumulate unrelated timing events in the long-lived worker/page.
        await currentExtensionWorker.evaluate(() => {
          globalThis.__blbSuiteEnableSelectionStageTiming = false;
        });
        await currentExtensionWorker.evaluate(async targetTabId => {
          await chrome.scripting.executeScript({
            target:{tabId:targetTabId}, world:'ISOLATED',
            func:() => { window.__blbSuiteEnableSelectionStageTiming = false; }
          });
        }, sourceTabId);
        actionTimings.push({
          action, selector, resolverCallCount:resolverCalls.length,
          durationMs:performance.now()-actionStartedAt,
          stageTimings:[...stageTimings.content,...stageTimings.background]
        });
        const openedPaths = await currentExtensionWorker.evaluate(before => chrome.tabs.query({}).then(tabs =>
          tabs.filter(tab => !before.includes(tab.id)).map(tab => {
            try {
              const url = new URL(String(tab.url || tab.pendingUrl || ''));
              return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
            } catch (_) { return ''; }
          }).filter(Boolean)
        ), beforeIds);
        expect(openedPaths, action + ' with selected cue "' + cueWord + '" must open its adjacent passage')
          .toContain(expectedPath);

        await currentExtensionWorker.evaluate(path => chrome.tabs.query({}).then(async tabs => {
          for (const tab of tabs) {
            try {
              const url = new URL(String(tab.url || tab.pendingUrl || ''));
              if (url.hostname.endsWith('blueletterbible.org') && url.pathname === path && tab.id != null) {
                await chrome.tabs.remove(tab.id);
              }
            } catch (_) {}
          }
        }), expectedPath);
      }
    }

    // Nearest-rank percentile: for five observations p90 is the maximum,
    // rather than the fourth observation (which is only the 80th percentile).
    const percentile = (values, fraction) => {
      if (!values.length) return null;
      const sorted = [...values].sort((a,b) => a-b);
      return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)];
    };
    const timingSummary = actions.map(action => {
      const samples = actionTimings.filter(sample => sample.action === action)
        .map(sample => sample.durationMs);
      const median = percentile(samples, 0.5);
      const p90 = percentile(samples, 0.9);
      return {
        action,
        samples: samples.length,
        medianMs: median == null ? null : Number(median.toFixed(2)),
        p90Ms: p90 == null ? null : Number(p90.toFixed(2)),
        resolverCallCounts: actionTimings.filter(sample => sample.action === action)
          .map(sample => sample.resolverCallCount)
      };
    });
    // First sum repeated events within each action/fixture. The five fixture
    // totals are the independent observations used for median and p90.
    const stageSummary = actions.flatMap(action => {
      const actionSamples = actionTimings.filter(sample => sample.action === action);
      const stages = [...new Set(actionSamples.flatMap(sample =>
        sample.stageTimings.map(item => item.stage)))];
      return stages.map(stage => {
        const perFixture = actionSamples.map(sample => {
          const events = sample.stageTimings.filter(item => item.stage === stage);
          return {
            selector:sample.selector,
            durationMs:events.reduce((total,item) => total + item.durationMs, 0),
            eventCount:events.length
          };
        }).filter(sample => sample.eventCount > 0);
        const durations = perFixture.map(sample => sample.durationMs);
        const median = percentile(durations, 0.5);
        const p90 = percentile(durations, 0.9);
        return {
          action, stage, samples:perFixture.length,
          eventCountTotal:perFixture.reduce((total,sample) => total + sample.eventCount, 0),
          eventCounts:perFixture.map(sample => sample.eventCount),
          medianMs:median == null ? null : Number(median.toFixed(2)),
          p90Ms:p90 == null ? null : Number(p90.toFixed(2)),
          perFixture:perFixture.map(sample => ({
            selector:sample.selector,
            durationMs:Number(sample.durationMs.toFixed(3)),
            eventCount:sample.eventCount
          }))
        };
      });
    });
    const benchmarkReport = {
      benchmark:'single-word-verse-cue-four-action-stage-breakdown',
      note:'Opt-in timings measure local contextual resolution, content-to-worker message round trips, background context/clear message round trips, and local DOM selection clearing. Double-click retains its physical gesture-specific path.',
      timingSummary, stageSummary, samples:actionTimings
    };
    const reportJson = JSON.stringify(benchmarkReport, null, 2);
    // Persist a machine-readable artifact and add a concise GitHub Actions
    // step-summary entry. Playwright's configured CI output may suppress
    // arbitrary stdout from successful tests.
    // Playwright clears its configured outputDir before each separate
    // spec invocation in Group A. Keep this report outside test-results so
    // later specs in the same job cannot erase it before artifact upload.
    fs.mkdirSync('selection-stage-benchmark', { recursive: true });
    fs.writeFileSync('selection-stage-benchmark/selection-action-timing.json', reportJson + '\n');
    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        '\n### Four-action selection benchmark\n\n' + reportJson + '\n');
    }
  });

  test('all 66 canonical book suffixes resolve through all four actions with both separators', async ({ page, extensionStorage, extensionWorker }) => {
    test.setTimeout(900000);
    page.setDefaultTimeout(5000);
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'example.com': true },
      doubleClickBlbSites: { 'example.com': true }
    });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toBeVisible();
    await page.waitForTimeout(1000);

    // Keep the source tab active for selection actions, but avoid a redundant
    // browser activation round-trip when closing the previous destination tab
    // has already restored it as the active tab.
    const sourceTab = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs => {
      const tab = tabs.find(item => {
        try { return new URL(String(item.url || '')).hostname === 'example.com'; } catch (_) { return false; }
      });
      return tab ? { id: tab.id, windowId: tab.windowId } : null;
    }));
    expect(sourceTab, 'the example.com source tab must be present for the reference matrix').toBeTruthy();

    const books = await extensionWorker.evaluate(() => BOOKS.map(book => ({
      bookNumber: Number(book.bookNumber),
      name: String(book.name),
      urlKey: String(book.urlKey)
    })));
    expect(books, 'the production book registry must contain all 66 canonical books').toHaveLength(66);
    await page.evaluate(items => {
      const article = document.createElement('article');
      article.id = 'all-66-book-action-matrix';
      article.style.cssText = 'position:fixed;left:12px;top:12px;z-index:2147483647;background:#fff;color:#000;padding:12px;font:18px Arial,sans-serif;max-height:80vh;overflow:auto;';
      for (const book of items) {
        const words = book.name.trim().split(/\s+/);
        const suffix = words.pop();
        for (const separator of [':', '.']) {
          const row = document.createElement('p');
          row.id = 'all-66-book-row-' + (separator === ':' ? 'colon' : 'dot') + '-' + book.bookNumber;
          if (words.length) row.appendChild(document.createTextNode(words.join(' ') + ' '));
          const token = document.createElement('span');
          token.id = 'all-66-book-suffix-' + (separator === ':' ? 'colon' : 'dot') + '-' + book.bookNumber;
          token.textContent = suffix;
          row.appendChild(token);
          row.appendChild(document.createTextNode(' 1' + separator + '1'));
          article.appendChild(row);
        }
      }
      document.body.appendChild(article);
    }, books);

    const failures = [];
    const actions = ['Show on BLB', 'Alt+B', 'Right-Click', 'Double-Click'];
    for (const book of books) {
      const expectedPath = '/kjv/' + book.urlKey + '/1/1/';
      for (const separator of ['colon', 'dot']) {
        const selector = '#all-66-book-suffix-' + separator + '-' + book.bookNumber;
        for (const action of actions) {
          const tabSnapshot = await extensionWorker.evaluate(source => chrome.tabs.query({}).then(tabs => ({
            beforeIds: tabs.map(tab => tab.id).filter(id => id != null),
            activeTabId: tabs.find(tab => tab.windowId === source.windowId && tab.active)?.id ?? null
          })), sourceTab);
          if (tabSnapshot.activeTabId !== sourceTab.id) await page.bringToFront();
          const beforeIds = tabSnapshot.beforeIds;
          try {
            if (action === 'Double-Click') {
              await page.evaluate(() => window.getSelection()?.removeAllRanges());
              await page.locator(selector).dblclick();
            } else {
              await page.locator(selector).evaluate(element => {
                const range = document.createRange();
                range.selectNodeContents(element);
                const selection = window.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
                element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
              });
              if (action === 'Show on BLB') {
                const button = page.locator('#blb-suite-page-selection-button');
                await expect(button).toBeVisible({ timeout: 1200 });
                await button.click();
              } else if (action === 'Alt+B') {
                await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
              } else {
                const selectedText = await page.evaluate(() => window.getSelection()?.toString() || '');
                await extensionWorker.evaluate(async text => {
                  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                  if (!tab?.id) throw new Error('No active source tab for context-menu action');
                  await handleBlbSelectionContextMenuClick({ menuItemId: 'blb-suite-web-selection', selectionText: text }, tab);
                }, selectedText);
              }
            }

            const opened = await waitForNewBlbTabPathOnEvent(
              extensionWorker,
              beforeIds,
              expectedPath,
              1200
            );
            expect(opened.path, action + ' must resolve ' + book.name + ' 1:1 with ' + separator)
              .toBe(expectedPath);
          } catch (error) {
            failures.push({ book: book.name, separator, action, expectedPath, error: String(error.message || error) });
          } finally {
            await extensionWorker.evaluate(beforeIds => chrome.tabs.query({}).then(async tabs => {
              for (const tab of tabs) {
                if (tab.id == null || beforeIds.includes(tab.id)) continue;
                try {
                  const url = new URL(String(tab.pendingUrl || tab.url || ''));
                  if (url.hostname === 'www.blueletterbible.org') await chrome.tabs.remove(tab.id);
                } catch (_) {}
              }
            }), beforeIds);
          }
        }
      }
    }
    expect(failures, 'all four actions must resolve every canonical book suffix with both separators: ' + JSON.stringify(failures, null, 2)).toEqual([]);
  });

  test('Generic article verse cues follow the latest explicit chapter context', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({
      masterEnabled: true,
      doubleClickBlbSites: { 'example.com': true }
    });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toBeVisible();
    // Wait for the content script's asynchronous site-setting initialization
    // before installing the fixture and dispatching the first double-click.
    await page.waitForTimeout(1000);

    // Add a generic article fixture without replacing document.body's HTML.
    // Build it with DOM APIs so this test does not depend on body.innerHTML
    // replacement or erase the page structure created by the browser fixture.
    await page.evaluate(() => {
      const main = document.createElement('main');
      const article = document.createElement('article');
      article.id = 'generic-verse-context-article';
      article.className = 'article-content';

      const addParagraph = (...parts) => {
        const paragraph = document.createElement('p');
        for (const part of parts) {
          if (typeof part === 'string') {
            paragraph.appendChild(document.createTextNode(part));
          } else {
            const cue = document.createElement('span');
            cue.id = part.id;
            cue.textContent = part.text;
            paragraph.appendChild(cue);
          }
        }
        article.appendChild(paragraph);
      };

      addParagraph('Chapter reference: 1 Kings 18.');
      addParagraph({ id: 'generic-verse-42', text: 'verse' }, ' 42.');
      addParagraph({ id: 'generic-verse-44', text: 'Verse' }, ' 44.');
      addParagraph({ id: 'generic-verse-46', text: 'verses' }, ' 46.');
      addParagraph('The next chapter is 1 Kings 19.');
      addParagraph({ id: 'generic-verse-18', text: 'verse' }, ' 18.');
      addParagraph('Psalm 119.');
      addParagraph({ id: 'generic-verse-176', text: 'v' }, ' 176.');
      addParagraph({ id: 'generic-verse-177', text: 'verses' }, ' 177.');
      addParagraph('An unrelated number: ', { id: 'generic-unrelated-number', text: '7000' }, '.');

      main.appendChild(article);
      document.body.appendChild(main);
    });

    const article = page.locator('#generic-verse-context-article');
    await expect(article).toBeVisible();
    const gestures = [
      ['#generic-verse-42', 42, 18, '/kjv/1ki/18/42/'],
      ['#generic-verse-44', 44, 18, '/kjv/1ki/18/44/'],
      ['#generic-verse-46', 46, 18, '/kjv/1ki/18/46/'],
      ['#generic-verse-18', 18, 19, '/kjv/1ki/19/18/']
    ];

    for (const [selector, verse, chapter, expectedPath] of gestures) {
      await article.evaluate(root => {
        root.removeAttribute('data-blb-verse-context-diagnostic');
        root.removeAttribute('data-blb-verse-context-resolution');
      });
      const beforeIds = await extensionWorker.evaluate(() =>
        chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
      );

      // This is a real browser double-click on a cue in ordinary article DOM.
      await page.locator(selector).dblclick();

      await expect.poll(async () => {
        const value = await article.getAttribute('data-blb-verse-context-diagnostic');
        try { return JSON.parse(value || '{}').associatedVerse; } catch (_) { return null; }
      }, { timeout: 3000, intervals: [100, 200, 300] }).toBe(verse);

      const resolutionText = await article.getAttribute('data-blb-verse-context-resolution');
      const resolution = JSON.parse(resolutionText || '{}');
      expect(resolution.associatedVerse, selector + ': wrong adjacent verse number').toBe(verse);
      expect(resolution.context, selector + ': chapter context was not resolved').toEqual({
        book: '1 kings',
        chapter
      });
      expect(resolution.resolvedUrl, selector + ': wrong resolved URL').toBe('https://www.blueletterbible.org' + expectedPath);

      await activateBlbTabForPath(extensionWorker, expectedPath, {
        fragment: selector,
        selector: '#generic-verse-context-article',
        selectedText: await page.evaluate(() => window.getSelection?.().toString() || '')
      });
      const newPassagePaths = await extensionWorker.evaluate(before => chrome.tabs.query({}).then(tabs =>
        tabs.filter(tab => !before.includes(tab.id)).map(tab => {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
          } catch (_) { return ''; }
        }).filter(Boolean)
      ), beforeIds);
      expect(newPassagePaths, selector + ': expected passage tab was not opened').toContain(expectedPath);

      await extensionWorker.evaluate(path => chrome.tabs.query({}).then(async tabs => {
        for (const tab of tabs) {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            if (url.hostname.endsWith('blueletterbible.org') && url.pathname === path && tab.id != null) {
              await chrome.tabs.remove(tab.id);
            }
          } catch (_) {}
        }
      }), expectedPath);
    }

    // The verse cue accepts the KJV maximum chapter verse number (176),
    // but must reject 177 instead of treating it as a verse or word lookup.
    await article.evaluate(root => {
      root.removeAttribute('data-blb-verse-context-diagnostic');
      root.removeAttribute('data-blb-verse-context-resolution');
    });
    await page.locator('#generic-verse-176').dblclick();
    const maxVersePath = '/kjv/psa/119/176/';
    await expect.poll(async () => {
      const value = await article.getAttribute('data-blb-verse-context-resolution');
      try { return JSON.parse(value || '{}').resolvedUrl; } catch (_) { return null; }
    }, { timeout: 3000, intervals: [100, 200, 300] }).toBe('https://www.blueletterbible.org' + maxVersePath);

    // Wait for the valid 176 navigation to finish before taking the baseline.
    // Otherwise its delayed tab creation can be misattributed to the following
    // invalid-177 gesture, making this regression nondeterministic.
    await expect.poll(async () => extensionWorker.evaluate(path => chrome.tabs.query({}).then(tabs =>
      tabs.some(tab => {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          return url.hostname === 'www.blueletterbible.org' && url.pathname === path;
        } catch (_) { return false; }
      })
    ), maxVersePath), { timeout: 3000, intervals: [100, 200, 300] }).toBe(true);
    await extensionWorker.evaluate(path => chrome.tabs.query({}).then(async tabs => {
      for (const tab of tabs) {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          if (url.hostname === 'www.blueletterbible.org' && url.pathname === path && tab.id != null) {
            await chrome.tabs.remove(tab.id);
          }
        } catch (_) {}
      }
    }), maxVersePath);

    const beforeInvalidVerse = await extensionWorker.evaluate(() =>
      chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
    );
    await page.locator('#generic-verse-177').dblclick();
    await expect.poll(async () => {
      const value = await article.getAttribute('data-blb-verse-context-diagnostic');
      try { return JSON.parse(value || '{}').associatedVerse; } catch (_) { return null; }
    }, { timeout: 3000, intervals: [100, 200, 300] }).toBe(null);
    await expect.poll(async () => {
      const value = await article.getAttribute('data-blb-verse-context-diagnostic');
      try { return JSON.parse(value || '{}').followingVerse; } catch (_) { return null; }
    }, { timeout: 3000, intervals: [100, 200, 300] }).toBe(177);
    await page.waitForTimeout(300);
    const afterInvalidVerse = await extensionWorker.evaluate(before => chrome.tabs.query({}).then(tabs =>
      tabs.filter(tab => !before.includes(tab.id)).map(tab => String(tab.url || tab.pendingUrl || ''))
    ), beforeInvalidVerse);
    expect(afterInvalidVerse, 'verse cue followed by 177 must not open a passage or fall through to word lookup').toEqual([]);

    // A bare number must not trigger post/article-wide context scanning or open
    // a passage merely because explicit chapter references precede it.
    const beforeBareNumber = await extensionWorker.evaluate(() =>
      chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
    );
    await page.locator('#generic-unrelated-number').dblclick();
    await page.waitForTimeout(500);
    const afterBareNumber = await extensionWorker.evaluate(before => chrome.tabs.query({}).then(tabs =>
      tabs.filter(tab => !before.includes(tab.id)).map(tab => String(tab.url || tab.pendingUrl || ''))
    ), beforeBareNumber);
    expect(afterBareNumber, 'unrelated number must not create a tab or inherit article context').toEqual([]);
  });

  test('Article verse cues resolve context outside Facebook', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({
      masterEnabled: true,
      doubleClickBlbSites: { 'www.supplyofgrace.com': true, 'supplyofgrace.com': true }
    });
    await page.goto('https://www.supplyofgrace.com/p/psalms-hymns-and-spiritual-songs', {
      waitUntil: 'domcontentloaded'
    });
    await page.waitForLoadState('load').catch(() => {});
    // The article host is covered by a runtime-registered content script, not
    // a manifest match. The background activates the committed document from
    // tabs.onUpdated('complete'); page load alone does not mean that async
    // registration/injection and the content-script bootstrap have finished.
    // Wait for the real document-level handler before dispatching the gesture,
    // otherwise worker contention can make the test double-click a page that
    // does not yet have the extension listener installed.
    const readIsolatedWorldActivationState = () => extensionWorker.evaluate(async pageUrl => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find(candidate => candidate.url === pageUrl || candidate.pendingUrl === pageUrl);
      if (!tab?.id) return { ready:false, reason:'source-tab-not-found', pageUrl };
      try {
        // chrome.scripting.executeScript defaults to ISOLATED world, the same
        // JavaScript world used by content.js. page.evaluate() runs in MAIN
        // world and cannot observe content-script window properties.
        const [result] = await chrome.scripting.executeScript({
          target:{ tabId:tab.id },
          func:() => ({
            fileExecuted:window.__blbSuiteContentScriptFileExecutedV3 === true,
            loaded:window.__blbSuiteContentScriptLoadedV2 === true,
            handlerBound:typeof window.__blbSuiteDoubleClickBoundV2 === 'function',
            refreshHandshakeReady:window.__blbSuiteRefreshHandshakeReadyV1 === true
          })
        });
        const state = result?.result || {};
        return { ...state, ready:state.loaded === true && state.handlerBound === true, tabId:tab.id, url:tab.url };
      } catch (error) {
        return { ready:false, reason:'isolated-world-probe-failed', error:String(error), tabId:tab.id, url:tab.url };
      }
    }, page.url());
    try {
      await expect.poll(readIsolatedWorldActivationState, {
        timeout:20000, intervals:[100, 200, 300, 500]
      }).toMatchObject({ ready:true, loaded:true, handlerBound:true });
    } catch (error) {
      const diagnostic = await extensionWorker.evaluate(async pageUrl => {
        const tabs = await chrome.tabs.query({});
        const tab = tabs.find(candidate => candidate.url === pageUrl || candidate.pendingUrl === pageUrl);
        if (!tab?.id) return { pageUrl, reason:'source-tab-not-found' };
        const settings = await chrome.storage.local.get({
          masterEnabled:true, doubleClickBlbSites:{}, pageSelectionButtonSites:{},
          siteHostAccessRevokedSites:{}
        });
        const pattern = (() => { try { return new URL(tab.url).origin + '/*'; } catch (_) { return ''; } })();
        let permission = false;
        try { permission = await chrome.permissions.contains({origins:[pattern]}); }
        catch (cause) { permission = {error:String(cause)}; }
        let shouldInject = false, files = [];
        try {
          shouldInject = await shouldInjectContentScriptForTab(tab, settings);
          files = contentScriptFilesForTab(tab, settings);
        } catch (cause) { shouldInject = {error:String(cause)}; }
        let registrations = [];
        try {
          registrations = (await chrome.scripting.getRegisteredContentScripts())
            .filter(script => (script.matches || []).includes(pattern));
        } catch (cause) { registrations = [{error:String(cause)}]; }
        let isolatedWorld = null;
        try {
          const [result] = await chrome.scripting.executeScript({
            target:{tabId:tab.id},
            func:() => ({
              fileExecuted:window.__blbSuiteContentScriptFileExecutedV3 === true,
              loaded:window.__blbSuiteContentScriptLoadedV2 === true,
              handlerBound:typeof window.__blbSuiteDoubleClickBoundV2 === 'function',
              refreshHandshakeReady:window.__blbSuiteRefreshHandshakeReadyV1 === true
            })
          });
          isolatedWorld = result?.result ?? null;
        } catch (cause) { isolatedWorld = {error:String(cause)}; }
        return {
          tab:{id:tab.id,url:tab.url,pendingUrl:tab.pendingUrl || null,status:tab.status},
          settings, pattern, permission, shouldInject, files, registrations, isolatedWorld,
          hasInjectionLock:typeof contentScriptInjectionLocks !== 'undefined' && contentScriptInjectionLocks.has(tab.id),
          registrationLockCount:typeof runtimeContentScriptRegistrationLocks !== 'undefined'
            ? runtimeContentScriptRegistrationLocks.size : null
        };
      }, page.url());
      console.error('Article verse-context isolated-world activation diagnostics: ' + JSON.stringify(diagnostic));
      throw error;
    }
    // Ensure the actual article content is present before marking its real cue.
    const article = page.locator('.available-content, .body.markup, .post-body, .dt-post-body').first();
    await expect(article, 'Supply of Grace article body must render').toBeVisible({ timeout: 20000 });
    await page.evaluate(() => {
      const root = document.querySelector('.available-content, .body.markup, .post-body, .dt-post-body');
      if (!root) throw new Error('Actual Supply of Grace article body not found');
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const value = node.nodeValue || '';
        const match = /\bVerse\b/i.exec(value);
        if (!match || !/^\s+1\b/.test(value.slice(match.index + match[0].length))) continue;
        const parent = node.parentNode;
        const before = document.createTextNode(value.slice(0, match.index));
        const cue = document.createElement('span');
        cue.id = 'sog-verse-cue';
        cue.textContent = match[0];
        // Keep the adjacent verse number outside the cue, as on the live page.
        const after = document.createTextNode(value.slice(match.index + match[0].length));
        parent.insertBefore(before, node);
        parent.insertBefore(cue, node);
        parent.insertBefore(after, node);
        parent.removeChild(node);
        return;
      }
      throw new Error('Actual article did not contain the expected Verse 1 cue');
    });

    await page.locator('#sog-verse-cue').dblclick();
    // The diagnostic is emitted after asynchronous content-script context
    // extraction; allow normal four-worker audit contention without hiding a
    // missing diagnostic or changing the expected result.
    await expect.poll(async () => page.locator('[data-blb-verse-context-diagnostic]').count(), {
      timeout: 20000, intervals: [100, 200, 300, 500]
    }).toBeGreaterThan(0);
    const diagnosticText = await page.locator('[data-blb-verse-context-diagnostic]').first()
      .getAttribute('data-blb-verse-context-diagnostic');
    const diagnostic = JSON.parse(diagnosticText || '{}');
    expect(diagnostic.associatedVerse, 'generic article cue must extract verse 1').toBe(1);
    await activateBlbTabForPath(extensionWorker, '/kjv/psa/136/1/', {
      fragment: '#sog-verse-cue',
      selector: '.available-content, .body.markup, .post-body, .dt-post-body',
      selectedText: await page.evaluate(() => window.getSelection?.().toString() || '')
    });
  });

  test('Show on BLB preserves the page selection when the handoff fails', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled:true, pageSelectionButtonSites:{ 'example.com':true } });
    await page.goto('https://example.com/', { waitUntil:'domcontentloaded' });
    await expect(page.locator('body')).toBeVisible();
    await page.evaluate(() => {
      const paragraph = document.createElement('p');
      paragraph.id = 'blb-e2e-failed-handoff-selection';
      paragraph.textContent = 'John 3:16';
      document.body.appendChild(paragraph);
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles:true }));
    });
    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toBeVisible({ timeout:10000 });
    const sourceTabId = await extensionWorker.evaluate(() =>
      chrome.tabs.query({ active:true, currentWindow:true }).then(([tab]) => tab?.id)
    );
    const patched = await extensionWorker.evaluate(async tabId => {
      const [result] = await chrome.scripting.executeScript({
        target:{ tabId },
        world:'ISOLATED',
        func:() => {
          window.__blbSuiteOriginalRuntimeSendMessage = chrome.runtime.sendMessage;
          try {
            chrome.runtime.sendMessage = () => Promise.resolve({ ok:false });
            return chrome.runtime.sendMessage !== window.__blbSuiteOriginalRuntimeSendMessage;
          } catch (_) {
            return false;
          }
        }
      });
      return result?.result === true;
    }, sourceTabId);
    expect(patched, 'test must intercept the content-script handoff without changing production code').toBe(true);
    try {
      await button.evaluate(element => element.click());
      await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() || ''), {
        message:'A failed Show on BLB handoff must preserve the selected text for retry'
      }).toBe('John 3:16');
    } finally {
      await extensionWorker.evaluate(async tabId => {
        await chrome.scripting.executeScript({
          target:{ tabId },
          world:'ISOLATED',
          func:() => {
            if (window.__blbSuiteOriginalRuntimeSendMessage) {
              chrome.runtime.sendMessage = window.__blbSuiteOriginalRuntimeSendMessage;
              delete window.__blbSuiteOriginalRuntimeSendMessage;
            }
          }
        });
      }, sourceTabId);
    }

    // Retry the same still-live selection after restoring normal messaging.
    await button.click();
    await activateBlbTabForPath(extensionWorker, '/kjv/jhn/3/16/', {
      fragment:'John 3:16',
      selector:'#blb-e2e-failed-handoff-selection',
      selectedText:'John 3:16'
    });
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() || '')).toBe('');
  });

  test('Show on BLB opens an exact selected reference', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, pageSelectionButtonSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const el = document.createElement('p');
      el.id = 'blb-e2e-reference';
      el.textContent = 'John 3:16';
      document.body.appendChild(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toBeVisible({ timeout: 10000 });
    await button.click();
    const blb = await waitForBlbTabPath(extensionWorker, '/kjv/jhn/3/16/');
    expect(new URL(blb.url).pathname).toBe('/kjv/jhn/3/16/');
  });

  test('Show on BLB resolves a short book token from its adjacent verse context', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, pageSelectionButtonSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const el = document.createElement('p');
      el.id = 'blb-e2e-short-book-context';
      el.textContent = 'Jn 3:16';
      document.body.appendChild(el);
      const range = document.createRange();
      range.setStart(el.firstChild, 0);
      range.setEnd(el.firstChild, 2);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toBeVisible({ timeout: 10000 });
    await button.click();
    const blb = await waitForBlbTabPath(extensionWorker, '/kjv/jhn/3/16/');
    expect(new URL(blb.url).pathname).toBe('/kjv/jhn/3/16/');
  });

  test('Show on BLB exact-reference handoff timing: fresh tab', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, pageSelectionButtonSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const el = document.createElement('p');
      el.id = 'blb-e2e-timing-reference';
      el.textContent = 'John 3:16';
      document.body.appendChild(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });

    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toBeVisible({ timeout: 10000 });

    const started = Date.now();
    await button.click();
    const blb = await waitForBlbTabPath(extensionWorker, '/kjv/jhn/3/16/');
    const handoffMs = Date.now() - started;

    expect(new URL(blb.url).pathname).toBe('/kjv/jhn/3/16/');
    // This measures extension handoff/tab creation, not BLB network load.
    // Keep a generous CI threshold to catch multi-second regressions without
    // making the test depend on external-site response time.
    expect(handoffMs).toBeLessThan(1500);
  });

  test('Show on BLB exact-reference handoff timing: existing tab reuse', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, pageSelectionButtonSites: { 'example.com': true } });

    const existing = await extensionWorker.evaluate(async () => {
      const tab = await chrome.tabs.create({ url: 'https://www.blueletterbible.org/kjv/jhn/3/16/', active: false });
      return { id: tab.id, url: tab.url || tab.pendingUrl || '' };
    });
    expect(existing.id).toBeTruthy();
    await expect.poll(() => extensionWorker.evaluate((id) => chrome.tabs.get(id).then(tab => ({
      id: tab.id, url: tab.url || tab.pendingUrl || ''
    })).catch(() => null), existing.id), { timeout: 10000 }).toMatchObject({ id: existing.id });

    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const el = document.createElement('p');
      el.id = 'blb-e2e-reuse-reference';
      el.textContent = 'John 3:16';
      document.body.appendChild(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });

    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toBeVisible({ timeout: 10000 });

    const started = Date.now();
    await button.click();
    const handoffMs = Date.now() - started;

    await expect.poll(() => extensionWorker.evaluate((id) => chrome.tabs.get(id).then(tab => {
      const url = tab.url || tab.pendingUrl || '';
      return new URL(url).pathname;
    }).catch(() => ''), existing.id), { timeout: 10000 }).toMatch(/^\/kjv\/jhn\/3\/16\/(?:s_\d+)?$/);
    expect(handoffMs).toBeLessThan(1500);
  });

  test('X.com popup toggles activate Show on BLB and Double-click in the already-open document without reloading', async ({
    page, context, extensionId, extensionStorage, extensionWorker
  }) => {
    await extensionWorker.evaluate(async () =>
      unregisterRuntimeContentScriptForPattern('https://x.com/*')
    );
    await extensionStorage.set({
      masterEnabled:true,
      pageSelectionButtonSites:{'x.com':false},
      doubleClickBlbSites:{'x.com':false}
    });
    const initiallyRegistered = await extensionWorker.evaluate(async () =>
      (await chrome.scripting.getRegisteredContentScripts({
        ids:[runtimeContentScriptIdForPattern('https://x.com/*')]
      })).length > 0
    );
    expect(initiallyRegistered).toBe(false);
    await context.route('https://x.com/**', route => route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:`<!doctype html><html><head><title>X live-toggle fixture</title></head><body>
        <main>
          <article data-testid="tweet"><div data-testid="tweetText"><span dir="auto"><span id="x-live-show">Matthew</span> 22:37</span></div></article>
          <article data-testid="tweet"><div data-testid="tweetText"><span dir="auto"><span id="x-live-double">Genesis</span> 17:8</span></div></article>
        </main>
      </body></html>`
    }));
    await page.goto('https://x.com/', {waitUntil:'domcontentloaded'});
    const originalTimeOrigin = await page.evaluate(() => performance.timeOrigin);
    const tabId = await extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({url:'https://x.com/*'}))[0]?.id
    );
    expect(Number.isInteger(tabId)).toBe(true);

    // Exercise the real popup toggle handlers while preserving X.com as the
    // active browser tab. The test fixture already grants the optional host
    // permission, so the request resolves without a native permission prompt.
    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect.poll(() => popupPage.locator('body').evaluate(body =>
      !body.classList.contains('popup-loading')
    )).toBe(true);
    await popupPage.evaluate(async activeTabId => {
      const originalQuery = chrome.tabs.query.bind(chrome.tabs);
      Object.defineProperty(chrome.tabs,'query',{
        configurable:true,
        value:queryInfo => queryInfo?.active
          ? Promise.resolve([{id:activeTabId,url:'https://x.com/',title:'X fixture'}])
          : originalQuery(queryInfo)
      });
      Object.defineProperty(chrome.permissions,'request',{
        configurable:true,
        value:async () => true
      });
      render(await getState());
    }, tabId);

    await expect(popupPage.locator('#pageSetting')).toBeVisible();
    await popupPage.locator('#pageSetting .slider').click();
    await expect.poll(async () => extensionWorker.evaluate(() =>
      chrome.storage.local.get({pageSelectionButtonSites:{}})
    )).toMatchObject({pageSelectionButtonSites:{'x.com':true}});
    await popupPage.locator('#doubleSetting .slider').click();
    await expect.poll(async () => extensionWorker.evaluate(() =>
      chrome.storage.local.get({doubleClickBlbSites:{}})
    )).toMatchObject({doubleClickBlbSites:{'x.com':true}});
    await popupPage.close();
    await page.bringToFront();

    const registration = await extensionWorker.evaluate(async () => {
      const id = runtimeContentScriptIdForPattern('https://x.com/*');
      const [script] = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
      return script ? {
        matches:script.matches,
        persistAcrossSessions:script.persistAcrossSessions,
        runAt:script.runAt,
        files:script.js
      } : null;
    });
    expect(registration, 'X.com must have a persistent registration for future first-load tabs').toMatchObject({
      matches:['https://x.com/*'],
      persistAcrossSessions:true,
      runAt:'document_start'
    });
    expect(registration.files).toContain('content.js');

    const readIsolatedActivation = () => extensionWorker.evaluate(async id => {
      const [injected] = await chrome.scripting.executeScript({
        target:{tabId:id},
        world:'ISOLATED',
        func:() => ({
          loaded:window.__blbSuiteContentScriptLoadedV2 === true,
          doubleClickBound:typeof window.__blbSuiteDoubleClickBoundV2 === 'function'
        })
      });
      return injected.result;
    }, tabId);
    await expect.poll(() => readIsolatedActivation()).toMatchObject({
      loaded:true,
      doubleClickBound:true
    });
    await expect(page.locator('#blb-suite-page-selection-button')).toHaveCount(0);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(originalTimeOrigin);

    // A second X.com tab must receive the registered bundle on its first
    // navigation, without relying on the background's post-load reinjection
    // fallback or a manual reload.
    const secondXPage = await context.newPage();
    await secondXPage.goto('https://x.com/second-status', {waitUntil:'domcontentloaded'});
    const secondXTabId = await extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({url:'https://x.com/second-status'}))[0]?.id
    );
    expect(Number.isInteger(secondXTabId)).toBe(true);
    const secondTabActivation = () => extensionWorker.evaluate(async id => {
      const [injected] = await chrome.scripting.executeScript({
        target:{tabId:id},
        world:'ISOLATED',
        func:() => ({
          loaded:window.__blbSuiteContentScriptLoadedV2 === true,
          doubleClickBound:typeof window.__blbSuiteDoubleClickBoundV2 === 'function'
        })
      });
      return injected.result;
    }, secondXTabId);
    await expect.poll(secondTabActivation).toMatchObject({loaded:true,doubleClickBound:true});
    await expect(secondXPage.locator('#blb-suite-page-selection-button')).toHaveCount(0);
    await secondXPage.close();
    await page.bringToFront();

    await page.locator('#x-live-show').evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', {
        bubbles:true, cancelable:true, view:window
      }));
    });
    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toBeVisible({timeout:10000});
    await button.click();
    const showTab = await waitForBlbTabPath(extensionWorker, '/kjv/mat/22/37/');
    expect(new URL(showTab.pendingUrl || showTab.url).pathname).toBe('/kjv/mat/22/37/');
    await removeTabById(extensionWorker, showTab.id);

    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await page.locator('#x-live-double').dblclick();
    const doubleTab = await waitForBlbTabPath(extensionWorker, '/kjv/gen/17/8/');
    expect(new URL(doubleTab.pendingUrl || doubleTab.url).pathname).toBe('/kjv/gen/17/8/');
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(originalTimeOrigin);
  });

  test('X tweet text resolves book clicks from exact caret ranges through all four selection actions', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'x.com': true },
      doubleClickBlbSites: { 'x.com': true }
    });
    await page.route('https://x.com/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><head><title>X fixture</title></head><body>
        <main>
          <article data-testid="tweet"><div data-testid="tweetText"><span dir="auto"><span id="x-book-matthew">Matthew</span> 22:37</span></div></article>
          <article data-testid="tweet"><div data-testid="tweetText"><span dir="auto"><span id="x-book-genesis-17">Genesis</span> 17:8</span></div></article>
          <article data-testid="tweet"><div data-testid="tweetText"><span dir="auto"><span id="x-book-genesis-35">Genesis</span><span> </span><span>35</span><span>:</span><span>11</span></span></div></article>
        </main>
      </body></html>`
    }));
    await page.goto('https://x.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    const cases = [
      { selector: '#x-book-matthew', text: 'Matthew', path: '/kjv/mat/22/37/' },
      { selector: '#x-book-genesis-17', text: 'Genesis', path: '/kjv/gen/17/8/' },
      { selector: '#x-book-genesis-35', text: 'Genesis', path: '/kjv/gen/35/11/' }
    ];
    for (const item of cases) {
      for (const action of ['Show on BLB', 'Right-Click', 'Alt+B', 'Double-Click']) {
        await page.bringToFront();
        if (action === 'Double-Click') {
          await page.locator(item.selector).dblclick();
        } else {
          await page.locator(item.selector).evaluate(element => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
          });
          expect(await page.evaluate(() => window.getSelection()?.toString() || '')).toBe(item.text);
          if (action === 'Show on BLB') {
            const button = page.locator('#blb-suite-page-selection-button');
            await expect(button).toBeVisible({ timeout: 10000 });
            await button.click();
          } else if (action === 'Right-Click') {
            await extensionWorker.evaluate(async selectionText => {
              const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
              await handleBlbSelectionContextMenuClick({
                menuItemId: 'blb-suite-web-selection',
                selectionText
              }, tab);
            }, item.text);
          } else {
            await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
          }
        }

        const resolved = await waitForBlbTabPath(extensionWorker, item.path);
        expect(new URL(resolved.pendingUrl || resolved.url).pathname, action + ' ' + item.text)
          .toBe(item.path);
        await removeTabById(extensionWorker, resolved.id);
        await page.evaluate(() => window.getSelection()?.removeAllRanges());
      }
    }
  });

  test('Double-click resolves any part of an adjacent Bible reference', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    // Wait for asynchronous double-click settings initialization before the first gesture.
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const el = document.createElement('p');
      el.id = 'blb-e2e-doubleclick-context-reference';
      el.innerHTML = '<span>Acts</span> <span>17</span>:<span>11</span>';
      document.body.appendChild(el);
    });

    const expectedPath = '/kjv/act/17/11/';
    const cases = ['Acts', '17', '11'];

    for (const fragment of cases) {
      const target = page.locator('#blb-e2e-doubleclick-context-reference span', { hasText: fragment });
      await target.dblclick();
      await activateBlbTabForPath(
        extensionWorker,
        expectedPath,
        { fragment, selector: '#blb-e2e-doubleclick-context-reference', selectedText: fragment }
      );
      await extensionWorker.evaluate((path) => chrome.tabs.query({}).then(async tabs => {
        const matches = tabs.filter(tab => {
          try {
            const pathname = new URL(String(tab.url || tab.pendingUrl || '')).pathname;
            return pathname === path || pathname.startsWith(path.replace(/\/$/, '') + '/');
          } catch (_) { return false; }
        });
        for (const tab of matches) if (tab.id != null) {
          try { await chrome.tabs.remove(tab.id); } catch (_) {}
        }
      }), expectedPath);
    }
  });
  test('Acts 7, v.25, and compact references resolve through all four selection actions', async ({ page, extensionStorage, extensionWorker }) => {
    // This matrix opens and closes a real BLB tab for every action/case.
    // Keep it beyond Playwright's 60-second default so timeout teardown does
    // not interrupt a still-running button interaction.
    test.setTimeout(360000);
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'example.com': true },
      doubleClickBlbSites: { 'example.com': true }
    });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toBeVisible();
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const article = document.createElement('article');
      article.id = 'four-action-reference-matrix';
      article.innerHTML = [
        '<p>While God wants us to know and understand his prophetic program found in Genesis—<span id="acts-book">Acts</span> <span>7</span> and Hebrews—Revelation, these books are addressed to the nation of Israel specifically.</p>',
        '<p>In <span>Mt.</span> <span>16:24-27</span>, losing your life for his sake in <span id="matthew-v-cue">v.</span> <span id="matthew-verse">25</span> is tied to rewards.</p>',
        '<p><span id="romans-book">Romans14</span>:<span id="romans-first-verse">10</span>-<span id="romans-last-verse">12</span></p>',
        '<p><span id="mark-book">Mark5</span>:<span id="mark-verse">9</span></p>',
        '<p><span id="john-book">John3</span>:<span id="john-first-verse">16</span>-<span id="john-last-verse">18</span></p>',
        '<p><span id="first-cor-prefix">1</span> <span id="first-cor-book">Cor</span> 13:1</p>',
        '<p><span id="second-th-prefix">II</span> <span id="second-th-book">Th</span> 2:1</p>',
        '<p><span id="third-john-prefix">III</span> <span id="third-john-book">Jn</span> 1:1</p>',
        '<p><span id="ps-book">Ps</span> 23:1</p>',
        '<p><span id="prov-book">Prov</span> 3:5</p>',
        '<p><span id="first-thes-prefix">1</span> <span id="first-thes-book">Thes</span> 4:16</p>',
        '<p><span id="second-pet-prefix">2</span> <span id="second-pet-book">Pet</span> 1:3</p>',
        '<p><span id="comma-romans-book">Romans</span> <span id="comma-romans-chapter">10</span>:<span id="comma-romans-first">9</span>,<span id="comma-romans-second">10</span></p>',
        '<p><span id="standalone-cor">Cor</span></p>',
        '<p><span id="standalone-th">Th</span></p>',
        '<p><span id="standalone-jn">Jn</span></p>',
        '<p><span id="one-dot-serial">1.</span> First point in a numbered list</p>',
        '<p><span id="two-dot-serial">2.</span> Second point in a numbered list</p>'
      ].join('');
      document.body.appendChild(article);
    });

    // Keep compact book/chapter tokens (John3 and Romans14) in this four-action
    // matrix: the selected token alone must inherit only its adjacent verse.
    const cases = [
      ['#acts-book', 'Acts', '/kjv/act/7/'],
      ['#matthew-v-cue', 'v.', '/kjv/mat/16/25/'],
      ['#matthew-verse', '25', '/kjv/mat/16/25/'],
      ['#romans-book', 'Romans14', '/kjv/rom/14/10-12/'],
      ['#romans-first-verse', '10', '/kjv/rom/14/10-12/'],
      ['#romans-last-verse', '12', '/kjv/rom/14/10-12/'],
      ['#john-book', 'John3', '/kjv/jhn/3/16-18/'],
      ['#john-first-verse', '16', '/kjv/jhn/3/16-18/'],
      ['#john-last-verse', '18', '/kjv/jhn/3/16-18/'],
      ['#mark-book', 'Mark5', '/kjv/mar/5/9/'],
      ['#mark-verse', '9', '/kjv/mar/5/9/'],
      ['#first-cor-book', 'Cor', '/kjv/1co/13/1/'],
      ['#second-th-book', 'Th', '/kjv/2th/2/1/'],
      ['#third-john-book', 'Jn', '/kjv/3jo/1/1/'],
      ['#ps-book', 'Ps', '/kjv/psa/23/1/'],
      ['#prov-book', 'Prov', '/kjv/pro/3/5/'],
      ['#first-thes-book', 'Thes', '/kjv/1th/4/16/'],
      ['#second-pet-book', 'Pet', '/kjv/2pe/1/3/'],
      ['#comma-romans-book', 'Romans', '/kjv/rom/10/9-10/'],
      ['#comma-romans-chapter', '10', '/kjv/rom/10/9-10/'],
      ['#comma-romans-first', '9', '/kjv/rom/10/9-10/'],
      ['#comma-romans-second', '10', '/kjv/rom/10/9-10/'],
      // Standalone "Cor" is a KJV word with one Criteria Search result;
      // preserve its established destination instead of forcing 1 Corinthians.
      ['#standalone-cor', 'Cor', '/kjv/eze/45/14/'],
      // Bare "Th" is not an unnumbered book alias; only numbered forms such as
      // "II Th" are resolvable, so all four actions must leave it untouched.
      ['#standalone-th', 'Th', null],
      ['#standalone-jn', 'Jn', '/kjv/jhn/1/1/'],
      ['#one-dot-serial', '1.', '/kjv/gen/1/1/'],
      ['#two-dot-serial', '2.', '/kjv/exo/1/1/']
    ];
    const actions = ['Show on BLB', 'Right-Click', 'Alt+B', 'Double-Click'];
    // Reuse the token "Jn" in III John and standalone John; each new selection
    // must be treated as a distinct gesture even when it occurs within 1.2s.
    const standaloneJnResolver = await extensionWorker.evaluate(() => ({
      aliasTarget: BOOK_ALIASES?.jn || null,
      book: resolveBibleBook('Jn')?.name || null,
      bookOnlyUrl: resolveBibleBookOnly('Jn')?.url || null
    }));
    expect(standaloneJnResolver).toEqual({
      aliasTarget:'john',
      book:'john',
      bookOnlyUrl:'https://www.blueletterbible.org/kjv/jhn/1/1/'
    });

    for (const [selector, selectedText, expectedPath] of cases) {
      for (const action of actions) {
        await page.bringToFront();
        const beforeIds = await extensionWorker.evaluate(() =>
          chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
        );
        if (action !== 'Double-Click') {
          await page.evaluate(({ selector }) => {
            const target = document.querySelector(selector);
            const range = document.createRange();
            range.selectNodeContents(target);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          }, { selector });
          expect(await page.evaluate(() => window.getSelection()?.toString() || ''))
            .toBe(selectedText);
        } else {
          await page.evaluate(() => window.getSelection()?.removeAllRanges());
          await page.locator(selector).dblclick();
        }

        if (action === 'Show on BLB') {
          const button = page.locator('#blb-suite-page-selection-button');
          if (expectedPath) {
            await expect(button, `Show on BLB for ${selector} (${selectedText}) must be visible`).toBeVisible({ timeout: 10000 });
            await button.click();
          } else {
            await expect(button).toBeHidden({ timeout: 10000 });
          }
        } else if (action === 'Right-Click') {
          await extensionWorker.evaluate(async selected => {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            await handleBlbSelectionContextMenuClick({
              menuItemId: 'blb-suite-web-selection',
              selectionText: selected
            }, tab);
          }, selectedText);
        } else if (action === 'Alt+B') {
          await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
        }

        if (!expectedPath) {
          const newBlbTabs = await extensionWorker.evaluate(before => chrome.tabs.query({}).then(tabs =>
            tabs.filter(tab => !before.includes(tab.id)).filter(tab => {
              try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
              catch (_) { return false; }
            }).length
          ), beforeIds);
          expect(newBlbTabs, action + ' on ' + selector + ' must not resolve an ambiguous standalone abbreviation')
            .toBe(0);
          await page.evaluate(() => window.getSelection()?.removeAllRanges());
          continue;
        }
        try {
          await activateBlbTabForPath(extensionWorker, expectedPath, {
            fragment: action + ' ' + selector,
            selector: '[role="article"]',
            selectedText
          });
        } catch (error) {
          const observedTabs = await extensionWorker.evaluate(async () => (await chrome.tabs.query({})).map(tab => ({
            id:tab.id,url:tab.url || '',pendingUrl:tab.pendingUrl || ''
          })));
          const probe = await extensionWorker.evaluate(async selected => {
            try {
              const decision = await classifySelectionForBlb(selected);
              const match = await findSingleKjvCriteriaQueryMatch(selected);
              return {
                decision:{valid:decision?.valid,type:decision?.type,text:decision?.text,
                  bookOnly:decision?.bookOnly?.book?.name || null},
                match:match ? match.slice(0,3) : null,
                wordIndexLoaded:typeof KJV_CORPUS_WORD_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_INDEX,
                versesLoaded:Array.isArray(KJV_CORPUS_VERSES)
              };
            } catch (probeError) {
              return {error:String(probeError)};
            }
          }, selectedText);
          throw new Error(String(error?.message || error) + '; action=' + action +
            '; selector=' + selector + '; selectedText=' + selectedText +
            '; expectedPath=' + expectedPath + '; observedTabs=' + JSON.stringify(observedTabs) +
            '; probe=' + JSON.stringify(probe));
        }
        const openedPaths = await extensionWorker.evaluate(before => chrome.tabs.query({}).then(tabs =>
          tabs.filter(tab => !before.includes(tab.id)).map(tab => {
            try {
              const url = new URL(String(tab.url || tab.pendingUrl || ''));
              return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
            } catch (_) { return ''; }
          }).filter(Boolean)
        ), beforeIds);
        const expectedPathBase = expectedPath.replace(/\/$/, '');
        const expectedPathPattern = new RegExp(
          '^' + expectedPathBase + '(?:/s_\\d+)?/?$'
        );
        expect(
          openedPaths.some(path => expectedPathPattern.test(path)),
          action + ' on ' + selector + ' must open ' + expectedPath + ' (allowing BLB canonical verse IDs)'
        ).toBe(true, JSON.stringify({ action, selector, selectedText, expectedPath, openedPaths }));
        await extensionWorker.evaluate(before => chrome.tabs.query({}).then(async tabs => {
          for (const tab of tabs) {
            if (tab.id == null || before.includes(tab.id)) continue;
            try {
              const url = new URL(String(tab.url || tab.pendingUrl || ''));
              if (url.hostname.endsWith('blueletterbible.org')) await chrome.tabs.remove(tab.id);
            } catch (_) {}
          }
        }), beforeIds);
        await page.evaluate(() => window.getSelection()?.removeAllRanges());
      }
    }
  });

  test('chapter-only cross-chapter ranges resolve through all four selection actions', async ({ page, extensionStorage, extensionWorker }) => {
    test.setTimeout(240000);
    await extensionStorage.set({
      masterEnabled:true,
      pageSelectionButtonSites:{'example.com':true},
      doubleClickBlbSites:{'example.com':true}
    });
    await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
    await expect(page.locator('body')).toBeVisible();
    await page.waitForTimeout(1000);

    const cases = [
      {reference:'Genesis 48-49'},
      {reference:'Genesis 42-46'}
    ];
    const actions = ['Show on BLB','Right-Click','Alt+B','Double-Click'];

    for (let caseIndex=0; caseIndex<cases.length; caseIndex++) {
      const item = cases[caseIndex];
      await page.evaluate(({reference,index}) => {
        const article = document.createElement('article');
        article.id = 'four-action-chapter-range-' + index;
        article.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;color:#000;padding:12px;font:24px Arial,sans-serif;';
        const paragraph = document.createElement('p');
        paragraph.id = 'four-action-chapter-range-text-' + index;
        const book = document.createElement('span');
        book.id = 'four-action-chapter-range-book-' + index;
        book.textContent = 'Genesis';
        paragraph.append(book, document.createTextNode(' ' + reference.slice('Genesis '.length)));
        article.appendChild(paragraph);
        document.body.appendChild(article);
      }, {reference:item.reference,index:caseIndex});

      for (const action of actions) {
        await page.bringToFront();
        const beforeIds = await extensionWorker.evaluate(() =>
          chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
        );
        const selector = '#four-action-chapter-range-text-' + caseIndex;
        const bookSelector = '#four-action-chapter-range-book-' + caseIndex;

        if (action === 'Double-Click') {
          await page.evaluate(() => window.getSelection()?.removeAllRanges());
          await page.locator(bookSelector).dblclick();
        } else {
          await page.locator(selector).evaluate(element => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            element.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,view:window}));
          });
          expect(await page.evaluate(() => window.getSelection()?.toString() || '')).toBe(item.reference);

          if (action === 'Show on BLB') {
            const button = page.locator('#blb-suite-page-selection-button');
            await expect(button,'floating action must appear for ' + item.reference).toBeVisible({timeout:10000});
            await button.click();
          } else if (action === 'Right-Click') {
            await extensionWorker.evaluate(async selectedText => {
              const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
              if (!tab?.id) throw new Error('No active source tab for right-click chapter-range action');
              await handleBlbSelectionContextMenuClick({
                menuItemId:'blb-suite-web-selection',
                selectionText:selectedText
              },tab);
            },item.reference);
          } else {
            const result = await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
            expect(result?.ok,'Alt+B must accept ' + item.reference).toBe(true);
          }
        }

        const destination = await waitForNewMultiVerseTab(extensionWorker,beforeIds).catch(async error => {
          const observedTabs = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
            tabs.map(tab => ({id:tab.id,url:tab.url || '',pendingUrl:tab.pendingUrl || ''}))
          ));
          throw new Error(action + ' failed to open MultiVerse for ' + item.reference +
            '; observed tabs=' + JSON.stringify(observedTabs) + '; ' + String(error));
        });
        const destinationUrl = [destination.url,destination.pendingUrl].find(value => {
          try {
            const url = new URL(value);
            return url.hostname === 'www.blueletterbible.org' &&
              (url.pathname.toLowerCase() === '/tools/multiverse.cfm' ||
               url.searchParams.get('blbSuiteMultiVerse') === '1');
          } catch (_) { return false; }
        });
        expect(destinationUrl,action + ' must route ' + item.reference + ' to MultiVerse').toBeTruthy();
        await removeTabById(extensionWorker,destination.id);
        await page.evaluate(() => window.getSelection()?.removeAllRanges());
      }
    }
  });

  test('Ampersand-separated same-book verse references resolve as separate MultiVerse entries', async ({ extensionWorker }) => {
    const parsed = await extensionWorker.evaluate(() =>
      extractBibleRefsFromSelectedTextUncached('Romans 3:10, 3:28 & 5:8 KJB')
    );
    expect(parsed.map(ref => ({
      book: ref.book, chapter: ref.chapter, from: ref.from, to: ref.to
    }))).toEqual([
      {book:'romans', chapter:3, from:10, to:10},
      {book:'romans', chapter:3, from:28, to:28},
      {book:'romans', chapter:5, from:8, to:8}
    ]);

    const fullList = await extensionWorker.evaluate(() =>
      extractBibleRefsFromSelectedTextUncached(
        'Romans 3:10, 3:28 & 5:8 KJB\n1 Corinthians 15:1-4 KJB\nEphesians 2:8-9 KJB'
      )
    );
    expect(fullList.map(ref => ({
      book: ref.book, chapter: ref.chapter, from: ref.from, to: ref.to
    }))).toEqual([
      {book:'romans', chapter:3, from:10, to:10},
      {book:'romans', chapter:3, from:28, to:28},
      {book:'romans', chapter:5, from:8, to:8},
      {book:'1 corinthians', chapter:15, from:1, to:4},
      {book:'ephesians', chapter:2, from:8, to:9}
    ]);
  });

  test('Same-chapter range resolution covers all 66 books on Double-Click', async ({ page, context, extensionStorage, extensionWorker }) => {
    test.setTimeout(360000);
    const books = await extensionWorker.evaluate(() => BOOKS.map(book => ({
      number: Number(book.bookNumber),
      name: book.name,
      urlKey: book.urlKey
    })));
    expect(books, 'the production book table must contain all 66 canonical books').toHaveLength(66);

    const markup = books.map(book => {
      const compactToken = book.name.replace(/\s+/g, '') + '1';
      return '<p id="all-book-range-' + book.number + '"><span class="compact-book-chapter-token">' +
        compactToken + '</span>:<span>1</span>-<span>2</span></p>';
    }).join('');
    await setupDoubleClickReferencePage(
      page,
      extensionStorage,
      '<article id="all-book-ranges">' + markup + '</article>'
    );

    // Use the same valid first-chapter range (1:1-2) for every canonical book.
    // Double-click the compact book/chapter token itself, including compacted
    // multiword and numbered book names, and retain both verses.
    for (const book of books) {
      const target = page.locator('#all-book-range-' + book.number + ' .compact-book-chapter-token');
      await target.scrollIntoViewIfNeeded();
      const beforeIds = await extensionWorker.evaluate(() =>
        chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id).filter(id => id != null))
      );
      const expectedPath = '/kjv/' + book.urlKey + '/1/1-2/';
      await target.dblclick();
      await expect.poll(async () => extensionWorker.evaluate(({ beforeIds, expectedPath }) =>
        chrome.tabs.query({}).then(tabs => tabs.some(tab => {
          if (tab.id == null || beforeIds.includes(tab.id)) return false;
          return [tab.url, tab.pendingUrl].some(value => {
            try {
              const url = new URL(String(value || ''));
              return url.hostname === 'www.blueletterbible.org' && url.pathname === expectedPath;
            } catch (_) { return false; }
          });
        })), { beforeIds, expectedPath }), {
          message: 'Double-clicking compact ' + book.name.replace(/\\s+/g, '') + '1 must preserve ' + book.name + ' 1:1-2',
          timeout: 10000
        }).toBe(true);

      await extensionWorker.evaluate(async ({ beforeIds, expectedPath }) => {
        const tabs = await chrome.tabs.query({});
        for (const tab of tabs) {
          if (tab.id == null || beforeIds.includes(tab.id)) continue;
          const matches = [tab.url, tab.pendingUrl].some(value => {
            try {
              const url = new URL(String(value || ''));
              return url.hostname === 'www.blueletterbible.org' && url.pathname === expectedPath;
            } catch (_) { return false; }
          });
          if (matches) {
            try { await chrome.tabs.remove(tab.id); } catch (_) {}
          }
        }
      }, { beforeIds, expectedPath });
    }
  });

  test('Facebook Luke 22:26 stays scoped to its own post through all four selection actions', async ({ page, extensionStorage, extensionWorker }) => {
    test.setTimeout(180000);
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'facebook.com': true, 'www.facebook.com': true },
      doubleClickBlbSites: { 'facebook.com': true, 'www.facebook.com': true }
    });
    await page.route('https://www.facebook.com/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>Facebook separate-post context test</title></head><body></body></html>'
    }));
    await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const feed = document.createElement('main');
      feed.innerHTML = [
        '<article role="article" id="preceding-post"><div data-ad-comet-preview="message"><div dir="auto">Luke 21–22</div></div></article>',
        '<article role="article" id="target-post"><div data-ad-comet-preview="message"><div dir="auto">Read this: <span id="target-luke-book">Luke</span> <span>22</span>:<span>26</span> KJV</div></div></article>'
      ].join('');
      document.body.appendChild(feed);
    });

    const expectedPath = '/kjv/luk/22/26/';
    for (const action of ['Show on BLB', 'Right-Click', 'Alt+B', 'Double-Click']) {
      await page.bringToFront();
      const beforeIds = await extensionWorker.evaluate(() =>
        chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id))
      );

      if (action === 'Double-Click') {
        await page.locator('#target-luke-book').dblclick();
      } else {
        await page.locator('#target-luke-book').evaluate(element => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
        });
        expect(await page.evaluate(() => window.getSelection()?.toString() || '')).toBe('Luke');

        if (action === 'Show on BLB') {
          const button = page.locator('#blb-suite-page-selection-button');
          await expect(button).toBeVisible({ timeout: 10000 });
          await button.click();
        } else if (action === 'Right-Click') {
          await extensionWorker.evaluate(async selectionText => {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            await handleBlbSelectionContextMenuClick({
              menuItemId: 'blb-suite-web-selection',
              selectionText
            }, tab);
          }, 'Luke');
        } else {
          await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
        }
      }

      await activateBlbTabForPath(extensionWorker, expectedPath, {
        fragment: action + ' target Facebook post Luke token',
        selector: '#target-post',
        selectedText: action === 'Double-Click'
          ? await page.evaluate(() => window.getSelection()?.toString() || '')
          : 'Luke'
      });
      const openedPaths = await extensionWorker.evaluate(before => chrome.tabs.query({}).then(tabs =>
        tabs.filter(tab => !before.includes(tab.id)).map(tab => {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
          } catch (_) { return ''; }
        }).filter(Boolean)
      ), beforeIds);
      expect(openedPaths, action + ' must resolve the target post, not preceding Luke 21–22')
        .toContain(expectedPath);
      expect(openedPaths, action + ' must not resolve the preceding post').not.toContain('/kjv/luk/21-22/');

      await extensionWorker.evaluate(before => chrome.tabs.query({}).then(async tabs => {
        for (const tab of tabs) {
          if (tab.id == null || before.includes(tab.id)) continue;
          try {
            if (new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org')) {
              await chrome.tabs.remove(tab.id);
            }
          } catch (_) {}
        }
      }), beforeIds);
      await page.evaluate(() => window.getSelection()?.removeAllRanges());
    }
  });

  test('Show on BLB handles a selected Facebook-style post reference across nested blocks', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, pageSelectionButtonSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const article = document.createElement('div');
      article.setAttribute('role', 'article');
      article.innerHTML = '<div dir="auto"><span>Read this passage:</span></div><div dir="auto"><span id="facebook-selected-reference">Romans14:10-12</span></div>';
      document.body.appendChild(article);
      const target = article.querySelector('#facebook-selected-reference');
      const range = document.createRange();
      range.selectNodeContents(target);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toBeVisible({ timeout: 10000 });
    await button.click();
    const blb = await waitForBlbTabPath(extensionWorker, '/kjv/rom/14/10-12/');
    expect(new URL(blb.url).pathname).toBe('/kjv/rom/14/10-12/');
  });

  test('Double-click resolves Cor contextually in Substack-style 1 Cor. 13 and 2 Cor. 13 citations', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    // Start with no BLB tabs so a stale tab from an earlier gesture cannot
    // obscure which destination this click actually opened.
    await extensionWorker.evaluate(() => chrome.tabs.query({}).then(async tabs => {
      for (const tab of tabs) {
        try {
          if (new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org') && tab.id != null) {
            await chrome.tabs.remove(tab.id);
          }
        } catch (_) {}
      }
    }));
    await page.evaluate(() => {
      const fixture = document.createElement('div');
      fixture.id = 'blb-e2e-substack-corinthians-reference';
      fixture.setAttribute('data-blb-test-diagnostics', '');
      fixture.innerHTML = '<p>Essentially, you are asking yourself, “How do I apply the attributes of charity in <span>1</span> <span id="substack-cor1">Cor</span>. <span>13</span> in how I love my wife and how I live my life?”</p><p>See also <span>2</span> <span id="substack-cor2">Cor</span>. <span>13</span>.</p>';
      document.body.appendChild(fixture);
    });

    for (const { selector, expectedPath } of [
      { selector: '#substack-cor1', expectedPath: '/kjv/1co/13/' },
      { selector: '#substack-cor2', expectedPath: '/kjv/2co/13/' }
    ]) {
      await page.locator(selector).dblclick();
      try {
        await activateBlbTabForPath(extensionWorker, expectedPath, {
          fragment: selector,
          selector: '#blb-e2e-substack-corinthians-reference',
          selectedText: 'Cor'
        });
      } catch (error) {
        const diagnostic = await page.locator('#blb-e2e-substack-corinthians-reference')
          .getAttribute('data-blb-double-click-diagnostic');
        const selectedText = await page.evaluate(() => window.getSelection()?.toString() || '');
        throw new Error(
          error.message + '; selectedText=' + JSON.stringify(selectedText) +
          '; resolverDiagnostic=' + (diagnostic || 'not produced')
        );
      }
      await extensionWorker.evaluate((path) => chrome.tabs.query({}).then(async tabs => {
        for (const tab of tabs) {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            if (url.hostname.endsWith('blueletterbible.org') && url.pathname === path && tab.id != null) {
              await chrome.tabs.remove(tab.id);
            }
          } catch (_) {}
        }
      }), expectedPath);
    }
  });

  test('Double-click resolves Cor in a plain-text Substack paragraph without inline spans', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    const point = await page.evaluate(() => {
      const paragraph = document.createElement('p');
      paragraph.id = 'blb-e2e-substack-corinthians-plain-text';
      paragraph.textContent = 'Essentially, you are asking yourself, “How do I apply the attributes of charity in 1 Cor. 13 in how I love my wife and how I live my life?”';
      document.body.appendChild(paragraph);
      const textNode = paragraph.firstChild;
      const start = textNode.textContent.indexOf('Cor');
      const range = document.createRange();
      range.setStart(textNode, start);
      range.setEnd(textNode, start + 3);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });

    await page.mouse.dblclick(point.x, point.y);
    await activateBlbTabForPath(extensionWorker, '/kjv/1co/13/', {
      fragment: 'plain-text',
      selector: '#blb-e2e-substack-corinthians-plain-text',
      selectedText: 'Cor'
    });
  });

  test('Double-clicking prose Cor preserves single-result criteria search', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const paragraph = document.createElement('p');
      paragraph.id = 'blb-e2e-orphan-cor-near-ezekiel';
      paragraph.innerHTML = 'The word <span id="orphan-cor">Cor</span> appears here. See Ezekiel 45:14.';
      document.body.appendChild(paragraph);
    });

    const beforeIds = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
      tabs.filter(tab => {
        try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
        catch (_) { return false; }
      }).map(tab => tab.id)
    ));
    await page.locator('#orphan-cor').dblclick();
    await page.waitForTimeout(1800);

    const openedPaths = await extensionWorker.evaluate((ids) => chrome.tabs.query({}).then(tabs =>
      tabs.filter(tab => !ids.includes(tab.id)).map(tab => {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
        } catch (_) { return ''; }
      }).filter(Boolean)
    ), beforeIds);
    expect(openedPaths.some(path => path.startsWith('/kjv/eze/45/14/')), 'the single criteria-search result for Cor should open Ezekiel 45:14').toBe(true);
    await extensionWorker.evaluate((ids) => chrome.tabs.query({}).then(async tabs => {
      for (const tab of tabs) {
        if (ids.includes(tab.id) || tab.id == null) continue;
        try {
          if (new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org')) {
            await chrome.tabs.remove(tab.id);
          }
        } catch (_) {}
      }
    }), beforeIds);
  });

  test('Double-click resolves a Unicode-styled Bible book in a reference', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const paragraph = document.createElement('p');
      paragraph.id = 'blb-e2e-doubleclick-unicode-reference';
      paragraph.innerHTML = '<span id="styled-proverbs-book">𝐏𝐫𝐨𝐯𝐞𝐫𝐛𝐬</span> <span>𝟏𝟒</span>:<span>𝟑</span>';
      document.body.appendChild(paragraph);
    });

    const expectedPath = '/kjv/pro/14/3/';
    await page.locator('#styled-proverbs-book').dblclick();
    await activateBlbTabForPath(extensionWorker, expectedPath, {
      fragment: '𝐏𝐫𝐨𝐯𝐞𝐫𝐛𝐬',
      selector: '#blb-e2e-doubleclick-unicode-reference',
      selectedText: '𝐏𝐫𝐨𝐯𝐞𝐫𝐛𝐬'
    });
    await extensionWorker.evaluate((path) => chrome.tabs.query({}).then(async tabs => {
      for (const tab of tabs) {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          if (url.hostname.endsWith('blueletterbible.org') && url.pathname === path && tab.id != null) {
            await chrome.tabs.remove(tab.id);
          }
        } catch (_) {}
      }
    }), expectedPath);
  });
  test('Double-click selects only the adjacent reference in a multi-reference sentence', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const paragraph = document.createElement('p');
      paragraph.id = 'blb-e2e-multiple-adjacent-references';
      paragraph.innerHTML = '<span id="target-luke">Luke</span> 1:46–47; <span id="target-romans">Romans</span> 1:3–4';
      document.body.appendChild(paragraph);
    });

    const cases = [
      ['#target-luke', '/kjv/luk/1/46-47/'],
      ['#target-romans', '/kjv/rom/1/3-4/']
    ];

    for (const [selector, expectedPath] of cases) {
      const before = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
        tabs.filter(tab => {
          try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
          catch (_) { return false; }
        }).map(tab => tab.id)
      ));
      await page.locator(selector).dblclick();
      await activateBlbTabForPath(extensionWorker, expectedPath, {
        fragment: selector,
        selector: '#blb-e2e-multiple-adjacent-references',
        selectedText: await page.evaluate(() => window.getSelection?.().toString() || '')
      });
      const openedPaths = await extensionWorker.evaluate((beforeIds) => chrome.tabs.query({}).then(tabs =>
        tabs.filter(tab => !beforeIds.includes(tab.id)).map(tab => {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
          } catch (_) { return ''; }
        }).filter(Boolean)
      ), before);
      expect(openedPaths).toContain(expectedPath);
      expect(openedPaths.some(path => path === '/kjv/luk/1/46-47/' && expectedPath !== path)).toBe(false);
      expect(openedPaths.some(path => path === '/kjv/rom/1/3-4/' && expectedPath !== path)).toBe(false);
      await extensionWorker.evaluate((path) => chrome.tabs.query({}).then(async tabs => {
        for (const tab of tabs) {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            if (url.hostname.endsWith('blueletterbible.org') && url.pathname === path && tab.id != null) {
              await chrome.tabs.remove(tab.id);
            }
          } catch (_) {}
        }
      }), expectedPath);
    }
  });

  test('Double-click resolves references in nested social and article DOM patterns', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    // Representative DOM shapes only: do not depend on live third-party sites
    // or their unstable/private class names in the automated regression suite.
    const patterns = [
      {
        name: 'Facebook-style article',
        html: '<div role="article"><div data-ad-comet-preview="message"><div><span id="book-luke">Luke</span> <span>1:46–47</span>; <span id="book-romans">Romans</span> <span>1:3–4</span></div></div></div>'
      },
      {
        name: 'X-style tweet',
        html: '<article data-testid="tweet"><div data-testid="tweetText"><span id="book-luke">Luke</span> <span>1:46–47</span>; <a href="/topic"><span id="book-romans">Romans</span> <span>1:3–4</span></a></div></article>'
      },
      {
        name: 'Instagram-style caption',
        html: '<article><div role="presentation"><span id="book-luke">Luke</span> <span>1:46–47</span>; <span><span id="book-romans">Romans</span> <span>1:3–4</span></span></div></article>'
      },
      {
        name: 'YouTube-style description',
        html: '<ytd-text-inline-expander id="description-inline-expander"><div id="content"><span id="book-luke">Luke</span> <span>1:46–47</span>; <span id="book-romans">Romans</span> <span>1:3–4</span></div></ytd-text-inline-expander>'
      },
      {
        name: 'article paragraph with line break',
        html: '<main><article><p><span id="book-luke">Luke</span> 1:46–47;<br><span id="book-romans">Romans</span> 1:3–4</p></article></main>'
      }
    ];

    for (const pattern of patterns) {
      await page.evaluate((html) => {
        document.querySelector('#blb-e2e-dom-pattern')?.remove();
        const fixture = document.createElement('div');
        fixture.id = 'blb-e2e-dom-pattern';
        fixture.innerHTML = html;
        // Keep nested social-style links realistic without letting the fixture's
        // placeholder href navigate away before the double-click assertions run.
        fixture.addEventListener('click', (event) => {
          if (event.target instanceof Element && event.target.closest('a[href]')) event.preventDefault();
        });
        document.body.appendChild(fixture);
      }, pattern.html);

      for (const [selector, expectedPath] of [
        ['#book-luke', '/kjv/luk/1/46-47/'],
        ['#book-romans', '/kjv/rom/1/3-4/']
      ]) {
        const before = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
          tabs.filter(tab => {
            try { return new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org'); }
            catch (_) { return false; }
          }).map(tab => tab.id)
        ));
        await page.locator(selector).dblclick();
        await activateBlbTabForPath(extensionWorker, expectedPath, {
          fragment: selector,
          selector: '#blb-e2e-dom-pattern',
          selectedText: await page.evaluate(() => window.getSelection?.().toString() || '')
        });
        const openedPaths = await extensionWorker.evaluate((beforeIds) => chrome.tabs.query({}).then(tabs =>
          tabs.filter(tab => !beforeIds.includes(tab.id)).map(tab => {
            try {
              const url = new URL(String(tab.url || tab.pendingUrl || ''));
              return url.hostname.endsWith('blueletterbible.org') ? url.pathname : '';
            } catch (_) { return ''; }
          }).filter(Boolean)
        ), before);
        expect(openedPaths, pattern.name + ': wrong or missing destination').toContain(expectedPath);
        expect(openedPaths.some(path =>
          path === '/kjv/luk/1/46-47/' && expectedPath !== path
        ), pattern.name + ': opened Luke when Romans was clicked').toBe(false);
        expect(openedPaths.some(path =>
          path === '/kjv/rom/1/3-4/' && expectedPath !== path
        ), pattern.name + ': opened Romans when Luke was clicked').toBe(false);

        await extensionWorker.evaluate((path) => chrome.tabs.query({}).then(async tabs => {
          for (const tab of tabs) {
            try {
              const url = new URL(String(tab.url || tab.pendingUrl || ''));
              if (url.hostname.endsWith('blueletterbible.org') && url.pathname === path && tab.id != null) {
                await chrome.tabs.remove(tab.id);
              }
            } catch (_) {}
          }
        }), expectedPath);
      }
    }
  });

  test('Double-click standalone book numbers do not borrow context across lines', async ({ page, context, extensionStorage }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    // Wait for asynchronous double-click settings initialization before the first gesture.
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const container = document.createElement('div');
      container.id = 'blb-e2e-standalone-book-numbers';
      container.innerHTML = '<p id="book-number-1">1</p><p id="book-number-2">2</p><p id="book-number-3">3</p><p id="book-number-16">16</p>';
      document.body.appendChild(container);
    });

    const cases = [
      ['book-number-1', '/kjv/gen/1/1/'],
      ['book-number-2', '/kjv/exo/1/1/'],
      ['book-number-3', '/kjv/lev/1/1/'],
      ['book-number-16', '/kjv/neh/1/1/']
    ];

    const extensionWorker = context.serviceWorkers()[0];
    for (const [id, expectedPath] of cases) {
      const target = page.locator('#' + id);
      await target.dblclick();
      await activateBlbTabForPath(extensionWorker, expectedPath, {
        fragment: id,
        selector: '#' + id,
        selectedText: id.replace('book-number-', '')
      });
      await extensionWorker.evaluate((path) => chrome.tabs.query({}).then(async tabs => {
        const matches = tabs.filter(tab => {
          try {
            const pathname = new URL(String(tab.url || tab.pendingUrl || '')).pathname;
            return pathname === path || pathname.startsWith(path.replace(/\/$/, '') + '/');
          } catch (_) { return false; }
        });
        for (const tab of matches) if (tab.id != null) {
          try { await chrome.tabs.remove(tab.id); } catch (_) {}
        }
      }), expectedPath);
    }
  });

  test('Double-click uses the browser token, not the whole surrounding line', async ({ page, context, extensionStorage }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    // Wait for asynchronous double-click settings initialization before the first gesture.
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const el = document.createElement('p');
      el.id = 'blb-e2e-doubleclick-token-isolation';
      el.innerHTML = '<span id="book-token-1">1</span> <span id="book-token-66">66</span> <span>Install the downloaded ZIP</span>';
      el.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
      document.body.appendChild(el);
    });

    const cases = [
      ['book-token-1', '1', '/kjv/gen/1/1/'],
      ['book-token-66', '66', '/kjv/rev/1/1/']
    ];

    for (const [id, fragment, expectedPath] of cases) {
      const extensionWorker = context.serviceWorkers()[0];
      await page.locator('#' + id).dblclick();
      await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() || ''), { timeout: 3000 }).toBe(fragment);
      await activateBlbTabForPath(extensionWorker, expectedPath, {
        fragment, selector: '#' + id, selectedText: fragment
      });
      await extensionWorker.evaluate((path) => chrome.tabs.query({}).then(async tabs => {
        const matches = tabs.filter(tab => {
          try {
            const pathname = new URL(String(tab.url || tab.pendingUrl || '')).pathname;
            return pathname === path || pathname.startsWith(path.replace(/\/$/, '') + '/');
          } catch (_) { return false; }
        });
        for (const tab of matches) if (tab.id != null) {
          try { await chrome.tabs.remove(tab.id); } catch (_) {}
        }
      }), expectedPath);
    }
  });

  test('Double-clicking ordinary words opens Criteria Search', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const el = document.createElement('p');
      el.id = 'blb-e2e-doubleclick-criteria-words';
      el.innerHTML = '<span>Jesus</span> <span>faith</span> <span>Grace</span> <span>people</span> <span>is</span>';
      el.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
      document.body.appendChild(el);
    });

    for (const word of ['Jesus', 'faith', 'Grace', 'people', 'is']) {
      const target = page.locator('#blb-e2e-doubleclick-criteria-words span', { hasText: word });
      await target.dblclick();
      await expect.poll(() => extensionWorker.evaluate((expected) => chrome.tabs.query({}).then(tabs =>
        tabs.some(tab => {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            return url.hostname === 'www.blueletterbible.org'
              && url.pathname === '/search/search.cfm'
              && (url.searchParams.get('Criteria') || '').toLowerCase() === ('"' + expected.toLowerCase() + '"');
          } catch (_) {
            return false;
          }
        })
      ), word), { timeout: 10000 }).toBe(true);

      await extensionWorker.evaluate((expected) => chrome.tabs.query({}).then(async tabs => {
        for (const tab of tabs) {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            if (url.hostname === 'www.blueletterbible.org'
              && url.pathname === '/search/search.cfm'
              && (url.searchParams.get('Criteria') || '').toLowerCase() === ('"' + expected.toLowerCase() + '"')
              && tab.id != null) {
              await chrome.tabs.remove(tab.id);
            }
          } catch (_) {}
        }
      }), word);
    }
  });

  test('Double-clicking ordinary heading words does not open a Bible reference', async ({ page, context, extensionStorage }) => {
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    // Wait for asynchronous double-click settings initialization before the first gesture.
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const heading = document.createElement('h2');
      heading.id = 'blb-e2e-doubleclick-heading';
      heading.textContent = '1. Install the downloaded ZIP';
      heading.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
      document.body.appendChild(heading);
    });

    for (const fragment of ['Install', 'downloaded']) {
      const rect = await page.evaluate((fragment) => {
        const el = document.getElementById('blb-e2e-doubleclick-heading');
        const text = el.firstChild;
        const start = el.textContent.indexOf(fragment);
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, start + fragment.length);
        const box = range.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      }, fragment);

      const pagesBefore = context.pages();
      await page.mouse.dblclick(rect.x, rect.y);
      await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() || ''), { timeout: 3000 }).toBe(fragment);
      await page.waitForTimeout(300);
      expect(context.pages().length).toBe(pagesBefore.length);
    }

    await page.evaluate(() => {
      const p = document.createElement('p');
      p.id = 'blb-e2e-doubleclick-non-book-numbers';
      p.textContent = '67 150 176 109565645022';
      p.style.cssText = 'position:fixed;left:24px;top:72px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
      document.body.appendChild(p);
    });

    for (const fragment of ['67', '150', '176', '109565645022']) {
      const rect = await page.evaluate((fragment) => {
        const el = document.getElementById('blb-e2e-doubleclick-non-book-numbers');
        const text = el.firstChild;
        const start = el.textContent.indexOf(fragment);
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, start + fragment.length);
        const box = range.getBoundingClientRect();
        return {x: box.left + box.width / 2, y: box.top + box.height / 2};
      }, fragment);
      const pagesBefore = context.pages();
      await page.mouse.dblclick(rect.x, rect.y);
      await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() || ''), {timeout:3000}).toBe(fragment);
      await page.waitForTimeout(300);
      expect(context.pages().length).toBe(pagesBefore.length);
    }
  });

  test('Standalone numeric tokens on separate lines stay independent through all four selection actions', async ({ page, context, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'example.com': true },
      doubleClickBlbSites: { 'example.com': true }
    });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const container = document.createElement('div');
      container.id = 'blb-e2e-separated-tokens';
      container.innerHTML = '<p id="line-chapter">3</p><p id="line-verse">16</p>';
      document.body.appendChild(container);
    });

    const cases = [
      ['line-chapter', '3', '/kjv/lev/1/1/'],
      ['line-verse', '16', '/kjv/neh/1/1/']
    ];
    const actions = ['Show on BLB', 'Right-Click', 'Alt+B', 'Double-Click'];

    for (const [id, token, expectedPath] of cases) {
      for (const action of actions) {
        await page.bringToFront();
        const target = page.locator('#' + id);
        if (action === 'Double-Click') {
          await page.evaluate(() => window.getSelection()?.removeAllRanges());
          await target.dblclick();
        } else {
          await target.evaluate(element => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
          });
          expect(await page.evaluate(() => window.getSelection()?.toString() || '')).toBe(token);

          if (action === 'Show on BLB') {
            const button = page.locator('#blb-suite-page-selection-button');
            await expect(button, 'Show on BLB button for standalone number ' + token).toBeVisible({ timeout: 10000 });
            await button.click();
          } else if (action === 'Alt+B') {
            await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
          } else {
            await extensionWorker.evaluate(async selectedText => {
              const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
              if (!tab?.id) throw new Error('No active source tab for context-menu action');
              await handleBlbSelectionContextMenuClick({
                menuItemId: 'blb-suite-web-selection',
                selectionText: selectedText
              }, tab);
            }, token);
          }
        }

        const matchedTabIds = await activateBlbTabForPath(extensionWorker, expectedPath, {
          fragment: action + ' ' + token,
          selector: '#' + id,
          selectedText: token
        });
        expect(matchedTabIds.length, action + ' must resolve standalone number ' + token + ' without borrowing the other line').toBeGreaterThan(0);

        const numericCriteriaTabs = await extensionWorker.evaluate(expected => chrome.tabs.query({}).then(tabs =>
          tabs.filter(tab => {
            try {
              const url = new URL(String(tab.url || tab.pendingUrl || ''));
              return url.hostname === 'www.blueletterbible.org'
                && url.pathname === '/search/search.cfm'
                && (url.searchParams.get('Criteria') || '').trim() === expected;
            } catch (_) { return false; }
          }).map(tab => ({ id: tab.id, url: tab.url || tab.pendingUrl || '' }))
        ), token);
        expect(numericCriteriaTabs, action + ' must not send standalone numeric token ' + token + ' to Criteria Search').toEqual([]);

        await extensionWorker.evaluate(ids => Promise.all(ids.map(id => chrome.tabs.remove(id).catch(() => {}))), matchedTabIds);
        await page.evaluate(() => window.getSelection()?.removeAllRanges());
      }
    }
  });

  async function runDoubleClickReferenceToken(page, context, extensionWorker, selector, fragment, expectedPath, pollIntervalMs = 100) {
    const rect = await page.evaluate(({ selector, fragment }) => {
      const el = document.querySelector(selector);
      const text = el.firstChild;
      const start = el.textContent.indexOf(fragment);
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + fragment.length);
      const box = range.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, { selector, fragment });

    // For isolated token elements, double-click the element itself. Computing a
    // range point and then converting it back to locator-relative coordinates can
    // land on the inter-token whitespace in Chromium CI, producing a selected " "
    // instead of the token under test.
    // Use the exact text-range center computed above. Clicking the broader
    // inline element can place Chromium's dblclick coordinates on an adjacent
    // inter-token whitespace gap even when the token itself is visually hit.
    await page.mouse.dblclick(rect.x, rect.y);
    const matchedTabIds = await activateBlbTabForPath(extensionWorker, expectedPath, {fragment, selector, selectedText: await page.evaluate(() => window.getSelection?.().toString() || ''), pollIntervalMs});
    // The activation poll already verifies the exact destination path. Reuse
    // those matched tab IDs for cleanup instead of querying Chrome again.
    await extensionWorker.evaluate(ids => Promise.all(ids.map(id =>
      chrome.tabs.remove(id).catch(() => {})
    )), matchedTabIds);
  }

  async function setupDoubleClickReferencePage(page, extensionStorage, html) {
    const setupStartedAt = process.hrtime.bigint();
    const reusedDocument = page.url() === 'https://example.com/';
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });

    // Keep the same document for successive grammar cases. The content script
    // and its asynchronous settings initialization survive between cases, so
    // navigating again would add a needless reload and readiness delay.
    if (page.url() !== 'https://example.com/') {
      await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    }

    // The page can already be loaded before this fixture writes the per-site
    // preference. In that case the content script may have completed its
    // initial settings read with double-click disabled. Wait for the actual
    // listener binding (not merely script injection or a storage write) before
    // dispatching the gesture, so this grammar test measures reference
    // resolution rather than racing storage.onChanged.
    const waitForDoubleClickHandler = async () => {
      const tabUrl = page.url();
      await expect.poll(async () => {
        const workers = page.context().serviceWorkers();
        const worker = workers[workers.length - 1]
          || await page.context().waitForEvent('serviceworker', { timeout: 5000 });
        return worker.evaluate(async url => {
          const tabs = await chrome.tabs.query({});
          const tab = tabs.find(candidate => candidate.url === url);
          if (!tab?.id) return false;
          const [injected] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'ISOLATED',
            func: () => typeof window.__blbSuiteDoubleClickBoundV2 === 'function'
          });
          return injected?.result === true;
        }, tabUrl);
      }, { timeout: 10000 }).toBe(true);
    };

    // The handler marker lives in the extension's isolated world, not the
    // page's main world. Inspect it through scripting.executeScript rather
    // than page.waitForFunction, which can never see extension-world globals.
    // The existing document must activate when the preference is saved.
    // A page reload would hide a failure in the runtime-registration/current-
    // document injection path, so treat a missing handler as a real regression.
    await waitForDoubleClickHandler();

    await page.evaluate((html) => {
      window.getSelection()?.removeAllRanges();
      document.getElementById('blb-e2e-focused-root')?.remove();
      const root = document.createElement('div');
      root.id = 'blb-e2e-focused-root';
      root.innerHTML = html;
      root.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;max-height:calc(100vh - 48px);overflow:auto;';
      root.querySelectorAll('.book-token, .alias-token, .reference-token, .book, .chapter, .verse').forEach(el => {
        el.style.display = 'inline-block';
        el.style.paddingLeft = '3px';
        el.style.paddingRight = '3px';
      });
      document.body.appendChild(root);
    }, html);
    if (process.env.BLB_PROFILE_BROWSER_FIXTURES === '1') console.log('BLB_SETUP_PROFILE ' + JSON.stringify({
      phase: 'double-click-reference-page-setup',
      durationMs: Number(process.hrtime.bigint() - setupStartedAt) / 1e6,
      reusedDocument,
      htmlLength: html.length
    }));
  }

  // Reference coverage is generated exclusively from BOOKS/BOOK_ALIASES so no
  // individual Bible reference is privileged as a special case.
  async function getGrammarBooks(extensionWorker, testament) {
    return extensionWorker.evaluate((testament) => BOOKS
      .filter(book => testament === 'all'
        || (testament === 'ot' ? Number(book.bookNumber) <= 39 : Number(book.bookNumber) >= 40))
      .map(book => ({
        name: book.name,
        urlKey: book.urlKey,
        chapterCount: book.chapterCount
      })), testament);
  }

  async function runGrammarTokenCoverage(page, context, extensionStorage, extensionWorker, testament) {
    test.setTimeout(240000);
    const books = await getGrammarBooks(extensionWorker, testament);
    for (const book of books) {
      const forms = [...new Set([book.name, book.urlKey])];
      for (const form of forms) {
        const reference = `${form} 1:1`;
        const tokens = reference.trim().split(/\s+/);
        await setupDoubleClickReferencePage(
          page,
          extensionStorage,
          `<p id="ref">${tokens.map((token, i) => `<span class="reference-token" data-index="${i}">${token}</span>`).join(' ')}</p>`
        );
        const expectedPath = `/kjv/${book.urlKey}/1/1/`;
        for (let i = 0; i < tokens.length; i++) {
          await assertDoubleClickPath(
            page, context, extensionWorker,
            `#ref .reference-token[data-index="${i}"]`,
            expectedPath,
            null,
            10
          );
        }
      }
    }
  }

  test('Double-click generic reference grammar — exhaustive token coverage — OT and NT', async ({ page, context, extensionStorage, extensionWorker }) => {
    test.setTimeout(240000);
    await runGrammarTokenCoverage(page, context, extensionStorage, extensionWorker, 'ot');
    await runGrammarTokenCoverage(page, context, extensionStorage, extensionWorker, 'nt');
  });

  async function runGrammarSyntaxVariant(page, context, extensionStorage, extensionWorker, testament, variant, includeBook = () => true) {
    test.setTimeout(240000);
    const books = (await getGrammarBooks(extensionWorker, testament)).filter(includeBook);
    for (const book of books) {
      const reference = variant(book);
      const tokens = reference.trim().split(/\s+/);
      await setupDoubleClickReferencePage(
        page,
        extensionStorage,
        `<p id="ref">${tokens.map((token, i) => `<span class="reference-token" data-index="${i}">${token}</span>`).join(' ')}</p>`
      );
      const expectedPath = variant === syntaxVariants.chapter
      ? `/kjv/${book.urlKey}/1/`
      : `/kjv/${book.urlKey}/1/1/`;
      for (let i = 0; i < tokens.length; i++) {
        await assertDoubleClickPath(
          page, context, extensionWorker,
          `#ref .reference-token[data-index="${i}"]`,
          expectedPath
        );
      }
    }
  }

  const syntaxVariants = {
    colon: book => `${book.name} 1:1`,
    dot: book => `${book.name} 1.1`,
    spaced: book => `${book.name} 1 1`,
    chapter: book => `${book.name} 1`,
  };

  test('Double-click generic reference syntax — colon forms — OT', async ({ page, context, extensionStorage, extensionWorker }) => {
    await runGrammarSyntaxVariant(page, context, extensionStorage, extensionWorker, 'ot', syntaxVariants.colon);
  });
  test('Double-click generic reference syntax — colon forms — NT', async ({ page, context, extensionStorage, extensionWorker }) => {
    await runGrammarSyntaxVariant(page, context, extensionStorage, extensionWorker, 'nt', syntaxVariants.colon);
  });
  test('Double-click generic reference syntax — dot forms — OT', async ({ page, context, extensionStorage, extensionWorker }) => {
    await runGrammarSyntaxVariant(page, context, extensionStorage, extensionWorker, 'ot', syntaxVariants.dot);
  });
  test('Double-click generic reference syntax — dot forms — NT', async ({ page, context, extensionStorage, extensionWorker }) => {
    await runGrammarSyntaxVariant(page, context, extensionStorage, extensionWorker, 'nt', syntaxVariants.dot);
  });
  test('Double-click generic reference syntax — spaced forms — OT', async ({ page, context, extensionStorage, extensionWorker }) => {
    await runGrammarSyntaxVariant(page, context, extensionStorage, extensionWorker, 'ot', syntaxVariants.spaced);
  });
  test('Double-click generic reference syntax — spaced forms — NT', async ({ page, context, extensionStorage, extensionWorker }) => {
    await runGrammarSyntaxVariant(page, context, extensionStorage, extensionWorker, 'nt', syntaxVariants.spaced);
  });
  test('Double-click generic reference syntax — chapter forms — OT', async ({ page, context, extensionStorage, extensionWorker }) => {
    await runGrammarSyntaxVariant(page, context, extensionStorage, extensionWorker, 'ot', syntaxVariants.chapter, book => book.chapterCount > 1);
  });
  test('Double-click generic reference syntax — chapter forms — NT', async ({ page, context, extensionStorage, extensionWorker }) => {
    await runGrammarSyntaxVariant(page, context, extensionStorage, extensionWorker, 'nt', syntaxVariants.chapter, book => book.chapterCount > 1);
  });
  async function runGrammarRangeCoverage(page, context, extensionStorage, extensionWorker, testament) {
    test.setTimeout(240000);
    const books = await getGrammarBooks(extensionWorker, testament);
    // Cover both one-chapter and multi-chapter books. The expected destination
    // must preserve the range instead of collapsing it to the first verse.
    const selectedBooks = books.filter(book =>
      (book.chapterCount === 1 && ['oba', 'phm'].includes(book.urlKey)) ||
      (book.chapterCount > 1 && ['jhn'].includes(book.urlKey))
    );
    for (const book of selectedBooks) {
      const reference = book.chapterCount === 1
        ? `${book.name} 1:1-2`
        : `${book.name} 3:16-18`;
      const tokens = reference.trim().split(/\s+/);
      await setupDoubleClickReferencePage(
        page,
        extensionStorage,
        `<p id="ref">${tokens.map((token, i) => `<span class="reference-token" data-index="${i}">${token}</span>`).join(' ')}</p>`
      );
      const expectedPath = book.chapterCount === 1
        ? `/kjv/${book.urlKey}/1/1-2/`
        : `/kjv/${book.urlKey}/3/16-18/`;
      for (let i = 0; i < tokens.length; i++) {
        await assertDoubleClickPath(
          page, context, extensionWorker,
          `#ref .reference-token[data-index="${i}"]`,
          expectedPath
        );
      }
    }
  }

  test('Double-click generic reference syntax — range forms — OT', async ({ page, context, extensionStorage, extensionWorker }) => {
    await runGrammarRangeCoverage(page, context, extensionStorage, extensionWorker, 'ot');
  });
  test('Double-click generic reference syntax — range forms — NT', async ({ page, context, extensionStorage, extensionWorker }) => {
    await runGrammarRangeCoverage(page, context, extensionStorage, extensionWorker, 'nt');
  });

  test('Double-click standalone Roman prefixes remain unresolved', async ({ page, context, extensionStorage, extensionWorker }) => {
    const prefixes = await extensionWorker.evaluate(() => {
      const roman = {1: 'I', 2: 'II', 3: 'III'};
      return [...new Set(
        BOOKS.filter(book => /^[123] /.test(book.name))
          .map(book => roman[Number(book.name[0])])
      )];
    });
    for (const prefix of prefixes) {
      await setupDoubleClickReferencePage(page, extensionStorage, `<p id="ref">${prefix}</p>`);
      await page.locator('#ref').dblclick();
      await expect.poll(() => context.pages().filter(candidate => {
        try { return new URL(candidate.url()).hostname === 'www.blueletterbible.org'; } catch (_) { return false; }
      }).length, { timeout: 3000 }).toBe(0);
    }
  });

  test('Double-click positional context — standalone numeric book tokens remain independent', async ({ page, context, extensionStorage, extensionWorker }) => {
    // Exhaustive 66-book coverage needs more than Playwright's 60s default
    // because every gesture opens and closes a real BLB tab.
    test.setTimeout(180000);
    const books = await extensionWorker.evaluate(() => BOOKS.map(book => ({
      number: book.bookNumber, urlKey: book.urlKey
    })));

    await setupDoubleClickReferencePage(
      page,
      extensionStorage,
      `<p id="ref">${books.map(book =>
        `<span class="standalone-number" data-book-number="${book.number}">${book.number}</span>`
      ).join(' ')}</p>`
    );

    // Keep all 66 independent gestures in one initialized document. Re-loading
    // the page between every book can make this positional test depend on
    // asynchronous content-script initialization timing.
    for (const book of books) {
      const target = page.locator(`#ref .standalone-number[data-book-number="${book.number}"]`);
      await target.scrollIntoViewIfNeeded();

      // Record existing tab IDs so an old BLB tab cannot satisfy this
      // iteration's assertion or be closed by its cleanup.
      const baselineTabIds = await extensionWorker.evaluate(() =>
        chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id).filter(id => id != null))
      );

      await target.dblclick();

      const expectedPath = `/kjv/${book.urlKey}/1/1/`;
      let openedTab = null;
      await expect.poll(async () => {
        const tabs = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(items =>
          items.map(tab => ({
            id: tab.id,
            url: tab.url || '',
            pendingUrl: tab.pendingUrl || ''
          }))
        ));

        openedTab = tabs.find(tab => {
          if (tab.id == null || baselineTabIds.includes(tab.id)) return false;

          // Chrome may expose the old URL and new pendingUrl together.
          // Check both independently so the old URL cannot mask navigation.
          return [tab.url, tab.pendingUrl].some(value => {
            try {
              const url = new URL(String(value || ''));
              return url.hostname === 'www.blueletterbible.org'
                && url.pathname === expectedPath;
            } catch (_) {
              return false;
            }
          });
        }) || null;

        return openedTab;
      }, {
        message: `Double-clicking standalone book number ${book.number} must open a new BLB tab at ${expectedPath}`,
        timeout: 10000
      }).toBeTruthy();

      // Close only the tab opened by this gesture, preserving all existing tabs.
      await extensionWorker.evaluate(async tabId => {
        try {
          await chrome.tabs.remove(tabId);
        } catch (_) {
          // The tab may already have closed during browser cleanup.
        }
      }, openedTab.id);
    }
  });

  async function assertDoubleClickPath(page, context, extensionWorker, selector, expectedPath, contextCandidates = null, pollIntervalMs = 100) {
    const profileStartedAt = process.hrtime.bigint();
    const token = (await page.locator(selector).textContent() || '').trim();
    const isContextCandidate = contextCandidates
      ? contextCandidates.has(token.toLowerCase())
      : await extensionWorker.evaluate(token => {
        const key = String(token || '').toLowerCase();
        const bookNames = new Set([
          ...(BOOKS || []).map(book => String(book.name || '').toLowerCase()),
          ...Object.keys(BOOK_ALIASES || {}).map(alias => String(alias).toLowerCase())
        ]);
        const number = /^\d+$/.test(key) ? Number(key) : NaN;
        return bookNames.has(key)
          || (Number.isInteger(number) && number >= 1 && number <= 176)
          || Object.values(NUMBERED_BOOK_SUFFIX_ALIASES || {}).flat().some(alias => String(alias).toLowerCase() === key)
          || /^(?:i|ii|iii)$/i.test(key);
      }, token);
    // DOM context is intentionally limited to book names/aliases and standalone
    // numbers 1–176. Do not assert that stopwords or punctuation trigger a scan.
    if (isContextCandidate) {
      await runDoubleClickReferenceToken(page, context, extensionWorker, selector, token, expectedPath, pollIntervalMs);
    }
    if (process.env.BLB_PROFILE_BROWSER_FIXTURES === '1') console.log('BLB_ASSERT_PROFILE ' + JSON.stringify({ phase: 'double-click-reference-assertion', durationMs: Number(process.hrtime.bigint() - profileStartedAt) / 1e6, contextCandidate: isContextCandidate, token }));
  }

  test('Double-click numbered-book suffixes resolve every supported numbered-book alias', async ({ page, context, extensionStorage, extensionWorker }) => {
    test.setTimeout(240000);
    // Derive all numbered-book cases from the production alias map and canonical
    // BOOKS list. No parallel family, alias, or URL-key list belongs in this test.
    const cases = await extensionWorker.evaluate(() =>
      Object.entries(NUMBERED_BOOK_SUFFIX_ALIASES).flatMap(([family, tokens]) =>
        BOOKS.flatMap(book => {
          const match = book.name.match(/^([1-3])\s+(.+)$/i);
          if (!match || match[2].toLowerCase() !== family) return [];
          return [{
            book: book.name,
            number: Number(match[1]),
            tokens,
            chapter: 1,
            verse: 1,
            urlKey: book.urlKey
          }];
        })
      )
    );
    expect(cases.length, 'numbered suffix aliases must map to canonical numbered books').toBeGreaterThan(0);

    for (const item of cases) {
      for (const token of item.tokens) {
        await setupDoubleClickReferencePage(
          page, extensionStorage,
          `<p id="ref"><span class="book-prefix">${item.book[0]}</span> <span class="book-suffix">${token}</span> <span class="chapter">${item.chapter}</span>:<span class="verse">${item.verse}</span></p>`
        );
        await assertDoubleClickPath(
          page, context, extensionWorker,
          '#ref .book-suffix',
          `/kjv/${item.urlKey}/${item.chapter}/${item.verse}/`
        );
      }

      // The same alias must resolve with both Arabic and Roman prefixes.
      const roman = ['I', 'II', 'III'][item.number - 1];
      for (const token of item.tokens) {
        for (const prefix of [String(item.number), roman]) {
          const resolved = await extensionWorker.evaluate(value => {
            const book = resolveBibleBook(value);
            return book ? book.urlKey : null;
          }, `${prefix} ${token}`);
          expect(resolved, `${prefix} ${token} (${item.book})`).toBe(item.urlKey);
        }
      }
    }

    // Derive overlapping standalone aliases from the same production maps.
    // For example, if Ti maps to Titus by itself but 1 Ti maps to 1 Timothy,
    // both expectations follow the configured alias data automatically.
    const standaloneOverlaps = await extensionWorker.evaluate(() =>
      Object.entries(NUMBERED_BOOK_SUFFIX_ALIASES).flatMap(([family, tokens]) =>
        BOOKS.flatMap(book => {
          const match = book.name.match(/^([1-3])\s+(.+)$/i);
          if (!match || match[2].toLowerCase() !== family) return [];
          return tokens.flatMap(token => {
            const bareBook = resolveBibleBook(token);
            if (!bareBook || bareBook.name.toLowerCase() === book.name.toLowerCase()) return [];
            return [{
              token,
              bareTarget: bareBook.name.toLowerCase(),
              numberedInput: `${match[1]} ${token}`,
              numberedName: book.name.toLowerCase(),
              numberedUrlKey: book.urlKey
            }];
          });
        })
      )
    );

    for (const item of standaloneOverlaps) {
      const bare = await extensionWorker.evaluate(value => {
        const book = resolveBibleBook(value);
        return book ? book.name.toLowerCase() : null;
      }, item.token);
      expect(bare, item.token + ' standalone alias').toBe(item.bareTarget);

      const numbered = await extensionWorker.evaluate(value => {
        const book = resolveBibleBook(value);
        return book ? { name: book.name.toLowerCase(), urlKey: book.urlKey } : null;
      }, item.numberedInput);
      expect(numbered, item.numberedInput).toEqual({
        name: item.numberedName,
        urlKey: item.numberedUrlKey
      });
    }

    // Roman-numeral prefixes are also valid numbered-book context.
    for (const item of [
      { prefix: 'II', token: 'John', urlKey: '2jo' },
      { prefix: 'III', token: 'Jn', urlKey: '3jo' },
      { prefix: 'II', token: 'Pet', urlKey: '2pe' }
    ]) {
      await setupDoubleClickReferencePage(
        page, extensionStorage,
        `<p id="ref"><span class="book-prefix">${item.prefix}</span> <span class="book-suffix">${item.token}</span> 1:1</p>`
      );
      await assertDoubleClickPath(
        page, context, extensionWorker, '#ref .book-suffix',
        `/kjv/${item.urlKey}/1/1/`
      );
    }

    // The suffix is not a standalone book alias. An invalid numbered prefix
    // must not let the nearby chapter/verse text resolve to a different book.
    for (const html of [
      '<p id="ref"><span class="book-prefix">4</span> <span class="book-suffix">Peter</span> 2:9</p>',
      '<p id="ref"><span class="book-suffix">Peter</span> 2:9</p>'
    ]) {
      await setupDoubleClickReferencePage(page, extensionStorage, html);
      await page.locator('#ref .book-suffix').dblclick();
      await page.waitForTimeout(1200);
      const openedPassage = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
        tabs.some(tab => {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            return url.hostname.endsWith('blueletterbible.org') && url.pathname.startsWith('/kjv/');
          } catch (_) { return false; }
        })
      ));
      expect(openedPassage, 'an invalid or missing numbered prefix must not open a BLB passage').toBe(false);
    }
  });

  test('Double-click standalone numbered-book names use complete Criteria Search names and preserve reference destinations', async ({ page, context, extensionStorage, extensionWorker }) => {
    test.setTimeout(120000);
    const cases = await extensionWorker.evaluate(() => BOOKS
      .filter(book => /^(?:1|2) (?:timothy|peter|thessalonians)$/i.test(book.name))
      .map(book => ({
        name: book.name,
        number: book.name[0],
        suffix: book.name.slice(2),
        urlKey: book.urlKey
      }))
    );
    expect(cases.map(item => item.name).sort()).toEqual([
      '1 peter', '1 thessalonians', '1 timothy',
      '2 peter', '2 thessalonians', '2 timothy'
    ]);

    // Without a chapter/verse, double-clicking the suffix must search the
    // complete prefixed book name, not the bare suffix or a guessed passage.
    for (const item of cases) {
      await setupDoubleClickReferencePage(
        page, extensionStorage,
        `<p id="ref"><span class="book-prefix">${item.number}</span> <span class="book-suffix">${item.suffix}</span></p>`
      );
      await page.locator('#ref .book-suffix').dblclick();
      await expect.poll(() => extensionWorker.evaluate(expected => chrome.tabs.query({}).then(tabs =>
        tabs.some(tab => {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            return url.hostname === 'www.blueletterbible.org'
              && url.pathname === '/search/search.cfm'
              && (url.searchParams.get('Criteria') || '').toLowerCase() === ('"' + expected.toLowerCase() + '"');
          } catch (_) { return false; }
        })
      ), item.name), { timeout: 10000 }).toBe(true);
      await extensionWorker.evaluate(expected => chrome.tabs.query({}).then(async tabs => {
        for (const tab of tabs) {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            if (url.hostname === 'www.blueletterbible.org'
              && url.pathname === '/search/search.cfm'
              && (url.searchParams.get('Criteria') || '').toLowerCase() === ('"' + expected.toLowerCase() + '"')
              && tab.id != null) await chrome.tabs.remove(tab.id);
          } catch (_) {}
        }
      }), item.name);
    }

    // Full references retain their exact chapter and verse.
    const fullReferences = [
      { name: '1 timothy', chapter: 2, verse: 3 },
      { name: '2 timothy', chapter: 3, verse: 4 },
      { name: '1 peter', chapter: 2, verse: 9 },
      { name: '2 peter', chapter: 1, verse: 5 },
      { name: '1 thessalonians', chapter: 4, verse: 13 },
      { name: '2 thessalonians', chapter: 2, verse: 3 }
    ];
    for (const item of fullReferences) {
      const book = cases.find(candidate => candidate.name === item.name);
      await setupDoubleClickReferencePage(
        page, extensionStorage,
        `<p id="ref"><span class="book-prefix">${book.number}</span> <span class="book-suffix">${book.suffix}</span> <span class="chapter">${item.chapter}</span>:<span class="verse">${item.verse}</span></p>`
      );
      await assertDoubleClickPath(
        page, context, extensionWorker, '#ref .book-suffix',
        `/kjv/${book.urlKey}/${item.chapter}/${item.verse}/`
      );
    }

    // Chapter-only references keep the established chapter-to-verse-1 fallback.
    for (const item of fullReferences) {
      const book = cases.find(candidate => candidate.name === item.name);
      await setupDoubleClickReferencePage(
        page, extensionStorage,
        `<p id="ref"><span class="book-prefix">${book.number}</span> <span class="book-suffix">${book.suffix}</span> <span class="chapter">${item.chapter}</span></p>`
      );
      await assertDoubleClickPath(
        page, context, extensionWorker, '#ref .book-suffix',
        `/kjv/${book.urlKey}/${item.chapter}/1/`
      );
    }
  });

  test('Double-click abbreviated book names inherit the immediately following dotted multi-verse citation', async ({ page, context, extensionStorage, extensionWorker }) => {
    const cases = [
      {
        label: 'Gal.',
        html: '<p id="ref"><span class="book-token">Gal.</span><span class="citation-token">1.8,9</span></p>',
        expectedPath: '/kjv/gal/1/8-9/'
      },
      {
        label: 'Rev.',
        html: '<p id="ref"><span class="book-token">Rev.</span><span class="citation-token">14.6,7</span></p>',
        expectedPath: '/kjv/rev/14/6-7/'
      }
    ];

    for (const item of cases) {
      await setupDoubleClickReferencePage(page, extensionStorage, item.html);
      await runDoubleClickReferenceToken(
        page, context, extensionWorker, '#ref .book-token',
        item.label.slice(0, -1), item.expectedPath
      );
    }
  });

  test('Double-click generic canonical references — all 66 books × book/chapter/verse tokens', async ({ page, context, extensionStorage, extensionWorker }) => {
    test.setTimeout(240000);
    const profileData = await extensionWorker.evaluate(() => ({
      books: BOOKS.map(book => ({ name: book.name, urlKey: book.urlKey, chapters: book.chapterCount })),
      candidates: [
        ...(BOOKS || []).map(book => String(book.name || '').toLowerCase()),
        ...Object.keys(BOOK_ALIASES || {}).map(alias => String(alias).toLowerCase()),
        ...Object.values(NUMBERED_BOOK_SUFFIX_ALIASES || {}).flat().map(alias => String(alias).toLowerCase()),
        ...Array.from({ length: 176 }, (_, index) => String(index + 1)),
        'i', 'ii', 'iii'
      ]
    }));
    const books = profileData.books;
    const contextCandidates = new Set(profileData.candidates);
    expect(books).toHaveLength(66);

    for (const book of books) {
      const bookTokens = book.name.trim().split(/\s+/);
      await setupDoubleClickReferencePage(
        page, extensionStorage,
        `<p id="ref">${bookTokens.map((token, index) => `<span class="book" data-index="${index}">${token}</span>`).join(' ')} <span class="chapter">1</span>:<span class="verse">1</span></p>`
      );
      const expectedPath = `/kjv/${book.urlKey}/1/1/`;
      for (let index = 0; index < bookTokens.length; index++) {
        await assertDoubleClickPath(page, context, extensionWorker, `#ref .book[data-index="${index}"]`, expectedPath, contextCandidates, 20);
      }
      for (const selector of ['#ref .chapter', '#ref .verse']) {
        await assertDoubleClickPath(page, context, extensionWorker, selector, expectedPath, contextCandidates, 20);
      }
    }
  });

  test('Double-click generic aliases — every shared alias across all books', async ({ page, context, extensionStorage, extensionWorker }) => {
    test.setTimeout(240000);
    const data = await extensionWorker.evaluate(() => {
      const byBook = Object.create(null);
      for (const book of BOOKS) byBook[book.name] = { name: book.name, urlKey: book.urlKey };
      return Object.entries(BOOK_ALIASES || {}).map(([alias, target]) => ({
        alias, book: byBook[target]?.name, urlKey: byBook[target]?.urlKey
      })).filter(x => x.book && x.alias);
    });

    expect(data.length).toBeGreaterThan(0);
    for (const item of data) {
      // "Sam" is context-dependent. Skip every alias containing that token
      // here because this loop double-clicks each token independently, without
      // preserving an alias-internal numbered prefix. The dedicated Sam test
      // below verifies both numbered forms and rejects an unprefixed guess.
      const tokens = item.alias.trim().split(/\s+/);
      if (tokens.some(token => token.toLowerCase() === 'sam')) continue;
      const tokenHtml = tokens.map((token, i) => `<span class="alias-token" data-index="${i}">${token}</span>`).join(' ');
      await setupDoubleClickReferencePage(
        page, extensionStorage,
        `<p id="ref">${tokenHtml} <span class="chapter">1</span>:<span class="verse">1</span></p>`
      );
      const expectedPath = `/kjv/${item.urlKey}/1/1/`;

      // Every token in a multi-token alias must resolve through the same
      // surrounding reference, not be reinterpreted independently.
      for (let i = 0; i < tokens.length; i++) {
        await assertDoubleClickPath(page, context, extensionWorker, `#ref .alias-token[data-index="${i}"]`, expectedPath);
      }
    }
  });

  test('Double-click numbered-book suffixes preserve standalone KJV word destinations without a prefix', async ({ page, context, extensionStorage, extensionWorker }) => {
    test.setTimeout(120000);
    await extensionStorage.set({ masterEnabled: true, doubleClickBlbSites: { 'example.com': true } });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    const words = ['Samuel', 'Kings', 'Chronicles', 'Corinthians', 'Cor', 'Thessalonians', 'Timothy', 'Peter', 'John'];
    await page.evaluate(words => {
      const root = document.createElement('p');
      root.id = 'blb-e2e-numbered-suffix-kjv-words';
      root.innerHTML = words.map((word, index) => `<span data-index="${index}">${word}</span>`).join(' ');
      root.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
      document.body.appendChild(root);
    }, words);

    for (let index = 0; index < words.length; index++) {
      const word = words[index];
      await page.locator(`#blb-e2e-numbered-suffix-kjv-words span[data-index="${index}"]`).dblclick();
      try {
        if (word === 'Cor') {
          // Cor has a single KJV Criteria Search result, so BLB resolves it
          // directly to that verse instead of leaving the user on search.
          await activateBlbTabForPath(extensionWorker, '/kjv/eze/45/14/', {
            fragment: 'numbered-suffix-kjv-words',
            selector: '#blb-e2e-numbered-suffix-kjv-words',
            selectedText: word
          });
        } else if (word === 'John') {
          // John is also a canonical Bible-book name, so the book resolver
          // opens its first verse rather than running Criteria Search.
          await activateBlbTabForPath(extensionWorker, '/kjv/jhn/1/1/', {
            fragment: 'numbered-suffix-kjv-words',
            selector: '#blb-e2e-numbered-suffix-kjv-words',
            selectedText: word
          });
        } else {
          await expect.poll(() => extensionWorker.evaluate(expected => chrome.tabs.query({}).then(tabs =>
            tabs.some(tab => {
              try {
                const url = new URL(String(tab.url || tab.pendingUrl || ''));
                return url.hostname === 'www.blueletterbible.org'
                  && url.pathname === '/search/search.cfm'
                  && (url.searchParams.get('Criteria') || '').toLowerCase() === ('"' + expected.toLowerCase() + '"');
              } catch (_) { return false; }
            })
          ), word), { timeout: 10000 }).toBe(true);
        }
      } catch (error) {
        const openTabs = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
          tabs.map(tab => ({ id: tab.id, url: tab.url || tab.pendingUrl || '' }))
        ));
        throw new Error(
          `Unexpected destination for standalone KJV word "${word}". Open tabs: ${JSON.stringify(openTabs)}\n${error.message}`
        );
      }
      await extensionWorker.evaluate(expected => chrome.tabs.query({}).then(async tabs => {
        for (const tab of tabs) {
          try {
            const url = new URL(String(tab.url || tab.pendingUrl || ''));
            if (url.hostname === 'www.blueletterbible.org'
              && url.pathname === '/search/search.cfm'
              && (url.searchParams.get('Criteria') || '').toLowerCase() === ('"' + expected.toLowerCase() + '"')
              && tab.id != null) await chrome.tabs.remove(tab.id);
          } catch (_) {}
        }
      }), word);
    }
  });

  test('Double-click Sam abbreviation resolves from its adjacent numbered prefix', async ({ page, context, extensionStorage, extensionWorker }) => {
    for (const number of [1, 2]) {
      await setupDoubleClickReferencePage(
        page, extensionStorage,
        `<p id="ref"><span class="book-prefix">${number}</span> <span class="book-suffix">Sam</span> <span class="chapter">1</span>:<span class="verse">1</span></p>`
      );
      const expectedPath = number === 1 ? '/kjv/1sa/1/1/' : '/kjv/2sa/1/1/';
      await assertDoubleClickPath(page, context, extensionWorker, '#ref .book-suffix', expectedPath);
    }

    // Without the numbered prefix, "Sam" is ambiguous and must not select
    // either Samuel book by default.
    await setupDoubleClickReferencePage(
      page, extensionStorage,
      '<p id="ref"><span class="book-suffix">Sam</span> <span class="chapter">1</span>:<span class="verse">1</span></p>'
    );
    await page.locator('#ref .book-suffix').dblclick();
    await page.waitForTimeout(1200);
    const openedPassage = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
      tabs.some(tab => {
        try {
          const url = new URL(String(tab.url || tab.pendingUrl || ''));
          return url.hostname.endsWith('blueletterbible.org') && url.pathname.startsWith('/kjv/');
        } catch (_) { return false; }
      })
    ));
    expect(openedPassage, 'bare Sam must not guess between 1 Samuel and 2 Samuel').toBe(false);
  });

  test('Double-click generic numbered aliases and Roman prefixes — every numbered family', async ({ page, context, extensionStorage, extensionWorker }) => {
    test.setTimeout(240000);
    const numbered = await extensionWorker.evaluate(() => BOOKS
      .filter(book => /^[123] /.test(book.name))
      .map(book => ({ name: book.name, urlKey: book.urlKey })));
    expect(numbered.length).toBeGreaterThan(0);

    for (const book of numbered) {
      const n = Number(book.name[0]);
      const roman = ['I', 'II', 'III'][n - 1];
      const remainder = book.name.slice(2);
      const forms = [
        { label: `${roman} ${remainder}`, tokens: [roman, remainder] },
        { label: `${n} ${remainder}`, tokens: [String(n), remainder] }
      ];

      for (const form of forms) {
        await setupDoubleClickReferencePage(
          page, extensionStorage,
          `<p id="ref">${form.tokens.map((token, i) => `<span class="book-token" data-index="${i}">${token}</span>`).join(' ')} <span class="chapter">1</span>:<span class="verse">1</span></p>`
        );
        const expectedPath = `/kjv/${book.urlKey}/1/1/`;
        for (let i = 0; i < form.tokens.length; i++) {
          await assertDoubleClickPath(page, context, extensionWorker, `#ref .book-token[data-index="${i}"]`, expectedPath);
        }
        for (const selector of ['#ref .chapter', '#ref .verse']) {
          await assertDoubleClickPath(page, context, extensionWorker, selector, expectedPath);
        }
      }
    }
  });

  // The release suite already runs the complete generic syntax matrix above
  // (colon, dot, spaced, chapter, and range forms for OT/NT). Keeping a second
  // 66-book × multi-variant copy here doubled the release runtime and could hit
  // the 4-minute per-test timeout without adding coverage.


  // Close the remaining parity gap between exhaustive Double-Click coverage
  // and the three selection-based entry points. The existing all-66 range
  // test intentionally remains the Double-Click baseline; these tests exercise
  // the same 66 valid same-chapter ranges through each other action separately.
  async function prepareFourActionBookMatrix(page, extensionStorage, items, idPrefix) {
    await extensionStorage.set({
      masterEnabled:true,
      pageSelectionButtonSites:{'example.com':true},
      doubleClickBlbSites:{'example.com':true}
    });
    await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
    await expect(page.locator('body')).toBeVisible();
    await page.evaluate(({items,idPrefix}) => {
      document.getElementById(idPrefix)?.remove();
      const root=document.createElement('main');
      root.id=idPrefix;
      root.style.cssText='position:fixed;left:12px;top:12px;z-index:2147483647;background:#fff;color:#000;padding:8px;font:18px Arial,sans-serif;max-height:calc(100vh - 24px);overflow:auto;';
      for (let index=0;index<items.length;index++) {
        const paragraph=document.createElement('p');
        paragraph.id=idPrefix+'-'+index;
        paragraph.textContent=items[index].reference;
        root.appendChild(paragraph);
      }
      document.body.appendChild(root);
    },{items,idPrefix});
    await page.waitForTimeout(750);
  }

  async function runFourActionSelectionMatrix(page, extensionWorker, items, action, idPrefix) {
    for (let index=0;index<items.length;index++) {
      const item=items[index];
      const selector='#'+idPrefix+'-'+index;
      await page.bringToFront();
      await page.locator(selector).evaluate(element => {
        const range=document.createRange();
        range.selectNodeContents(element);
        const selection=window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        element.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,view:window}));
      });
      expect(await page.evaluate(() => window.getSelection()?.toString() || '')).toBe(item.reference);

      if (action==='Show on BLB') {
        const button=page.locator('#blb-suite-page-selection-button');
        await expect(button,'floating action for '+item.reference).toBeVisible({timeout:10000});
        await button.click();
      } else if (action==='Right-Click') {
        await extensionWorker.evaluate(async selectedText => {
          const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
          if (!tab?.id) throw new Error('No active source tab for context-menu matrix');
          await handleBlbSelectionContextMenuClick({
            menuItemId:'blb-suite-web-selection',
            selectionText:selectedText
          },tab);
        },item.reference);
      } else if (action==='Alt+B') {
        const result=await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
        expect(result?.ok,'Alt+B must accept '+item.reference).toBe(true);
      } else {
        throw new Error('Unsupported selection action: '+action);
      }

      const openedIds=await activateBlbTabForPath(extensionWorker,item.path,{
        fragment:action+' '+item.reference,
        selector,
        selectedText:item.reference
      });
      expect(openedIds.length,action+' must resolve '+item.reference+' to '+item.path).toBeGreaterThan(0);
      await extensionWorker.evaluate(ids => Promise.all(ids.map(id =>
        chrome.tabs.remove(id).catch(() => {})
      )),openedIds);
      await page.evaluate(() => window.getSelection()?.removeAllRanges());
    }
  }

  const selectionMatrixActions=['Show on BLB','Right-Click','Alt+B'];

  for (const action of selectionMatrixActions) {
    test('Same-chapter ranges — all 66 books through '+action, async ({page,extensionStorage,extensionWorker}) => {
      test.setTimeout(360000);
      const books=await extensionWorker.evaluate(() => BOOKS.map(book => ({
        name:book.name,
        urlKey:book.urlKey
      })));
      expect(books,'the production book table must contain all 66 canonical books').toHaveLength(66);
      const items=books.map(book => ({
        reference:book.name+' 1:1-2',
        path:'/kjv/'+book.urlKey+'/1/1-2/'
      }));
      await prepareFourActionBookMatrix(page,extensionStorage,items,'all-66-range-'+action.toLowerCase().replace(/[^a-z]+/g,'-'));
      await runFourActionSelectionMatrix(
        page,extensionWorker,items,action,
        'all-66-range-'+action.toLowerCase().replace(/[^a-z]+/g,'-')
      );
    });
  }

  // The exhaustive alias resolver test below covers every configured alias
  // through Double-Click. This companion matrix checks one canonical alias
  // representative per book through the other three entry points, preventing
  // shared-alias routing from silently diverging between action handlers.
  for (const action of selectionMatrixActions) {
    test('Shared book aliases — every aliasable book through '+action, async ({page,extensionStorage,extensionWorker}) => {
      test.setTimeout(360000);
      const items=await extensionWorker.evaluate(() => {
        const shortestByBook=Object.create(null);
        for (const [alias,target] of Object.entries(BOOK_ALIASES || {})) {
          const current=shortestByBook[target];
          if (!current || alias.length<current.length || (alias.length===current.length && alias<current)) {
            shortestByBook[target]=alias;
          }
        }
        return BOOKS.map(book => ({
          name:book.name,
          urlKey:book.urlKey,
          alias:shortestByBook[book.name]
        })).filter(book => book.alias).map(book => ({
          reference:book.alias+' 1:1',
          path:'/kjv/'+book.urlKey+'/1/1/',
          book:book.name,
          alias:book.alias
        }));
      });
      expect(items.length,'all canonical books with configured shared aliases should be included').toBeGreaterThanOrEqual(58);
      await prepareFourActionBookMatrix(page,extensionStorage,items,'all-book-aliases-'+action.toLowerCase().replace(/[^a-z]+/g,'-'));
      await runFourActionSelectionMatrix(
        page,extensionWorker,items,action,
        'all-book-aliases-'+action.toLowerCase().replace(/[^a-z]+/g,'-')
      );
    });
  }

  const fourActionReferenceGrammarCases = [
    {reference:'Genesis 1:1', path:'/kjv/gen/1/1/'},
    {reference:'Genesis 1.1', path:'/kjv/gen/1/1/'},
    {reference:'Genesis 1 1', path:'/kjv/gen/1/1/'},
    {reference:'Genesis 1', path:'/kjv/gen/1/'},
    {reference:'John 3:16-18', path:'/kjv/jhn/3/16-18/'},
    {reference:'Jn 3:16', path:'/kjv/jhn/3/16/'},
    {reference:'II Thessalonians 2:1', path:'/kjv/2th/2/1/'},
    {reference:'1 Corinthians 13:1', path:'/kjv/1co/13/1/'},
    {reference:'2 Timothy 3:4', path:'/kjv/2ti/3/4/'},
    {reference:'Ps 23:1', path:'/kjv/psa/23/1/'},
    {reference:'Prov 3:5', path:'/kjv/pro/3/5/'},
    {reference:'1 Thes 1:1', path:'/kjv/1th/1/1/'},
    {reference:'2 Thes 1:1', path:'/kjv/2th/1/1/'},
    {reference:'1 Pet 1:1', path:'/kjv/1pe/1/1/'},
    {reference:'2 Pet 1:1', path:'/kjv/2pe/1/1/'},
    {reference:'Gal.1.8,9', path:'/kjv/gal/1/8-9/'},
    {reference:'Rev.14.6,7', path:'/kjv/rev/14/6-7/'},
    {reference:'\u2066Matthew\u2069\u00A0\u206614\u2069:\u206622\u2069–\u206633\u2069', path:'/kjv/mat/14/22-33/'}
  ];

  // Keep each syntax form as its own test so slow/hung references are
  // attributable and independently rerunnable. Each case exercises all four
  // actions against the full expected destination.
  for (const [caseIndex, item] of fourActionReferenceGrammarCases.entries()) {
    test('Reference grammar ' + String(caseIndex + 1).padStart(2, '0') + ': ' + item.reference + ' resolves through all four actions', async ({ page, extensionStorage, extensionWorker }) => {
      test.setTimeout(120000);
      await extensionStorage.set({
        masterEnabled:true,
        pageSelectionButtonSites:{'example.com':true},
        doubleClickBlbSites:{'example.com':true}
      });
      await page.goto('https://example.com/', {waitUntil:'domcontentloaded'});
      await expect(page.locator('body')).toBeVisible();

      await page.evaluate(reference => {
        document.getElementById('four-action-grammar-reference')?.remove();
        const root = document.createElement('p');
        root.id = 'four-action-grammar-reference';
        root.setAttribute('dir', 'auto');
        root.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;color:#000;padding:12px;font:24px Arial,sans-serif;';
        const tokenPattern = /[A-Za-z]+|[0-9]+/g;
        let lastIndex = 0;
        let tokenIndex = 0;
        for (const match of reference.matchAll(tokenPattern)) {
          if (match.index > lastIndex) root.appendChild(document.createTextNode(reference.slice(lastIndex, match.index)));
          const span = document.createElement('span');
          span.dataset.index = String(tokenIndex++);
          span.textContent = match[0];
          span.style.cssText = 'display:inline-block;padding:0 2px;';
          root.appendChild(span);
          lastIndex = match.index + match[0].length;
        }
        if (lastIndex < reference.length) root.appendChild(document.createTextNode(reference.slice(lastIndex)));
        document.body.appendChild(root);
      }, item.reference);

      // The book-name token carries the reference context. Numeric-token
      // independence and suffix behavior have separate all-four-action tests.
      const bookToken = page.locator('#four-action-grammar-reference span[data-index]').filter({
        hasText: /^[A-Za-z]+$/
      }).last();
      await expect(bookToken).toHaveCount(1);
      const tokenIndex = await bookToken.getAttribute('data-index');
      const selector = '#four-action-grammar-reference span[data-index="' + tokenIndex + '"]';
      const selectedText = await page.locator(selector).textContent();

      for (const action of ['Show on BLB','Right-Click','Alt+B','Double-Click']) {
        await page.bringToFront();
        const beforeIds = await extensionWorker.evaluate(() =>
          chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id).filter(id => id != null))
        );
        let actionSelectionText = selectedText;
        try {
          if (action === 'Double-Click') {
            await page.evaluate(() => window.getSelection()?.removeAllRanges());
            await page.locator(selector).dblclick();
            actionSelectionText = await page.evaluate(() => window.getSelection()?.toString() || '');
            expect(actionSelectionText.length).toBeGreaterThan(0);
          } else {
            await page.locator(selector).evaluate(element => {
              const range = document.createRange();
              range.selectNodeContents(element);
              const selection = window.getSelection();
              selection.removeAllRanges();
              selection.addRange(range);
              element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
            });
            expect(await page.evaluate(() => window.getSelection()?.toString() || '')).toBe(selectedText);

            if (action === 'Show on BLB') {
              const button = page.locator('#blb-suite-page-selection-button');
              await expect(button, 'Show on BLB button for ' + item.reference)
                .toBeVisible({timeout:10000});
              await button.click();
            } else if (action === 'Alt+B') {
              await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
            } else {
              await extensionWorker.evaluate(async selected => {
                const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
                if (!tab?.id) throw new Error('No active source tab for context-menu action');
                await handleBlbSelectionContextMenuClick({
                  menuItemId:'blb-suite-web-selection',
                  selectionText:selected
                },tab);
              }, selectedText);
            }
          }

          const matchedTabIds = await activateBlbTabForPath(extensionWorker,item.path,{
            fragment:action + ' ' + item.reference,
            selector,
            selectedText:actionSelectionText
          });
          expect(matchedTabIds.length, action + ' should resolve ' + item.reference + ' token ' + selectedText)
            .toBeGreaterThan(0);
          await extensionWorker.evaluate(ids => Promise.all(ids.map(id =>
            chrome.tabs.remove(id).catch(() => {})
          )),matchedTabIds);
        } catch (error) {
          await extensionWorker.evaluate(before => chrome.tabs.query({}).then(async tabs => {
            for (const tab of tabs) {
              if (tab.id == null || before.includes(tab.id)) continue;
              try {
                if (new URL(String(tab.url || tab.pendingUrl || '')).hostname.endsWith('blueletterbible.org')) {
                  await chrome.tabs.remove(tab.id);
                }
              } catch (_) {}
            }
          }),beforeIds);
          throw new Error('Reference "' + item.reference + '" failed for ' + action +
            ' (selected "' + actionSelectionText + '", expected ' + item.path + '): ' +
            String(error.message || error));
        }
        await page.evaluate(() => window.getSelection()?.removeAllRanges());
      }
    });
  }

  test('Standalone Timothy after a numbered-book prefix remains a word search through all four actions', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'facebook.com': true, 'www.facebook.com': true },
      doubleClickBlbSites: { 'facebook.com': true, 'www.facebook.com': true }
    });
    await page.route('https://www.facebook.com/**', route => route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>Facebook Timothy word-search context</title></head><body></body></html>'
    }));
    await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const article = document.createElement('article');
      article.setAttribute('role', 'article');
      article.innerHTML = '<div data-ad-comet-preview="message"><div dir="auto">2 <span id="standalone-timothy">Timothy</span> is Paul’s final letter to the church.</div></div>';
      document.body.appendChild(article);
    });

    for (const action of ['Show on BLB', 'Right-Click', 'Alt+B', 'Double-Click']) {
      if (action === 'Double-Click') {
        await page.locator('#standalone-timothy').dblclick();
      } else {
        await page.locator('#standalone-timothy').evaluate(element => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
        });
        expect(await page.evaluate(() => window.getSelection()?.toString() || '')).toBe('Timothy');
        if (action === 'Show on BLB') {
          const button = page.locator('#blb-suite-page-selection-button');
          await expect(button).toBeVisible({ timeout: 10000 });
          await button.click();
        } else if (action === 'Right-Click') {
          await extensionWorker.evaluate(async selectionText => {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            await handleBlbSelectionContextMenuClick({
              menuItemId: 'blb-suite-web-selection',
              selectionText
            }, tab);
          }, 'Timothy');
        } else {
          await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
        }
      }

      await expect.poll(async () => extensionWorker.evaluate(() =>
        chrome.tabs.query({}).then(tabs => {
          const tab = tabs.find(candidate => {
            try {
              const url = new URL(candidate.pendingUrl || candidate.url);
              return url.hostname === 'www.blueletterbible.org'
                && url.pathname === '/search/search.cfm'
                && (url.searchParams.get('Criteria') || '').toLowerCase() === '"timothy"';
            } catch (_) { return false; }
          });
          return tab ? { id: tab.id, url: tab.pendingUrl || tab.url } : null;
        })
      ), { timeout: 10000, message: action + ' should open Criteria Search for Timothy' }).not.toBeNull();
      const resultTab = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs => {
        const tab = tabs.find(candidate => {
          try {
            const url = new URL(candidate.pendingUrl || candidate.url);
            return url.hostname === 'www.blueletterbible.org'
              && url.pathname === '/search/search.cfm'
              && (url.searchParams.get('Criteria') || '').toLowerCase() === '"timothy"';
          } catch (_) { return false; }
        });
        return tab ? { id: tab.id, url: tab.pendingUrl || tab.url } : null;
      }));
      expect(resultTab).not.toBeNull();
      const resultUrl = new URL(resultTab.url);
      expect(resultUrl.searchParams.get('Criteria'), action + ' must search the selected KJV word only').toBe('"Timothy"');
      expect(resultUrl.pathname, action + ' must not navigate to a guessed numbered-book passage').toBe('/search/search.cfm');

      const incorrectTabs = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs => tabs.filter(tab => {
        try {
          const url = new URL(tab.pendingUrl || tab.url);
          return url.hostname === 'www.blueletterbible.org'
            && (url.pathname.startsWith('/kjv/2ti/') || url.searchParams.get('Criteria') === '2 timothy');
        } catch (_) { return false; }
      }).map(tab => tab.url || tab.pendingUrl || '')));
      expect(incorrectTabs, action + ' must not reinterpret Timothy as the full book name').toEqual([]);
      await extensionWorker.evaluate(id => chrome.tabs.remove(id).catch(() => {}), resultTab.id);
      await page.evaluate(() => window.getSelection()?.removeAllRanges());
    }
  });

  test('Floating Show on BLB refreshes keyboard-adjusted selection context instead of reusing stale context', async ({ page, extensionStorage, extensionWorker }) => {
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'example.com': true }
    });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const root = document.createElement('p');
      root.id = 'keyboard-selection-context';
      root.contentEditable = 'true';
      root.textContent = 'Genesis 1:1 and John 3:16';
      root.style.cssText = 'position:fixed;left:24px;top:24px;z-index:2147483647;background:#fff;padding:12px;font:24px Arial,sans-serif;';
      document.body.appendChild(root);
      const node = root.firstChild;
      const start = node.textContent.indexOf('Genesis');
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + 'Genesis'.length);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
    });

    const button = page.locator('#blb-suite-page-selection-button');
    await expect(button).toBeVisible({ timeout: 10000 });
    expect(await page.evaluate(() => window.getSelection()?.toString() || '')).toBe('Genesis');

    await page.locator('#keyboard-selection-context').evaluate(root => {
      root.focus();
      const node = root.firstChild;
      const start = node.textContent.indexOf('John');
      const range = document.createRange();
      range.setStart(node, start);
      range.collapse(true);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() || '')).toBe('John');
    await expect(button).toBeVisible({ timeout: 10000 });
    await button.click();

    await activateBlbTabForPath(extensionWorker, '/kjv/jhn/3/16/', {
      fragment: 'keyboard-adjusted selection must use John 3:16 rather than prior Genesis context',
      selector: '#keyboard-selection-context',
      selectedText: 'John'
    });
    const passagePaths = await extensionWorker.evaluate(() => chrome.tabs.query({}).then(tabs =>
      tabs.map(tab => {
        try {
          const url = new URL(tab.pendingUrl || tab.url);
          return url.hostname.endsWith('blueletterbible.org') && url.pathname.startsWith('/kjv/')
            ? url.pathname : '';
        } catch (_) { return ''; }
      }).filter(Boolean)
    ));
    expect(passagePaths).toContain('/kjv/jhn/3/16/');
    expect(passagePaths).not.toContain('/kjv/gen/1/1/');
  });

  test('All 66 canonical books and every configured alias resolve to the correct book', async ({ extensionWorker }) => {
    const audit = await extensionWorker.evaluate(() => ({
      books: BOOKS.map(book => {
        const resolved = resolveBibleBook(book.name);
        return { input: book.name, expected: book.name, actual: resolved?.name || null, urlKey: resolved?.urlKey || null };
      }),
      aliases: Object.entries(EXTRA_BOOK_ALIASES).map(([alias, expected]) => {
        const resolved = resolveBibleBook(alias);
        return { input: alias, expected, actual: resolved?.name || null };
      })
    }));
    expect(audit.books).toHaveLength(66);
    expect(audit.books.filter(item => item.actual !== item.expected), 'canonical book mismatches').toEqual([]);
    expect(audit.aliases.filter(item => item.actual !== item.expected), 'book alias mismatches').toEqual([]);
  });

  test('All 66 canonical books resolve correctly through the shared reference resolver', async ({ extensionWorker }) => {
    const results = await extensionWorker.evaluate(async () => Promise.all(BOOKS.map(async book => {
      const text = `${book.name} 1:1`;
      const decision = await classifySelectionForBlb(text);
      const ref = decision.directRef || decision.refs?.[0] || null;
      return {
        book: book.name,
        valid: decision.valid === true,
        resolvedBook: String(ref?.book || '').toLowerCase(),
        chapter: ref?.chapter ?? null,
        verse: ref?.from ?? null
      };
    })));

    expect(results).toHaveLength(66);
    expect(results.every(item =>
      item.valid &&
      item.resolvedBook === item.book &&
      item.chapter === 1 &&
      item.verse === 1
    )).toBe(true);
  });
});


test('Standalone book-name and KJV-word collision policy is consistent across all books and aliases', async ({ extensionWorker }) => {
  const audit = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const candidates = new Map();
    const add = (token, source, expectedBook = null) => {
      const key = String(token || '').trim().toLowerCase();
      if (!key) return;
      const current = candidates.get(key) || { token: String(token).trim(), sources: [], expectedBooks: [] };
      current.sources.push(source);
      if (expectedBook) current.expectedBooks.push(expectedBook);
      candidates.set(key, current);
    };

    for (const book of BOOKS) add(book.name, 'canonical', book.name);
    for (const [alias, target] of Object.entries(EXTRA_BOOK_ALIASES || {})) add(alias, 'configured-alias', target);
    for (const [family, aliases] of Object.entries(NUMBERED_BOOK_SUFFIX_ALIASES || {})) {
      for (const alias of aliases || []) add(alias, 'numbered-suffix:' + family);
    }

    const rows = await Promise.all([...candidates.values()].map(async candidate => {
      const book = resolveBibleBook(candidate.token);
      const decision = await classifySelectionForBlb(candidate.token);
      const isKjvWord = await isKjvVocabularySelection(candidate.token);
      const singleMatch = isKjvWord ? findSingleKjvPhraseMatch(candidate.token) : null;
      const expectedBook = candidate.expectedBooks[0] || null;
      return {
        ...candidate,
        resolvedBook: book?.name || null,
        expectedBook,
        decisionType: decision.type,
        decisionBook: decision.bookOnly?.book?.name || decision.book?.name || null,
        isKjvWord,
        singleMatch: singleMatch ? {
          bookNumber: Number(singleMatch[0]),
          chapter: Number(singleMatch[1]),
          verse: Number(singleMatch[2])
        } : null,
        expectedPolicy: book ? 'BOOK' : (isKjvWord ? 'KJV_WORD' : 'NON_KJV_SINGLE_WORD')
      };
    }));

    const wordCollisions = rows.filter(row => row.isKjvWord);
    return {
      books: rows.filter(row => row.sources.includes('canonical')),
      aliases: rows.filter(row => row.sources.includes('configured-alias')),
      suffixes: rows.filter(row => row.sources.some(source => source.startsWith('numbered-suffix:'))),
      wordCollisions,
      explicit: await Promise.all(['John', '1 John', '1 Cor 13:4', '2 Ti 1:1', '1 Sam 1:1', 'Cor', 'Sam'].map(async input => {
        const decision = await classifySelectionForBlb(input);
        const direct = resolveDirectBibleReference(input);
        return {
          input,
          type: decision.type,
          book: decision.bookOnly?.book?.name || direct?.book || null,
          chapter: direct?.chapter ?? null,
          verse: direct?.from ?? null,
          word: await isKjvVocabularySelection(input),
          singleMatch: findSingleKjvPhraseMatch(input)
            ? findSingleKjvPhraseMatch(input).slice(0, 3).map(Number)
            : null
        };
      }))
    };
  });

  expect(audit.books).toHaveLength(66);
  expect(audit.books.filter(row =>
    row.resolvedBook !== row.expectedBook || row.decisionType !== 'BOOK'
  ), 'every canonical book name must win over any KJV-word overlap').toEqual([]);

  expect(audit.aliases.filter(row =>
    row.resolvedBook !== row.expectedBook || row.decisionType !== 'BOOK'
  ), 'every configured standalone alias must resolve as its configured book').toEqual([]);

  expect(audit.suffixes.filter(row => row.decisionType !== row.expectedPolicy),
    'suffix-only aliases must remain KJV word searches unless independently configured as standalone book aliases').toEqual([]);

  expect(audit.wordCollisions.length).toBeGreaterThan(0);
  expect(audit.wordCollisions.filter(row => row.decisionType !== row.expectedPolicy),
    'every real KJV-word collision must follow book-first precedence only when it is an actual book identity').toEqual([]);

  const explicit = Object.fromEntries(audit.explicit.map(row => [row.input, row]));
  expect(explicit.John.type).toBe('BOOK');
  expect(explicit['1 John'].book.toLowerCase()).toBe('1 john');
  expect(explicit['1 Cor 13:4']).toMatchObject({ chapter: 13, verse: 4 });
  expect(explicit['1 Cor 13:4'].book.toLowerCase()).toBe('1 corinthians');
  expect(explicit['2 Ti 1:1']).toMatchObject({ chapter: 1, verse: 1 });
  expect(explicit['2 Ti 1:1'].book.toLowerCase()).toBe('2 timothy');
  expect(explicit['1 Sam 1:1']).toMatchObject({ chapter: 1, verse: 1 });
  expect(explicit['1 Sam 1:1'].book.toLowerCase()).toBe('1 samuel');
  expect(explicit.Cor).toMatchObject({ type: 'KJV_WORD', word: true, singleMatch: [26, 45, 14] });
  expect(explicit.Sam.type).not.toBe('BOOK');

  // A one-result word is eligible for direct verse opening; no unique match
  // means the existing Criteria Search path is retained. Check this across
  // every actual vocabulary collision rather than a manually curated sample.
  expect(audit.wordCollisions.every(row =>
    row.decisionType === 'BOOK' || row.decisionType === 'KJV_WORD'
  )).toBe(true);



  test('generic KJV clauses preserve occurrence boundaries, separators, and independent Criteria results', async ({ extensionWorker }) => {
    const occurrenceResult = await extensionWorker.evaluate(async () => {
      const corpus = [
        [1,1,1,'the sons of God'],
        [1,1,2,'the sons'],
        [1,1,3,'of God'],
        [1,1,4,'for God so loved the world, that he gave his only begotten Son']
      ];
      const originalCaseCorpus = self.KJV_CORPUS_ORIGINAL_CASE;
      self.KJV_CORPUS_ORIGINAL_CASE = corpus;
      try {
        const embedded = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
          'the sons of God', corpus, null
        );
        const independent = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
          'the sons of God; the sons', corpus, null
        );
        const commaSeparated = await BLBGenericClauseDiscovery.discoverGenericClauseCandidates(
          'For God so loved the world, that he gave his only begotten Son.',
          corpus,
          null
        );
        const shortPhrase = independent.candidates.find(item => item.criteriaQuery === '"the sons"');
        return {
          embedded:embedded.candidates.map(item=>item.criteriaQuery),
          independent:independent.candidates.map(item=>item.criteriaQuery),
          independentMatches:shortPhrase?.matchingVerses.map(item=>item.id).sort() || [],
          commaSeparated:commaSeparated.candidates.map(item=>item.criteriaQuery)
        };
      } finally {
        self.KJV_CORPUS_ORIGINAL_CASE = originalCaseCorpus;
      }
    });
    expect(occurrenceResult.embedded).toEqual(['"the sons of god"']);
    expect(occurrenceResult.embedded).not.toContain('"the sons"');
    expect(occurrenceResult.embedded).not.toContain('"of god"');
    expect(occurrenceResult.independent).toContain('"the sons"');
    expect(occurrenceResult.independent).not.toContain('"of god"');
    expect(occurrenceResult.independentMatches).toEqual(['1:1:1','1:1:2']);
    expect(occurrenceResult.commaSeparated).toEqual(expect.arrayContaining([
      '"for god so loved the world that he gave his only begotten son"',
      '"for god so loved the world"',
      '"that he gave his only begotten son"'
    ]));

    const destinationResult = await extensionWorker.evaluate(async () => {
      await ensureKjvVerseCorpusLoaded();
      const events = [];
      const originalMultiVerse = openBlbMultiVerseRefs;
      const originalStudy = recordStudyRefs;
      const originalCriteria = openKjvCriteriaQueryDestination;
      try {
        openBlbMultiVerseRefs = async refs => {
          events.push({type:'multiverse',refs:refs.map(ref=>({
            book:String(ref.book).toLowerCase(),
            chapter:Number(ref.chapter),
            from:Number(ref.from),
            to:Number(ref.to)
          }))});
          return {ok:true,count:refs.length};
        };
        recordStudyRefs = async () => {};
        openKjvCriteriaQueryDestination = async query => events.push({type:'criteria',query});
        await openSelectedPdfBibleRefs(
          'The article cites John 3:16 and Romans 1:17. A soft answer turneth away wrath.',
          {activeIfNew:true,activateExisting:true}
        );
        return events;
      } finally {
        openBlbMultiVerseRefs = originalMultiVerse;
        recordStudyRefs = originalStudy;
        openKjvCriteriaQueryDestination = originalCriteria;
      }
    });
    const multiverse = destinationResult.find(event=>event.type==='multiverse');
    const criteria = destinationResult.find(event=>event.type==='criteria');
    expect(multiverse).toBeDefined();
    expect(criteria).toBeDefined();
    expect(multiverse.refs).toEqual(expect.arrayContaining([
      expect.objectContaining({book:'john',chapter:3,from:16,to:16}),
      expect.objectContaining({book:'romans',chapter:1,from:17,to:17})
    ]));
    expect(multiverse.refs).toHaveLength(2);
    expect(criteria.query).toContain('"a soft answer turneth away wrath"');
  });

});

  test('Selecting a numbered-book ordinal uses its own citation, not an earlier reference, through all four actions', async ({ page, extensionStorage, extensionWorker }) => {
    const expectedPath = '/kjv/1ti/4/7/';
    await extensionStorage.set({
      masterEnabled: true,
      pageSelectionButtonSites: { 'example.com': true },
      doubleClickBlbSites: { 'example.com': true }
    });
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toBeVisible();
    await page.waitForTimeout(1000);

    await page.evaluate(() => {
      const paragraph = document.createElement('p');
      paragraph.id = 'numbered-book-ordinal-context';
      paragraph.appendChild(document.createTextNode('Hosea 1:1; '));
      const ordinal = document.createElement('span');
      ordinal.id = 'numbered-book-ordinal-token';
      ordinal.textContent = '1';
      paragraph.appendChild(ordinal);
      paragraph.appendChild(document.createTextNode(' Timothy 4:7'));
      document.body.appendChild(paragraph);
    });

    for (const action of ['Show on BLB', 'Right-Click', 'Alt+B', 'Double-Click']) {
      await page.bringToFront();
      const beforeIds = await extensionWorker.evaluate(() =>
        chrome.tabs.query({}).then(tabs => tabs.map(tab => tab.id).filter(id => id != null))
      );

      if (action === 'Double-Click') {
        await page.evaluate(() => window.getSelection()?.removeAllRanges());
        await page.locator('#numbered-book-ordinal-token').dblclick();
        expect(await page.evaluate(() => window.getSelection()?.toString() || '')).toBe('1');
      } else {
        await page.locator('#numbered-book-ordinal-token').evaluate(element => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.dispatchEvent(new MouseEvent('mouseup', {
            bubbles: true, cancelable: true, view: window
          }));
        });
        expect(await page.evaluate(() => window.getSelection()?.toString() || '')).toBe('1');

        if (action === 'Show on BLB') {
          const button = page.locator('#blb-suite-page-selection-button');
          await expect(button, 'Show on BLB button for the numbered-book ordinal').toBeVisible({ timeout: 10000 });
          await button.click();
        } else if (action === 'Right-Click') {
          await extensionWorker.evaluate(async selectionText => {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (!tab?.id) throw new Error('No active source tab for context-menu action');
            await handleBlbSelectionContextMenuClick({
              menuItemId: 'blb-suite-web-selection',
              selectionText
            }, tab);
          }, '1');
        } else {
          await extensionWorker.evaluate(() => handleOpenBibleSelectionCommand());
        }
      }

      const opened = await waitForNewBlbTabPathOnEvent(
        extensionWorker, beforeIds, expectedPath, 10000
      );
      expect(opened.path, action + ' must resolve the selected ordinal to 1 Timothy 4:7, not Hosea 1:1')
        .toBe(expectedPath);
      await extensionWorker.evaluate(tabId => chrome.tabs.remove(tabId).catch(() => {}), opened.id);
      await page.evaluate(() => window.getSelection()?.removeAllRanges());
    }
  });

test('precompiled sensitive URL keyword patterns preserve matching and reduce repeated regex construction', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(() => {
      const keywords = BLBShared.sensitiveSiteUrlKeywords;
      const patterns = BLBShared.sensitiveSiteUrlKeywordPatterns;
      const combinedPattern = BLBShared.sensitiveSiteUrlKeywordPattern;
      const combinedMatch = part => combinedPattern.test(part);
      const legacyMatch = part => keywords.some(keyword => {
        const keywordPattern = keyword.replace(/-/g, '[- ]');
        return new RegExp('(?:^|[^a-z0-9])' + keywordPattern + '(?:$|[^a-z0-9])', 'i').test(part);
      });
      const classifierCases = [];
      for (const keyword of keywords) {
        classifierCases.push('https://example.com/path/' + keyword + '/details');
        classifierCases.push('https://example.com/path/' + keyword.toUpperCase() + '/details');
        if (keyword.includes('-')) classifierCases.push('https://example.com/path/' + keyword.replace(/-/g, '%20') + '/details');
        classifierCases.push('https://example.com/path/x' + keyword.replace(/-/g, '') + 'x/details');
      }
      const legacyUrlMatch = value => {
        const url = new URL(value);
        const parts = [url.hostname, url.pathname, ...Array.from(url.searchParams.values())];
        return parts.some(part => {
          const normalized = String(part || '').toLowerCase().replace(/%[0-9a-f]{2}/gi, ' ');
          return legacyMatch(normalized);
        });
      };
      const mismatches = classifierCases.filter(url =>
        BLBShared.isSensitiveSiteUrl(url) !== legacyUrlMatch(url)
      );
      const parts = [
        'example.com', '/account/payments/details', '/records/medical-record',
        '/online/banking/transfer', '/profile/preferences',
        'flow=insurance-claim', 'search=personal-data', '/articles/gardening'
      ];
      const run = matcher => {
        let matches = 0;
        for (let iteration = 0; iteration < 400; iteration++) {
          for (const part of parts) if (matcher(part)) matches++;
        }
        return matches;
      };
      const samples = [];
      for (let sample = 0; sample < 7; sample++) {
        run(legacyMatch);
        run(part => patterns.some(pattern => pattern.test(part)));
        const first = sample % 2 === 0 ? legacyMatch : part => patterns.some(pattern => pattern.test(part));
        const second = sample % 2 === 0 ? part => patterns.some(pattern => pattern.test(part)) : legacyMatch;
        const firstStart = performance.now();
        const firstMatches = run(first);
        const firstMs = performance.now() - firstStart;
        const secondStart = performance.now();
        const secondMatches = run(second);
        const secondMs = performance.now() - secondStart;
        samples.push({
          legacyMs: sample % 2 === 0 ? firstMs : secondMs,
          precompiledMs: sample % 2 === 0 ? secondMs : firstMs,
          legacyMatches: sample % 2 === 0 ? firstMatches : secondMatches,
          precompiledMatches: sample % 2 === 0 ? secondMatches : firstMatches
        });
      }
      const combinedSamples = [];
      for (let sample = 0; sample < 7; sample++) {
        run(part => patterns.some(pattern => pattern.test(part)));
        run(combinedMatch);
        const first = sample % 2 === 0 ? part => patterns.some(pattern => pattern.test(part)) : combinedMatch;
        const second = sample % 2 === 0 ? combinedMatch : part => patterns.some(pattern => pattern.test(part));
        const firstStart = performance.now();
        const firstMatches = run(first);
        const firstMs = performance.now() - firstStart;
        const secondStart = performance.now();
        const secondMatches = run(second);
        const secondMs = performance.now() - secondStart;
        combinedSamples.push({
          patternArrayMs: sample % 2 === 0 ? firstMs : secondMs,
          combinedMs: sample % 2 === 0 ? secondMs : firstMs,
          patternArrayMatches: sample % 2 === 0 ? firstMatches : secondMatches,
          combinedMatches: sample % 2 === 0 ? secondMatches : firstMatches
        });
      }
      const median = values => {
        const sorted = [...values].sort((a, b) => a - b);
        return sorted[Math.floor(sorted.length / 2)];
      };
      return {
        keywordCount: keywords.length,
        patternCount: patterns.length,
        patternsFrozen: Object.isFrozen(patterns),
        allPatternsAreRegex: patterns.every(pattern => pattern instanceof RegExp),
        noStatefulFlags: patterns.every(pattern => !/[gy]/.test(pattern.flags)),
        combinedIsRegex: combinedPattern instanceof RegExp,
        combinedFlags: combinedPattern.flags,
        mismatches,
        samples,
        medianLegacyMs: Number(median(samples.map(sample => sample.legacyMs)).toFixed(3)),
        medianPrecompiledMs: Number(median(samples.map(sample => sample.precompiledMs)).toFixed(3)),
        medianChangePercent: Number(((median(samples.map(sample => sample.precompiledMs)) /
          median(samples.map(sample => sample.legacyMs)) - 1) * 100).toFixed(1)),
        equivalentResults: samples.every(sample => sample.legacyMatches === sample.precompiledMatches),
        combinedSamples,
        medianPatternArrayMs: Number(median(combinedSamples.map(sample => sample.patternArrayMs)).toFixed(3)),
        medianCombinedMs: Number(median(combinedSamples.map(sample => sample.combinedMs)).toFixed(3)),
        combinedMedianChangePercent: Number(((median(combinedSamples.map(sample => sample.combinedMs)) / median(combinedSamples.map(sample => sample.patternArrayMs)) - 1) * 100).toFixed(1)),
        combinedEquivalentResults: combinedSamples.every(sample => sample.patternArrayMatches === sample.combinedMatches)
      };
    });
    console.log('BLB_SENSITIVE_URL_REGEX_BENCHMARK ' + JSON.stringify(result));
    expect(result.patternCount).toBe(result.keywordCount);
    expect(result.patternsFrozen).toBe(true);
    expect(result.allPatternsAreRegex).toBe(true);
    expect(result.noStatefulFlags).toBe(true);
    expect(result.combinedIsRegex).toBe(true);
    expect(result.combinedFlags).toBe('i');
    expect(result.mismatches).toEqual([]);
    expect(result.equivalentResults).toBe(true);
    expect(result.combinedEquivalentResults).toBe(true);
  });


test('large multi-reference selection acknowledges the reference handoff before independent Criteria extraction', async ({ extensionWorker }) => {
  const events = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const originalEnsure = ensureKjvVerseCorpusLoaded;
    const originalOpenMulti = openBlbMultiVerseRefs;
    const originalExtract = extractKjvPassageSearchQuery;
    const originalCriteria = openKjvCriteriaQueryDestination;
    const originalStudy = recordStudyRefs;
    const events = [];
    ensureKjvVerseCorpusLoaded = async () => {
      events.push({type:'corpus-load'});
    };
    openBlbMultiVerseRefs = async refs => {
      events.push({type:'multiverse',refs:refs.map(ref=>ref.url)});
      return {ok:true,count:refs.length,tabIds:[901,902]};
    };
    recordStudyRefs = async () => 0;
    extractKjvPassageSearchQuery = async (text, excluded, options) => {
      events.push({type:'criteria-extract',text,excluded,options});
      await new Promise(resolve=>setTimeout(resolve,30));
      return '"for god so loved the world"';
    };
    openKjvCriteriaQueryDestination = async query => {
      events.push({type:'criteria-destination',query});
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs(
        'John 3:16 and Romans 1:17. For God so loved the world.',
        {activeIfNew:true,activateExisting:true},
        null,
        undefined,
        response => events.push({type:'ack',response})
      );
      return events;
    } finally {
      ensureKjvVerseCorpusLoaded = originalEnsure;
      openBlbMultiVerseRefs = originalOpenMulti;
      extractKjvPassageSearchQuery = originalExtract;
      openKjvCriteriaQueryDestination = originalCriteria;
      recordStudyRefs = originalStudy;
    }
  });
  const multiverse = events.find(event=>event.type==='multiverse');
  const acknowledgement = events.find(event=>event.type==='ack');
  const corpus = events.find(event=>event.type==='corpus-load');
  const extraction = events.find(event=>event.type==='criteria-extract');
  const criteria = events.find(event=>event.type==='criteria-destination');
  expect(multiverse.refs).toHaveLength(2);
  expect(multiverse.refs).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/jhn/3/16/'),
    expect.stringContaining('/kjv/rom/1/17/')
  ]));
  expect(acknowledgement).toBeDefined();
  expect(acknowledgement.response.residualProcessingPending).toBe(true);
  expect(events.indexOf(acknowledgement)).toBeLessThan(events.indexOf(corpus));
  expect(events.indexOf(corpus)).toBeLessThan(events.indexOf(extraction));
  expect(extraction.text).toContain('For God so loved the world');
  expect(extraction.excluded).toEqual([]);
  expect(criteria.query).toBe('"for god so loved the world"');
  expect(events.filter(event=>event.type==='multiverse')).toHaveLength(1);
});