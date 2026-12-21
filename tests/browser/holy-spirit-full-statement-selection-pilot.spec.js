const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const SOURCE_PATH = path.join(ROOT, 'docs', 'research', 'revised-holy-spirit-250-point-source.md');
const ALL_POINTS = Array.from({ length: 250 }, (_, index) => index + 1);

function normalizeReferences(value) {
  let lastBook = '';
  let lastChapter = null;
  return value.split(/[,;]\s*/).map(part => {
    const reference = part.trim();
    const full = reference.match(/^(.*?)(\d+):(\d+(?:-\d+)?)$/);
    if (full) {
      const book = full[1].trim() || lastBook;
      lastBook = book;
      lastChapter = Number(full[2]);
      return [book, full[2] + ':' + full[3]].filter(Boolean).join(' ');
    }
    const verseOnly = reference.match(/^(\d+(?:-\d+)?)$/);
    if (verseOnly && lastBook && lastChapter !== null) {
      return lastBook + ' ' + lastChapter + ':' + verseOnly[1];
    }
    return reference;
  }).filter(Boolean);
}

async function inspectDestinationPage(extensionWorker, tabId) {
  return extensionWorker.evaluate(async id => {
    let tab = null;
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      tab = await chrome.tabs.get(id).catch(() => null);
      if (tab && tab.status === 'complete' && tab.url && !tab.url.startsWith('about:')) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!tab || !tab.url || tab.url.startsWith('about:')) {
      return {
        pageFound: false,
        pageUrl: tab?.url || '',
        tabStatus: tab?.status || 'missing'
      };
    }
    const injected = await chrome.scripting.executeScript({
      target: { tabId: id },
      func: () => ({
        title: document.title,
        bodyText: (document.body?.innerText || '').slice(0, 12000),
        verseLinks: Array.from(document.querySelectorAll('a[href]'))
          .map(anchor => ({
            text: (anchor.innerText || anchor.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120),
            href: anchor.href
          }))
          .filter(link => /\/kjv\//i.test(link.href) || /search\.cfm/i.test(link.href) || /multiverse/i.test(link.href))
          .slice(0, 100),
        formValues: Array.from(document.querySelectorAll('input, textarea, select'))
          .map(control => ({
            name: control.name || control.id || '',
            value: String(control.value || '').slice(0, 240)
          }))
          .filter(control => control.name || control.value)
          .slice(0, 50)
      })
    });
    return {
      pageFound: true,
      pageUrl: tab.url,
      tabStatus: tab.status,
      ...(injected[0]?.result || { inspectionError: 'No page result returned by chrome.scripting.executeScript' })
    };
  }, tabId).catch(error => ({
    pageFound: false,
    inspectionError: String(error)
  }));
}

function loadStatements() {
  const lines = fs.readFileSync(SOURCE_PATH, 'utf8').split(/\r?\n/);
  const found = new Map();
  for (const line of lines) {
    const match = line.match(/^(\d+)\.\s+(.*)$/);
    if (!match) continue;
    const number = Number(match[1]);
    if (!ALL_POINTS.includes(number)) continue;
    const citationGroups = Array.from(match[2].matchAll(/\(([^()]*)\)/g))
      .map(item => item[1])
      .filter(value => /\d+:\d+/.test(value));
    const citedReferences = Array.from(new Set(
      citationGroups.flatMap(normalizeReferences)
    ));
    found.set(number, {
      number,
      statement: match[2],
      citedReferences
    });
  }
  const missing = ALL_POINTS.filter(number => !found.has(number));
  if (missing.length) throw new Error('Missing revised source points: ' + missing.join(', '));
  return ALL_POINTS.map(number => found.get(number));
}

async function closeBlbTabs(extensionWorker) {
  await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    await Promise.all(tabs
      .filter(tab => /(^|\.)blueletterbible\.org$/i.test(new URL(tab.url || tab.pendingUrl || 'about:blank').hostname))
      .filter(tab => Number.isInteger(tab.id))
      .map(tab => chrome.tabs.remove(tab.id).catch(() => {})));
  });
}

async function readBlbTabs(extensionWorker) {
  return extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs
      .filter(tab => /(^|\.)blueletterbible\.org$/i.test(new URL(tab.url || tab.pendingUrl || 'about:blank').hostname))
      .map(tab => ({ id: tab.id, url: tab.url || tab.pendingUrl || '' }));
  });
}

test('full audit: select all 250 revised source statements and record actual BLB destinations', async ({
  page, extensionStorage, extensionWorker
}, testInfo) => {
  test.setTimeout(45 * 60 * 1000);
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {}
  });

  const statements = loadStatements();
  const results = [];
  const outputDirectory = testInfo.outputPath();
  fs.mkdirSync(outputDirectory, { recursive: true });
  const reportPath = path.join(outputDirectory, 'holy-spirit-selection-full-audit.json');
  const checkpointPath = path.join(outputDirectory, 'holy-spirit-selection-full-audit.jsonl');
  fs.writeFileSync(checkpointPath, '');
  const auditStartedAt = Date.now();

  const writeReport = () => {
    const report = {
      test: 'full-statement-selection-audit',
      source: 'docs/research/revised-holy-spirit-250-point-source.md',
      points: ALL_POINTS,
      total: statements.length,
      processed: results.length,
      destinationsCaptured: results.filter(row => row.destination).length,
      noDestination: results.filter(row => row.status === 'NO_DESTINATION').length,
      testErrors: results.filter(row => row.status === 'TEST_ERROR').length,
      complete: results.length === statements.length,
      results
    };
    const temporaryPath = reportPath + '.tmp';
    fs.writeFileSync(temporaryPath, JSON.stringify(report, null, 2));
    fs.renameSync(temporaryPath, reportPath);
    return report;
  };

  for (const [index, item] of statements.entries()) {
    process.stdout.write(`[${index + 1}/${statements.length}] START point ${item.number}\\n`);
    let destination = '';
    let destinationTabId = null;
    let destinationEvidence = null;
    let status = 'NO_DESTINATION';
    let error = '';

    try {
      await closeBlbTabs(extensionWorker);
      await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

      await page.evaluate(statement => {
        const previous = document.querySelector('#holy-spirit-selection-audit');
        previous?.remove();
        const paragraph = document.createElement('p');
        paragraph.id = 'holy-spirit-selection-audit';
        paragraph.textContent = statement;
        paragraph.style.cssText = 'position:fixed;left:24px;top:24px;max-width:900px;padding:20px;background:#fff;color:#111;font:18px/1.5 Arial;z-index:2147483647';
        document.body.appendChild(paragraph);
        const range = document.createRange();
        range.selectNodeContents(paragraph);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      }, item.statement);

      const selectionButton = page.locator('#blb-suite-page-selection-button');
      await expect(selectionButton, 'page-selection action should appear for point ' + item.number)
        .toBeVisible({ timeout: 10000 });

      const before = await readBlbTabs(extensionWorker);
      await selectionButton.click();

      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        const tabs = await readBlbTabs(extensionWorker);
        const opened = tabs.find(tab => !before.some(previous => previous.id === tab.id));
        if (opened) {
          destination = opened.url;
          destinationTabId = opened.id;
          break;
        }
        await page.waitForTimeout(200);
      }

      if (destinationTabId !== null) {
        await page.waitForTimeout(900);
        const finalUrl = await extensionWorker.evaluate(async id => {
          const tab = await chrome.tabs.get(id).catch(() => null);
          return tab?.url || tab?.pendingUrl || '';
        }, destinationTabId).catch(() => '');
        if (finalUrl) destination = finalUrl;
        destinationEvidence = await inspectDestinationPage(extensionWorker, destinationTabId);
        status = 'DESTINATION_CAPTURED';
      }
    } catch (caught) {
      status = 'TEST_ERROR';
      error = String(caught?.stack || caught);
    } finally {
      if (destinationTabId !== null) {
        await extensionWorker.evaluate(id => chrome.tabs.remove(id).catch(() => {}), destinationTabId)
          .catch(() => {});
      }
    }

    const result = {
      point: item.number,
      statement: item.statement,
      citedReferences: item.citedReferences,
      destination,
      destinationTabId,
      destinationEvidence,
      status,
      error,
      note: destination
        ? 'Destination and page evidence captured. Compare actual verse results with every cited reference and its context.'
        : status === 'TEST_ERROR'
          ? 'The test encountered an execution error for this point; inspect the error field.'
          : 'No new BLB tab was observed within 12 seconds after executing the page-selection action.'
    };
    results.push(result);
    fs.appendFileSync(checkpointPath, JSON.stringify(result) + '\\n');
    const report = writeReport();
    const elapsedMs = Date.now() - auditStartedAt;
    const averageMs = elapsedMs / results.length;
    const remainingMs = Math.max(0, Math.round(averageMs * (statements.length - results.length)));
    process.stdout.write(`[${results.length}/${statements.length}] DONE point ${item.number}: ${status}; captured=${report.destinationsCaptured}; failed=${report.noDestination + report.testErrors}\\n`);
    if (results.length % 10 === 0 || results.length === 1 || results.length === statements.length) {
      process.stdout.write('HOLY_SPIRIT_SELECTION_AUDIT_CHECKPOINT ' + JSON.stringify({
        processed: results.length,
        total: statements.length,
        destinationsCaptured: report.destinationsCaptured,
        noDestination: report.noDestination,
        testErrors: report.testErrors,
        elapsedSeconds: Math.round(elapsedMs / 1000),
        estimatedRemainingSeconds: Math.round(remainingMs / 1000),
        reportPath,
        checkpointPath
      }) + '\\n');
    }
  }

  const report = writeReport();
  await testInfo.attach('holy-spirit-selection-full-audit.json', {
    path: reportPath,
    contentType: 'application/json'
  });
  await testInfo.attach('holy-spirit-selection-full-audit.jsonl', {
    path: checkpointPath,
    contentType: 'application/x-ndjson'
  });
  console.log('HOLY_SPIRIT_SELECTION_AUDIT_SUMMARY ' + JSON.stringify({
    total: report.total,
    processed: report.processed,
    destinationsCaptured: report.destinationsCaptured,
    noDestination: report.noDestination,
    testErrors: report.testErrors,
    complete: report.complete,
    reportPath
  }));
});
