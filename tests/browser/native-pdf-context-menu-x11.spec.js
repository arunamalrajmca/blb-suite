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

  try {
    // Generate a genuine one-page PDF with selectable text. The browser's own
    // PDF renderer, rather than an HTML imitation or synthetic tab object,
    // will display the document used by this test.
    await page.goto('data:text/html;charset=utf-8,' + encodeURIComponent(`
      <!doctype html><html><body style="font:24pt Arial;margin:72pt">
      <p>John 3:16</p></body></html>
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
    await expect.poll(() => extensionWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({active:true,lastFocusedWindow:true});
      const tab = tabs[0];
      return {
        pdfViewer: !!tab?.url && isPdfViewerTab(tab),
        menuEligible: !!tab && await shouldShowSelectionContextMenu(tab, '')
      };
    }), {timeout:20000}).toEqual({pdfViewer:true,menuEligible:true});

    // X11 input is required here: Playwright's renderer-level right-click does
    // not select an item from Chromium's browser-owned extension context menu.
    await pdfPage.bringToFront();
    await pdfPage.waitForTimeout(1200);
    const focusedWindow = execFileSync('xdotool', ['getwindowfocus'], {encoding:'utf8'}).trim();
    expect(Number.isInteger(Number(focusedWindow))).toBe(true);

    // The test PDF uses a 24pt line near the upper-left page margin. Chromium's
    // default PDF fit-to-width view places that line within this stable region
    // on the 1280x900 X11 display configured by the workflow.
    execFileSync('xdotool', ['mousemove','--sync','300','190']);
    execFileSync('xdotool', ['mousedown','1']);
    execFileSync('xdotool', ['mousemove','--sync','470','190']);
    execFileSync('xdotool', ['mouseup','1']);
    await pdfPage.waitForTimeout(250);
    execFileSync('xdotool', ['mousemove','--sync','370','190']);
    execFileSync('xdotool', ['click','--clearmodifiers','3']);
    await pdfPage.waitForTimeout(250);

    // The extension action is appended after Chromium's built-in PDF selection
    // actions. End selects the final native menu item without relying on its
    // screen coordinates or on first-letter collisions with built-in entries.
    execFileSync('xdotool', ['key','--clearmodifiers','End']);
    execFileSync('xdotool', ['key','--clearmodifiers','Return']);

    await expect.poll(() => extensionWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({});
      return tabs.some(tab => tab.active &&
        String(tab.url || tab.pendingUrl || '').includes('/kjv/jhn/3/16/'));
    }), {timeout:20000, intervals:[100,250,500,1000]}).toBe(true);
  } catch (error) {
    let screenshotPath = '';
    try {
      if (pdfPage) {
        screenshotPath = path.join(tempRoot, 'pdf-viewer-failure.png');
        await pdfPage.screenshot({path:screenshotPath});
      }
    } catch (_) {}
    throw new Error(error.message + (screenshotPath ? '\nPDF viewer screenshot: ' + screenshotPath : ''));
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
