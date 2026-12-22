const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');
const SOURCE_PATH = path.join(ROOT, 'docs', 'research', 'revised-holy-spirit-250-point-source.md');
const KJV_CORPUS_PATH = path.join(ROOT, 'extension', 'kjv-corpus-verses.js');
let normalizedKjvVerseTexts;

function normalizeKjvSearchClause(value) {
  return String(value || '').toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function getNormalizedKjvVerseTexts() {
  if (normalizedKjvVerseTexts) return normalizedKjvVerseTexts;
  const source = fs.readFileSync(KJV_CORPUS_PATH, 'utf8');
  const verses = vm.runInNewContext(source + '\nKJV_CORPUS_VERSES;', Object.create(null), { timeout: 15000 });
  if (!Array.isArray(verses) || verses.length !== 31102) {
    throw new Error('Canonical KJV corpus failed integrity check before Criteria Search validation.');
  }
  normalizedKjvVerseTexts = verses.map(row => row[3]).filter(value => typeof value === 'string');
  return normalizedKjvVerseTexts;
}

function isKjvSearchClause(query) {
  const normalized = normalizeKjvSearchClause(query);
  return !!normalized && getNormalizedKjvVerseTexts().some(verse => verse.includes(normalized));
}

function assertKjvSearchClause(query, sourceLabel) {
  if (!isKjvSearchClause(query)) {
    throw new Error('NON_KJV_WORDING_REJECTED: ' + sourceLabel + ' query=' + JSON.stringify(query) +
      ' is not a contiguous wording match in the canonical KJV corpus.');
  }
  return true;
}

function buildKjvCriteriaSearchUrl(query, sourceLabel) {
  assertKjvSearchClause(query, sourceLabel);
  return 'https://www.blueletterbible.org/search/search.cfm?Criteria=' +
    encodeURIComponent(String(query)) + '&t=KJV';
}

function requiresBlbPagination(result) {
  return Number(result?.reportedPages) > 1;
}

test('Pagination requirement follows reported page count, not verse count', () => {
  expect(requiresBlbPagination({ reportedPages: 1, reportedVerses: 2 })).toBe(false);
  expect(requiresBlbPagination({ reportedPages: 1, reportedVerses: 15 })).toBe(false);
  expect(requiresBlbPagination({ reportedPages: 2, reportedVerses: 2 })).toBe(true);
  expect(requiresBlbPagination({ reportedPages: 6, reportedVerses: 300 })).toBe(true);
});

const ALL_POINTS = [10, 14, 16, 25, 43, 51, 62, 68, 110, 120, 128, 131, 135, 136, 143, 156, 173, 175, 185, 187, 190, 229, 239, 250];

test('KJV search-clause wording gate accepts exact KJV spans and rejects paraphrases or reordered fragments', () => {
  expect(() => assertKjvSearchClause('raised up Jesus from the dead', 'validator-positive'))
    .not.toThrow();
  expect(() => assertKjvSearchClause('of incorruptible by the word of God', 'validator-positive'))
    .not.toThrow();
  expect(() => assertKjvSearchClause('agent who raised Christ from the dead', 'validator-negative'))
    .toThrow(/NON_KJV_WORDING_REJECTED/);
  expect(() => assertKjvSearchClause('incorruptible seed by the word of God', 'validator-negative'))
    .toThrow(/NON_KJV_WORDING_REJECTED/);
});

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
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      tab = await chrome.tabs.get(id).catch(() => null);
      if (tab && tab.status === 'complete' && tab.url && !tab.url.startsWith('about:')) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!tab || !tab.url || tab.url.startsWith('about:')) {
      return { pageFound: false, pageUrl: tab?.url || '', tabStatus: tab?.status || 'missing' };
    }
    const injected = await chrome.scripting.executeScript({
      target: { tabId: id },
      func: async () => {
        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
              const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
        const passagePath = href => {
          try {
            const url = new URL(href, location.href);
            if (!/(^|\.)blueletterbible\.org$/i.test(url.hostname)) return false;
            return /^\/kjv\/[a-z0-9]{2,5}\/\d+\/\d+(?:-\d+)?(?:\/s_\d+)?\/?$/i.test(url.pathname);
          } catch { return false; }
        };
        const controls = Array.from(document.querySelectorAll('button, a, input[type="button"], [role="button"]'));
        const controlDetails = controls.map(element => ({
          tag: element.tagName, text: clean(element.innerText || element.textContent || element.value),
          ariaLabel: element.getAttribute('aria-label') || '',
          id: element.id || '', className: String(element.className || '').slice(0, 120)
        })).filter(item => item.text || item.ariaLabel).slice(0, 100);
        const cookieControl = controls.find(element =>
          /^ok$/i.test(clean(element.innerText || element.textContent || element.value)) &&
          (element.closest('[class*="cookie" i], [id*="cookie" i], [role="dialog"]') ||
           /cookie/i.test(document.body?.innerText || ''))
        );
        let cookieNoticeDismissed = false;
        if (cookieControl) {
          cookieControl.click();
          cookieNoticeDismissed = true;
          await sleep(1200);
        }
        const waitStarted = Date.now();
        const collectLinks = () => Array.from(document.querySelectorAll('a[href]')).map(anchor => ({
          text: clean(anchor.innerText || anchor.textContent),
          href: anchor.href,
          isBiblePassage: passagePath(anchor.href)
        }));
        let allLinks = collectLinks();
        let passageLinks = allLinks.filter(link => link.isBiblePassage);
        while (Date.now() - waitStarted < 15000 && passageLinks.length === 0) {
          await sleep(300);
          allLinks = collectLinks();
          passageLinks = allLinks.filter(link => link.isBiblePassage);
        }
        const candidateSelectors = [
          'main', '[role="main"]', '[role="tabpanel"]', '.tab-pane',
          '[id*="search" i]', '[class*="search" i]',
          '[id*="result" i]', '[class*="result" i]',
          '[id*="verse" i]', '[class*="verse" i]'
        ];
        const resultAreas = Array.from(document.querySelectorAll(candidateSelectors.join(',')))
          .map(element => ({
            tag: element.tagName, id: element.id || '',
            className: String(element.className || '').slice(0, 200),
            role: element.getAttribute('role') || '',
            visible: !!(element.getClientRects().length),
            text: clean(element.innerText || element.textContent),
            html: (element.innerHTML || '').slice(0, 5000)
          }))
          .filter(item => item.text || item.html)
          .slice(0, 80);
        const frames = Array.from(document.querySelectorAll('iframe')).map(frame => {
          let sameOrigin = false, frameText = '', frameLinks = [];
          try {
            const doc = frame.contentDocument;
            if (doc) {
              sameOrigin = true;
              frameText = clean(doc.body?.innerText);
              frameLinks = Array.from(doc.querySelectorAll('a[href]')).map(a => ({
                text: clean(a.innerText || a.textContent), href: a.href,
                isBiblePassage: passagePath(a.href)
              })).filter(link => link.isBiblePassage).slice(0, 100);
            }
          } catch {}
          return {
            src: frame.src || '', title: frame.title || '', name: frame.name || '',
            sameOrigin, text: frameText, passageLinks: frameLinks
          };
        });
        const resourceUrls = performance.getEntriesByType('resource')
          .map(entry => entry.name)
          .filter(url => /search|result|verse|ajax|api|criteria/i.test(url))
          .slice(-150);
        const bodyText = document.body?.innerText || '';
        return {
          title: document.title, bodyText: bodyText.slice(0, 30000),
          cookieNoticeDismissed, controls: controlDetails,
          resultWaitMs: Date.now() - waitStarted,
          passageLinks, passageLinkCount: passageLinks.length,
          resultAreas, frames, resourceUrls,
          formControls: Array.from(document.querySelectorAll('input, select, textarea')).map(el => ({
            tag: el.tagName, id: el.id || '', name: el.name || '',
            value: el.value || '', type: el.type || ''
          })).slice(0, 100),
          documentHtml: (document.documentElement?.outerHTML || '').slice(0, 100000),
          hasNoResultsText: /no results|no verses found|0 results/i.test(bodyText)
        };
      }
    });
    const frameResults = (injected || []).map(item => ({
      frameId: item.frameId,
      ...(item.result || {})
    }));
    return {
      pageFound: true, pageUrl: tab.url, tabStatus: tab.status,
      frameResults,
      ...(frameResults[0] || { inspectionError: 'No page result returned by chrome.scripting.executeScript' })
    };
  }, tabId).catch(error => ({ pageFound: false, inspectionError: String(error) }));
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


// 24 independent Criteria Search investigations; workflow runs this spec with one worker.
const statements = loadStatements();
const RESULTS_DIR = path.join(ROOT, 'test-results');
const REPORT_PATH = path.join(RESULTS_DIR, 'holy-spirit-criteria-search-investigation.json');
const CHECKPOINT_PATH = path.join(RESULTS_DIR, 'holy-spirit-criteria-search-investigation.jsonl');
const auditResults = new Map();
fs.mkdirSync(RESULTS_DIR, { recursive: true });
if (!fs.existsSync(CHECKPOINT_PATH)) fs.writeFileSync(CHECKPOINT_PATH, '');
for (const line of fs.readFileSync(CHECKPOINT_PATH, 'utf8').split(/\r?\n/)) {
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
    passageContentCaptured: results.filter(row => row.resultCaptureStatus === 'PASSAGE_CONTENT_CAPTURED').length,
    searchPageOnly: results.filter(row => row.resultCaptureStatus === 'SEARCH_PAGE_ONLY').length,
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
    process.stdout.write('[CRITERIA ' + item.number + '/' + statements.length + '] START\n');
    let destination = '';
    let destinationTabId = null;
    let destinationEvidence = null;
    let status = 'NO_DESTINATION';
    let resultCaptureStatus = 'NOT_INSPECTED';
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
        const evidenceFrames = destinationEvidence?.frameResults || [];
        const hasPassageLinks = evidenceFrames.some(frame => (frame.passageLinkCount || 0) > 0);
        const hasPassageText = evidenceFrames.some(frame =>
          /\b(?:Genesis|Exodus|Matthew|Mark|Luke|John|Romans|Ephesians|Galatians|Philippians|Colossians|Thessalonians|Timothy|Titus|Hebrews|James|Peter|Jude|Revelation)\s+\d+[:.]\d+\b/i.test(frame.bodyText || '')
        );
        resultCaptureStatus = hasPassageLinks || hasPassageText ? 'PASSAGE_CONTENT_CAPTURED' : 'SEARCH_PAGE_ONLY';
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
      resultCaptureStatus,
      error,
      durationMs: Date.now() - startedAt,
      note: destination
        ? 'Destination captured. Exact KJV passage URLs, visible result areas, nested frames, form controls, resource URLs, and a bounded DOM snapshot were recorded. SEARCH_PAGE_ONLY means no actual passage content was found.'
        : status === 'TEST_ERROR'
          ? 'Execution error for this individual point; inspect the error field.'
          : 'No new BLB tab was observed within 12 seconds after executing the page-selection action.'
    };
    auditResults.set(item.number, result);
    fs.appendFileSync(CHECKPOINT_PATH, JSON.stringify(result) + '\n');
    const report = writeCumulativeReport();
    process.stdout.write('[CRITERIA ' + item.number + '/' + statements.length + '] DONE ' + status +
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


// Separate real-BLB Criteria Search query refinement tests; the original
const CRITERIA_OUTPUT_DIR = path.join(ROOT, 'test-results');
const CRITERIA_JSONL_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-kjv-criteria-refinement.jsonl');
const CRITERIA_REPORT_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-kjv-criteria-refinement.json');

// full-statement selection tests above remain independently selectable.
// Candidate searches use concise KJV wording from the cited passages.
// These are retrieval candidates, not doctrinal conclusions.
const CASES = [
  { point: 10, query: 'baptized into Jesus Christ', refs: ['Romans 6:3'], reason: 'Exact KJV phrase in the cited verse.' },
  { point: 14, query: 'raised up Jesus from the dead', refs: ['Romans 8:11'], reason: 'KJV wording connecting the indwelling Spirit with resurrection.' },
  { point: 16, query: 'old man is crucified', refs: ['Romans 6:6'], reason: 'Exact KJV wording.' },
  { point: 25, query: 'Spirit is life', refs: ['Romans 8:10'], reason: 'Exact KJV wording in one cited passage.' },
  { point: 43, query: 'higher powers', refs: ['Romans 13:1-7'], reason: 'Distinctive KJV wording in the cited instruction.' },
  { point: 51, query: 'comfort of the scriptures', refs: ['Romans 15:4'], reason: 'Exact KJV wording.' },
  { point: 62, query: 'raised up the Lord', refs: ['1 Corinthians 6:14', '2 Corinthians 4:14'], reason: 'KJV wording in the primary cited passage; second reference to be checked separately.' },
  { point: 68, query: 'pray with the spirit', refs: ['1 Corinthians 14:15', 'Ephesians 6:18'], reason: 'Exact KJV wording in the primary cited passage.' },
  { point: 110, query: 'spiritual blessings', refs: ['Ephesians 1:3', 'Ephesians 1:13'], reason: 'Distinctive KJV wording; do not infer the Spirit is the means in verse 3.' },
  { point: 120, query: 'holy temple in the Lord', refs: ['Ephesians 2:21-22'], reason: 'KJV wording in the cited passage.' },
  { point: 128, query: 'rooted and grounded in love', refs: ['Ephesians 3:16-18', 'Colossians 2:7'], reason: 'KJV wording in the cited prayer.' },
  { point: 131, query: 'exceeding abundantly above', refs: ['Ephesians 3:20'], reason: 'Exact KJV wording.' },
  { point: 135, query: 'edifying of itself in love', refs: ['Ephesians 4:16'], reason: 'KJV wording in the cited passage.' },
  { point: 136, query: 'put off the old man', refs: ['Ephesians 4:22-24', 'Colossians 3:8-10'], reason: 'KJV wording in the primary cited instruction.' },
  { point: 143, query: 'strong in the Lord', refs: ['Ephesians 6:10', 'Philippians 4:13'], reason: 'Exact KJV wording in the primary cited passage.' },
  { point: 156, query: 'mind be in you', refs: ['Philippians 2:5', '1 Thessalonians 5:13'], reason: 'KJV wording from Philippians 2:5.' },
  { point: 173, query: 'by him all things consist', refs: ['Colossians 1:16-17', 'Job 26:13', 'Genesis 1:2', 'Luke 1:35'], reason: 'Exact KJV wording in Colossians 1:17.' },
  { point: 175, query: 'holy and unblameable', refs: ['Colossians 1:22', '1 Thessalonians 3:13'], reason: 'KJV wording in the primary cited passage.' },
  { point: 185, query: 'mystery of Christ', refs: ['Colossians 4:3-4', '1 Thessalonians 1:8'], reason: 'Distinctive KJV wording in the primary cited passage.' },
  { point: 187, query: 'speech be alway with grace', refs: ['Colossians 4:6', 'Ephesians 4:15', 'Titus 3:2'], reason: 'KJV wording in the primary cited instruction.' },
  { point: 190, query: 'life and immortality', refs: ['2 Timothy 1:10', '1 Thessalonians 1:5'], reason: 'Exact KJV wording in the primary cited passage.' },
  { point: 229, query: 'stir up the gift', refs: ['2 Timothy 1:6'], reason: 'KJV wording; corrected reference.' },
  { point: 239, query: 'perilous times shall come', refs: ['2 Timothy 3:1-14', '2 Timothy 4:1-5'], reason: 'Exact KJV wording in the primary cited passage.' },
  { point: 250, query: 'thoughts and intents of the heart', refs: ['Hebrews 4:12'], reason: 'Exact KJV wording for the discerner image; other images need separate queries.' }
];

fs.mkdirSync(CRITERIA_OUTPUT_DIR, { recursive: true });
if (!fs.existsSync(CRITERIA_JSONL_PATH)) fs.writeFileSync(CRITERIA_JSONL_PATH, '');

function passageLinks(frame) {
  return frame.locator('a[href]').evaluateAll(anchors => anchors.map(anchor => {
    const url = new URL(anchor.href, location.href);
    return {
      text: (anchor.innerText || anchor.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 240),
      href: url.href,
      isKjvPassage: /(^|\.)blueletterbible\.org$/i.test(url.hostname) &&
        /^\/kjv\/[a-z0-9]{2,5}\/\d+\/\d+(?:-\d+)?(?:\/s_\d+)?\/?$/i.test(url.pathname)
    };
  })).then(rows => rows.filter(row => row.isKjvPassage));
}

function passageLinksFromHtml(html, baseUrl) {
  const links = [];
  const anchorPattern = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of String(html || '').matchAll(anchorPattern)) {
    try {
      const url = new URL(match[1].replace(/&amp;/g, '&'), baseUrl);
      if (/(^|\.)blueletterbible\.org$/i.test(url.hostname) &&
          /^\/kjv\/[a-z0-9]{2,5}\/\d+\/\d+(?:-\d+)?(?:\/s_\d+)?\/?$/i.test(url.pathname)) {
        links.push({
          text: match[2].replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240),
          href: url.href,
          isKjvPassage: true,
          source: 'ajax-response'
        });
      }
    } catch {}
  }
  return links;
}

for (const item of CASES) {
  test('Criteria Search point ' + item.point + ': ' + item.query, async ({ page }, testInfo) => {
    assertKjvSearchClause(item.query, '24-point Criteria Search point ' + item.point);
    // Use a dedicated tab so this diagnostic cannot inherit a closed or repurposed fixture page.
    const searchPage = await page.context().newPage();
    test.setTimeout(60_000);
    const startedAt = Date.now();
    const ajaxResponses = [];
    const failedRequests = [];
    const responseTasks = [];

    searchPage.on('response', response => {
      const url = response.url();
      if (/mSearchTabs\.cfc|search.*result|criteria/i.test(url)) {
        responseTasks.push((async () => {
          let body = '';
          try { body = await response.text(); } catch (error) { body = '[response body unavailable: ' + String(error) + ']'; }
          ajaxResponses.push({
            url,
            status: response.status(),
            contentType: response.headers()['content-type'] || '',
            body: body.slice(0, 50000)
          });
        })());
      }
    });
    searchPage.on('requestfailed', request => {
      if (/mSearchTabs\.cfc|search.*result|criteria/i.test(request.url())) {
        failedRequests.push({ url: request.url(), error: request.failure()?.errorText || '' });
      }
    });

    const searchUrl = buildKjvCriteriaSearchUrl(item.query, 'Criteria Search candidate ' + (item.point || item.candidate));
    let navigationError = '';
    try {
      await searchPage.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await searchPage.waitForTimeout(10000);
    } catch (error) {
      navigationError = String(error?.stack || error);
    }
    await Promise.allSettled(responseTasks);

    const frames = [];
    for (const frame of searchPage.frames()) {
      try {
        frames.push({
          url: frame.url(),
          title: await frame.title().catch(() => ''),
          bodyText: (await frame.locator('body').innerText({ timeout: 3000 }).catch(() => '')).slice(0, 12000),
          passageLinks: await passageLinks(frame).catch(() => [])
        });
      } catch (error) {
        frames.push({ url: frame.url(), error: String(error) });
      }
    }
    const pageText = (await searchPage.locator('body').innerText().catch(() => '')).slice(0, 30000);
    const pageLinks = await passageLinks(searchPage.mainFrame()).catch(() => []);
    const noResultsText = /no results|0 results|no verses found|no matches/i.test(pageText) ||
      ajaxResponses.some(item => /no results|0 results|no verses found|no matches/i.test(item.body));
    const ajaxPassageLinks = ajaxResponses.flatMap(response => passageLinksFromHtml(response.body, response.url));
    const allPassageLinks = [...pageLinks, ...frames.flatMap(frame => frame.passageLinks || []), ...ajaxPassageLinks];
    const result = {
      point: item.point,
      query: item.query,
      citedReferences: item.refs,
      rationale: item.reason,
      searchUrl,
      finalUrl: searchPage.url(),
      title: await searchPage.title().catch(() => ''),
      navigationError,
      status: navigationError ? 'NAVIGATION_ERROR' :
        allPassageLinks.length ? 'PASSAGE_LINKS_CAPTURED' :
        noResultsText ? 'ZERO_RESULTS_CONFIRMED' :
        ajaxResponses.length ? 'AJAX_CAPTURED_NO_PASSAGE_LINKS' : 'SEARCH_PAGE_ONLY',
      pageText,
      pagePassageLinks: pageLinks,
      ajaxPassageLinks,
      frames,
      ajaxResponses,
      failedRequests,
      durationMs: Date.now() - startedAt
    };

    fs.appendFileSync(CRITERIA_JSONL_PATH, JSON.stringify(result) + '\n');
    const existing = fs.readFileSync(CRITERIA_JSONL_PATH, 'utf8').split(/\r?\n/).filter(Boolean)
      .map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
    const latest = new Map();
    for (const row of existing) latest.set(row.point, row);
    const results = Array.from(latest.values()).sort((a, b) => a.point - b.point);
    const report = {
      test: '24-point-kjv-criteria-search-query-refinement',
      diagnosticOnly: true,
      total: CASES.length,
      processed: results.length,
      zeroResults: results.filter(row => row.status === 'ZERO_RESULTS_CONFIRMED').length,
      passageLinksCaptured: results.filter(row => row.status === 'PASSAGE_LINKS_CAPTURED').length,
      ajaxCapturedNoPassageLinks: results.filter(row => row.status === 'AJAX_CAPTURED_NO_PASSAGE_LINKS').length,
      searchPageOnly: results.filter(row => row.status === 'SEARCH_PAGE_ONLY').length,
      navigationErrors: results.filter(row => row.status === 'NAVIGATION_ERROR').length,
      results
    };
    const temp = CRITERIA_REPORT_PATH + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(report, null, 2));
    fs.renameSync(temp, CRITERIA_REPORT_PATH);

    process.stdout.write('[KJV CRITERIA ' + item.point + '/' + CASES.length + '] ' +
      result.status + ' — ' + item.query + '\n');
    await testInfo.attach('point-' + item.point + '-criteria-search.json', {
      body: JSON.stringify(result, null, 2),
      contentType: 'application/json'
    });
    await searchPage.close().catch(() => {});
  });
}


// Supplementary reference checks. These cases do not replace or rerun CASES above.
// Every cited reference is independent, with append-only checkpoints separate from the original 24.
const SUPPLEMENTARY_CASES = [
  { id: "supp-01", point: 10, reference: "Galatians 2:20", query: "I am crucified with Christ" },
  { id: "supp-02", point: 14, reference: "Romans 6:4", query: "walk in newness of life" },
  { id: "supp-03", point: 14, reference: "Colossians 2:12", query: "risen with him through the faith" },
  { id: "supp-04", point: 16, reference: "Galatians 2:20", query: "I am crucified with Christ" },
  { id: "supp-05", point: 25, reference: "Romans 8:6", query: "to be spiritually minded is life and peace" },
  { id: "supp-06", point: 25, reference: "2 Corinthians 3:6", query: "the spirit giveth life" },
  { id: "supp-07", point: 25, reference: "Galatians 6:8", query: "of the Spirit reap life everlasting" },
  { id: "supp-08", point: 43, reference: "Romans 13:2", query: "resisteth the ordinance of God" },
  { id: "supp-09", point: 43, reference: "Romans 13:3-4", query: "minister of God to thee for good" },
  { id: "supp-10", point: 43, reference: "Romans 13:5-6", query: "not only for wrath but also for conscience sake" },
  { id: "supp-11", point: 43, reference: "Romans 13:7", query: "render therefore to all their dues" },
  { id: "supp-12", point: 43, reference: "Titus 3:1", query: "be subject to principalities and powers" },
  { id: "supp-13", point: 51, reference: "1 Thessalonians 1:10", query: "wait for his Son from heaven" },
  { id: "supp-14", point: 51, reference: "1 Thessalonians 3:7", query: "comforted over you in all our affliction" },
  { id: "supp-15", point: 51, reference: "2 Thessalonians 2:17", query: "comfort your hearts" },
  { id: "supp-16", point: 51, reference: "2 Thessalonians 3:5", query: "direct your hearts into the love of God" },
  { id: "supp-17", point: 68, reference: "Ephesians 6:18", query: "praying always with all prayer and supplication in the Spirit" },
  { id: "supp-18", point: 110, reference: "Ephesians 1:13", query: "sealed with that holy Spirit of promise" },
  { id: "supp-19", point: 120, reference: "Ephesians 2:22", query: "habitation of God through the Spirit" },
  { id: "supp-20", point: 128, reference: "Colossians 2:7", query: "rooted and built up in him" },
  { id: "supp-21", point: 135, reference: "Ephesians 4:3", query: "unity of the Spirit in the bond of peace" },
  { id: "supp-22", point: 136, reference: "Ephesians 4:23-24", query: "renewed in the spirit of your mind" },
  { id: "supp-23", point: 136, reference: "Colossians 3:8", query: "put off all these" },
  { id: "supp-24", point: 136, reference: "Colossians 3:10", query: "put on the new man" },
  { id: "supp-25", point: 143, reference: "Philippians 4:13", query: "through Christ which strengtheneth me" },
  { id: "supp-26", point: 156, reference: "1 Thessalonians 5:13", query: "esteem them very highly in love" },
  { id: "supp-27", point: 173, reference: "Job 26:13", query: "by his spirit he hath garnished the heavens" },
  { id: "supp-28", point: 173, reference: "Genesis 1:2", query: "the Spirit of God moved upon the face of the waters" },
  { id: "supp-29", point: 173, reference: "Luke 1:35", query: "the Holy Ghost shall come upon thee" },
  { id: "supp-30", point: 175, reference: "1 Thessalonians 3:13", query: "unblameable in holiness before God" },
  { id: "supp-31", point: 185, reference: "1 Thessalonians 1:8", query: "from you sounded out the word of the Lord" },
  { id: "supp-32", point: 187, reference: "Ephesians 4:15", query: "speaking the truth in love" },
  { id: "supp-33", point: 187, reference: "Titus 3:2", query: "speak evil of no man" },
  { id: "supp-34", point: 190, reference: "1 Thessalonians 1:5", query: "our gospel came not unto you in word only" },
  { id: "supp-35", point: 239, reference: "2 Timothy 4:2-5", query: "preach the word" },
  { id: "supp-36", point: 250, reference: "Jeremiah 23:29", query: "Is not my word like as a fire" },
  { id: "supp-37", point: 250, reference: "2 Corinthians 3:18", query: "beholding as in a glass the glory of the Lord" },
  { id: "supp-38", point: 250, reference: "James 1:25", query: "looketh into the perfect law of liberty" },
  { id: "supp-39", point: 250, reference: "Ephesians 5:26", query: "washing of water by the word" },
  { id: "supp-40", point: 250, reference: "Psalm 119:11", query: "Thy word have I hid in mine heart" },
  { id: "supp-41", point: 250, reference: "John 15:3", query: "clean through the word" },
  { id: "supp-42", point: 250, reference: "Luke 8:11", query: "The seed is the word of God" },
  { id: "supp-43", point: 250, reference: "1 Peter 1:23", query: "of incorruptible by the word of God" },
  { id: "supp-44", point: 250, reference: "Psalm 19:1-6", query: "In them hath he set a tabernacle for the sun" },
  { id: "supp-45", point: 250, reference: "Isaiah 55:10-11", query: "so shall my word be that goeth forth out of my mouth" },
  { id: "supp-46", point: 250, reference: "Job 23:12", query: "more than my necessary food" },
  { id: "supp-47", point: 250, reference: "1 Corinthians 3:2 (milk)", query: "I have fed you with milk" },
  { id: "supp-48", point: 250, reference: "Hebrews 5:12-13", query: "need of milk" },
  { id: "supp-49", point: 250, reference: "Deuteronomy 8:3", query: "man doth not live by bread only" },
  { id: "supp-50", point: 250, reference: "Isaiah 55:1-2", query: "eat ye that which is good" },
  { id: "supp-51", point: 250, reference: "Hebrews 5:14", query: "strong meat belongeth to them that are of full age" },
  { id: "supp-52", point: 250, reference: "Psalm 19:10 (honey)", query: "sweeter also than honey" },
  { id: "supp-53", point: 250, reference: "Psalm 19:10 (gold)", query: "more to be desired are they than gold" },
  { id: "supp-54", point: 250, reference: "Psalm 119:72", query: "better unto me than thousands of gold and silver" },
  { id: "supp-55", point: 250, reference: "Psalm 119:105", query: "Thy word is a lamp unto my feet" },
  { id: "supp-56", point: 250, reference: "Proverbs 6:23", query: "the commandment is a lamp" },
  { id: "supp-57", point: 250, reference: "2 Corinthians 4:6", query: "light of the knowledge of the glory of God" },
  { id: "supp-58", point: 250, reference: "2 Peter 1:19", query: "a light that shineth in a dark place" },
  { id: "supp-59", point: 250, reference: "Ephesians 6:17", query: "sword of the Spirit which is the word of God" },
  { id: "supp-60", point: 250, reference: "Revelation 19:15", query: "out of his mouth goeth a sharp sword" },
  { id: "supp-61", point: 250, reference: "Jeremiah 20:9", query: "his word was in mine heart as a burning fire" },
  { id: "supp-62", point: 250, reference: "Psalm 39:3", query: "while I was musing the fire burned" }
];
const SUPPLEMENTARY_JSONL_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-supplementary-criteria-search.jsonl');
const SUPPLEMENTARY_REPORT_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-supplementary-criteria-search.json');

fs.mkdirSync(CRITERIA_OUTPUT_DIR, { recursive: true });
if (!fs.existsSync(SUPPLEMENTARY_JSONL_PATH)) fs.writeFileSync(SUPPLEMENTARY_JSONL_PATH, '');

for (const item of SUPPLEMENTARY_CASES) {
  test('Supplementary Criteria Search point ' + item.point + ' [' + item.reference + ']: ' + item.query, async ({ page }, testInfo) => {
    assertKjvSearchClause(item.query, 'supplementary reference ' + item.reference);
    const searchPage = await page.context().newPage();
    test.setTimeout(60_000);
    const startedAt = Date.now();
    const ajaxResponses = [];
    const failedRequests = [];
    const responseTasks = [];

    searchPage.on('response', response => {
      const url = response.url();
      if (/mSearchTabs\.cfc|search.*result|criteria/i.test(url)) {
        responseTasks.push((async () => {
          let body = '';
          try { body = await response.text(); } catch (error) { body = '[response body unavailable: ' + String(error) + ']'; }
          ajaxResponses.push({
            url,
            status: response.status(),
            contentType: response.headers()['content-type'] || '',
            body: body.slice(0, 50000)
          });
        })());
      }
    });
    searchPage.on('requestfailed', request => {
      if (/mSearchTabs\.cfc|search.*result|criteria/i.test(request.url())) {
        failedRequests.push({ url: request.url(), error: request.failure()?.errorText || '' });
      }
    });

    const searchUrl = buildKjvCriteriaSearchUrl(item.query, 'Criteria Search candidate ' + (item.point || item.candidate));
    let navigationError = '';
    try {
      await searchPage.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await searchPage.waitForTimeout(10000);
    } catch (error) {
      navigationError = String(error?.stack || error);
    }
    await Promise.allSettled(responseTasks);

    const frames = [];
    for (const frame of searchPage.frames()) {
      try {
        frames.push({
          url: frame.url(),
          title: await frame.title().catch(() => ''),
          bodyText: (await frame.locator('body').innerText({ timeout: 3000 }).catch(() => '')).slice(0, 12000),
          passageLinks: await passageLinks(frame).catch(() => [])
        });
      } catch (error) {
        frames.push({ url: frame.url(), error: String(error) });
      }
    }
    const pageText = (await searchPage.locator('body').innerText().catch(() => '')).slice(0, 30000);
    const pageLinks = await passageLinks(searchPage.mainFrame()).catch(() => []);
    const noResultsText = /no results|0 results|no verses found|no matches/i.test(pageText) ||
      ajaxResponses.some(item => /no results|0 results|no verses found|no matches/i.test(item.body));
    const ajaxPassageLinks = ajaxResponses.flatMap(response => passageLinksFromHtml(response.body, response.url));
    const allPassageLinks = [...pageLinks, ...frames.flatMap(frame => frame.passageLinks || []), ...ajaxPassageLinks];
    const result = {
      caseId: item.id,
      point: item.point,
      reference: item.reference,
      query: item.query,
      searchUrl,
      finalUrl: searchPage.url(),
      title: await searchPage.title().catch(() => ''),
      navigationError,
      status: navigationError ? 'NAVIGATION_ERROR' :
        allPassageLinks.length ? 'PASSAGE_LINKS_CAPTURED' :
        noResultsText ? 'ZERO_RESULTS_CONFIRMED' :
        ajaxResponses.length ? 'AJAX_CAPTURED_NO_PASSAGE_LINKS' : 'SEARCH_PAGE_ONLY',
      pageText,
      pagePassageLinks: pageLinks,
      ajaxPassageLinks,
      frames,
      ajaxResponses,
      failedRequests,
      durationMs: Date.now() - startedAt
    };

    fs.appendFileSync(SUPPLEMENTARY_JSONL_PATH, JSON.stringify(result) + '\n');
    const existing = fs.readFileSync(SUPPLEMENTARY_JSONL_PATH, 'utf8').split(/\r?\n/).filter(Boolean)
      .map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
    const latest = new Map();
    for (const row of existing) latest.set(row.caseId, row);
    const results = Array.from(latest.values()).sort((a, b) => a.point - b.point || a.caseId.localeCompare(b.caseId));
    const report = {
      test: 'supplementary-holy-spirit-kjv-criteria-search',
      diagnosticOnly: true,
      original24EvidenceReplaced: false,
      total: SUPPLEMENTARY_CASES.length,
      processed: results.length,
      zeroResults: results.filter(row => row.status === 'ZERO_RESULTS_CONFIRMED').length,
      passageLinksCaptured: results.filter(row => row.status === 'PASSAGE_LINKS_CAPTURED').length,
      ajaxCapturedNoPassageLinks: results.filter(row => row.status === 'AJAX_CAPTURED_NO_PASSAGE_LINKS').length,
      searchPageOnly: results.filter(row => row.status === 'SEARCH_PAGE_ONLY').length,
      navigationErrors: results.filter(row => row.status === 'NAVIGATION_ERROR').length,
      results
    };
    const temp = SUPPLEMENTARY_REPORT_PATH + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(report, null, 2));
    fs.renameSync(temp, SUPPLEMENTARY_REPORT_PATH);

    process.stdout.write('[SUPPLEMENTARY KJV CRITERIA ' + item.id + ' ' + item.point + '/' + SUPPLEMENTARY_CASES.length + '] ' +
      result.status + ' — ' + item.reference + ' — ' + item.query + '\n');
    await testInfo.attach(item.id + '-criteria-search.json', {
      body: JSON.stringify(result, null, 2),
      contentType: 'application/json'
    });
    await searchPage.close().catch(() => {});
  });
}


// Candidate inventory searches: test every non-exact candidate phrase against the
// live BLB KJV Criteria Search. The existing five exact phrase matches remain
// covered by the original 24/62 evidence and are deliberately not duplicated.
// Each candidate is an independent test with an append-only JSONL checkpoint.
function parseCandidateCsv(input) {
  const rows = [];
  let row = [], value = '', quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        value += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ',') {
      row.push(value);
      value = '';
    } else if (character === '\n') {
      row.push(value.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      value = '';
    } else {
      value += character;
    }
  }
  if (value || row.length) {
    row.push(value.replace(/\r$/, ''));
    rows.push(row);
  }
  const headers = rows.shift() || [];
  return rows.filter(values => values.some(item => item !== '')).map(values =>
    Object.fromEntries(headers.map((header, index) => [header, values[index] || '']))
  );
}

const CANDIDATE_REGISTER_PATH = path.join(ROOT, 'docs', 'research', 'holy-spirit-136-candidate-register.csv');
const CANDIDATE_MAPPING_PATH = path.join(ROOT, 'docs', 'research', 'holy-spirit-136-context-mapping.csv');
const CANDIDATE_JSONL_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-136-candidate-criteria-search.jsonl');
const CANDIDATE_REPORT_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-136-candidate-criteria-search.json');
const candidateRegister = parseCandidateCsv(fs.readFileSync(CANDIDATE_REGISTER_PATH, 'utf8'));
const candidateMapping = parseCandidateCsv(fs.readFileSync(CANDIDATE_MAPPING_PATH, 'utf8'));
const mappingByCandidate = new Map(candidateMapping.map(row => [Number(row.candidate), row]));
const candidateCases = candidateRegister
  .map((row, index) => ({ ...row, candidate: index + 1 }))
  .filter(row => row.test_match_status !== 'Exact query match')
  .map(row => {
    const mapping = mappingByCandidate.get(row.candidate) || {};
    let query = row.phrase;
    let searchUrl = row.criteria_search_url || '';
    try {
      if (searchUrl) query = new URL(searchUrl).searchParams.get('Criteria') || query;
    } catch {}
    // A live search URL is constructed only inside the test after the KJV wording gate passes.
    searchUrl = '';
    return {
      candidate: row.candidate,
      phrase: row.phrase,
      query,
      searchUrl,
      legacySourcePoint: row.source_point,
      revisedPoint: mapping.revised_point || 'UNMAPPED — REASSIGN',
      sourceContext: row.source_context,
      qualityStatus: row.quality_status
    };
  });

fs.mkdirSync(CRITERIA_OUTPUT_DIR, { recursive: true });
if (!fs.existsSync(CANDIDATE_JSONL_PATH)) fs.writeFileSync(CANDIDATE_JSONL_PATH, '');
const candidateAuditResults = new Map();
for (const line of fs.readFileSync(CANDIDATE_JSONL_PATH, 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue;
  try {
    const saved = JSON.parse(line);
    candidateAuditResults.set(saved.candidate, saved);
  } catch {}
}

function writeCandidateCumulativeReport() {
  const results = Array.from(candidateAuditResults.values()).sort((a, b) => a.candidate - b.candidate);
  const report = {
    test: 'holy-spirit-136-non-exact-candidate-criteria-search',
    diagnosticOnly: true,
    candidateSource: 'docs/research/holy-spirit-136-candidate-register.csv',
    mappingSource: 'docs/research/holy-spirit-136-context-mapping.csv',
    totalCandidates: candidateCases.length,
    exactPhraseMatchesExcluded: candidateRegister.length - candidateCases.length,
    registeredAsIndividualTests: true,
    processed: results.length,
    passageLinksCaptured: results.filter(row => row.status === 'PASSAGE_LINKS_CAPTURED').length,
    zeroResults: results.filter(row => row.status === 'ZERO_RESULTS_CONFIRMED').length,
    ajaxCapturedNoPassageLinks: results.filter(row => row.status === 'AJAX_CAPTURED_NO_PASSAGE_LINKS').length,
    searchTextCapturedNoLinks: results.filter(row => row.status === 'SEARCH_TEXT_CAPTURED_NO_LINKS').length,
    searchPageOnly: results.filter(row => row.status === 'SEARCH_PAGE_ONLY').length,
    navigationErrors: results.filter(row => row.status === 'NAVIGATION_ERROR').length,
    testErrors: results.filter(row => row.status === 'TEST_ERROR').length,
    results
  };
  const temporaryPath = CANDIDATE_REPORT_PATH + '.tmp';
  fs.writeFileSync(temporaryPath, JSON.stringify(report, null, 2));
  fs.renameSync(temporaryPath, CANDIDATE_REPORT_PATH);
  return report;
}

const COMPLETED_CANDIDATE_STATUSES = new Set([
  'PASSAGE_LINKS_CAPTURED',
  'ZERO_RESULTS_CONFIRMED',
  'AJAX_CAPTURED_NO_PASSAGE_LINKS',
  'SEARCH_TEXT_CAPTURED_NO_LINKS'
]);

for (const item of candidateCases) {
  test('Supplementary Criteria Search point candidate ' + item.candidate + ': ' + item.query, async ({ page, request }, testInfo) => {
    if (!isKjvSearchClause(item.query)) {
      test.skip(true, 'NON_KJV_WORDING_REJECTED: historical candidate phrase is not a contiguous KJV clause; preserve old evidence but do not submit it again.');
    }
    assertKjvSearchClause(item.query, '136-candidate ' + item.candidate);
    item.searchUrl = buildKjvCriteriaSearchUrl(item.query, '136-candidate ' + item.candidate);
    test.setTimeout(60_000);
    const prior = candidateAuditResults.get(item.candidate);
    test.skip(
      !!prior && COMPLETED_CANDIDATE_STATUSES.has(prior.status),
      'Candidate already has a completed, preserved BLB search checkpoint.'
    );

    const searchPage = await page.context().newPage();
    const startedAt = Date.now();
    const ajaxResponses = [];
    const failedRequests = [];
    const responseTasks = [];
    let navigationError = '';
    let status = 'SEARCH_PAGE_ONLY';
    let result = null;

    try {
      searchPage.on('response', response => {
        const url = response.url();
        if (/mSearchTabs\.cfc|search.*result|criteria/i.test(url)) {
          responseTasks.push((async () => {
            let body = '';
            try {
              body = await response.text();
            } catch (error) {
              body = '[response body unavailable: ' + String(error) + ']';
            }
            ajaxResponses.push({
              url,
              status: response.status(),
              contentType: response.headers()['content-type'] || '',
              body: body.slice(0, 50000)
            });
          })());
        }
      });
      searchPage.on('requestfailed', request => {
        if (/mSearchTabs\.cfc|search.*result|criteria/i.test(request.url())) {
          failedRequests.push({ url: request.url(), error: request.failure()?.errorText || '' });
        }
      });

      // Separate BLB reachability from Chromium page-navigation behavior.
      // The API request is a diagnostic only; it never supplies search-result
      // evidence. A browser navigation timeout must not be misreported as a
      // Criteria result or a KJV wording failure.
      let httpPreflight = null;
      try {
        const response = await request.get(item.searchUrl, { timeout: 15000 });
        httpPreflight = {
          ok: response.ok(),
          status: response.status(),
          url: response.url(),
          contentType: response.headers()['content-type'] || ''
        };
      } catch (error) {
        httpPreflight = { ok: false, error: String(error?.stack || error) };
      }

      try {
        await searchPage.goto(item.searchUrl, { waitUntil: 'commit', timeout: 15000 });
      } catch (error) {
        navigationError = String(error?.stack || error);
      }
      if (!navigationError) await searchPage.waitForTimeout(5000);
      await Promise.allSettled(responseTasks);

      const frames = [];
      for (const frame of searchPage.frames()) {
        try {
          frames.push({
            url: frame.url(),
            title: await frame.title().catch(() => ''),
            bodyText: (await frame.locator('body').innerText({ timeout: 3000 }).catch(() => '')).slice(0, 12000),
            passageLinks: await passageLinks(frame).catch(() => [])
          });
        } catch (error) {
          frames.push({ url: frame.url(), error: String(error) });
        }
      }
      const pageText = (await searchPage.locator('body').innerText().catch(() => '')).slice(0, 30000);
      const pageLinks = await passageLinks(searchPage.mainFrame()).catch(() => []);
      const noResultsText = /no results|0 results|no verses found|no matches/i.test(pageText) ||
        ajaxResponses.some(item => /no results|0 results|no verses found|no matches/i.test(item.body));
      const ajaxPassageLinks = ajaxResponses.flatMap(response => passageLinksFromHtml(response.body, response.url));
      const allPassageLinks = [...pageLinks, ...frames.flatMap(frame => frame.passageLinks || []), ...ajaxPassageLinks];
      const hasSearchText = !!pageText.trim() || frames.some(frame => !!(frame.bodyText || '').trim()) ||
        ajaxResponses.some(response => !!(response.body || '').trim());

      // Captured result evidence takes precedence over a navigation warning:
      // a late navigation event must not erase valid page/AJAX evidence.
      status = allPassageLinks.length ? 'PASSAGE_LINKS_CAPTURED' :
        noResultsText ? 'ZERO_RESULTS_CONFIRMED' :
        ajaxResponses.length ? 'AJAX_CAPTURED_NO_PASSAGE_LINKS' :
        hasSearchText ? 'SEARCH_TEXT_CAPTURED_NO_LINKS' :
        navigationError ? 'NAVIGATION_ERROR' : 'SEARCH_PAGE_ONLY';

      result = {
        candidate: item.candidate,
        phrase: item.phrase,
        query: item.query,
        legacySourcePoint: item.legacySourcePoint,
        revisedPoint: item.revisedPoint,
        qualityStatus: item.qualityStatus,
        sourceContext: item.sourceContext,
        searchUrl: item.searchUrl,
        finalUrl: searchPage.url(),
        title: await searchPage.title().catch(() => ''),
        navigationError,
        httpPreflight,
        status,
        pageText,
        pagePassageLinks: pageLinks,
        ajaxPassageLinks,
        frames,
        ajaxResponses,
        failedRequests,
        durationMs: Date.now() - startedAt
      };
    } catch (error) {
      status = 'TEST_ERROR';
      result = {
        candidate: item.candidate,
        phrase: item.phrase,
        query: item.query,
        legacySourcePoint: item.legacySourcePoint,
        revisedPoint: item.revisedPoint,
        sourceContext: item.sourceContext,
        searchUrl: item.searchUrl,
        navigationError: String(error?.stack || error),
        httpPreflight,
        status,
        ajaxResponses,
        failedRequests,
        durationMs: Date.now() - startedAt
      };
    } finally {
      if (result) {
        fs.appendFileSync(CANDIDATE_JSONL_PATH, JSON.stringify(result) + '\n');
        candidateAuditResults.set(item.candidate, result);
        const report = writeCandidateCumulativeReport();
        process.stdout.write('[CANDIDATE CRITERIA ' + item.candidate + '/' + candidateCases.length + '] ' +
          result.status + ' — ' + item.query + ' — processed=' + report.processed + '/' + report.totalCandidates + '\n');
        await testInfo.attach('candidate-' + String(item.candidate).padStart(3, '0') + '-criteria-search.json', {
          body: JSON.stringify(result, null, 2),
          contentType: 'application/json'
        });
      }
      await searchPage.close().catch(() => {});
    }

    expect(status, 'Candidate ' + item.candidate + ' search navigation should complete; result evidence is checkpointed.')
      .not.toBe('NAVIGATION_ERROR');
    expect(status, 'Candidate ' + item.candidate + ' should produce a recorded result or page text.')
      .not.toBe('SEARCH_PAGE_ONLY');
    expect(status, 'Candidate ' + item.candidate + ' should not end in an unrecorded test error.')
      .not.toBe('TEST_ERROR');
  });
}


// Pagination follow-up diagnostics for the seven candidate searches whose first
// result page reported additional pages. Capture the actual rendered controls and
// surrounding DOM so the next run can use the real BLB pagination mechanism.
const PAGINATED_CANDIDATE_SEARCHES = [
  { candidate: 13, query: 'sons of god', expectedVerses: 72, expectedPages: 2 },
  { candidate: 16, query: 'children of god', expectedVerses: 136, expectedPages: 3 },
  { candidate: 19, query: 'by jesus christ', expectedVerses: 57, expectedPages: 2 },
  { candidate: 24, query: 'lord jesus christ', expectedVerses: 105, expectedPages: 3 },
  { candidate: 39, query: 'day by day', expectedVerses: 116, expectedPages: 3 },
  { candidate: 43, query: 'fear of god', expectedVerses: 68, expectedPages: 2 },
  { candidate: 62, query: 'will of god', expectedVerses: 300, expectedPages: 6 }
];
const PAGINATION_DIAGNOSTIC_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-136-pagination-controls.jsonl');
if (!fs.existsSync(PAGINATION_DIAGNOSTIC_PATH)) fs.writeFileSync(PAGINATION_DIAGNOSTIC_PATH, '');

for (const item of PAGINATED_CANDIDATE_SEARCHES) {
  test('Pagination diagnostic candidate ' + item.candidate, async ({ page }, testInfo) => {
    test.skip(true,
      'Superseded by the bounded live first-page reconciliation; avoids repeated 30-second navigation retries and unnecessary continuation-link probing.');
    test.setTimeout(30000);
    const searchPage = await page.context().newPage();
    const searchUrl = buildKjvCriteriaSearchUrl(item.query, 'Criteria Search candidate ' + (item.point || item.candidate));
    let result;
    const navigationAttempts = [];
    const scriptResponses = [];
    const scriptResponseTasks = [];
    searchPage.on('response', response => {
      const url = response.url();
      if (/\/(?:searchPage|blbSearch|blbSearchAdvancedOptions|blb|blbProtoTypes)\.js(?:[?#]|$)|\/yui\/build\/(?:event-delegate|history)\//i.test(url)) {
        scriptResponseTasks.push((async () => {
          try {
            const body = await response.text();
            const terms = /Search Results Continued|pageLink|pageNum|pageCount|pageRange|pageNumber|pageIndex|resultPage|mSearchTabs|multiVerse|startRow|endRow|pagination|continued/i;
            const snippets = [];
            for (const match of body.matchAll(new RegExp(terms.source, 'gi'))) {
              const start = Math.max(0, match.index - 260);
              const end = Math.min(body.length, match.index + match[0].length + 420);
              const snippet = body.slice(start, end).replace(/\s+/g, ' ');
              if (!snippets.some(item => item.snippet === snippet)) snippets.push({ term: match[0], index: match.index, snippet });
              if (snippets.length >= 24) break;
            }
            scriptResponses.push({ url, status: response.status(), bodyLength: body.length, snippets });
          } catch (error) {
            scriptResponses.push({ url, status: response.status(), error: String(error?.message || error) });
          }
        })());
      }
    });
    try {
      let navigationSucceeded = false;
      for (let attempt = 1; attempt <= 3 && !navigationSucceeded; attempt += 1) {
        try {
          // Do not require DOMContentLoaded: BLB can keep subresources or frames busy.
          await searchPage.goto(searchUrl, { waitUntil: 'commit', timeout: 30000 });
          navigationSucceeded = true;
          navigationAttempts.push({ attempt, status: 'COMMITTED', url: searchPage.url() });
        } catch (error) {
          navigationAttempts.push({ attempt, status: 'ERROR', error: String(error?.message || error) });
          if (attempt === 3) throw error;
          // BLB occasionally stalls before committing the document response; retry
          // the same search URL rather than treating a transient network timeout as
          // a pagination or diagnostic-code failure.
          await searchPage.waitForTimeout(2000 * attempt);
        }
      }
      await searchPage.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(error => {
        navigationAttempts.push({ status: 'DOMCONTENTLOADED_TIMEOUT', error: String(error?.message || error) });
      });
      await searchPage.waitForTimeout(10000);
      await Promise.allSettled(scriptResponseTasks);
      const continuationClickTests = [];
      const directNavigationTests = [];
      let expectedSecondRange = '';
      for (const frame of searchPage.frames()) {
        try {
          const link = frame.locator('a[rel="s_primary_0_2"]').first();
          if (await link.count()) {
            const before = await frame.locator('body').innerText().catch(() => '');
            const inspectState = () => frame.evaluate(rel => {
              const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
              const visible = el => {
                if (!el) return false;
                const style = getComputedStyle(el);
                const rect = el.getBoundingClientRect();
                return style.display !== 'none' && style.visibility !== 'hidden' &&
                  Number(style.opacity || 1) > 0 && rect.width > 0 && rect.height > 0;
              };
              const anchor = document.querySelector('a[rel="' + rel + '"]');
              const ancestry = [];
              for (let el = anchor, depth = 0; el && depth < 9; el = el.parentElement, depth += 1) {
                const style = getComputedStyle(el);
                const rect = el.getBoundingClientRect();
                ancestry.push({
                  tag: el.tagName, id: el.id || '', className: String(el.className || '').slice(0, 180),
                  display: style.display, visibility: style.visibility, opacity: style.opacity,
                  width: Math.round(rect.width), height: Math.round(rect.height),
                  text: clean(el.innerText || el.textContent).slice(0, 320)
                });
              }
              const targets = Array.from(document.querySelectorAll('[id]'))
                .filter(el => el.id === rel || /^s_primary_0_/.test(el.id))
                .slice(0, 24)
                .map(el => {
                  const style = getComputedStyle(el);
                  const rect = el.getBoundingClientRect();
                  return {
                    id: el.id, tag: el.tagName, className: String(el.className || '').slice(0, 180),
                    display: style.display, visibility: style.visibility,
                    width: Math.round(rect.width), height: Math.round(rect.height),
                    text: clean(el.innerText || el.textContent).slice(0, 900)
                  };
                });
              const describeMethods = value => {
                if (!value) return null;
                const proto = Object.getPrototypeOf(value);
                const methods = {};
                for (const key of new Set([...Object.keys(value), ...Object.getOwnPropertyNames(proto || {})])) {
                  try {
                    const member = value[key];
                    if (typeof member === 'function') methods[key] = String(member).slice(0, 2600);
                  } catch (error) { methods[key] = 'READ_ERROR: ' + String(error?.message || error); }
                }
                return { type: typeof value, constructor: value.constructor?.name || '',
                  ownKeys: Object.keys(value).slice(0, 80),
                  prototypeKeys: Object.getOwnPropertyNames(proto || {}).slice(0, 100), methods };
              };
              const historyObjects = {
                History: describeMethods(window.History),
                yahooHistory: describeMethods(window.YAHOO?.util?.History),
                searchTabs: describeMethods(window.BLB?.Search?.mySearchTabs),
                badgesCalc: describeMethods(window.BLB?.Search?.badgesCalc),
                search: {
                  lastPrimaryTab: window.BLB?.Search?.lastPrimaryTab || '',
                  insertTabs: window.BLB?.Search?.insertTabs || '',
                  onClickHndlr: String(window.BLB?.Search?.onClickHndlr || '').slice(0, 5000)
                },
                hashchangeHandler: String(window.onhashchange || '').slice(0, 1200),
                historyState: (() => {
                  try { return { registeredModuleState: window.History?.getCurrentState?.('s') ?? null,
                    hash: location.hash }; }
                  catch (error) { return { error: String(error?.message || error), hash: location.hash }; }
                })(),
                displayedPage: (document.body?.innerText || '').match(/Page\s*\d+\s*\/\s*\d+/i)?.[0] || '',
                displayedRange: ((document.body?.innerText || '').match(/\(([1-3]?[A-Za-z]{2,3}\s+\d+:\d+\s*[–-]\s*[1-3]?[A-Za-z]{2,3}\s+\d+:\d+)\)/) || [])[1] || '',
                searchTerm: document.querySelector('#searchInputCriteria')?.value || ''
              };
              return {
                href: location.href, hash: location.hash, anchorFound: !!anchor,
                anchorVisible: visible(anchor), ancestry, targets, historyObjects,
                activeTabs: Array.from(document.querySelectorAll('[aria-selected="true"],.active,.selected'))
                  .filter(el => /primary|search|tab/i.test(String(el.id || '') + ' ' + String(el.className || '')))
                  .slice(0, 20)
                  .map(el => ({ tag: el.tagName, id: el.id || '', className: String(el.className || '').slice(0, 180), text: clean(el.innerText || el.textContent).slice(0, 240) }))
              };
            }, 's_primary_0_2');
            const beforeState = await inspectState();
            const linkInfo = await link.evaluate(el => ({ rel: el.getAttribute('rel'), text: (el.innerText || el.textContent || '').trim(), href: el.getAttribute('href'), outerHTML: el.outerHTML }));
            expectedSecondRange = linkInfo.text.replace(/^\s*\d+\.\s*/, '').replace(/\s+/g, ' ').trim();
            const dispatchResult = await link.evaluate(el => {
              const event = new MouseEvent('click', { bubbles: true, cancelable: true, view: window });
              const notCanceled = el.dispatchEvent(event);
              return { dispatched: true, notCanceled, defaultPrevented: event.defaultPrevented };
            });
            await frame.waitForTimeout(1500);
            const after = await frame.locator('body').innerText().catch(() => '');
            const afterState = await inspectState();
            continuationClickTests.push({
              frameUrl: frame.url(), link: linkInfo, dispatchResult, beforeState, afterState,
              beforeLength: before.length, afterLength: after.length,
              beforeMarker: (before.match(/Page\s*\d+\s*\/\s*\d+/i) || [])[0] || '',
              afterMarker: (after.match(/Page\s*\d+\s*\/\s*\d+/i) || [])[0] || '',
              afterDisplayedRange: (after.match(/\(([1-3]?[A-Za-z]{2,3}\s+\d+:\d+\s*[–-]\s*[1-3]?[A-Za-z]{2,3}\s+\d+:\d+)\)/) || [])[1] || '',
              afterSearchTerm: await frame.locator('#searchInputCriteria').inputValue().catch(() => ''),
              beforeStart: before.slice(0, 500), afterStart: after.slice(0, 500),
              bodyChanged: before !== after,
              navigationVerified: /Page\s*2\s*\//i.test(after) &&
                after.replace(/\s+/g, ' ').toLowerCase().includes(expectedSecondRange.toLowerCase())
            });
          }
        } catch (error) {
          continuationClickTests.push({ error: String(error?.message || error), frameUrl: frame.url() });
        }
      }
      // Check direct hash navigation separately from the delegated continuation click.
      const directPage = await searchPage.context().newPage();
      const directUrl = searchUrl + '#s=s_primary_0_2';
      try {
        await directPage.goto(directUrl, { waitUntil: 'commit', timeout: 30000 });
        await directPage.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
        await directPage.waitForTimeout(10000);
        for (const frame of directPage.frames()) {
          const text = await frame.locator('body').innerText().catch(() => '');
          if (/Search Results|occurs [\d,]+ times|Page\s*\d+\s*\//i.test(text)) {
            directNavigationTests.push({
              frameUrl: frame.url(), finalUrl: directPage.url(),
              pageMarker: (text.match(/Page\s*\d+\s*\/\s*\d+/i) || [])[0] || '',
                displayedRange: (text.match(/\(([1-3]?[A-Za-z]{2,3}\s+\d+:\d+\s*[–-]\s*[1-3]?[A-Za-z]{2,3}\s+\d+:\d+)\)/) || [])[1] || '',
              searchTerm: await frame.locator('#searchInputCriteria').inputValue().catch(() => ''),
              bodyStart: text.slice(0, 700),
              navigationVerified: /Page\s*2\s*\//i.test(text) &&
                text.replace(/\s+/g, ' ').toLowerCase().includes(expectedSecondRange.toLowerCase())
            });
          }
        }
      } catch (error) {
        directNavigationTests.push({ finalUrl: directPage.url(), error: String(error?.message || error) });
      } finally {
        await directPage.close().catch(() => {});
      }
      const frameSnapshots = [];
      for (const frame of searchPage.frames()) {
        try {
          const snapshot = await frame.evaluate(() => {
              const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
            const bodyText = clean(document.body?.innerText || document.body?.textContent || '');
            const markerMatch = bodyText.match(/Page\s*1\s*\/\s*\d+/i);
            const continuationMatch = bodyText.match(/Search Results Continued/i);
            let continuationIndex = null;
            if (continuationMatch) {
              const continuationWalker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
              let node;
              while ((node = continuationWalker.nextNode())) {
                if (/Search Results Continued/i.test(node.nodeValue || '')) {
                  const heading = node.parentElement;
                  const region = heading?.closest('table') || heading?.parentElement?.parentElement || heading?.parentElement;
                  continuationIndex = region ? {
                    heading: clean(heading.innerText || heading.textContent).slice(0, 300),
                    tag: region.tagName, id: region.id || '', className: String(region.className || '').slice(0, 180),
                    text: clean(region.innerText || region.textContent).slice(0, 12000),
                    html: (region.outerHTML || '').slice(0, 30000),
                    links: Array.from(region.querySelectorAll('a,button,[role="button"],[onclick]')).map(el => ({
                      tag: el.tagName, text: clean(el.innerText || el.textContent).slice(0, 180),
                      href: el.getAttribute('href') || '', rel: el.getAttribute('rel') || '', target: el.getAttribute('target') || '', id: el.id || '', name: el.getAttribute('name') || '',
                      title: el.getAttribute('title') || '', aria: el.getAttribute('aria-label') || '',
                      onclickAttribute: el.getAttribute('onclick') || '',
                      onclickProperty: typeof el.onclick === 'function' ? String(el.onclick).slice(0, 1600) : '',
                      className: String(el.className || '').slice(0, 160), outerHTML: (el.outerHTML || '').slice(0, 1800)
                    })).slice(0, 160)
                  } : null;
                  break;
                }
              }
            }
            let markerElement = null;
            const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
            let textNode;
            while ((textNode = walker.nextNode())) {
              if (/Page\s*1\s*\/\s*\d+/i.test(textNode.nodeValue || '')) {
                markerElement = textNode.parentElement;
                break;
              }
            }
            const markerAncestry = [];
            let ancestor = markerElement;
            for (let depth = 0; depth < 8 && ancestor; depth += 1, ancestor = ancestor.parentElement) {
              markerAncestry.push({
                tag: ancestor.tagName,
                id: ancestor.id || '',
                className: String(ancestor.className || '').slice(0, 200),
                text: clean(ancestor.innerText || ancestor.textContent).slice(0, 1800),
                html: (ancestor.outerHTML || '').slice(0, 10000),
                controls: Array.from(ancestor.querySelectorAll('a,button,input,select,[role="button"],[role="link"],[onclick]')).map(el => ({
                  tag: el.tagName,
                  text: clean(el.innerText || el.textContent || el.value).slice(0, 100),
                  aria: el.getAttribute('aria-label') || '',
                  title: el.getAttribute('title') || '',
                  href: el.getAttribute('href') || '',
                  id: el.id || '',
                  name: el.getAttribute('name') || '',
                  value: el.value || '',
                  onclick: el.getAttribute('onclick') || '',
                  className: String(el.className || '').slice(0, 120),
                  disabled: !!el.disabled,
                  outerHTML: (el.outerHTML || '').slice(0, 500)
                })).slice(0, 100)
              });
            }
            const occurrenceSummaryAncestry = [];
            const occurrenceWalker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
            let occurrenceNode = null;
            while ((occurrenceNode = occurrenceWalker.nextNode())) {
              if (/occurs?\\s+\\d+\\s+times?\\s+in\\s+\\d+\\s+verses?/i.test(clean(occurrenceNode.nodeValue))) {
                let node = occurrenceNode.parentElement;
                for (let depth = 0; depth < 8 && node; depth += 1, node = node.parentElement) {
                  occurrenceSummaryAncestry.push({
                    depth, tag: node.tagName, id: node.id || '',
                    className: String(node.className || '').slice(0, 180),
                    text: clean(node.innerText || node.textContent).slice(0, 2200),
                    html: (node.outerHTML || '').slice(0, 12000),
                    links: Array.from(node.querySelectorAll('a,button,[role="button"],[onclick]')).map(el => ({
                      tag: el.tagName, text: clean(el.innerText || el.textContent).slice(0, 160),
                      href: el.getAttribute('href') || '', rel: el.getAttribute('rel') || '',
                      id: el.id || '', className: String(el.className || '').slice(0, 120),
                      onclick: el.getAttribute('onclick') || '',
                      onclickProperty: typeof el.onclick === 'function' ? String(el.onclick).slice(0, 900) : '',
                      outerHTML: (el.outerHTML || '').slice(0, 1200)
                    })).slice(0, 120)
                  });
                }
                break;
              }
            }
            const resultTable = markerElement?.closest('table');
            const resultRegion = resultTable?.parentElement?.parentElement || resultTable?.parentElement || resultTable;
            const summarizeControls = root => Array.from(root?.querySelectorAll('a,button,input,select,[role="button"],[role="link"],[onclick]') || []).map(el => ({
              tag: el.tagName,
              text: clean(el.innerText || el.textContent || el.value).slice(0, 100),
              aria: el.getAttribute('aria-label') || '',
              title: el.getAttribute('title') || '',
              href: el.getAttribute('href') || '',
              id: el.id || '',
              name: el.getAttribute('name') || '',
              value: el.value || '',
              onclick: el.getAttribute('onclick') || '',
              className: String(el.className || '').slice(0, 120),
              disabled: !!el.disabled,
              outerHTML: (el.outerHTML || '').slice(0, 500)
            })).slice(0, 180);
            const paginationCandidates = Array.from(new Set([
              ...Array.from(resultRegion?.querySelectorAll('*') || []),
              ...Array.from(markerElement?.parentElement?.parentElement?.querySelectorAll('*') || [])
            ])).filter(el => {
              const text = clean(el.innerText || el.textContent || el.value).trim();
              const attrs = [el.id, el.className, el.getAttribute('aria-label'),
                el.getAttribute('title'), el.getAttribute('data-page'),
                el.getAttribute('data-page-number'), el.getAttribute('onclick'),
                el.getAttribute('href')].join(' ');
              return /^\d{1,2}$/.test(text) ||
                /pagination|page[-_ ]?(?:link|nav|number|next|prev|control)|next[-_ ]?page|prev(?:ious)?[-_ ]?page/i.test(attrs);
            }).map(el => ({
              tag: el.tagName, text: clean(el.innerText || el.textContent || el.value).trim().slice(0, 100),
              id: el.id || '', className: String(el.className || '').slice(0, 160),
              aria: el.getAttribute('aria-label') || '', title: el.getAttribute('title') || '',
              href: el.getAttribute('href') || '', name: el.getAttribute('name') || '',
              value: el.value || '', onclick: el.getAttribute('onclick') || '',
              dataPage: el.getAttribute('data-page') || '',
              dataPageNumber: el.getAttribute('data-page-number') || '',
              outerHTML: (el.outerHTML || '').slice(0, 700)
            })).slice(0, 120);
            const resultRegionSnapshot = resultRegion ? {
              tag: resultRegion.tagName,
              id: resultRegion.id || '',
              className: String(resultRegion.className || '').slice(0, 200),
              text: clean(resultRegion.innerText || resultRegion.textContent).slice(0, 2500),
              controls: summarizeControls(resultRegion),
              paginationCandidates,
              forms: Array.from(resultRegion.querySelectorAll('form')).map(form => ({
                action: form.action, method: form.method,
                html: (form.outerHTML || '').slice(0, 3000)
              })).slice(0, 10)
            } : null;
            const surroundingRegion = resultRegion?.parentElement || null;
            const surroundingRegionSnapshot = surroundingRegion ? {
              tag: surroundingRegion.tagName,
              id: surroundingRegion.id || '',
              className: String(surroundingRegion.className || '').slice(0, 200),
              text: clean(surroundingRegion.innerText || surroundingRegion.textContent).slice(0, 5000),
              html: (surroundingRegion.outerHTML || '').slice(0, 25000),
              controls: summarizeControls(surroundingRegion),
              forms: Array.from(surroundingRegion.querySelectorAll('form')).map(form => ({
                action: form.action, method: form.method,
                html: (form.outerHTML || '').slice(0, 3000)
              })).slice(0, 15)
            } : null;
            const controls = Array.from(document.querySelectorAll('a,button,input,[role="button"],[role="link"]'))
              .map(el => ({
                tag: el.tagName,
                text: clean(el.innerText || el.textContent || el.value).slice(0, 300),
                aria: el.getAttribute('aria-label') || '',
                title: el.getAttribute('title') || '',
                href: el.getAttribute('href') || '',
                id: el.id || '',
                className: String(el.className || '').slice(0, 160),
                disabled: !!el.disabled,
                outerHTML: (el.outerHTML || '').slice(0, 1200),
                onclickAttribute: el.getAttribute('onclick') || '',
                onclickProperty: typeof el.onclick === 'function' ? String(el.onclick).slice(0, 1200) : ''
              }))
              .filter(el => el.text || el.aria || el.title || el.href || el.id);
            const documentLinks = Array.from(document.querySelectorAll('a')).map(el => ({
              text: clean(el.innerText || el.textContent).slice(0, 120),
              id: el.id || '', className: String(el.className || '').slice(0, 160),
              href: el.getAttribute('href') || '', target: el.target || '',
              onclickAttribute: el.getAttribute('onclick') || '',
              onclickProperty: typeof el.onclick === 'function' ? String(el.onclick).slice(0, 1200) : '',
              outerHTML: (el.outerHTML || '').slice(0, 1200),
              parentHTML: (el.parentElement?.outerHTML || '').slice(0, 3500)
            }));
            const scriptInventory = Array.from(document.scripts).map((script, index) => ({
              index, src: script.src || '', type: script.type || '',
              id: script.id || '',
              relevantInline: !script.src && /pageLink|pagination|pageNum|nextPage|searchResult|resultPage/i.test(script.textContent || ''),
              relevantText: !script.src && /pageLink|pagination|pageNum|nextPage|searchResult|resultPage/i.test(script.textContent || '')
                ? (script.textContent || '').slice(0, 5000) : ''
            }));
            const relevantGlobalHandlers = Object.keys(window).filter(key =>
              /page|paginate|search.*result|result.*page/i.test(key)
            ).slice(0, 100);
            const paginationControls = controls.filter(el =>
              /page|next|previous|prev|older|newer|>|»|›/i.test(
                [el.text, el.aria, el.title, el.href, el.id, el.className].join(' ')
              )
            );
            return {
              title: document.title,
              bodyText: bodyText.slice(0, 40000),
              pageMarker: markerMatch ? markerMatch[0] : '',
              continuationIndex,
              markerAncestry,
              occurrenceSummaryAncestry,
              resultRegionSnapshot,
              surroundingRegionSnapshot,
              controlCount: controls.length,
              controls,
              documentLinks,
              scriptInventory,
              relevantGlobalHandlers,
              paginationControls
            };
          });
          frameSnapshots.push({
            url: frame.url(),
            title: snapshot.title,
            pageMarker: snapshot.pageMarker,
            continuationIndex: snapshot.continuationIndex,
            bodyText: snapshot.bodyText,
            markerAncestry: snapshot.markerAncestry,
            resultRegionSnapshot: snapshot.resultRegionSnapshot,
            surroundingRegionSnapshot: snapshot.surroundingRegionSnapshot,
            documentLinks: snapshot.documentLinks,
            scriptInventory: snapshot.scriptInventory,
            relevantGlobalHandlers: snapshot.relevantGlobalHandlers,
            controlCount: snapshot.controlCount,
            controls: snapshot.controls,
            paginationControls: snapshot.paginationControls
          });
        } catch (error) {
          frameSnapshots.push({ url: frame.url(), error: String(error?.stack || error) });
        }
      }
      const resultFrames = frameSnapshots.filter(frame =>
        /Search Results|occurs \d+ times|Page\s*1\s*\//i.test(frame.bodyText || '')
      );
      result = {
        candidate: item.candidate,
        query: item.query,
        expectedPages: item.pages,
        navigationAttempts,
        documentTitle: await searchPage.title().catch(() => ''),
        finalUrl: searchPage.url(),
        frameCount: frameSnapshots.length,
        frames: frameSnapshots,
        resultFrameCount: resultFrames.length,
        pageMarker: resultFrames.map(frame => frame.pageMarker).find(Boolean) || '',
        paginationControls: resultFrames.flatMap(frame => frame.paginationControls || []),
        continuationIndexes: resultFrames.map(frame => frame.continuationIndex).filter(Boolean),
        continuationClickTests,
        directNavigationTests,
        scriptResponses
      };
    } catch (error) {
      result = { error: String(error?.stack || error), candidate: item.candidate, navigationAttempts };
    }
    result.candidate = item.candidate;
    result.query = item.query;
    result.searchUrl = searchUrl;
    fs.appendFileSync(PAGINATION_DIAGNOSTIC_PATH, JSON.stringify(result) + '\n');
    await testInfo.attach('candidate-' + item.candidate + '-pagination-controls.json', {
      body: JSON.stringify(result, null, 2),
      contentType: 'application/json'
    });
    process.stdout.write('[PAGINATION CONTROLS candidate ' + item.candidate + '] ' +
      (result.pageMarker || result.error || ('frames=' + (result.frameCount || 0))) + '\n');
    const ancestrySummary = (result.frames || [])
      .filter(frame => {
        const body = frame.bodyText || '';
        return body.includes('Search Results') || body.includes('occurs ') || body.includes('Page 1/');
      })
      .flatMap(frame => (frame.markerAncestry || []).map((ancestor, depth) => ({
        depth, tag: ancestor.tag, id: ancestor.id, className: ancestor.className,
        text: String(ancestor.text || '').slice(0, 300), controls: ancestor.controls || []
      })));
    const reportSummary = {
      candidate: item.candidate,
      query: item.query,
      frames: (result.frames || []).filter(frame => frame.pageMarker || frame.continuationIndex || (frame.bodyText || '').includes('Search Results'))
        .map(frame => ({
          url: frame.url,
          pageMarker: frame.pageMarker,
          continuationIndex: frame.continuationIndex,
          ancestry: (frame.markerAncestry || []).map((ancestor, depth) => ({
            depth, tag: ancestor.tag, id: ancestor.id, className: ancestor.className,
            text: String(ancestor.text || '').slice(0, 180),
            controls: (ancestor.controls || []).map(control => ({
              tag: control.tag, text: control.text, aria: control.aria, title: control.title,
              href: control.href, id: control.id, className: control.className, disabled: control.disabled
            })).slice(0, 30)
          })),
          paginationControls: (frame.paginationControls || []).slice(0, 40),
          documentLinks: (frame.documentLinks || []).filter(link =>
            link.id === 'pageLink' || /page|next|prev|older|newer|pagination/i.test(
              [link.text, link.href, link.id, link.className, link.onclickAttribute, link.onclickProperty].join(' ')
            ) || /pageLink|pagination|pageNum|nextPage|searchResult|resultPage/i.test(link.parentHTML || '')
          ).slice(0, 100),
          scriptInventory: frame.scriptInventory || [],
          relevantGlobalHandlers: frame.relevantGlobalHandlers || [],
          resultRegionSnapshot: frame.resultRegionSnapshot ? {
            tag: frame.resultRegionSnapshot.tag, id: frame.resultRegionSnapshot.id,
            className: frame.resultRegionSnapshot.className, text: frame.resultRegionSnapshot.text,
            controls: frame.resultRegionSnapshot.controls, paginationCandidates: frame.resultRegionSnapshot.paginationCandidates, forms: frame.resultRegionSnapshot.forms
          } : null,
          surroundingRegionSnapshot: frame.surroundingRegionSnapshot ? {
            tag: frame.surroundingRegionSnapshot.tag, id: frame.surroundingRegionSnapshot.id,
            className: frame.surroundingRegionSnapshot.className, text: frame.surroundingRegionSnapshot.text,
            html: frame.surroundingRegionSnapshot.html,
            controls: frame.surroundingRegionSnapshot.controls, forms: frame.surroundingRegionSnapshot.forms
          } : null,
          resultFrameLinks: (frame.controls || []).filter(control =>
            control.tag === 'A' && (control.href || /^\d+$/.test(control.text || '') ||
              /page|next|prev|older|newer|pagination/i.test(
                [control.text, control.aria, control.title, control.id, control.className].join(' ')
              ))
          ).slice(0, 100)
        }))
    };
    reportSummary.continuationClickTests = result.continuationClickTests || [];
    reportSummary.directNavigationTests = result.directNavigationTests || [];
    reportSummary.continuationIndexes = result.continuationIndexes || [];
    reportSummary.scriptResponses = (result.scriptResponses || []).map(script => ({ url: script.url, status: script.status, bodyLength: script.bodyLength, error: script.error || '', snippets: (script.snippets || []).slice(0, 18) }));
    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        '\n### Pagination DOM candidate ' + item.candidate + '\n\n```json\n' +
        JSON.stringify(reportSummary, null, 2) + '\n```\n');
    }
    await searchPage.close().catch(() => {});
    expect(result.error || '').toBe('');
    expect(result.resultFrameCount || 0, 'BLB result text should be present in a frame; full frame evidence is attached.')
      .toBeGreaterThan(0);
  });
}


// Reconcile live first-page counts before trusting any historical pagination assumptions.
// This diagnostic does not click continuation links or overwrite old captures.
const PAGINATION_RECHECK_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-136-pagination-recheck.jsonl');
if (!fs.existsSync(PAGINATION_RECHECK_PATH)) fs.writeFileSync(PAGINATION_RECHECK_PATH, '');

for (const item of PAGINATED_CANDIDATE_SEARCHES) {
  test('Pagination reality check — first-page totals candidate ' + item.candidate, async ({ page }, testInfo) => {
    assertKjvSearchClause(item.query, 'pagination first-page candidate ' + item.candidate);
    test.setTimeout(55000);
    const searchPage = await page.context().newPage();
    const searchUrl = buildKjvCriteriaSearchUrl(item.query, 'Criteria Search candidate ' + (item.point || item.candidate));
    let resultFrame = null;
    let lastFrameSnapshots = [];
    let navigationError = '';
    let navigationCompleted = false;
    let result = {
      candidate: item.candidate, query: item.query, searchUrl,
      expectedOccurrences: item.expectedOccurrences ?? null,
      expectedVerses: item.expectedVerses ?? null,
      expectedExactPhrases: item.expectedExactPhrases ?? null
    };
    try {
      // Do not let a slow document commit prevent us from inspecting frames.
      // BLB can render its occurrence summary in a child frame after the top-level
      // navigation has started; keep polling even if Playwright's navigation wait times out.
      const navigation = searchPage.goto(searchUrl, {
        waitUntil: 'commit', timeout: 30000
      }).then(() => {
        navigationCompleted = true;
        return { completed: true };
      }, error => {
        navigationCompleted = true;
        navigationError = String(error?.message || error);
        return { completed: false, error: navigationError };
      });
      const renderDeadline = Date.now() + 35000;
      while (Date.now() < renderDeadline && !resultFrame) {
        lastFrameSnapshots = [];
        for (const frame of searchPage.frames()) {
          const body = await frame.locator('body').innerText({ timeout: 1000 }).catch(() => '');
          const hasOccurrenceSummary =
            /occurs?\s+[\d,]+\s+times?\s+in\s+[\d,]+\s+verses?/i.test(body);
          lastFrameSnapshots.push({
            url: frame.url(),
            title: await frame.title().catch(() => ''),
            bodyExcerpt: body.slice(0, 5000),
            hasPageMarker: /Page\s*1\s*\/\s*\d+/i.test(body),
            hasOccurrenceSummary
          });
          // BLB's first page is sometimes implicit: it omits "Page 1 / N".
          // The occurrence summary is the reliable signal that the result page rendered.
          if (hasOccurrenceSummary) {
            resultFrame = frame;
            break;
          }
        }
        if (!resultFrame) await searchPage.waitForTimeout(300);
      }
      if (!resultFrame) {
        throw new Error(
          'No frame contained the KJV occurrence summary within 35 seconds. ' +
          (navigationError ? 'Navigation wait: ' + navigationError + '. ' : '') +
          'Navigation completed: ' + navigationCompleted +
          '; inspect frameSnapshots.'
        );
      }
      // The occurrence summary proves the result document rendered. Do not wait
      // for the top-level navigation promise: a child frame may be ready while
      // Playwright's commit wait is still pending, and that wait can exhaust the
      // test timeout after the useful result is already available.
      const bodyText = await resultFrame.locator('body').innerText();
      const pageMarker = bodyText.match(/Page\s*1\s*\/\s*(\d+)/i);
      const occurrenceMarker = bodyText.match(/occurs?\s+([\d,]+)\s+times?\s+in\s+([\d,]+)\s+verses?/i);
      const exactPhraseMarker = bodyText.match(/including\s+(\d+)\s+exact\s+phrases?/i);
      if (!occurrenceMarker) throw new Error('KJV occurrence summary could not be parsed.');

      const paginationSnapshot = await resultFrame.evaluate(() => {
        const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
        const visible = el => {
          if (!el) return false;
          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' &&
            Number(style.opacity || 1) > 0 && rect.width > 0 && rect.height > 0;
        };
        const passagePath = href => {
          try {
            const url = new URL(href, location.href);
            return /(^|\.)blueletterbible\.org$/i.test(url.hostname) &&
              /^\/kjv\/[a-z0-9]{2,5}\/\d+\/\d+(?:-\d+)?(?:\/s_\d+)?\/?$/i.test(url.pathname);
          } catch { return false; }
        };
        const anchors = Array.from(document.querySelectorAll('a[rel]'))
          .filter(el => /^s_primary_0_\d+$/.test(el.getAttribute('rel') || ''))
          .map(el => ({
            rel: el.getAttribute('rel'),
            pageIndex: Number((el.getAttribute('rel').match(/_(\d+)$/) || [])[1]),
            text: clean(el.innerText || el.textContent),
            visible: visible(el),
            href: el.getAttribute('href') || '',
            outerHTML: (el.outerHTML || '').slice(0, 1200)
          }));
        // BLB renders KJV criteria results as div rows inside #wordsTbody, not a table.
        // Keep the ancestor chain so pagination controls outside the verse container are inspected.
        const wordsTbody = document.querySelector('#wordsTbody');
        const passageRows = Array.from(wordsTbody?.querySelectorAll(':scope > div[id^="bVerse_"]') || []);
        const passageReferences = passageRows.flatMap(row =>
          Array.from(row.querySelectorAll('a[href^="/kjv/"]'))
            .map(anchor => {
              const href = anchor.getAttribute('href') || '';
              if (!/^\/kjv\/(?!lexicon\/)[a-z0-9]{2,5}\/\d+\/\d+(?:-\d+)?(?:\/s_\d+)?\/?$/i.test(href)) return null;
              const label = clean(anchor.innerText || anchor.textContent);
              return label ? { reference: label, href, rowId: row.id } : null;
            })
            .filter(Boolean)
        );
        const uniquePassageReferences = Array.from(new Map(
          passageReferences.map(item => [item.href.toLowerCase().replace(/\/$/, ''), item])
        ).values());
        // Preserve the old diagnostic field name while reporting the actual div-based result region.
        const passageTables = wordsTbody ? [{
          tag: wordsTbody.tagName, id: wordsTbody.id,
          className: String(wordsTbody.className || '').slice(0, 180),
          rowCount: passageRows.length,
          passageLinkCount: passageReferences.length,
          uniquePassageReferenceCount: uniquePassageReferences.length,
          passageReferences: uniquePassageReferences.map(item => item.reference).slice(0, 120),
          htmlStart: (wordsTbody.outerHTML || '').slice(0, 2500)
        }] : [];
        const resultRegion = wordsTbody || null;
        const wrapperChain = [];
        for (let el = resultRegion, depth = 0; el && depth < 5; el = el.parentElement, depth += 1) {
          const controls = Array.from(el.querySelectorAll('a,button,input,select,[role="button"],[role="link"],[onclick]'));
          wrapperChain.push({
            depth, tag: el.tagName, id: el.id || '',
            className: String(el.className || '').slice(0, 180),
            text: clean(el.innerText || el.textContent).slice(0, 1200),
            controls: controls.map(control => ({
              tag: control.tagName,
              text: clean(control.innerText || control.textContent || control.value),
              rel: control.getAttribute('rel') || '',
              href: control.getAttribute('href') || '',
              aria: control.getAttribute('aria-label') || '',
              title: control.getAttribute('title') || '',
              id: control.id || '',
              className: String(control.className || '').slice(0, 120),
              visible: visible(control),
              disabled: !!control.disabled
            })).slice(0, 100),
            htmlStart: (el.outerHTML || '').slice(0, 5000)
          });
        }
        const paginationControls = wrapperChain.flatMap(wrapper => wrapper.controls)
          .filter(control => /^s_primary_0_\d+$/.test(control.rel) ||
            /^(?:\d{1,3}\.?|next|last|previous|prev|>|»|›)$/i.test(clean(control.text)) ||
            /pagination|page[-_ ]?(?:link|nav|number|next|prev|control)|next[-_ ]?page|prev(?:ious)?[-_ ]?page/i.test(
              [control.aria, control.title, control.id, control.className, control.href].join(' ')
            ));
        // BLB's dedicated #pageCont table is the authoritative continuation index.
        // It is separate from #wordsTbody, which contains the actual passage rows.
        const pageCont = document.querySelector('#pageCont');
        const pageContAnchors = Array.from(pageCont?.querySelectorAll('a[rel^="s_primary_0_"]') || [])
          .map(el => ({
            rel: el.getAttribute('rel') || '',
            pageIndex: Number((el.getAttribute('rel')?.match(/_(\d+)$/) || [])[1]),
            text: clean(el.innerText || el.textContent),
            visible: visible(el),
            href: el.getAttribute('href') || '',
            outerHTML: (el.outerHTML || '').slice(0, 1200)
          }));
        const pageTwo = pageCont?.querySelector('a[rel="s_primary_0_2"]') || null;
        const pageOneMarker = clean(document.body?.innerText || '').match(/Page\s*1\s*\/\s*\d+/i);
        return {
          url: location.href, hash: location.hash,
          pageContFound: !!pageCont,
          pageContId: pageCont?.id || '',
          pageContText: pageCont ? clean(pageCont.innerText || pageCont.textContent).slice(0, 2000) : '',
          pageContAnchors,
          pageOneMarker: pageOneMarker ? pageOneMarker[0] : '',
          continuationLinkFound: !!pageTwo,
          continuationLinkVisible: visible(pageTwo),
          continuationLink: pageTwo ? {
            rel: pageTwo.getAttribute('rel'),
            text: clean(pageTwo.innerText || pageTwo.textContent),
            href: pageTwo.getAttribute('href'),
            outerHTML: pageTwo.outerHTML
          } : null,
          relAnchors: anchors,
          passageTables,
          resultRegionFound: !!resultRegion,
          resultRegionTag: resultRegion?.tagName || '',
          resultRegionId: resultRegion?.id || '',
          resultRegionClassName: String(resultRegion?.className || '').slice(0, 180),
          resultRegionUniquePassageReferences: passageTables[0]?.uniquePassageReferenceCount || 0,
          resultRegionPassageLinkCount: passageTables[0]?.passageLinkCount || 0,
          wrapperChain,
          paginationControls
        };
      });

      const actualTotalPages = pageMarker ? Number(pageMarker[1]) : null;
      const occurrences = Number(occurrenceMarker[1].replace(/,/g, ''));
      const verses = Number(occurrenceMarker[2].replace(/,/g, ''));
      const exactPhrases = exactPhraseMarker ? Number(exactPhraseMarker[1]) : null;
      if (actualTotalPages !== null &&
          (!Number.isSafeInteger(actualTotalPages) || actualTotalPages < 1)) {
        throw new Error('Invalid first-page total: ' + pageMarker[1]);
      }
      const continuation = paginationSnapshot.continuationLinkFound;
      const explicitTotalVerified = actualTotalPages !== null;
      const resultReferencesMatchTotal = paginationSnapshot.resultRegionFound &&
        paginationSnapshot.resultRegionUniquePassageReferences === verses;
      const noContinuationTable = !paginationSnapshot.pageContFound;
      const singlePageStructurallyVerified = !explicitTotalVerified &&
        resultReferencesMatchTotal && noContinuationTable;
      const totalVerified = explicitTotalVerified || singlePageStructurallyVerified;
      const verifiedTotalPages = explicitTotalVerified
        ? actualTotalPages : singlePageStructurallyVerified ? 1 : null;
      result = {
        ...result,
        status: explicitTotalVerified ? 'FIRST_PAGE_RECONCILED' :
          singlePageStructurallyVerified ? 'SINGLE_PAGE_VERIFIED_FROM_RESULT_STRUCTURE' :
            'FIRST_PAGE_LOADED_TOTAL_UNRESOLVED',
        pageMarker: pageMarker ? pageMarker[0] : '',
        firstPageIsImplicit: !pageMarker,
        actualTotalPages: verifiedTotalPages,
        reportedTotalPages: actualTotalPages,
        totalPagesEvidence: explicitTotalVerified ? 'BLB first-page marker' :
          singlePageStructurallyVerified
            ? 'Displayed unique KJV passage references equal BLB verse total, and BLB continuation index table #pageCont is absent'
            : 'Result structure did not establish a complete single-page result; inspect passage-table counts and wrapper controls',
        occurrenceSummary: occurrenceMarker[0], occurrences, verses,
        exactPhraseSummary: exactPhraseMarker ? exactPhraseMarker[0] : null,
        exactPhrases,
        firstPageHasContinuationLink: continuation,
        paginationSnapshot,
        navigationCompleted,
        navigationError: navigationError || '',
        firstPageUrl: searchPage.url(),
        bodyExcerpt: bodyText.slice(0, 12000)
      };
      if (item.expectedOccurrences !== undefined && occurrences !== item.expectedOccurrences) {
        throw new Error('Total occurrence mismatch: expected ' + item.expectedOccurrences + ', BLB reports ' + occurrences + '.');
      }
      if (item.expectedVerses !== undefined && verses !== item.expectedVerses) {
        throw new Error('Total verse mismatch: expected ' + item.expectedVerses + ', BLB reports ' + verses + '.');
      }
      if (item.expectedExactPhrases !== undefined && exactPhrases !== item.expectedExactPhrases) {
        throw new Error('Exact phrase count mismatch: expected ' + item.expectedExactPhrases + ', BLB reports ' + exactPhrases + '.');
      }
    } catch (error) {
      result.status = 'RECHECK_FAILED';
      result.error = String(error?.stack || error);
      result.finalUrl = searchPage.url();
      result.frameSnapshots = lastFrameSnapshots;
    } finally {
      fs.appendFileSync(PAGINATION_RECHECK_PATH, JSON.stringify(result) + '\n');
      await testInfo.attach('candidate-' + item.candidate + '-pagination-recheck.json', {
        body: JSON.stringify(result, null, 2), contentType: 'application/json'
      });
      await searchPage.close().catch(() => {});
    }
    process.stdout.write('[PAGINATION RECHECK candidate ' + item.candidate + '] ' +
      JSON.stringify(result) + '\n');
    expect(['FIRST_PAGE_RECONCILED', 'SINGLE_PAGE_VERIFIED_FROM_RESULT_STRUCTURE', 'FIRST_PAGE_LOADED_TOTAL_UNRESOLVED'],
      'The KJV first page must load; unresolved page totals remain diagnostic and must not trigger continuation capture.')
      .toContain(result.status);
  });
}

// Full continuation capture for the original, unquoted 136-candidate searches.
// These are separate from the quoted-query experiments documented above.
const PAGINATION_CAPTURE_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-136-original-pagination-captures.jsonl');
if (!fs.existsSync(PAGINATION_CAPTURE_PATH)) fs.writeFileSync(PAGINATION_CAPTURE_PATH, '');

for (const item of PAGINATED_CANDIDATE_SEARCHES) {
  test('Original candidate pagination — complete result set ' + item.candidate, async ({ page }, testInfo) => {
    assertKjvSearchClause(item.query, 'original pagination candidate ' + item.candidate);
    test.setTimeout(240000);
    const searchPage = await page.context().newPage();
    const searchUrl = buildKjvCriteriaSearchUrl(item.query, 'Criteria Search candidate ' + (item.point || item.candidate));
    let captureError = '';
    let resultFrame = null;
    let lastFrameSnapshots = [];
    let occurrenceSummary = ''
    let reportedOccurrences = null;
    let reportedVerses = null;
    let reportedTotalPages = null;
    const pageCaptures = [];
    const navigationAttempts = [];

    const extractCurrentPage = async frame => frame.evaluate(() => {
      const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
      const refs = Array.from(document.querySelectorAll('#wordsTbody > div[id^="bVerse_"] a[href]'))
        .map(anchor => {
          const url = new URL(anchor.getAttribute('href') || '', location.href);
          if (!/(^|\.)blueletterbible\.org$/i.test(url.hostname) ||
              !/^\/kjv\/[a-z0-9]{2,5}\/\d+\/\d+(?:-\d+)?(?:\/s_\d+)?\/?$/i.test(url.pathname)) return null;
          return { reference: clean(anchor.innerText || anchor.textContent), href: url.href };
        }).filter(Boolean);
      const unique = Array.from(new Map(refs.map(item =>
        [item.href.toLowerCase().replace(/\/$/, ''), item])).values());
      const links = Array.from(document.querySelectorAll('#pageCont a[rel^="s_primary_0_"]'))
        .map(anchor => ({
          rel: anchor.getAttribute('rel') || '',
          text: clean(anchor.innerText || anchor.textContent),
          html: anchor.outerHTML
        }));
      const body = document.body?.innerText || '';
      return {
        references: unique, continuationLinks: links,
        pageMarker: (body.match(/Page\s*\d+\s*\/\s*\d+/i) || [])[0] || '',
        bodyText: body
      };
    });

    try {
      const navigation = searchPage.goto(searchUrl, { waitUntil: 'commit', timeout: 30000 })
        .then(() => ({ completed: true }), error => ({ completed: false, error: String(error?.message || error) }));
      navigationAttempts.push({ status: 'STARTED', url: searchUrl });
      const renderDeadline = Date.now() + 35000;
      while (Date.now() < renderDeadline && !resultFrame) {
        lastFrameSnapshots = [];
        for (const frame of searchPage.frames()) {
          const body = await frame.locator('body').innerText().catch(() => '');
          lastFrameSnapshots.push({
            url: frame.url(),
            title: await frame.title().catch(() => ''),
            bodyExcerpt: body.slice(0, 5000),
            bodyLength: body.length,
            hasOccurrenceSummary: /occurs?\s+[\d,]+\s+times?\s+in\s+[\d,]+\s+verses?/i.test(body),
            hasPageMarker: /Page\s*1\s*\/\s*\d+/i.test(body)
          });
          if (/occurs?\s+[\d,]+\s+times?\s+in\s+[\d,]+\s+verses?/i.test(body)) {
            resultFrame = frame;
            break;
          }
        }
        if (!resultFrame) await searchPage.waitForTimeout(300);
      }
      if (!resultFrame) {
        const nav = await navigation;
        throw new Error('BLB occurrence summary did not render within 35 seconds. Navigation: ' +
          JSON.stringify(nav) + '; final URL: ' + searchPage.url() +
          '; frame snapshots: ' + JSON.stringify(lastFrameSnapshots));
      }

      const firstBody = await resultFrame.locator('body').innerText();
      const summaryMatch = firstBody.match(/occurs?\s+([\d,]+)\s+times?\s+in\s+([\d,]+)\s+verses?/i);
      const firstMarker = firstBody.match(/Page\s*1\s*\/\s*(\d+)/i);
      if (!summaryMatch) throw new Error('Could not parse BLB occurrence and verse totals.');
      reportedOccurrences = Number(summaryMatch[1].replace(/,/g, ''));
      reportedVerses = Number(summaryMatch[2].replace(/,/g, ''));
      reportedTotalPages = firstMarker ? Number(firstMarker[1]) : null;
      occurrenceSummary = summaryMatch[0];
      if (reportedVerses !== item.expectedVerses) {
        throw new Error('Original unquoted query total changed: expected ' + item.expectedVerses +
          ' verses, BLB reports ' + reportedVerses + '.');
      }
      if (reportedTotalPages !== item.expectedPages) {
        throw new Error('Original unquoted query page count changed: expected ' + item.expectedPages +
          ', BLB reports ' + reportedTotalPages + '.');
      }

      let current = await extractCurrentPage(resultFrame);
      if (current.references.length !== 50) {
        throw new Error('Original first page expected 50 unique KJV references; captured ' +
          current.references.length + '.');
      }
      pageCaptures.push({
        page: 1, pageMarker: current.pageMarker,
        references: current.references, referenceCount: current.references.length
      });

      for (let pageNumber = 2; pageNumber <= reportedTotalPages; pageNumber += 1) {
        const rel = 's_primary_0_' + pageNumber;
        const link = current.continuationLinks.find(item => item.rel === rel);
        if (!link) throw new Error('Missing live continuation control ' + rel + ' on page ' + (pageNumber - 1) + '.');
        const rangeMatch = link.text.match(
          /(?:[1-3]?[A-Za-z]{2,3})\s+\d+:\d+\s*[–-]\s*(?:[1-3]?[A-Za-z]{2,3})\s+\d+:\d+/
        );
        const expectedRange = rangeMatch ? rangeMatch[0] : '';
        if (!expectedRange) throw new Error('Could not parse expected page range from ' + rel + ': ' + link.text);

        await resultFrame.locator('#pageCont a[rel="' + rel + '"]').dispatchEvent('click');
        await resultFrame.waitForFunction(({ pageNumber, expectedRange }) => {
          const body = document.body?.innerText || '';
          const normalized = body.replace(/\s+/g, ' ').toLowerCase();
          return new RegExp('Page\\s*' + pageNumber + '\\s*\\/\\s*').test(body) &&
            normalized.includes(expectedRange.replace(/\s+/g, ' ').toLowerCase());
        }, { pageNumber, expectedRange }, { timeout: 30000 });

        current = await extractCurrentPage(resultFrame);
        if (!new RegExp('Page\\s*' + pageNumber + '\\s*\\/\\s*' + reportedTotalPages, 'i').test(current.pageMarker)) {
          throw new Error('Expected page marker ' + pageNumber + ' / ' + reportedTotalPages +
            ', received ' + current.pageMarker + '.');
        }
        if (!current.bodyText.replace(/\s+/g, ' ').toLowerCase().includes(
          expectedRange.replace(/\s+/g, ' ').toLowerCase())) {
          throw new Error('Expected range not present after navigation: ' + expectedRange);
        }
        pageCaptures.push({
          page: pageNumber, pageMarker: current.pageMarker,
          continuationRel: rel, continuationText: link.text, expectedRange,
          references: current.references, referenceCount: current.references.length
        });
      }

      const allRefs = pageCaptures.flatMap(item => item.references);
      const key = item => item.href.toLowerCase().replace(/\/$/, '');
      const keys = allRefs.map(key);
      const uniqueKeys = new Set(keys);
      const duplicateKeys = keys.filter((value,index) => keys.indexOf(value) !== index);
      const totalCaptured = uniqueKeys.size;
      if (pageCaptures.length !== reportedTotalPages ||
          totalCaptured !== reportedVerses || duplicateKeys.length !== 0) {
        throw new Error('Full pagination reconciliation failed: ' + JSON.stringify({
          capturedPages: pageCaptures.length, reportedTotalPages,
          capturedReferences: totalCaptured, reportedVerses,
          duplicates: duplicateKeys.length,
          perPageCounts: pageCaptures.map(item => item.referenceCount)
        }));
      }

      const navResult = await navigation;
      navigationAttempts.push({ status: navResult.completed ? 'COMPLETED' : 'WAIT_ERROR', ...navResult });
    } catch (error) {
      captureError = String(error?.stack || error);
    } finally {
      const verified = !captureError && pageCaptures.length === reportedTotalPages;
      const allRefs = pageCaptures.flatMap(item => item.references);
      const result = {
        candidate: item.candidate, query: item.query, searchUrl,
        status: verified ? 'ALL_ORIGINAL_RESULT_PAGES_RECONCILED' : 'PARTIAL_OR_FAILED_CAPTURE',
        captureError, navigationAttempts, occurrenceSummary,
        reportedOccurrences, reportedVerses, reportedTotalPages,
        capturedPages: pageCaptures.length,
        pageCaptures,
        perPageReferenceCounts: pageCaptures.map(item => item.referenceCount),
        combinedUniqueReferenceCount: new Set(allRefs.map(item =>
          item.href.toLowerCase().replace(/\/$/, ''))).size,
        duplicateReferenceCount: allRefs.length - new Set(allRefs.map(item =>
          item.href.toLowerCase().replace(/\/$/, ''))).size,
        pageSizeHypothesis: 'PROVISIONAL_ONLY'
      };
      fs.appendFileSync(PAGINATION_CAPTURE_PATH, JSON.stringify(result) + '\n');
      await testInfo.attach('original-candidate-' + item.candidate + '-pagination.json', {
        body: JSON.stringify(result, null, 2), contentType: 'application/json'
      });
      await searchPage.close().catch(() => {});
    }
    expect(captureError, 'Every original unquoted result page must be captured and reconciled.').toBe('');
    expect(pageCaptures.length, 'All pages reported by BLB must be captured.').toBe(reportedTotalPages);
  });
}


// Quoted exact-phrase follow-up for broad single-page candidates.
// Keep these results separate from the original unquoted candidate captures.
const QUOTED_SINGLE_PAGE_CANDIDATES = [
  { candidate: 4, query: 'love of god', unquotedVerses: 43 },
  { candidate: 6, query: 'eternal life', unquotedVerses: 30 },
  { candidate: 56, query: 'all the saints', unquotedVerses: 29 },
  { candidate: 70, query: 'the old man', unquotedVerses: 40 },
  { candidate: 114, query: 'father and christ', unquotedVerses: 37 },
  { candidate: 130, query: 'good works', unquotedVerses: 23 },
  { candidate: 132, query: 'grace of god', unquotedVerses: 43 }
];
const QUOTED_SINGLE_PAGE_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-136-quoted-single-page-searches.jsonl');
if (!fs.existsSync(QUOTED_SINGLE_PAGE_PATH)) fs.writeFileSync(QUOTED_SINGLE_PAGE_PATH, '');

for (const item of QUOTED_SINGLE_PAGE_CANDIDATES) {
  test('Quoted exact-phrase diagnostic candidate ' + item.candidate + ': "' + item.query + '"', async ({ page }, testInfo) => {
    assertKjvSearchClause(item.query, 'quoted candidate ' + item.candidate);
    test.setTimeout(60000);
    const searchPage = await page.context().newPage();
    const quotedQuery = '"' + item.query + '"';
    const searchUrl = buildKjvCriteriaSearchUrl(quotedQuery, 'quoted candidate ' + item.candidate);
    let resultFrame = null;
    let navigationCompleted = false;
    let navigationError = '';
    let frameSnapshots = [];
    const result = {
      candidate: item.candidate, query: quotedQuery, unquotedQuery: item.query,
      unquotedVerses: item.unquotedVerses, searchUrl
    };
    try {
      // Inspect result frames as soon as the KJV occurrence summary or an explicit
      // no-results message appears. Do not wait on a potentially slow top-level load.
      searchPage.goto(searchUrl, { waitUntil: 'commit', timeout: 30000 }).then(() => {
        navigationCompleted = true;
      }, error => {
        navigationCompleted = true;
        navigationError = String(error?.message || error);
      });
      const deadline = Date.now() + 35000;
      while (Date.now() < deadline && !resultFrame) {
        frameSnapshots = [];
        for (const frame of searchPage.frames()) {
          const body = await frame.locator('body').innerText().catch(() => '');
          const hasSummary = /occurs?\s+[\d,]+\s+times?\s+in\s+[\d,]+\s+verses?/i.test(body);
          const hasNoResults = /no results|no verses found|no matches/i.test(body);
          frameSnapshots.push({
            url: frame.url(),
            title: await frame.title().catch(() => ''),
            bodyExcerpt: body.slice(0, 3000),
            hasSummary,
            hasNoResults
          });
          if (hasSummary || hasNoResults) {
            resultFrame = frame;
            break;
          }
        }
        if (!resultFrame) await searchPage.waitForTimeout(300);
      }
      if (!resultFrame) {
        throw new Error('Quoted KJV result summary/no-results message did not render within 35 seconds. ' +
          'Navigation completed: ' + navigationCompleted + '; navigation error: ' + navigationError);
      }
      const bodyText = await resultFrame.locator('body').innerText();
      const summary = bodyText.match(/occurs?\s+([\d,]+)\s+times?\s+in\s+([\d,]+)\s+verses?/i);
      const explicitNoResults = /no results|no verses found|no matches/i.test(bodyText);
      if (!summary && !explicitNoResults) {
        throw new Error('Quoted search showed neither a KJV occurrence summary nor an explicit no-results message.');
      }
      const exactPhraseCount = bodyText.match(/including\s+(\d+)\s+exact\s+phrases?/i);
      const pageEvidence = await resultFrame.evaluate(() => {
        const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
        const rows = Array.from(document.querySelectorAll('#wordsTbody > div[id^="bVerse_"]'));
        const references = rows.flatMap(row =>
          Array.from(row.querySelectorAll('a[href^="/kjv/"]')).map(anchor => {
            const href = anchor.getAttribute('href') || '';
            if (!/^\/kjv\/(?!lexicon\/)[a-z0-9]{2,5}\/\d+\/\d+(?:-\d+)?(?:\/s_\d+)?\/?$/i.test(href)) return null;
            return { reference: clean(anchor.innerText || anchor.textContent), href };
          }).filter(Boolean)
        );
        const unique = Array.from(new Map(
          references.map(item => [item.href.toLowerCase().replace(/\/$/, ''), item])
        ).values());
        return {
          resultRegionFound: !!document.querySelector('#wordsTbody'),
          rowCount: rows.length,
          referenceCount: references.length,
          uniqueReferenceCount: unique.length,
          references: unique.map(item => item.reference)
        };
      });
      const reportedOccurrences = summary ? Number(summary[1].replace(/,/g, '')) : 0;
      const reportedVerses = summary ? Number(summary[2].replace(/,/g, '')) : 0;
      result.status = reportedVerses === 0 && pageEvidence.uniqueReferenceCount === 0
        ? 'ZERO_QUOTED_RESULTS_CONFIRMED'
        : pageEvidence.resultRegionFound && pageEvidence.uniqueReferenceCount === reportedVerses
          ? 'ALL_QUOTED_RESULT_REFERENCES_CAPTURED'
          : 'QUOTED_RESULT_REFERENCE_COUNT_MISMATCH';
      Object.assign(result, {
        occurrenceSummary: summary ? summary[0] : 'explicit no-results message',
        reportedOccurrences,
        reportedVerses,
        exactPhraseCount: exactPhraseCount ? Number(exactPhraseCount[1]) : null,
        explicitNoResults,
        pageEvidence,
        pageMarker: (bodyText.match(/Page\s*1\s*\/\s*\d+/i) || [])[0] || 'implicit single page',
        navigationCompleted,
        navigationError,
        finalUrl: searchPage.url(),
        bodyExcerpt: bodyText.slice(0, 12000)
      });
      expect(result.status, 'Quoted search must reconcile all results or confirm zero results.')
        .toMatch(/^(ALL_QUOTED_RESULT_REFERENCES_CAPTURED|ZERO_QUOTED_RESULTS_CONFIRMED)$/);
      expect(pageEvidence.uniqueReferenceCount, 'Every quoted result reference should be captured.')
        .toBe(reportedVerses);
      expect(new Set(pageEvidence.references).size, 'Quoted result references must be unique.')
        .toBe(pageEvidence.references.length);
    } catch (error) {
      result.status = result.status || 'QUOTED_CAPTURE_ERROR';
      result.error = String(error?.stack || error);
      result.finalUrl = searchPage.url();
      result.frameSnapshots = frameSnapshots;
      throw error;
    } finally {
      fs.appendFileSync(QUOTED_SINGLE_PAGE_PATH, JSON.stringify(result) + '\n');
      await testInfo.attach('quoted-candidate-' + item.candidate + '-criteria-search.json', {
        body: JSON.stringify(result, null, 2), contentType: 'application/json'
      });
      await searchPage.close().catch(() => {});
      process.stdout.write('[QUOTED SINGLE-PAGE candidate ' + item.candidate + '] ' +
        JSON.stringify({ status: result.status, verses: result.reportedVerses, unquotedVerses: item.unquotedVerses }) + '\n');
    }
  });
}


// Source-specific exact KJV clause searches for mapped target passages.
// Capture every page, reconcile unique reference counts, and report target inclusion.
// These are separate from broad candidate-phrase searches and do not imply doctrinal approval.
const SOURCE_SPECIFIC_QUOTED_SEARCHES = [
  { candidate: 19, target: 'Romans 8:28', query: 'work together for good', expectedPath: '/kjv/rom/8/28/' },
  { candidate: 19, target: 'Romans 8:28', query: 'called according to his purpose', expectedPath: '/kjv/rom/8/28/' },
  { candidate: 56, target: 'Ephesians 2:19', query: 'fellowcitizens with the saints', expectedPath: '/kjv/eph/2/19/' },
  { candidate: 62, target: 'Ephesians 3:16', query: 'strengthened with might by his Spirit', expectedPath: '/kjv/eph/3/16/' },
  { candidate: 62, target: 'Ephesians 3:17', query: 'Christ may dwell in your hearts by faith', expectedPath: '/kjv/eph/3/17/' },
  { candidate: 114, target: '2 Thessalonians 2:16', query: 'everlasting consolation', expectedPath: '/kjv/2th/2/16/' },
  // Independent multi-page control: prior live BLB capture returned 72 verses across 2 pages.
  { candidate: 'pagination-control-13', target: 'Genesis 6:2', query: 'sons of god', quoted: false, expectedPath: '/kjv/gen/6/2/' }
];

test('KJV search-clause wording gate preflights every configured Criteria Search input', async ({}, testInfo) => {
  const eligibleCandidateCases = candidateCases.filter(item => isKjvSearchClause(item.query));
  const literalDatasets = [
    ['eligible-candidate-register', eligibleCandidateCases],
    ['24-point', CASES],
    ['supplementary-reference', SUPPLEMENTARY_CASES],
    ['pagination', PAGINATED_CANDIDATE_SEARCHES],
    ['quoted-candidate', QUOTED_SINGLE_PAGE_CANDIDATES],
    ['source-specific', SOURCE_SPECIFIC_QUOTED_SEARCHES]
  ];
  const invalidLiteralQueries = [];
  for (const [dataset, items] of literalDatasets) {
    for (const item of items) {
      if (!isKjvSearchClause(item.query)) {
        invalidLiteralQueries.push({ dataset, id: item.id || item.candidate || item.point, query: item.query });
      }
    }
  }
  const rejectedCandidateIds = candidateCases
    .filter(item => !isKjvSearchClause(item.query))
    .map(item => item.candidate)
    .sort((a, b) => a - b);
  const expectedRejectedCandidateIds = [11,12,14,18,20,21,23,29,36,42,44,50,51,55,60,61,65,66,68,71,75,84,86,87,88,94,96,97,98,99,101,102,106,112,120,122,134];
  const audit = {
    canonicalCorpus: 'extension/kjv-corpus-verses.js',
    corpusVerseCount: getNormalizedKjvVerseTexts().length,
    literalQueryCount: literalDatasets.reduce((total, [, items]) => total + items.length, 0),
    invalidLiteralQueries,
    candidateRegisterRows: candidateRegister.length,
    candidateCasesTotal: candidateCases.length,
    candidateCasesEligibleForRecheck: eligibleCandidateCases.length,
    eligibleCandidateIds: eligibleCandidateCases.map(item => item.candidate),
    rejectedCandidateIds,
    rejectedCandidateCount: rejectedCandidateIds.length,
    expectedRejectedCandidateIds
  };
  await testInfo.attach('kjv-search-clause-wording-audit.json', {
    body: JSON.stringify(audit, null, 2), contentType: 'application/json'
  });
  expect(invalidLiteralQueries, 'Every active literal query must be an exact contiguous KJV span.').toEqual([]);
  expect(rejectedCandidateIds, 'The non-KJV historical candidate phrases must remain explicitly blocked.')
    .toEqual(expectedRejectedCandidateIds);
  expect(candidateRegister.length).toBe(136);
  expect(candidateCases.length).toBe(131);
  expect(eligibleCandidateCases.length).toBe(94);
});

const SOURCE_SPECIFIC_QUOTED_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-136-source-specific-quoted-searches.jsonl');
if (!fs.existsSync(SOURCE_SPECIFIC_QUOTED_PATH)) fs.writeFileSync(SOURCE_SPECIFIC_QUOTED_PATH, '');

for (const item of SOURCE_SPECIFIC_QUOTED_SEARCHES) {
  test('Source-specific KJV clause candidate ' + item.candidate + ': ' + (item.quoted === false ? item.query : '"' + item.query + '"'), async ({ page }, testInfo) => {
    assertKjvSearchClause(item.query, 'source-specific candidate ' + item.candidate);
    test.setTimeout(120000);
    const searchPage = await page.context().newPage();
    const searchTerm = item.quoted === false ? item.query : '"' + item.query + '"';
    const searchUrl = buildKjvCriteriaSearchUrl(searchTerm, 'source-specific candidate ' + item.candidate);
    const result = {
      candidate: item.candidate, target: item.target, query: searchTerm,
      quoted: item.quoted !== false, unquotedClause: item.query, expectedPath: item.expectedPath, searchUrl,
      status: 'CAPTURE_PENDING', pages: []
    };
    let resultFrame = null;
    let frameSnapshots = [];
    try {
      searchPage.goto(searchUrl, { waitUntil: 'commit', timeout: 30000 }).catch(() => {});
      const deadline = Date.now() + 35000;
      while (Date.now() < deadline && !resultFrame) {
        frameSnapshots = [];
        for (const frame of searchPage.frames()) {
          const body = await frame.locator('body').innerText().catch(() => '');
          const hasSummary = /occurs?\s+[\d,]+\s+times?\s+in\s+[\d,]+\s+verses?/i.test(body);
          const hasNoResults = /no results|no verses found|no matches/i.test(body);
          frameSnapshots.push({ url: frame.url(), title: await frame.title().catch(() => ''),
            bodyExcerpt: body.slice(0, 3000), hasSummary, hasNoResults });
          if (hasSummary || hasNoResults) { resultFrame = frame; break; }
        }
        if (!resultFrame) await searchPage.waitForTimeout(300);
      }
      if (!resultFrame) throw new Error('BLB result summary did not render; frame snapshots: ' + JSON.stringify(frameSnapshots));
      const summaryBody = await resultFrame.locator('body').innerText();
      const summary = summaryBody.match(/occurs?\s+([\d,]+)\s+times?\s+in\s+([\d,]+)\s+verses?/i);
      const noResults = /no results|no verses found|no matches/i.test(summaryBody);
      if (!summary && !noResults) throw new Error('Neither occurrence summary nor explicit zero-result message was present.');
      result.reportedOccurrences = summary ? Number(summary[1].replace(/,/g, '')) : 0;
      result.reportedVerses = summary ? Number(summary[2].replace(/,/g, '')) : 0;
      result.reportedPages = Number((summaryBody.match(/Page\s*1\s*\/\s*(\d+)/i) || [])[1] || 1);
      result.occurrenceSummary = summary ? summary[0] : 'explicit no-results message';

      const extractPage = async () => resultFrame.evaluate(() => {
        const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
        const rows = Array.from(document.querySelectorAll('#wordsTbody > div[id^="bVerse_"]'));
        const references = rows.flatMap(row => Array.from(row.querySelectorAll('a[href^="/kjv/"]'))
          .map(anchor => {
            const href = anchor.getAttribute('href') || '';
            if (!/^\/kjv\/(?!lexicon\/)[a-z0-9]{2,5}\/\d+\/\d+(?:-\d+)?(?:\/s_\d+)?\/?$/i.test(href)) return null;
            return { reference: clean(anchor.innerText || anchor.textContent), href };
          }).filter(Boolean));
        const unique = Array.from(new Map(references.map(item =>
          [item.href.toLowerCase().replace(/\/$/, ''), item])).values());
        const controls = Array.from(document.querySelectorAll('#pageCont a[rel]')).map(anchor => ({
          rel: anchor.getAttribute('rel') || '', text: clean(anchor.innerText || anchor.textContent)
        }));
        return { bodyText: document.body?.innerText || '', rowCount: rows.length,
          references: unique, continuationLinks: controls };
      });
      let current = await extractPage();
      result.pages.push({ page: 1, references: current.references });
      // A single returned verse is complete on page 1; do not inspect or invoke
      // pagination controls for it. Pagination is required only for multi-verse results.
      result.paginationRequired = result.reportedVerses > 1;
      result.paginationStatus = result.reportedVerses === 0
        ? 'NOT_REQUIRED_ZERO_RESULTS'
        : result.reportedVerses === 1
          ? 'NOT_REQUIRED_SINGLE_VERSE'
          : 'REQUIRED_MULTI_VERSE';
      if (result.paginationRequired) {
        for (let pageNumber = 2; pageNumber <= result.reportedPages; pageNumber++) {
          const rel = 's_primary_0_' + pageNumber;
          const link = current.continuationLinks.find(item => item.rel === rel);
          if (!link) throw new Error('Missing BLB continuation control ' + rel + ' on page ' + (pageNumber - 1));
          const rangeMatch = link.text.match(/(?:[1-3]?[A-Za-z]{2,3})\s+\d+:\d+\s*[–-]\s*(?:[1-3]?[A-Za-z]{2,3})\s+\d+:\d+/);
          if (!rangeMatch) throw new Error('Could not determine expected range for ' + rel + ': ' + link.text);
          await resultFrame.locator('#pageCont a[rel="' + rel + '"]').dispatchEvent('click');
          await resultFrame.waitForFunction(({ pageNumber, expectedRange }) => {
            const body = document.body?.innerText || '';
            return new RegExp('Page\\s*' + pageNumber + '\\s*\\/\\s*').test(body) &&
              body.replace(/\s+/g, ' ').toLowerCase().includes(expectedRange.replace(/\s+/g, ' ').toLowerCase());
          }, { pageNumber, expectedRange: rangeMatch[0] }, { timeout: 30000 });
          current = await extractPage();
          result.pages.push({ page: pageNumber, expectedRange: rangeMatch[0], references: current.references });
        }
      }
      const all = result.pages.flatMap(item => item.references);
      const key = item => item.href.toLowerCase().replace(/\/$/, '');
      const unique = new Set(all.map(key));
      result.capturedReferenceCount = unique.size;
      result.duplicateReferenceCount = all.length - unique.size;
      result.targetFound = Array.from(unique).some(href => href.includes(item.expectedPath.toLowerCase()));
      result.status = result.reportedVerses === 0 && all.length === 0 ? 'ZERO_RESULTS_CONFIRMED' :
        result.pages.length === result.reportedPages && unique.size === result.reportedVerses &&
        result.duplicateReferenceCount === 0 ? 'ALL_PAGES_RECONCILED' : 'REFERENCE_COUNT_MISMATCH';
      expect(result.status).toMatch(/^(ZERO_RESULTS_CONFIRMED|ALL_PAGES_RECONCILED)$/);
      expect(result.capturedReferenceCount).toBe(result.reportedVerses);
    } catch (error) {
      result.status = 'CAPTURE_ERROR';
      result.error = String(error?.stack || error);
      result.frameSnapshots = frameSnapshots;
      throw error;
    } finally {
      result.finalUrl = searchPage.url();
      fs.appendFileSync(SOURCE_SPECIFIC_QUOTED_PATH, JSON.stringify(result) + '\n');
      await testInfo.attach('source-specific-candidate-' + item.candidate + '-' +
        item.query.replace(/[^a-z0-9]+/gi, '-') + '.json', {
        body: JSON.stringify(result, null, 2), contentType: 'application/json'
      });
      await searchPage.close().catch(() => {});
      process.stdout.write('[SOURCE-SPECIFIC QUOTED candidate ' + item.candidate + '] ' +
        JSON.stringify({ status: result.status, verses: result.reportedVerses,
          captured: result.capturedReferenceCount, targetFound: result.targetFound }) + '\n');
    }
  });
}


// Full live reconciliation for every eligible candidate after the successful first-page
// capture. Single-verse searches stop on page 1; multi-verse searches follow BLB's
// rendered continuation controls and reconcile every unique verse reference.
const RECONCILIATION_CASES = candidateCases
  .filter(item => item.candidate !== 1 && isKjvSearchClause(item.query))
  .sort((a, b) => a.candidate - b.candidate);
const RECONCILIATION_JSONL_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-136-candidate-pagination-reconciliation.jsonl');
const RECONCILIATION_REPORT_PATH = path.join(CRITERIA_OUTPUT_DIR, 'holy-spirit-136-candidate-pagination-reconciliation.json');
if (!fs.existsSync(RECONCILIATION_JSONL_PATH)) fs.writeFileSync(RECONCILIATION_JSONL_PATH, '');

function writeReconciliationReport() {
  const latest = new Map();
  for (const line of fs.readFileSync(RECONCILIATION_JSONL_PATH, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    latest.set(row.candidate, row);
  }
  const rows = Array.from(latest.values()).sort((a, b) => a.candidate - b.candidate);
  const report = {
    test: 'live-kjv-candidate-pagination-reconciliation',
    diagnosticOnly: true,
    total: RECONCILIATION_CASES.length,
    processed: rows.length,
    singleVerseNoPagination: rows.filter(row => row.paginationStatus === 'NOT_REQUIRED_SINGLE_VERSE' && row.status === 'ALL_PAGES_RECONCILED').length,
    multiVerseReconciled: rows.filter(row => row.paginationStatus === 'REQUIRED_MULTI_VERSE' && row.status === 'ALL_PAGES_RECONCILED').length,
    paginationErrors: rows.filter(row => row.status !== 'ALL_PAGES_RECONCILED').length,
    rows
  };
  const temporary = RECONCILIATION_REPORT_PATH + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(report, null, 2));
  fs.renameSync(temporary, RECONCILIATION_REPORT_PATH);
  return report;
}

for (const item of RECONCILIATION_CASES) {
  test('Pagination reconciliation candidate ' + item.candidate + ': ' + item.query, async ({ page }, testInfo) => {
    assertKjvSearchClause(item.query, 'pagination reconciliation candidate ' + item.candidate);
    test.setTimeout(180000);
    const searchPage = await page.context().newPage();
    const searchUrl = buildKjvCriteriaSearchUrl(item.query, 'pagination reconciliation candidate ' + item.candidate);
    const result = {
      candidate: item.candidate, query: item.query, searchUrl,
      status: 'CAPTURE_PENDING', pages: [], paginationRequired: null
    };
    let resultFrame = null;
    let frameSnapshots = [];
    try {
      searchPage.goto(searchUrl, { waitUntil: 'commit', timeout: 30000 }).catch(() => {});
      const deadline = Date.now() + 40000;
      while (Date.now() < deadline && !resultFrame) {
        frameSnapshots = [];
        for (const frame of searchPage.frames()) {
          const body = await frame.locator('body').innerText().catch(() => '');
          const summaryFound = /occurs?\s+[\d,]+\s+times?\s+in\s+[\d,]+\s+verses?/i.test(body);
          const zeroFound = /no results|no verses found|no matches/i.test(body);
          frameSnapshots.push({ url: frame.url(), title: await frame.title().catch(() => ''),
            bodyExcerpt: body.slice(0, 1800), summaryFound, zeroFound });
          if (summaryFound || zeroFound) { resultFrame = frame; break; }
        }
        if (!resultFrame) await searchPage.waitForTimeout(300);
      }
      if (!resultFrame) throw new Error('BLB occurrence summary did not render within 40 seconds.');
      const summaryBody = await resultFrame.locator('body').innerText();
      const summary = summaryBody.match(/occurs?\s+([\d,]+)\s+times?\s+in\s+([\d,]+)\s+verses?/i);
      const noResults = /no results|no verses found|no matches/i.test(summaryBody);
      if (!summary && !noResults) throw new Error('No occurrence summary or explicit no-results message.');
      result.reportedOccurrences = summary ? Number(summary[1].replace(/,/g, '')) : 0;
      result.reportedVerses = summary ? Number(summary[2].replace(/,/g, '')) : 0;
      result.reportedPages = Number((summaryBody.match(/Page\s*1\s*\/\s*(\d+)/i) || [])[1] || 1);
      result.occurrenceSummary = summary ? summary[0] : 'explicit no-results message';

      const extractCurrentPage = async () => resultFrame.evaluate(() => {
        const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
        const rows = Array.from(document.querySelectorAll('#wordsTbody > div[id^="bVerse_"]'));
        const refs = rows.flatMap(row => Array.from(row.querySelectorAll('a[href^="/kjv/"]'))
          .map(anchor => {
            const href = anchor.getAttribute('href') || '';
            if (!/^\/kjv\/(?!lexicon\/)[a-z0-9]{2,5}\/\d+\/\d+(?:-\d+)?(?:\/s_\d+)?\/?$/i.test(href)) return null;
            return { reference: clean(anchor.innerText || anchor.textContent), href };
          }).filter(Boolean));
        const unique = Array.from(new Map(refs.map(ref =>
          [ref.href.toLowerCase().replace(/\/$/, ''), ref])).values());
        const controls = Array.from(document.querySelectorAll('#pageCont a[rel]')).map(anchor => ({
          rel: anchor.getAttribute('rel') || '',
          text: clean(anchor.innerText || anchor.textContent)
        }));
        const pageMarker = (document.body?.innerText || '').match(/Page\s*(\d+)\s*\/\s*(\d+)/i);
        return { references: unique, continuationLinks: controls,
          pageNumber: pageMarker ? Number(pageMarker[1]) : 1,
          pageCount: pageMarker ? Number(pageMarker[2]) : 1 };
      });

      let current = await extractCurrentPage();
      result.pages.push({ page: 1, references: current.references });
      const paginationRequired = requiresBlbPagination(result);
      result.paginationRequired = paginationRequired;
      result.paginationStatus = result.reportedVerses === 0 ? 'NOT_REQUIRED_ZERO_RESULTS' :
        paginationRequired ? 'REQUIRED_MULTIPLE_PAGES' :
        result.reportedVerses === 1 ? 'NOT_REQUIRED_SINGLE_VERSE' : 'NOT_REQUIRED_SINGLE_PAGE_MULTI_VERSE';
      if (result.reportedPages <= 1) {
        if (current.references.length !== result.reportedVerses) {
          throw new Error('Single-page result did not reconcile: reportedVerses=' +
            result.reportedVerses + ', refs=' + current.references.length);
        }
        if (result.reportedVerses === 1 && result.reportedPages !== 1) {
          throw new Error('Single-verse result exposed unexpected pagination: pages=' + result.reportedPages);
        }
      } else if (paginationRequired) {
        if (result.reportedVerses <= 1) {
          throw new Error('Multi-page result reported an invalid verse total: verses=' + result.reportedVerses);
        }
        for (let pageNumber = 2; pageNumber <= result.reportedPages; pageNumber++) {
          const rel = 's_primary_0_' + pageNumber;
          const link = current.continuationLinks.find(control => control.rel === rel);
          if (!link) throw new Error('Missing BLB continuation control ' + rel + ' after page ' + (pageNumber - 1));
          const range = link.text.match(/(?:[1-3]?[A-Za-z]{2,3})\s+\d+:\d+\s*[–-]\s*(?:[1-3]?[A-Za-z]{2,3})\s+\d+:\d+/);
          if (!range) throw new Error('Could not read verse range from ' + rel + ': ' + link.text);
          await resultFrame.locator('#pageCont a[rel="' + rel + '"]').dispatchEvent('click');
          await resultFrame.waitForFunction(({ pageNumber, expectedRange }) => {
            const body = document.body?.innerText || '';
            return new RegExp('Page\\s*' + pageNumber + '\\s*\\/\\s*').test(body) &&
              body.replace(/\s+/g, ' ').toLowerCase().includes(expectedRange.replace(/\s+/g, ' ').toLowerCase());
          }, { pageNumber, expectedRange: range[0] }, { timeout: 30000 });
          current = await extractCurrentPage();
          if (current.pageNumber !== pageNumber) {
            throw new Error('Expected page ' + pageNumber + ', observed ' + current.pageNumber);
          }
          result.pages.push({ page: pageNumber, expectedRange: range[0], references: current.references });
        }
      }
      const allRefs = result.pages.flatMap(item => item.references);
      const normalized = allRefs.map(ref => ref.href.toLowerCase().replace(/\/$/, ''));
      const unique = new Set(normalized);
      result.capturedReferenceCount = unique.size;
      result.duplicateReferenceCount = normalized.length - unique.size;
      result.status = result.reportedVerses === 0 && unique.size === 0 ? 'ALL_PAGES_RECONCILED' :
        result.pages.length === result.reportedPages && unique.size === result.reportedVerses &&
        result.duplicateReferenceCount === 0 ? 'ALL_PAGES_RECONCILED' : 'REFERENCE_COUNT_MISMATCH';
      expect(result.status).toBe('ALL_PAGES_RECONCILED');
      expect(result.capturedReferenceCount).toBe(result.reportedVerses);
      expect(result.duplicateReferenceCount).toBe(0);
    } catch (error) {
      result.status = 'CAPTURE_ERROR';
      result.error = String(error?.stack || error);
      result.frameSnapshots = frameSnapshots;
      throw error;
    } finally {
      result.finalUrl = searchPage.url();
      fs.appendFileSync(RECONCILIATION_JSONL_PATH, JSON.stringify(result) + '\n');
      const report = writeReconciliationReport();
      process.stdout.write('[RECONCILIATION candidate ' + item.candidate + '] ' +
        JSON.stringify({ status: result.status, verses: result.reportedVerses,
          pages: result.pages.length, captured: result.capturedReferenceCount,
          processed: report.processed + '/' + report.total }) + '\n');
      await testInfo.attach('candidate-' + item.candidate + '-pagination-reconciliation.json', {
        body: JSON.stringify(result, null, 2), contentType: 'application/json'
      });
      await searchPage.close().catch(() => {});
    }
  });
}
