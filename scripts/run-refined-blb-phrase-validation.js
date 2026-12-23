#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..');
const EXTENSION_SOURCE = path.join(ROOT, 'extension');
const INPUT_PATH = path.resolve(ROOT, process.env.BLB_CANDIDATE_INPUT || 'refined-phrase-validation-input.json');
const OUT_DIR = path.resolve(ROOT, process.env.BLB_VALIDATION_OUTPUT_DIR || 'artifacts/refined-blb-phrase-validation');
const CHECKPOINT = path.join(OUT_DIR, 'checkpoint.json');
const FINAL_JSON = path.join(OUT_DIR, 'results.json');
const FINAL_CSV = path.join(OUT_DIR, 'results.csv');
const CONCURRENCY = Math.max(1, Math.min(4, Number(process.env.BLB_SEARCH_CONCURRENCY || 2)));
const NAV_TIMEOUT = Math.max(15000, Number(process.env.BLB_SEARCH_TIMEOUT_MS || 45000));
const HEARTBEAT_MS = 30000;
fs.mkdirSync(OUT_DIR, { recursive: true });
const startedAt = Date.now();
let stopping = false;
let context;
let contextClosed = false;
let runFinalizing = false;

function atomicWrite(file, data) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, data);
  fs.renameSync(temp, file);
}
function csvCell(value) { return '"' + String(value ?? '').replace(/"/g, '""') + '"'; }
function extractVerseText(bodyExcerpt, reference) {
  const lines = String(bodyExcerpt || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const target = String(reference || '').replace(/\s+/g, ' ').toLowerCase();
  const referenceLine = /^(?:[1-3]\s*)?[a-z]{2,5}\s+\d+:\d+(?:-\d+)?$/i;
  const stopLine = /^(?:tools|inexact matches(?:\s+tools)?|sponsors|partner with the blb|search results in other versions|search results by book|blb searches|multi-verse retrieval|let's connect|daily devotionals)$/i;
  const index = lines.findIndex(line => line.replace(/\s+/g, ' ').toLowerCase() === target);
  if (index < 0) return '';
  const verseLines = [];
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    const line = lines[cursor];
    if (referenceLine.test(line) || stopLine.test(line)) break;
    verseLines.push(line);
  }
  return verseLines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 1200);
}
function normalizePhrase(value) {
  return String(value || '').toLowerCase().match(/[a-z0-9]+/g)?.join(' ') || '';
}
function saveReports(rows, metadata) {
  const complete = rows.filter(Boolean);
  const summary = {
    method: 'Real Playwright browser navigations to official Blue Letter Bible KJV Criteria Search pages',
    productionRoutingChanged: false,
    sourceInput: path.relative(ROOT, INPUT_PATH),
    productionPhraseCount: 0,
    experimentalPhraseCount: metadata.experimentalTerms.length,
    sharedPhraseCount: 0,
    uniquePhraseCount: metadata.allRows.length,
    attemptedSearches: complete.length,
    completedSearches: complete.filter(x => x.httpStatus === 200 && x.hostname === 'www.blueletterbible.org' && !x.navigationError).length,
    successfulSearches: complete.filter(x => x.httpStatus === 200 && x.hostname === 'www.blueletterbible.org' && !x.navigationError && (x.noResults || x.uniqueKjvVerseLinkCount > 0)).length,
    failedSearches: complete.filter(x => !(x.httpStatus === 200 && x.hostname === 'www.blueletterbible.org' && !x.navigationError && (x.noResults || x.uniqueKjvVerseLinkCount > 0))).length,
    updatedAt: new Date().toISOString(),
    results: complete
  };
  atomicWrite(CHECKPOINT, JSON.stringify({ metadata: { productionTerms: metadata.productionTerms, experimentalTerms: metadata.experimentalTerms }, summary }, null, 2));
  atomicWrite(FINAL_JSON, JSON.stringify(summary, null, 2));
  const columns = ['phrase','baseline','experimental','quality_status','source_point','http_status','occurrences','kjv_verse_count','unique_kjv_verse_links','exact_phrase_snippet_verse_count','no_results','criteria_url','useful_references','source_context','navigation_error'];
  const csv = [columns.map(csvCell).join(','), ...complete.map(x => [
    x.phrase,x.baseline,x.experimental,x.qualityStatus,x.sourcePoint,x.httpStatus,x.occurrenceCount,
    x.verseCount,x.uniqueKjvVerseLinkCount,x.exactPhraseVerseCount,x.noResults,x.url,
    x.verses.map(v => v.reference + ' ' + v.href).join(' | '),x.sourceContext,x.navigationError
  ].map(csvCell).join(','))].join('\n');
  atomicWrite(FINAL_CSV, csv + '\n');
  return summary;
}

async function main() {
  const inputPath = INPUT_PATH;
  if (!fs.existsSync(inputPath)) throw new Error('Missing candidate input: ' + inputPath);
  const input = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const expectedCount = Number(input.expectedCount ?? input.phrases?.length);
  if (!Array.isArray(input.phrases) || !Number.isInteger(expectedCount) || input.phrases.length !== expectedCount) {
    throw new Error('Expected ' + expectedCount + ' candidate phrases; found ' + (input.phrases?.length ?? 'invalid') + '.');
  }
  const candidateCount = input.phrases.length;
  const allRows = input.phrases.map(item => {
    const url = new URL('https://www.blueletterbible.org/search/search.cfm');
    url.searchParams.set('Criteria', item.phrase);
    url.searchParams.set('t', 'KJV');
    return { ...item, baseline: false, experimental: true, qualityStatus: 'proposed-kjv-replacement', sourceContext: 'Original: ' + item.originalPhrase + ' | Source point: ' + item.sourcePoint + ' | Reference: ' + item.reference + ' | Reason: ' + item.reason, url: url.toString() };
  });
  const metadata = { productionTerms: [], experimentalTerms: allRows.map(x => x.phrase), experimentalSet: new Set(allRows.map(x => x.phrase)), allRows };
  let results = Array.from({ length: allRows.length }, () => undefined);
  if (fs.existsSync(CHECKPOINT)) {
    try {
      const old = JSON.parse(fs.readFileSync(CHECKPOINT, 'utf8'));
      if (old.summary?.results) {
        const byPhrase = new Map(old.summary.results.map(x => [x.phrase, x]));
        results = allRows.map(row => {
          const previous = byPhrase.get(row.phrase);
          if (!(previous?.httpStatus === 200 && previous.hostname === 'www.blueletterbible.org' && !previous.navigationError && (previous.noResults || previous.uniqueKjvVerseLinkCount > 0))) return undefined;
          // Enrich already-completed live searches from their saved full-page text.
          // This repairs reference-only snippets without repeating BLB navigation.
          const verses = (previous.verses || []).map(verse => {
            const verseText = extractVerseText(previous.bodyExcerpt, verse.reference);
            return verseText ? { ...verse, snippet: verseText } : verse;
          });
          const exactPhraseVerseCount = verses.filter(verse => normalizePhrase(verse.snippet).includes(normalizePhrase(row.phrase))).length;
          return { ...previous, verses, exactPhraseVerseCount };
        });
        console.log('[RESUME] Reusing ' + results.filter(Boolean).length + ' successful searches; retrying incomplete/failed phrases.');
      }
    } catch (error) { console.log('[RESUME] Existing checkpoint could not be read; starting fresh: ' + error.message); }
  }

  const pendingCount = results.filter(result => !result).length;
  if (pendingCount === 0) {
    const summary = saveReports(results, metadata);
    console.log('[SUMMARY] ' + summary.attemptedSearches + '/' + allRows.length + ' attempted; ' + summary.successfulSearches + ' successful; ' + summary.failedSearches + ' failed.');
    console.log('[FILES] ' + FINAL_JSON + '\n[FILES] ' + FINAL_CSV + '\n[CHECKPOINT] ' + CHECKPOINT);
    console.log('[COMPLETE] All searches were already complete; saved verse text was enriched without repeating BLB navigation.');
    return;
  }

  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kjv-scripture-tools-refined-blb-profile-'));
  console.log('[SETUP] Launching a separate temporary Chromium profile for ' + pendingCount + ' incomplete live BLB searches.');
  console.log('[SETUP] No extension is loaded; your normal browser profile and installed extension will not be modified.');
  context = await chromium.launchPersistentContext(profileDir, { headless: false });
  context.on('close', () => {
    if (runFinalizing) return;
    contextClosed = true;
    stopping = true;
    console.error('[BROWSER-CLOSED] Temporary Chromium closed before validation finished.');
  });

  let nextIndex = 0;
  const active = new Map();
  saveReports(results, metadata);
  console.log('[START] ' + allRows.length + ' candidate searches; concurrency=' + CONCURRENCY + '; heartbeat=30s.');
  console.log('[OUTPUT] ' + OUT_DIR);
  const heartbeat = setInterval(() => {
    const complete = results.filter(Boolean);
    const good = complete.filter(x => x.httpStatus === 200 && x.hostname === 'www.blueletterbible.org' && !x.navigationError && (x.noResults || x.uniqueKjvVerseLinkCount > 0)).length;
    console.log('[HEARTBEAT] ' + complete.length + '/' + allRows.length + ' saved | ' + good + ' successful | ' + (complete.length-good) + ' failed | ' + active.size + ' active | ' + Math.round((Date.now()-startedAt)/1000) + 's elapsed');
    for (const item of active.values()) console.log('  [ACTIVE] #' + item.index + '/' + allRows.length + ' "' + item.phrase + '" running ' + Math.round((Date.now()-item.startedAt)/1000) + 's');
  }, HEARTBEAT_MS);

  const workers = Array.from({ length: CONCURRENCY }, async (_, workerId) => {
    const page = await context.newPage();
    try {
      while (!stopping) {
        let index;
        do { index = nextIndex++; } while (index < allRows.length && results[index]);
        if (index >= allRows.length) break;
        const row = allRows[index];
        active.set(workerId, { index: index + 1, phrase: row.phrase, startedAt: Date.now() });
        console.log('[START ' + (index+1) + '/' + allRows.length + '] ' + row.phrase);
        let response = null, navigationError = null, finalUrl = '', title = '', bodyText = '', verseRows = [], occurrenceCount = null, verseCount = null;
        const pageErrors = [];
        const onError = error => pageErrors.push(String(error?.message || error));
        page.on('pageerror', onError);
        try {
          response = await page.goto(row.url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
          // BLB may render Primary results inside a frame or after the initial page shell.
          // Open the Primary tab when available, then poll all frames for actual result evidence.
          const primaryTab = page.getByText(/^Primary(?:\s*[\d,]+)?$/).first();
          if (await primaryTab.count().catch(() => 0)) {
            await primaryTab.click({ timeout: 5000 }).catch(() => {});
          }

          const collectEvidence = async () => {
            const frames = [];
            for (const frame of page.frames()) {
              try {
                const evidence = await frame.evaluate(() => {
                  const body = document.body?.innerText || '';
                  const anchors = Array.from(document.querySelectorAll('a[href*="/kjv/"]')).map(a => {
                    let pathname = '';
                    try { pathname = new URL(a.href).pathname; } catch { return null; }
                    if (!/^\/kjv\/[a-z0-9]+\/\d+\/\d+(?:\/|$)/i.test(pathname)) return null;
                    const reference = (a.innerText || a.textContent || '').trim().replace(/\s+/g, ' ');
                    // BLB verse links can sit in a narrow reference-only wrapper.
                    // Walk outward and retain the smallest ancestor that also contains
                    // meaningful verse text, rather than recording only "Rom 6:4".
                    let container = a;
                    let snippet = '';
                    for (let depth = 0; depth < 9 && container; depth += 1, container = container.parentElement) {
                      const candidate = (container.innerText || container.textContent || '').trim().replace(/\s+/g, ' ');
                      const referenceIndex = candidate.toLowerCase().indexOf(reference.toLowerCase());
                      const trailingText = referenceIndex >= 0 ? candidate.slice(referenceIndex + reference.length).trim() : '';
                      if (trailingText.length >= 35) {
                        snippet = candidate.slice(0, 1200);
                        break;
                      }
                    }
                    return {
                      reference,
                      href: a.href,
                      snippet
                    };
                  }).filter(Boolean);
                  return { url: location.href, body, anchors };
                });
                frames.push(evidence);
              } catch (error) {
                frames.push({ url: frame.url(), body: '', anchors: [], frameError: String(error?.message || error) });
              }
            }
            return frames;
          };

          let frameEvidence = [];
          const resultSignal = /PRIMARY RESULTS|occurs?\s+[\d,]+\s+(?:times?|occurrences?)\s+in\s+[\d,]+\s+verses?\s+in\s+the\s+KJV|no results|no verses found/i;
          const waitDeadline = Date.now() + 30000;
          do {
            frameEvidence = await collectEvidence();
            const combined = frameEvidence.map(frame => frame.body).join('\n');
            const verseLinkCount = frameEvidence.reduce((count, frame) => count + frame.anchors.length, 0);
            if (resultSignal.test(combined) || verseLinkCount > 0) break;
            await new Promise(resolve => setTimeout(resolve, 500));
          } while (Date.now() < waitDeadline);

          finalUrl = page.url();
          title = await page.title().catch(() => '');
          bodyText = frameEvidence.map(frame => frame.body).filter(Boolean).join('\n');
          const summary = bodyText.match(/(?:occurs?\s+)?([\d,]+)\s+(?:occurrences?|times?)\s+in\s+([\d,]+)\s+verses?\s+in\s+the\s+KJV/i) ||
            bodyText.match(/([\d,]+)\s+KJV\s+verses?\s*[,;:]?\s*([\d,]+)\s+(?:occurrences?|times?)/i);
          if (summary) { occurrenceCount = Number(summary[1].replace(/,/g,'')); verseCount = Number(summary[2].replace(/,/g,'')); }
          const seenVerseLinks = new Set();
          verseRows = frameEvidence.flatMap(frame => frame.anchors).filter(row => {
            if (seenVerseLinks.has(row.href)) return false;
            seenVerseLinks.add(row.href);
            return true;
          });
        } catch (error) {
          navigationError = String(error?.message || error);
          try { finalUrl = page.url(); } catch {}
          title = await page.title().catch(() => '');
          bodyText = await page.locator('body').innerText().catch(() => '');
        } finally { page.off('pageerror', onError); }
        const normalize = value => String(value || '').toLowerCase().match(/[a-z0-9]+/g)?.join(' ') || '';
        const normalizedPhrase = normalize(row.phrase);
        const exactPhraseVerseCount = verseRows.filter(v => normalize(v.snippet).includes(normalizedPhrase)).length;
        results[index] = { ...row, httpStatus: response?.status() ?? null, finalUrl,
          hostname: (() => { try { return new URL(finalUrl).hostname; } catch { return ''; } })(),
          title, occurrenceCount, verseCount, uniqueKjvVerseLinkCount: verseRows.length,
          exactPhraseVerseCount, verses: verseRows.slice(0,30),
          noResults: /no results|no verses found/i.test(bodyText), bodyExcerpt: bodyText.slice(0,1800),
          pageErrors, navigationError };
        active.delete(workerId);
        const saved = saveReports(results, metadata);
        const ok = results[index].httpStatus === 200 && results[index].hostname === 'www.blueletterbible.org' && !results[index].navigationError && (results[index].noResults || results[index].uniqueKjvVerseLinkCount > 0);
        console.log('[DONE ' + (index+1) + '/' + allRows.length + '] ' + row.phrase + ' | HTTP ' + (results[index].httpStatus ?? 'none') +
          ' | verses=' + (verseCount ?? 'n/a') + ' | links=' + verseRows.length + ' | ' + (ok ? 'OK' : 'CHECK') +
          ' | successful=' + saved.successfulSearches + '/' + allRows.length + ' | ' + Math.round((Date.now()-startedAt)/1000) + 's');
        if (contextClosed) break;
      }
    } finally { active.delete(workerId); await page.close().catch(() => {}); }
  });

  const onSigint = () => { stopping = true; console.log('\n[STOP] Finishing current searches and saving checkpoint. Run the same command later to resume.'); };
  process.on('SIGINT', onSigint);
  try { await Promise.all(workers); }
  finally {
    clearInterval(heartbeat);
    process.off('SIGINT', onSigint);
    const summary = saveReports(results, metadata);
    console.log('[SUMMARY] ' + summary.attemptedSearches + '/' + allRows.length + ' attempted; ' + summary.successfulSearches + ' successful; ' + summary.failedSearches + ' failed.');
    console.log('[FILES] ' + FINAL_JSON + '\n[FILES] ' + FINAL_CSV + '\n[CHECKPOINT] ' + CHECKPOINT);
    const interruptedOrClosed = contextClosed || stopping;
    runFinalizing = true;
    await context.close().catch(() => {});
    if (interruptedOrClosed || summary.successfulSearches !== allRows.length || summary.failedSearches !== 0) {
      console.error('[FAILED] Comparison incomplete. Do not use these results for phrase-quality conclusions.');
      process.exitCode = 2;
    } else {
      console.log('[COMPLETE] All candidate searches returned usable BLB results.');
    }
  }
}
main().catch(async error => {
  console.error('[FATAL]', error.stack || error);
  if (context) { runFinalizing = true; await context.close().catch(() => {}); }
  process.exitCode = 1;
});
