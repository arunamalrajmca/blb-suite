const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const SOURCE_PATH = path.join(ROOT, 'docs', 'research', 'revised-holy-spirit-250-point-source.md');
const PILOT_POINTS = [1, 3, 10, 14, 29, 52, 110];

function normalizeReferences(value) {
  let lastBook = '';
  let lastChapter = null;
  return value.split(/,\s*/).map(part => {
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
            text: (anchor.innerText || anchor.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 120),
            href: anchor.href
          }))
          .filter(link => /\\/kjv\\//i.test(link.href) || /search\\.cfm/i.test(link.href) || /multiverse/i.test(link.href))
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
  const wanted = new Set(PILOT_POINTS);
  const found = new Map();
  for (const line of lines) {
    const match = line.match(/^(\d+)\.\s+(.*)$/);
    if (!match) continue;
    const number = Number(match[1]);
    if (!wanted.has(number)) continue;
    const citationMatch = match[2].match(/\(([^()]*)\)\.?$/);
    found.set(number, {
      number,
      statement: match[2],
      citedReferences: citationMatch
        ? normalizeReferences(citationMatch[1])
        : []
    });
  }
  const missing = PILOT_POINTS.filter(number => !found.has(number));
  if (missing.length) throw new Error('Missing revised source points: ' + missing.join(', '));
  return PILOT_POINTS.map(number => found.get(number));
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

test('pilot: selecting complete revised source statements and executing the page-selection action records actual destinations', async ({
  page, extensionStorage, extensionWorker
}, testInfo) => {
  test.setTimeout(120000);
  await extensionStorage.clear();
  await extensionStorage.set({
    masterEnabled: true,
    pageSelectionButtonSites: { 'example.com': true },
    doubleClickBlbSites: {}
  });

  const statements = loadStatements();
  const results = [];

  for (const item of statements) {
    await closeBlbTabs(extensionWorker);
    await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });

    await page.evaluate(statement => {
      const previous = document.querySelector('#holy-spirit-selection-pilot');
      previous?.remove();
      const paragraph = document.createElement('p');
      paragraph.id = 'holy-spirit-selection-pilot';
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
    await expect(selectionButton, 'page-selection action should appear for the complete statement').toBeVisible({ timeout: 10000 });

    const before = await readBlbTabs(extensionWorker);
    await selectionButton.click();

    let destination = '';
    let destinationTabId = null;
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
    }
    const destinationEvidence = destinationTabId !== null
      ? await inspectDestinationPage(extensionWorker, destinationTabId)
      : null;

    const result = {
      point: item.number,
      statement: item.statement,
      citedReferences: item.citedReferences,
      destination,
      destinationTabId,
      destinationEvidence,
      status: destination ? 'DESTINATION_CAPTURED' : 'NO_DESTINATION',
      note: destination
        ? 'Destination captured. Verse/reference correctness requires comparison with the cited passage and its context.'
        : 'No new BLB tab was observed within 12 seconds after executing the page-selection action.'
    };
    results.push(result);
    console.log('HOLY_SPIRIT_SELECTION_PILOT ' + JSON.stringify(result));

    if (destinationTabId !== null) {
      await extensionWorker.evaluate(id => chrome.tabs.remove(id).catch(() => {}), destinationTabId);
    }
  }

  const report = {
    test: 'full-statement-selection-pilot',
    source: 'docs/research/revised-holy-spirit-250-point-source.md',
    points: PILOT_POINTS,
    total: results.length,
    destinationsCaptured: results.filter(row => row.destination).length,
    noDestination: results.filter(row => !row.destination).length,
    results
  };
  const outputDirectory = testInfo.outputPath();
  fs.mkdirSync(outputDirectory, { recursive: true });
  const reportPath = path.join(outputDirectory, 'holy-spirit-selection-pilot.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  await testInfo.attach('holy-spirit-selection-pilot.json', {
    path: reportPath,
    contentType: 'application/json'
  });
  console.log('HOLY_SPIRIT_SELECTION_PILOT_SUMMARY ' + JSON.stringify({
    total: report.total,
    destinationsCaptured: report.destinationsCaptured,
    noDestination: report.noDestination,
    reportPath: path.join(outputDirectory, 'holy-spirit-selection-pilot.json')
  }));
});
