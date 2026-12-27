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

    // Chromium opens its native PDF viewer with the thumbnail sidebar visible
    // in this fresh X11 profile. Keep it open: clicking the browser-owned
    // toolbar toggle is unreliable under X11 and can leave the text shifted.
    // The open sidebar moves the rendered page center about 150px right of the
    // browser-window center, so target the actual page center directly.
    const centerX = windowSize.X + Math.round(windowSize.WIDTH / 2);
    // The open thumbnail sidebar shifts the PDF page right. The captured X11
    // screenshot places the text center about 156px right of the window center,
    // with the first and last glyphs around 727px and 860px.
    const pageCenterX = centerX + 156;
    // The captured X11 rendering places the selectable glyphs at roughly 79%
    // of the outer window height. 80.5% lands below the glyphs and opens only
    // the ordinary page menu. Use absolute screen coordinates; --window sends
    // synthetic events that Chromium's PDF text layer ignores.
    const centerY = windowSize.Y + Math.round(windowSize.HEIGHT * 0.79);
    // Begin inside the first J (not in the blank margin before it), and finish
    // just beyond the final glyph. Starting outside the text produces no text
    // selection and therefore only the ordinary PDF page context menu.
    // The latest failure screenshot showed the drag now selects text, but
    // Chromium's context menu reported only "hn 3:16". Move the start farther
    // left so the initial J and following o are included in the native range.
    const selectionStartX = pageCenterX - 84;
    const selectionEndX = pageCenterX + 69;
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



test('native Chromium PDF mixed-reference selection completes MultiVerse handoff before residual Criteria Search under X11', async ({
  page, context, extensionWorker
}) => {
  test.skip(!headedX11, 'requires the dedicated headed Chromium/X11 workflow');
  test.setTimeout(120000);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-x11-pdf-mixed-selection-'));
  let server;
  let pdfPage;
  let cdp;
  let multiVersePost = null;
  let criteriaRequest = null;
  let failureStage = 'initial setup';

  try {
    const selectionText = 'John 3:16; Romans 1:17; the sons of God';
    await page.goto('data:text/html;charset=utf-8,' + encodeURIComponent(
      '<!doctype html><html><head><style>' +
      '@page { size: 8.5in 11in; margin: 0; }' +
      'html, body { width: 8.5in; height: 11in; margin: 0; padding: 0; }' +
      'p { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);' +
      'margin: 0; white-space: nowrap; font: 16pt Arial; }' +
      '</style></head><body><p>' + selectionText + '</p></body></html>'
    ));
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
    fs.writeFileSync(path.join(tempRoot, 'mixed-reference-selection.pdf'), pdfBytes);

    server = http.createServer((request, response) => {
      response.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="mixed-reference-selection.pdf"',
        'Content-Length': pdfBytes.length,
        'Cache-Control': 'no-store'
      });
      response.end(pdfBytes);
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });

    // Keep BLB destinations deterministic, but exercise the real browser POST
    // and GET navigations generated by the extension.
    await context.route('https://www.blueletterbible.org/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'POST' && /\/tools\/MultiVerse\.cfm$/i.test(url.pathname)) {
        const fields = new URLSearchParams(request.postData() || '');
        multiVersePost = {
          at: Date.now(),
          url: request.url(),
          fields: Object.fromEntries(fields.entries())
        };
        const postedText = String(fields.get('mvText') || '').replace(/[&<>"]/g, c => ({
          '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'
        }[c]));
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html><head><title>Automated MultiVerse POST accepted</title></head>' +
            '<body><main id="posted-mv-text">' + postedText + '</main></body></html>'
        });
        return;
      }
      if (request.method() === 'GET' && /\/search\/search\.cfm$/i.test(url.pathname) &&
          url.searchParams.has('Criteria')) {
        criteriaRequest = {
          at: Date.now(),
          url: request.url(),
          query: url.searchParams.get('Criteria') || ''
        };
        const criteriaText = criteriaRequest.query.replace(/[&<>"]/g, c => ({
          '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'
        }[c]));
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html><head><title>Automated Criteria Search</title></head>' +
            '<body><main id="criteria-query">' + criteriaText + '</main></body></html>'
        });
        return;
      }
      await route.continue();
    });

    await extensionWorker.evaluate(async () => {
      await chrome.storage.local.set({
        masterEnabled: true,
        redirectEnabled: false,
        pageSelectionButtonSites: { '__blb_pdf_viewer__': true },
        doubleClickBlbSites: {}
      });
      globalThis.__blbPdfMixedSelectionEvents = [];
      chrome.tabs.onCreated.addListener(tab => {
        const url = String(tab.url || tab.pendingUrl || '');
        if (/\/search\/search\.cfm\?.*Criteria=/i.test(url)) {
          globalThis.__blbPdfMixedSelectionEvents.push({
            kind: 'criteria-tab-created', at: Date.now(), tabId: tab.id, url
          });
        }
      });
      chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
        const url = String(changeInfo.url || tab.url || tab.pendingUrl || '');
        if (/\/search\/search\.cfm\?.*Criteria=/i.test(url) &&
            !globalThis.__blbPdfMixedSelectionEvents.some(event =>
              event.kind === 'criteria-tab-created' && event.tabId === tabId)) {
          globalThis.__blbPdfMixedSelectionEvents.push({
            kind: 'criteria-tab-created', at: Date.now(), tabId, url
          });
        }
      });
      chrome.storage.onChanged.addListener((changes, areaName) => {
        const change = changes.blbSuiteMultiVersePostReservations;
        if (!change) return;
        const reservations = change.newValue && typeof change.newValue === 'object'
          ? Object.values(change.newValue) : [];
        globalThis.__blbPdfMixedSelectionEvents.push({
          kind: 'post-slot-reservation-ledger-updated',
          at: Date.now(),
          areaName,
          reservationCount: reservations.length
        });
      });
    });

    pdfPage = await context.newPage();
    await pdfPage.goto('http://127.0.0.1:' + server.address().port + '/mixed-reference-selection.pdf', {
      waitUntil: 'load'
    });
    await pdfPage.bringToFront();

    failureStage = 'waiting for Chromium to expose the native PDF tab';
    await expect.poll(() => extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({})).some(candidate => isPdfViewerTab(candidate))
    ), {timeout:20000}).toBe(true);
    const nativePdfTab = await extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({})).find(candidate => isPdfViewerTab(candidate)) || null
    );
    expect(nativePdfTab?.id).toBeTruthy();
    await extensionWorker.evaluate(async tabId => chrome.tabs.update(tabId, {active:true}), nativePdfTab.id);
    const readiness = await extensionWorker.evaluate(async tabId => {
      const tab = await chrome.tabs.get(tabId);
      const settings = await chrome.storage.local.get(['masterEnabled','pageSelectionButtonSites']);
      return {
        active: !!tab?.active,
        pdfViewer: isPdfViewerTab(tab),
        masterEnabled: settings.masterEnabled,
        pdfSettingEnabled: settings.pageSelectionButtonSites?.['__blb_pdf_viewer__'] === true,
        menuEligible: await shouldShowSelectionContextMenu(tab, '')
      };
    }, nativePdfTab.id);
    expect(readiness).toMatchObject({
      active: true, pdfViewer: true, masterEnabled: true,
      pdfSettingEnabled: true, menuEligible: true
    });

    failureStage = 'selecting the mixed-reference PDF line with native X11 pointer input';
    // Keep the actual Chromium PDF-viewer tab active. pdfPage is the original
    // Playwright page and may still represent the HTML source tab when Chromium
    // hosts the PDF viewer in its own internal tab; bringing it forward here
    // would silently switch away from the document before the X11 drag.
    await extensionWorker.evaluate(async tabId => chrome.tabs.update(tabId, {active:true}), nativePdfTab.id);
    await page.waitForTimeout(1000);
    const focusedWindow = execFileSync('xdotool', ['getwindowfocus'], {encoding:'utf8'}).trim();
    const geometry = execFileSync('xdotool', ['getwindowgeometry','--shell',focusedWindow], {encoding:'utf8'});
    const windowSize = Object.fromEntries(geometry.split(/\r?\n/)
      .map(line => line.match(/^(X|Y|WIDTH|HEIGHT)=(\d+)$/))
      .filter(Boolean).map(([,key,value]) => [key, Number(value)]));
    expect(windowSize.WIDTH).toBeGreaterThan(0);
    expect(windowSize.HEIGHT).toBeGreaterThan(0);
    // PDF viewer zoom and thumbnail-sidebar state persist across tabs, so
    // fixed screen coordinates are not reliable. Locate the actual selectable
    // glyph bounds from a desktop screenshot, then drag across those glyphs.
    execFileSync('xdotool', ['mousemove','--sync','20','20']);
    const desktopShot = path.join(tempRoot, 'mixed-reference-pdf-before-selection.png');
    execFileSync('import', ['-window',focusedWindow,desktopShot]);
    const sidebarPixel = execFileSync('convert', [
      desktopShot, '-format', '%[fx:p{200,400}.r]', 'info:'
    ], {encoding:'utf8'}).trim();
    const sidebarOpen = Number(sidebarPixel) < 0.5;
    const cropX = sidebarOpen ? 385 : 10;
    const cropWidth = sidebarOpen ? 790 : Math.max(1, windowSize.WIDTH - 20);
    const cropY = 155;
    const cropHeight = Math.max(1, Math.min(640, windowSize.HEIGHT - cropY - 20));
    const cropGeometry = cropWidth + 'x' + cropHeight + '+' + cropX + '+' + cropY;
    const trimmedBounds = execFileSync('convert', [
      desktopShot, '-crop', cropGeometry, '+repage', '-colorspace', 'Gray',
      '-threshold', '50%', '-trim', '-format', '%@', 'info:'
    ], {encoding:'utf8'}).trim();
    await test.info().attach('mixed-reference-pdf-before-selection', {
      body: fs.readFileSync(desktopShot),
      contentType: 'image/png'
    });
    console.log('Native PDF mixed-selection image analysis: ' + JSON.stringify({
      windowSize, sidebarPixel, sidebarOpen, cropGeometry, trimmedBounds
    }));
    const boundsMatch = trimmedBounds.match(/^(\d+)x(\d+)\+(-?\d+)\+(-?\d+)$/);
    expect(boundsMatch, 'native PDF text must be visible inside the page crop; analysis=' +
      JSON.stringify({sidebarPixel, cropGeometry, trimmedBounds})).toBeTruthy();
    const [, glyphWidthText, glyphHeightText, glyphOffsetXText, glyphOffsetYText] = boundsMatch;
    const glyphWidth = Number(glyphWidthText);
    const glyphHeight = Number(glyphHeightText);
    const selectionStartX = windowSize.X + cropX + Number(glyphOffsetXText) + 2;
    const selectionEndX = windowSize.X + cropX + Number(glyphOffsetXText) + glyphWidth - 2;
    const centerY = windowSize.Y + cropY + Number(glyphOffsetYText) + Math.floor(glyphHeight / 2);
    expect(glyphWidth).toBeGreaterThan(100);
    expect(glyphHeight).toBeGreaterThan(5);
    console.log('Native PDF mixed-selection glyph bounds: ' + JSON.stringify({
      sidebarOpen, sidebarPixel, cropGeometry, trimmedBounds,
      selectionStartX, selectionEndX, centerY
    }));
    execFileSync('xdotool', ['windowfocus','--sync',focusedWindow]);
    execFileSync('xdotool', ['mousemove','--sync',String(selectionStartX),String(centerY)]);
    execFileSync('sleep', ['0.1']);
    execFileSync('xdotool', ['mousedown','1']);
    for (let step = 1; step <= 30; step += 1) {
      const x = Math.round(selectionStartX + (selectionEndX - selectionStartX) * step / 30);
      execFileSync('xdotool', ['mousemove','--sync',String(x),String(centerY)]);
      execFileSync('sleep', ['0.04']);
    }
    execFileSync('xdotool', ['mouseup','1']);
    await page.waitForTimeout(500);

    // Preserve the actual desktop state after the drag. The Playwright page
    // object is not the native PDF viewer surface, so its screenshot can show
    // the source HTML instead of the PDF tab.
    const afterSelectionShot = path.join(process.cwd(), 'test-results', 'mixed-reference-pdf-after-selection.png');
    fs.mkdirSync(path.dirname(afterSelectionShot), {recursive:true});
    execFileSync('import', ['-window', focusedWindow, afterSelectionShot]);
    await test.info().attach('mixed-reference-pdf-after-selection', {
      body: fs.readFileSync(afterSelectionShot),
      contentType: 'image/png'
    });
    console.log('Mixed-reference PDF selection state: ' + JSON.stringify({
      focusedWindow, windowSize, sidebarOpen, cropGeometry, trimmedBounds,
      selectionStartX, selectionEndX, centerY
    }));

    failureStage = 'synchronizing the native PDF selection context menu';
    const menuSync = await extensionWorker.evaluate(async () => {
      const tab = (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0];
      return {
        eligible: !!tab && await shouldShowSelectionContextMenu(tab, ''),
        synced: !!tab && await syncPdfSelectionContextMenuVisibility(tab)
      };
    });
    expect(menuSync).toEqual({eligible:true,synced:true});
    execFileSync('xdotool', ['mousemove','--sync',String(Math.round((selectionStartX + selectionEndX) / 2)),String(centerY)]);
    execFileSync('xdotool', ['click','--clearmodifiers','3']);
    await page.waitForTimeout(500);
    const contextMenuShot = path.join(process.cwd(), 'test-results', 'mixed-reference-pdf-context-menu.png');
    execFileSync('import', ['-window','root',contextMenuShot]);
    await test.info().attach('mixed-reference-pdf-context-menu', {
      body: fs.readFileSync(contextMenuShot),
      contentType: 'image/png'
    });
    console.log('Captured native PDF context menu after right-click.');

    failureStage = 'activating the real Show on BLB context-menu item';
    execFileSync('xdotool', ['key','--clearmodifiers','End']);
    execFileSync('xdotool', ['key','--clearmodifiers','Up']);
    execFileSync('xdotool', ['key','--clearmodifiers','Return']);

    failureStage = 'waiting for the real MultiVerse POST and residual Criteria Search requests';
    await expect.poll(() => !!multiVersePost, {
      timeout:45000, intervals:[100,250,500,1000]
    }).toBe(true);
    await expect.poll(() => !!criteriaRequest, {
      timeout:45000, intervals:[100,250,500,1000]
    }).toBe(true);

    expect(multiVersePost.fields).toMatchObject({refFormat:'4', refDelim:'3', t:'KJV'});
    expect(multiVersePost.fields.mvText).toMatch(/John\s+3:16/i);
    expect(multiVersePost.fields.mvText).toMatch(/Romans\s+1:17/i);
    expect(criteriaRequest.query).toMatch(/sons\s+of\s+God/i);
    expect(criteriaRequest.query).not.toMatch(/God\s+so\s+loved/i);
    expect(criteriaRequest.query).not.toMatch(/faith\s+to\s+faith/i);

    const eventLog = await extensionWorker.evaluate(() =>
      globalThis.__blbPdfMixedSelectionEvents || []
    );
    const reservationEvent = eventLog.find(event => event.kind === 'post-slot-reservation-ledger-updated');
    const criteriaEvent = eventLog.find(event => event.kind === 'criteria-tab-created');
    expect(reservationEvent, 'MultiVerse FIFO POST-slot reservation must be recorded').toBeTruthy();
    expect(criteriaEvent, 'Residual Criteria Search tab must be created').toBeTruthy();
    expect(reservationEvent.at, 'Criteria Search must not open before the MultiVerse handoff has its POST-slot reservation')
      .toBeLessThanOrEqual(criteriaEvent.at);

    console.log('Native mixed-reference PDF smoke-test evidence: ' + JSON.stringify({
      selectedText: selectionText,
      multiVersePost: {at:multiVersePost.at, mvText:multiVersePost.fields.mvText},
      criteriaRequest: {at:criteriaRequest.at, query:criteriaRequest.query},
      eventLog
    }));

    const tabs = await extensionWorker.evaluate(async () =>
      (await chrome.tabs.query({})).map(tab => ({url:tab.url || tab.pendingUrl || '', title:tab.title || ''}))
    );
    expect(tabs.some(tab => /\/tools\/MultiVerse\.cfm/i.test(tab.url) ||
      /Automated MultiVerse POST accepted/.test(tab.title))).toBe(true);
    expect(tabs.some(tab => /\/search\/search\.cfm\?.*Criteria=/i.test(tab.url) ||
      /Automated Criteria Search/.test(tab.title))).toBe(true);
  } catch (error) {
    const diagnostics = {stage:failureStage, multiVersePost, criteriaRequest};
    try {
      diagnostics.tabs = await extensionWorker.evaluate(async () =>
        (await chrome.tabs.query({})).map(tab => ({
          id:tab.id, url:tab.url || tab.pendingUrl || '', title:tab.title || '', status:tab.status || ''
        }))
      );
      diagnostics.events = await extensionWorker.evaluate(() =>
        globalThis.__blbPdfMixedSelectionEvents || []
      );
    } catch (diagnosticError) {
      diagnostics.diagnosticError = String(diagnosticError);
    }
    throw new Error(error.message + '\nMixed-reference PDF smoke-test diagnostics: ' + JSON.stringify(diagnostics));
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
      text: textParts.join('\n').replace(/\s+/g,' ').trim(),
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
