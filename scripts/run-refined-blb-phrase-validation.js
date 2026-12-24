#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('@playwright/test');
const { extractVerseTextSegments, countExactPhraseVerseMatches } = require('./lib/blb-criteria-verse-text');

const ROOT = path.resolve(__dirname, '..');
const EXTENSION_SOURCE = path.join(ROOT, 'extension');
const INPUT_PATH = path.resolve(ROOT, process.env.BLB_CANDIDATE_INPUT || 'inputs/refined-phrase-validation-input.json');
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
    phraseMatchMetricVersion: 2,
    phraseMatchMetric: 'Normalized contiguous phrase match against extracted KJV verse body text',
    updatedAt: new Date().toISOString(),
    results: complete
  };
  atomicWrite(CHECKPOINT, JSON.stringify({ metadata: { productionTerms: metadata.productionTerms, experimentalTerms: metadata.experimentalTerms }, summary }, null, 2));
  atomicWrite(FINAL_JSON, JSON.stringify(summary, null, 2));
  const columns = ['phrase','baseline','experimental','quality_status','source_point','http_status','occurrences','kjv_verse_count','unique_kjv_verse_links','exact_phrase_verse_text_count','no_results','criteria_url','useful_references','verse_texts','source_context','navigation_error'];
  const csv = [columns.map(csvCell).join(','), ...complete.map(x => [
    x.phrase,x.baseline,x.experimental,x.qualityStatus,x.sourcePoint,x.httpStatus,x.occurrenceCount,
    x.verseCount,x.uniqueKjvVerseLinkCount,x.exactPhraseVerseCount,x.noResults,x.url,
    x.verses.map(v => v.reference + ' ' + v.href).join(' | '),x.verses.map(v => v.reference + ': ' + (v.verseText || '')).join(' | '),x.sourceContext,x.navigationError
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
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kjv-scripture-tools-refined-blb-profile-'));
  console.log('[SETUP] Launching a separate temporary Chromium profile for ' + candidateCount + ' live BLB searches.');
  console.log('[SETUP] No extension is loaded; your normal browser profile and installed extension will not be modified.');
  context = await chromium.launchPersistentContext(profileDir, { headless: false });
  context.on('close', () => {
    if (runFinalizing) return;
    contextClosed = true;
    stopping = true;
    console.error('[BROWSER-CLOSED] Temporary Chromium closed before validation finished.');
  });
  const allRows = input.phrases.map(item => {
    const phrase = String(item.phrase || '').trim();
    if (!phrase || phrase.includes('"') || /[\r\n]/.test(phrase)) {
      throw new Error('Invalid exact KJV Criteria phrase for source point ' + item.sourcePoint + '.');
    }
    const url = new URL('https://www.blueletterbible.org/search/search.cfm');
    url.searchParams.set('Criteria', '"' + phrase + '"');
    url.searchParams.set('t', 'KJV');
    return { ...item, criteriaUrlVersion: 3, baseline: false, experimental: true, qualityStatus: 'proposed-kjv-replacement', sourceContext: 'Original: ' + item.originalPhrase + ' | Source point: ' + item.sourcePoint + ' | Reference: ' + item.reference + ' | Reason: ' + item.reason, url: url.toString() + '#s=s_primary_0_1' };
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
          // Reuse only evidence captured with this exact quoted URL format.
          // Older unquoted results (including earlier HTTP-200 responses) must
          // be rerun rather than silently promoted to exact-phrase validation.
          if (!(previous?.criteriaUrlVersion === row.criteriaUrlVersion &&
            previous?.url === row.url &&
            previous?.httpStatus === 200 && previous.hostname === 'www.blueletterbible.org' &&
            !previous.navigationError && (previous.noResults || previous.uniqueKjvVerseLinkCount > 0))) return undefined;
          if (previous.phraseMatchMetricVersion === 2) return previous;
          // Migrate older successful checkpoints from link-label snippets to verse-body text
          // without repeating any BLB navigation. If the saved excerpt is truncated, keep
          // the successful search evidence but mark the derived metric unavailable.
          const references = (previous.verses || []).map(verse => verse.reference);
          const extracted = extractVerseTextSegments(previous.bodyExcerpt || '', references);
          const verseTextByReference = new Map(extracted.map(item => [item.reference, item.verseText]));
          const verses = (previous.verses || []).map(verse => ({
            ...verse,
            verseText: verseTextByReference.get(verse.reference) || ''
          }));
          const metricAvailable = verses.length > 0 &&
            Number(previous.uniqueKjvVerseLinkCount || verses.length) <= verses.length &&
            verses.every(verse => verse.verseText);
          return {
            ...previous,
            legacyExactPhraseSnippetVerseCount: previous.exactPhraseVerseCount,
            phraseMatchMetricVersion: 2,
            phraseMatchMetricAvailable: metricAvailable,
            exactPhraseVerseCount: metricAvailable
              ? countExactPhraseVerseMatches(verses, row.phrase)
              : null,
            verses
          };
        });
        console.log('[RESUME] Reusing ' + results.filter(Boolean).length + ' successful searches; retrying incomplete/failed phrases.');
      }
    } catch (error) { console.log('[RESUME] Existing checkpoint could not be read; starting fresh: ' + error.message); }
  }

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
          // BLB initially renders category tabs; open Primary before extracting verse links.
          await page.waitForFunction(() => {
            const body = document.body?.innerText || '';
            return /\bPrimary\b/i.test(body) || /no results|no verses found/i.test(body);
          }, { timeout: 15000 }).catch(() => {});
          const primaryTab = page.getByText(/^Primary(?:\s*[\d,]+)?$/).first();
          if (await primaryTab.count().catch(() => 0)) {
            await primaryTab.click({ timeout: 5000 }).catch(() => {});
          }
          await page.waitForFunction(() => {
            const body = document.body?.innerText || '';
            return /PRIMARY RESULTS|occurs?\s+[\d,]+\s+(?:times?|occurrences?)\s+in\s+[\d,]+\s+verses?\s+in\s+the\s+KJV/i.test(body) ||
              /no results|no verses found/i.test(body);
          }, { timeout: 15000 }).catch(() => {});
          finalUrl = page.url();
          title = await page.title().catch(() => '');
          bodyText = await page.locator('body').innerText().catch(() => '');
          const summary = bodyText.match(/(?:occurs?\s+)?([\d,]+)\s+(?:occurrences?|times?)\s+in\s+([\d,]+)\s+verses?\s+in\s+the\s+KJV/i) ||
            bodyText.match(/([\d,]+)\s+KJV\s+verses?\s*[,;:]?\s*([\d,]+)\s+(?:occurrences?|times?)/i);
          if (summary) { occurrenceCount = Number(summary[1].replace(/,/g,'')); verseCount = Number(summary[2].replace(/,/g,'')); }
          verseRows = await page.locator('a[href*="/kjv/"]').evaluateAll(anchors => {
            const seen = new Set(), rows = [];
            for (const a of anchors) {
              let pathname = '';
              try { pathname = new URL(a.href).pathname; } catch { continue; }
              // Keep Bible verse routes only; /lexicon/.../kjv/ are Strong's entries, not verses.
              if (!/^\/kjv\/[a-z0-9]+\/\d+\/\d+(?:\/|$)/i.test(pathname)) continue;
              if (seen.has(a.href)) continue;
              seen.add(a.href);
              const container = a.closest('tr') || a.closest('li') || a.parentElement?.parentElement || a.parentElement;
              rows.push({ reference: (a.innerText || a.textContent || '').trim(), href: a.href,
                snippet: (container?.innerText || '').trim().replace(/\s+/g,' ').slice(0,700) });
            }
            return rows;
          });
        } catch (error) {
          navigationError = String(error?.message || error);
          try { finalUrl = page.url(); } catch {}
          title = await page.title().catch(() => '');
          bodyText = await page.locator('body').innerText().catch(() => '');
        } finally { page.off('pageerror', onError); }
        const verseTextSegments = extractVerseTextSegments(bodyText, verseRows.map(verse => verse.reference));
        const verseTextByReference = new Map(verseTextSegments.map(item => [item.reference, item.verseText]));
        verseRows = verseRows.map(verse => ({
          ...verse,
          verseText: verseTextByReference.get(verse.reference) || ''
        }));
        // The JSON report intentionally retains at most 30 verse rows. If a result has
        // more than 30 references, do not publish a count that cannot be audited
        // from the saved verseText records.
        const phraseMatchMetricAvailable = verseRows.length > 0 && verseRows.length <= 30 &&
          verseRows.every(verse => verse.verseText);
        const exactPhraseVerseCount = phraseMatchMetricAvailable
          ? countExactPhraseVerseMatches(verseRows, row.phrase)
          : null;
        results[index] = { ...row, httpStatus: response?.status() ?? null, finalUrl,
          hostname: (() => { try { return new URL(finalUrl).hostname; } catch { return ''; } })(),
          title, occurrenceCount, verseCount, uniqueKjvVerseLinkCount: verseRows.length,
          phraseMatchMetricVersion: 2, phraseMatchMetricAvailable, exactPhraseVerseCount,
          verses: verseRows.slice(0,30),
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
