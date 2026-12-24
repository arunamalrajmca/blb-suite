const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

const headedX11 = process.env.BLB_HEADFUL_EXTENSION_TESTS === '1';

test('native Chromium PDF viewer selection invokes the real extension context-menu item under X11', async ({
  page, context, extensionWorker
}) => {
  test.skip(!headedX11, 'requires the dedicated headed Chromium/X11 workflow');
  test.setTimeout(90000);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-x11-pdf-menu-'));
  let server;
  let pdfPage;
  let cdp;
  let failureStage = 'initial setup';

  try {
    // Generate a genuine one-page PDF with selectable text. The browser's own
    // PDF renderer, rather than an HTML imitation or synthetic tab object,
    // will display the document used by this test.
    await page.goto('data:text/html;charset=utf-8,' + encodeURIComponent(`
      <!doctype html><html><head><style>
      @page { size: 8.5in 11in; margin: 0; }
      html, body { width: 8.5in; height: 11in; margin: 0; padding: 0; }
      p { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
          margin: 0; white-space: nowrap; font: 24pt Arial; }
      </style></head><body><p>John 3:16</p></body></html>
    `));
    cdp = await context.newCDPSession(page);
    const printed = await cdp.send('Page.printToPDF', {
      printBackground: true,
      preferCSSPageSize: true,
      paperWidth: 8.5,
      paperHeight: 11,
      marginTop: 0.5,
      marginBottom: 0.5,
      marginLeft: 0.5,
      marginRight: 0.5
    });
    const pdfBytes = Buffer.from(printed.data, 'base64');
    expect(pdfBytes.subarray(0, 5).toString()).toBe('%PDF-');
    const pdfPath = path.join(tempRoot, 'native-selection.pdf');
    fs.writeFileSync(pdfPath, pdfBytes);

    server = http.createServer((request, response) => {
      response.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="native-selection.pdf"',
        'Content-Length': pdfBytes.length,
        'Cache-Control': 'no-store'
      });
      response.end(pdfBytes);
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });

    await extensionWorker.evaluate(async () => {
      await chrome.storage.local.set({
        masterEnabled: true,
        redirectEnabled: false,
        pageSelectionButtonSites: { '__blb_pdf_viewer__': true },
        doubleClickBlbSites: {}
      });
    });

    pdfPage = await context.newPage();
    await pdfPage.goto(`http://127.0.0.1:${server.address().port}/native-selection.pdf`, {
      waitUntil: 'load'
    });
    // Playwright's context.newPage() does not guarantee that Chromium reports
    // the created tab as active in lastFocusedWindow. Bring the PDF page forward,
    // then locate its exact browser tab by URL instead of assuming tabs[0] is it.
    await pdfPage.bringToFront();
    // Chromium may expose a hosted PDF through its internal PDF-viewer
    // extension URL, with the original .pdf URL nested in the viewer query.
    // Use the same production classifier as the context-menu eligibility path
    // instead of requiring the browser tab URL itself to end in .pdf.
    // Poll for the actual browser tab snapshot, not only a boolean. Playwright
    // reports the final snapshot in assertion failures, making Chromium's URL,
    // title, and production classifier result visible even when test stdout is
    // suppressed by the CI runner.
    failureStage = 'waiting for Chromium to expose the native PDF tab';
    await expect.poll(() => extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({})).map(candidate => ({
        id:candidate.id,
        url:candidate.url || candidate.pendingUrl || '',
        title:candidate.title || '',
        active:!!candidate.active,
        pdfViewer:isPdfViewerTab(candidate),
        settingKey:pageSelectionSettingKeyFromTab(candidate)
      }))
    ), {timeout:20000}).toEqual(expect.arrayContaining([
      expect.objectContaining({pdfViewer:true})
    ]));
    failureStage = 'reading and activating the native PDF tab';
    const nativePdfTab = await extensionWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({});
      return tabs.find(tab => isPdfViewerTab(tab)) || null;
    });
    expect(nativePdfTab?.id).toBeTruthy();
    await extensionWorker.evaluate(async tabId => {
      await chrome.tabs.update(tabId, {active:true});
    }, nativePdfTab.id);
    const pdfReadiness = await extensionWorker.evaluate(async tabId => {
      const tab = await chrome.tabs.get(tabId);
      const settings = await chrome.storage.local.get(['masterEnabled','pageSelectionButtonSites']);
      return {
        url:tab?.url || '',
        title:tab?.title || '',
        active:!!tab?.active,
        pdfViewer:isPdfViewerTab(tab),
        masterEnabled:settings.masterEnabled,
        pdfSettingEnabled:settings.pageSelectionButtonSites?.['__blb_pdf_viewer__'] === true,
        menuEligible:await shouldShowSelectionContextMenu(tab, '')
      };
    }, nativePdfTab.id);
    console.log('Native PDF browser tab readiness: ' + JSON.stringify({
      id:nativePdfTab.id,...pdfReadiness
    }));
    expect(pdfReadiness).toMatchObject({
      active:true, pdfViewer:true,
      masterEnabled:true, pdfSettingEnabled:true, menuEligible:true
    });
    expect(pdfReadiness.pdfViewer).toBe(true);

    failureStage = 'selecting PDF text with native X11 pointer input';
    // Focus the rendered PDF text and select it with a real native pointer
    // drag. Ctrl+A is unreliable in Chromium's PDF viewer on headless X11:
    // it can focus the viewer without selecting its text, leaving only the
    // ordinary page context menu available to the extension.
    await pdfPage.bringToFront();
    await pdfPage.waitForTimeout(1200);
    const focusedWindow = execFileSync('xdotool', ['getwindowfocus'], {encoding:'utf8'}).trim();
    expect(Number.isInteger(Number(focusedWindow))).toBe(true);
    console.log('Focused native Chromium X11 window: ' + focusedWindow);

    // Read the real window geometry so all pointer input uses screen
    // coordinates rather than synthetic window-relative X events.
    const geometry = execFileSync('xdotool', ['getwindowgeometry','--shell',focusedWindow], {encoding:'utf8'});
    const windowSize = Object.fromEntries(geometry.split(/\r?\n/)
      .map(line => line.match(/^(X|Y|WIDTH|HEIGHT)=(\d+)$/))
      .filter(Boolean).map(([,key,value]) => [key, Number(value)]));
    expect(windowSize.WIDTH).toBeGreaterThan(0);
    expect(windowSize.HEIGHT).toBeGreaterThan(0);

    // Derive the native pointer target from the actual Playwright viewport
    // and X11 window geometry. Fixed offsets are unreliable: Chromium may
    // start with the PDF thumbnail sidebar open or closed, and the browser
    // chrome height varies between CI images.
    const viewport = pdfPage.viewportSize();
    expect(viewport?.width).toBeGreaterThan(0);
    expect(viewport?.height).toBeGreaterThan(0);
    const viewportOffsetX = Math.round((windowSize.WIDTH - viewport.width) / 2);
    const viewportOffsetY = windowSize.HEIGHT - viewport.height;
    // The native PDF viewer's content area is not the full browser viewport:
    // the toolbar occupies its top edge and the default thumbnail pane shifts
    // the rendered page right. The captured X11 failure screenshot places the
    // generated page's centered text at (+143px, +201px) from the viewport
    // center. Include those viewer chrome offsets when mapping to screen space.
    const pageCenterX = windowSize.X + viewportOffsetX
      + Math.round(viewport.width / 2) + 143;
    const centerY = windowSize.Y + viewportOffsetY
      + Math.round(viewport.height / 2) + 179;
    console.log('Native PDF viewport-to-screen mapping: ' + JSON.stringify({
      windowSize, viewport, viewportOffsetX, viewportOffsetY, pageCenterX, centerY
    }));
    // The generated PDF centers "John 3:16" on the page. Start just inside
    // the first glyph and finish just beyond the last glyph so the native PDF
    // text layer selects the complete reference rather than an adjacent blank
    // region (which would expose only the ordinary page context menu).
    const selectionStartX = pageCenterX - 68;
    const selectionEndX = pageCenterX + 72;
    console.log('Native PDF selection drag coordinates: ' + JSON.stringify({
      pageCenterX, centerY, selectionStartX, selectionEndX
    }));
    execFileSync('xdotool', ['windowfocus','--sync',focusedWindow]);
    execFileSync('xdotool', ['mousemove','--sync',String(selectionStartX),String(centerY)]);
    execFileSync('sleep', ['0.1']);
    execFileSync('xdotool', ['mousedown','1']);
    // Send intermediate motion events while the button is held. A single
    // instantaneous jump can be missed by the native PDF text-selection layer.
    for (let step = 1; step <= 20; step += 1) {
      const x = Math.round(selectionStartX + (selectionEndX - selectionStartX) * step / 20);
      execFileSync('xdotool', ['mousemove','--sync',String(x),String(centerY)]);
      execFileSync('sleep', ['0.05']);
    }
    execFileSync('xdotool', ['mouseup','1']);
    await pdfPage.waitForTimeout(500);

    // Capture the browser window after native PDF text selection so the
    // rendered page and selection state are retained in CI diagnostics.
    try {
      const desktopShot = path.join(process.cwd(), 'test-results', 'native-pdf-context-menu-x11-screen.png');
      fs.mkdirSync(path.dirname(desktopShot), {recursive:true});
      execFileSync('import', ['-window',focusedWindow,desktopShot]);
      await test.info().attach('native-pdf-context-menu-x11-screen', {
        body: fs.readFileSync(desktopShot),
        contentType: 'image/png'
      });
    } catch (captureError) {
      console.log('X11 desktop screenshot unavailable: ' + captureError.message);
    }
    failureStage = 'synchronizing native PDF context-menu visibility';
    const nativeMenuSync = await extensionWorker.evaluate(async () => {
      const tab = (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0];
      return {
        eligible: !!tab && await shouldShowSelectionContextMenu(tab, ''),
        synced: !!tab && await syncPdfSelectionContextMenuVisibility(tab)
      };
    });
    expect(nativeMenuSync).toEqual({eligible:true,synced:true});
    execFileSync('xdotool', ['mousemove','--sync',String(pageCenterX),String(centerY)]);
    execFileSync('xdotool', ['click','--clearmodifiers','3']);
    await pdfPage.waitForTimeout(250);
    try {
      const visibleWindows = execFileSync('xdotool', ['search','--onlyvisible','--name','.'], {encoding:'utf8'})
        .trim().split('\n').filter(Boolean).map(id => ({
          id,
          name: execFileSync('xdotool', ['getwindowname',id], {encoding:'utf8'}).trim()
        }));
      console.log('Visible X11 windows with native context menu open: ' + JSON.stringify(visibleWindows));
      const menuShot = path.join(process.cwd(), 'test-results', 'native-pdf-context-menu-open-x11.png');
      execFileSync('import', ['-window','root',menuShot]);
      await test.info().attach('native-pdf-context-menu-open-x11-screen', {
        body: fs.readFileSync(menuShot),
        contentType: 'image/png'
      });
    } catch (captureError) {
      console.log('X11 native context-menu screenshot unavailable: ' + captureError.message);
    }

    failureStage = 'activating the extension context-menu item';
    // The extension item is immediately above Chromium's final Inspect
    // item. Navigate the native menu from End to Up, then activate it; this
    // avoids ambiguous text prefixes and screen-coordinate assumptions.
    execFileSync('xdotool', ['key','--clearmodifiers','End']);
    execFileSync('xdotool', ['key','--clearmodifiers','Up']);
    execFileSync('xdotool', ['key','--clearmodifiers','Return']);
    await pdfPage.waitForTimeout(500);
    const tabsAfterMenuAction = await extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({})).map(tab => ({active:tab.active,url:tab.url || tab.pendingUrl || ''})));
    console.log('Tabs after native Show on BLB menu action: ' + JSON.stringify(tabsAfterMenuAction));

    failureStage = 'waiting for Show on BLB to open John 3:16';
    await expect.poll(() => extensionWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({});
      return tabs.some(tab =>
        String(tab.url || tab.pendingUrl || '').includes('/kjv/jhn/3/16/'));
    }), {timeout:20000, intervals:[100,250,500,1000]}).toBe(true);
  } catch (error) {
    let screenshotPath = '';
    let browserDiagnostics = {stage:failureStage};
    try {
      browserDiagnostics.playwrightPage = pdfPage ? {
        url:pdfPage.url(),
        title:await pdfPage.title()
      } : null;
    } catch (diagnosticError) {
      browserDiagnostics.playwrightPageError = String(diagnosticError);
    }
    try {
      browserDiagnostics.tabs = await extensionWorker.evaluate(async () =>
        (await chrome.tabs.query({})).map(tab => ({
          id:tab.id,
          url:tab.url || tab.pendingUrl || '',
          title:tab.title || '',
          active:!!tab.active,
          pdfViewer:isPdfViewerTab(tab),
          settingKey:pageSelectionSettingKeyFromTab(tab)
        }))
      );
    } catch (diagnosticError) {
      browserDiagnostics.tabsError = String(diagnosticError);
    }
    try {
      if (pdfPage) {
        screenshotPath = path.join(tempRoot, 'pdf-viewer-failure.png');
        await pdfPage.screenshot({path:screenshotPath});
      }
    } catch (_) {}
    throw new Error(error.message
      + '\nFailure stage and browser state: ' + JSON.stringify(browserDiagnostics)
      + (screenshotPath ? '\nPDF viewer screenshot: ' + screenshotPath : ''));
  } finally {
    if (cdp) await cdp.detach().catch(() => {});
    if (pdfPage) await pdfPage.close().catch(() => {});
    if (server) {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
    }
    fs.rmSync(tempRoot, {recursive:true,force:true,maxRetries:10,retryDelay:200});
  }
});


test('native Chromium optional-host permission prompt accepts a real grant under X11', async ({
  page, extensionPath, extensionId, extensionWorker
}) => {
  test.skip(!headedX11, 'requires the dedicated headed Chromium/X11 workflow');
  test.setTimeout(60000);

  const permissionPattern = 'https://permission-probe.invalid/*';
  const htmlPath = path.join(extensionPath, 'native-permission-prompt.html');
  const scriptPath = path.join(extensionPath, 'native-permission-prompt.js');
  fs.writeFileSync(htmlPath, `<!doctype html>
<html><head><meta charset="utf-8"><title>Native permission prompt test</title></head>
<body><button id="request" type="button">Request optional host access</button>
<output id="status">pending</output><script src="native-permission-prompt.js"></script></body></html>`);
  fs.writeFileSync(scriptPath, `document.getElementById('request').addEventListener('click', async () => {
  const granted = await chrome.permissions.request({origins:['${permissionPattern}']});
  document.getElementById('status').textContent = granted ? 'granted' : 'denied';
});`);

  await page.goto(`chrome-extension://${extensionId}/native-permission-prompt.html`);
  await page.locator('#request').click();
  await page.waitForTimeout(500);

  // Capture the actual Chrome permission prompt before accepting it. The
  // prompt belongs to browser chrome, not the extension page renderer.
  const windowId = execFileSync('xdotool', ['getwindowfocus'], {encoding:'utf8'}).trim();
  const promptShot = path.join(process.cwd(), 'test-results', 'native-host-permission-prompt-x11.png');
  fs.mkdirSync(path.dirname(promptShot), {recursive:true});
  execFileSync('import', ['-window','root',promptShot]);
  await test.info().attach('native-host-permission-prompt-x11-screen', {
    body: fs.readFileSync(promptShot),
    contentType: 'image/png'
  });

  // Chrome initially focuses Deny in this prompt. Click the actual Allow
  // button in the browser-owned permission bubble using window-relative X11 input.
  execFileSync('xdotool', ['windowfocus','--sync',windowId]);
  execFileSync('xdotool', ['mousemove','--sync','--window',windowId,'813','257']);
  execFileSync('xdotool', ['click','--clearmodifiers','1']);
  await expect.poll(() => extensionWorker.evaluate(async pattern =>
    chrome.permissions.contains({origins:[pattern]}), permissionPattern),
  {timeout:15000, intervals:[100,250,500]}).toBe(true);
  await expect(page.locator('#status')).toHaveText('granted');

  // Inspect the real extension details page so the next phase can exercise
  // per-site revocation through Chrome's own Site access controls.
  await page.goto(`chrome://extensions/?id=${extensionId}`);
  await page.waitForTimeout(750);
  const settingsDiagnostics = await page.evaluate(() => {
    const textParts = [];
    const scrollables = [];
    const matchingElements = [];
    const visit = root => {
      if (root.textContent) textParts.push(root.textContent);
      for (const element of root.querySelectorAll('*')) {
        if (element.scrollHeight > element.clientHeight + 8) {
          scrollables.push({
            tag: element.tagName,
            id: element.id,
            className: String(element.className || ''),
            clientHeight: element.clientHeight,
            scrollHeight: element.scrollHeight
          });
          element.scrollTop = element.scrollHeight;
        }
        if ((element.textContent || '').includes('permission-probe.invalid')) {
          matchingElements.push({
            tag: element.tagName,
            id: element.id,
            className: String(element.className || ''),
            text: (element.textContent || '').slice(0,500),
            html: element.outerHTML.slice(0,1500)
          });
        }
        if (element.shadowRoot) visit(element.shadowRoot);
      }
    };
    visit(document);
    window.scrollTo(0, document.body.scrollHeight);
    return {
      text: textParts.join('\\n').replace(/\\s+/g,' ').trim(),
      scrollables,
      matchingElements
    };
  });
  fs.writeFileSync(path.join(process.cwd(), 'test-results', 'native-extension-site-access-dom.txt'),
    JSON.stringify(settingsDiagnostics, null, 2));
  const settingsShot = path.join(process.cwd(), 'test-results', 'native-extension-site-access-settings-x11.png');
  execFileSync('import', ['-window','root',settingsShot]);
  await test.info().attach('native-extension-site-access-settings-x11-screen', {
    body: fs.readFileSync(settingsShot),
    contentType: 'image/png'
  });
});
