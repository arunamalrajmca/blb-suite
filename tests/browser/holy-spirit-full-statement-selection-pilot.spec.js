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


// 250 independent Playwright tests; workflow runs this spec with one worker.
const statements = loadStatements();
const RESULTS_DIR = path.join(ROOT, 'test-results');
const REPORT_PATH = path.join(RESULTS_DIR, 'holy-spirit-selection-full-audit.json');
const CHECKPOINT_PATH = path.join(RESULTS_DIR, 'holy-spirit-selection-full-audit.jsonl');
const auditResults = new Map();
fs.mkdirSync(RESULTS_DIR, { recursive: true });
if (!fs.existsSync(CHECKPOINT_PATH)) fs.writeFileSync(CHECKPOINT_PATH, '');
for (const line of fs.readFileSync(CHECKPOINT_PATH, 'utf8').split(/\\r?\\n/)) {
  if (!line.trim()) continue;
  const saved = JSON.parse(line);
  auditResults.set(saved.point, saved);
}

function writeCumulativeReport() {
  const results = Array.from(auditResults.values()).sort((a, b) => a.point - b.point);
  const report = {
    test: 'independent-statement-selection-audit',
    source: 'docs/research/revised-holy-spirit-250-point-source.md',
    total: statements.length,
    registeredAsIndividualTests: true,
    processed: results.length,
    destinationsCaptured: results.filter(row => row.status === 'DESTINATION_CAPTURED').length,
    noDestination: results.filter(row => row.status === 'NO_DESTINATION').length,
    testErrors: results.filter(row => row.status === 'TEST_ERROR').length,
    results
  };
  const temporaryPath = REPORT_PATH + '.tmp';
  fs.writeFileSync(temporaryPath, JSON.stringify(report, null, 2));
  fs.renameSync(temporaryPath, REPORT_PATH);
  return report;
}

for (const item of statements) {
  test('point ' + item.number + ': select statement and capture its actual BLB destination', async ({
    page, extensionStorage, extensionWorker
  }, testInfo) => {
    test.setTimeout(90_000);
    const startedAt = Date.now();
    process.stdout.write('[POINT ' + item.number + '/250] START\n');
    let destination = '';
    let destinationTabId = null;
    let destinationEvidence = null;
    let status = 'NO_DESTINATION';
    let error = '';

    try {
      await extensionStorage.clear();
      await extensionStorage.set({
        masterEnabled: true,
        pageSelectionButtonSites: { 'example.com': true },
        doubleClickBlbSites: {}
      });
      await closeBlbTabs(extensionWorker);
      await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(statement => {
        document.querySelector('#holy-spirit-selection-audit')?.remove();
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
        await extensionWorker.evaluate(id => chrome.tabs.remove(id).catch(() => {}), destinationTabId).catch(() => {});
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
      durationMs: Date.now() - startedAt,
      note: destination
        ? 'Destination and page evidence captured; compare actual verse results with each cited reference and its context.'
        : status === 'TEST_ERROR'
          ? 'Execution error for this individual point; inspect the error field.'
          : 'No new BLB tab was observed within 12 seconds after executing the page-selection action.'
    };
    auditResults.set(item.number, result);
    fs.appendFileSync(CHECKPOINT_PATH, JSON.stringify(result) + '\n');
    const report = writeCumulativeReport();
    process.stdout.write('[POINT ' + item.number + '/250] DONE ' + status +
      '; captured=' + report.destinationsCaptured +
      '; noDestination=' + report.noDestination +
      '; errors=' + report.testErrors + '\n');
    if (report.processed === 1 || report.processed % 10 === 0 || report.processed === 250) {
      process.stdout.write('HOLY_SPIRIT_SELECTION_AUDIT_CHECKPOINT ' + JSON.stringify({
        processed: report.processed, total: report.total,
        destinationsCaptured: report.destinationsCaptured,
        noDestination: report.noDestination, testErrors: report.testErrors,
        reportPath: REPORT_PATH, checkpointPath: CHECKPOINT_PATH
      }) + '\n');
    }
    await testInfo.attach('point-' + item.number + '-destination-evidence.json', {
      body: JSON.stringify(result, null, 2), contentType: 'application/json'
    });
    expect(status, 'point ' + item.number + ' must open a new BLB destination; evidence was saved')
      .toBe('DESTINATION_CAPTURED');
  });
}
