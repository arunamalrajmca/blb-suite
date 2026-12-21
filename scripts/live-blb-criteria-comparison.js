#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..');
const EXTENSION_SOURCE = path.join(ROOT, 'extension');
const FIXTURE = path.join(ROOT, 'tests/fixtures/holy-spirit-250-point-selection.txt');
const OUT_DIR = path.join(ROOT, 'artifacts/live-blb-criteria-comparison');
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
    sourceFixture: 'tests/fixtures/holy-spirit-250-point-selection.txt',
    productionPhraseCount: metadata.productionTerms.length,
    experimentalPhraseCount: metadata.experimentalTerms.length,
    sharedPhraseCount: metadata.productionTerms.filter(x => metadata.experimentalSet.has(x)).length,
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
  if (!fs.existsSync(FIXTURE)) throw new Error('Missing source fixture: ' + FIXTURE);
  const selection = fs.readFileSync(FIXTURE, 'utf8');
  const tempExtension = fs.mkdtempSync(path.join(os.tmpdir(), 'kjv-scripture-tools-live-blb-'));
  const extensionPath = path.join(tempExtension, 'extension');
  fs.cpSync(EXTENSION_SOURCE, extensionPath, { recursive: true });
  const manifestPath = path.join(extensionPath, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.host_permissions = [...new Set([...(manifest.host_permissions || []), 'https://www.blueletterbible.org/*', 'https://blueletterbible.org/*'])];
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  console.log('[SETUP] Launching a separate Chromium profile with a temporary copy of the extension.');
  console.log('[SETUP] Your normal Brave/Chrome profile and installed extension will not be modified.');
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kjv-scripture-tools-blb-profile-'));
  context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    args: ['--disable-extensions-except=' + extensionPath, '--load-extension=' + extensionPath]
  });
  context.on('close', () => {
    if (runFinalizing) return;
    contextClosed = true;
    stopping = true;
    console.error('[BROWSER-CLOSED] Temporary Chromium closed before the comparison finished.');
  });
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 30000 });
  console.log('[SETUP] Extension service worker ready; deriving phrase sets from the PR #1486 implementation.');
  const comparison = await worker.evaluate(async rawSelection => {
    await ensureKjvVerseCorpusLoaded();
    const decision = await classifySelectionForBlb(rawSelection);
    const refs = decision.refs || [];
    const excluded = refs.map(ref => getKjvVerseTextForSelectionRef(ref)).filter(Boolean);
    const parseTerms = query => [...String(query || '').matchAll(/"([^"]+)"/g)]
      .map(match => normalizeKjvPassageWords(match[1]).join(' ')).filter(Boolean);
    const productionTerms = [...new Set(parseTerms(decision.kjvPassageQuery))];
    const contextComparison = buildExperimentalContextPreservingResidualComparison(decision.remainingText || '', excluded);
    const quality = buildExperimentalContextResidualQualityStage(contextComparison);
    return { productionTerms, experimentalTerms: quality.terms, qualityResults: quality.results, searchBaseUrl: BLBShared.urls.blbSearch };
  }, selection);
  if (comparison.productionTerms.length !== 8 || comparison.experimentalTerms.length !== 136) {
    throw new Error('Phrase-set mismatch: production=' + comparison.productionTerms.length + ', experimental=' + comparison.experimentalTerms.length + '; expected 8 and 136.');
  }
  const productionSet = new Set(comparison.productionTerms);
  const experimentalSet = new Set(comparison.experimentalTerms);
  const qualityByTerm = new Map(comparison.qualityResults.filter(x => x.outputPhrase).map(x => [x.outputPhrase, x]));
  const allTerms = [...new Set([...comparison.productionTerms, ...comparison.experimentalTerms])];
  if (allTerms.length !== 140) throw new Error('Expected 140 unique phrases; found ' + allTerms.length + '.');
  const allRows = allTerms.map(phrase => {
    const url = new URL(comparison.searchBaseUrl);
    url.searchParams.set('Criteria', phrase);
    url.searchParams.set('t', 'KJV');
    const quality = qualityByTerm.get(phrase);
    return { phrase, baseline: productionSet.has(phrase), experimental: experimentalSet.has(phrase),
      qualityStatus: quality?.status || 'baseline-only', sourcePoint: quality?.sourcePoint ?? '',
      sourceContext: quality?.context || '', url: url.toString() };
  });
  const metadata = { productionTerms: comparison.productionTerms, experimentalTerms: comparison.experimentalTerms, experimentalSet, allRows };
  let results = new Array(allRows.length);
  if (fs.existsSync(CHECKPOINT)) {
    try {
      const old = JSON.parse(fs.readFileSync(CHECKPOINT, 'utf8'));
      if (old.summary?.results) {
        const byPhrase = new Map(old.summary.results.map(x => [x.phrase, x]));
        results = allRows.map(row => {
          const previous = byPhrase.get(row.phrase);
          return previous?.httpStatus === 200 && previous.hostname === 'www.blueletterbible.org' && !previous.navigationError && (previous.noResults || previous.uniqueKjvVerseLinkCount > 0) ? previous : undefined;
        });
        console.log('[RESUME] Reusing ' + results.filter(Boolean).length + ' successful searches; retrying incomplete/failed phrases.');
      }
    } catch (error) { console.log('[RESUME] Existing checkpoint could not be read; starting fresh: ' + error.message); }
  }

  let nextIndex = 0;
  const active = new Map();
  saveReports(results, metadata);
  console.log('[START] ' + allRows.length + ' unique searches; concurrency=' + CONCURRENCY + '; heartbeat=30s.');
  console.log('[OUTPUT] ' + OUT_DIR);
  const heartbeat = setInterval(() => {
    const complete = results.filter(Boolean);
    const good = complete.filter(x => x.httpStatus === 200 && x.hostname === 'www.blueletterbible.org' && !x.navigationError && (x.noResults || x.uniqueKjvVerseLinkCount > 0)).length;
    console.log('[HEARTBEAT] ' + complete.length + '/140 saved | ' + good + ' successful | ' + (complete.length-good) + ' failed | ' + active.size + ' active | ' + Math.round((Date.now()-startedAt)/1000) + 's elapsed');
    for (const item of active.values()) console.log('  [ACTIVE] #' + item.index + '/140 "' + item.phrase + '" running ' + Math.round((Date.now()-item.startedAt)/1000) + 's');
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
        console.log('[START ' + (index+1) + '/140] ' + row.phrase);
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
            return /PRIMARY RESULTS|occurs?\\s+[\\d,]+\\s+(?:times?|occurrences?)\\s+in\\s+[\\d,]+\\s+verses?\\s+in\\s+the\\s+KJV/i.test(body) ||
              /no results|no verses found/i.test(body);
          }, { timeout: 15000 }).catch(() => {});
          finalUrl = page.url();
          title = await page.title().catch(() => '');
          bodyText = await page.locator('body').innerText().catch(() => '');
          const summary = bodyText.match(/(?:occurs?\\s+)?([\\d,]+)\\s+(?:occurrences?|times?)\\s+in\\s+([\\d,]+)\\s+verses?\\s+in\\s+the\\s+KJV/i) ||
            bodyText.match(/([\\d,]+)\\s+KJV\\s+verses?\\s*[,;:]?\\s*([\\d,]+)\\s+(?:occurrences?|times?)/i);
          if (summary) { occurrenceCount = Number(summary[1].replace(/,/g,'')); verseCount = Number(summary[2].replace(/,/g,'')); }
          verseRows = await page.locator('a[href*="/kjv/"]').evaluateAll(anchors => {
            const seen = new Set(), rows = [];
            for (const a of anchors) {
              let pathname = '';
              try { pathname = new URL(a.href).pathname; } catch { continue; }
              // Keep Bible verse routes only; /lexicon/.../kjv/ are Strong's entries, not verses.
              if (!/^\\/kjv\\/[a-z0-9]+\\/\\d+\\/\\d+(?:\\/|$)/i.test(pathname)) continue;
              if (seen.has(a.href)) continue;
              seen.add(a.href);
              const container = a.closest('tr') || a.closest('li') || a.parentElement?.parentElement || a.parentElement;
              rows.push({ reference: (a.innerText || a.textContent || '').trim(), href: a.href,
                snippet: (container?.innerText || '').trim().replace(/\\s+/g,' ').slice(0,700) });
            }
            return rows;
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
        console.log('[DONE ' + (index+1) + '/140] ' + row.phrase + ' | HTTP ' + (results[index].httpStatus ?? 'none') +
          ' | verses=' + (verseCount ?? 'n/a') + ' | links=' + verseRows.length + ' | ' + (ok ? 'OK' : 'CHECK') +
          ' | successful=' + saved.successfulSearches + '/140 | ' + Math.round((Date.now()-startedAt)/1000) + 's');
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
    console.log('[SUMMARY] ' + summary.attemptedSearches + '/140 attempted; ' + summary.successfulSearches + ' successful; ' + summary.failedSearches + ' failed.');
    console.log('[FILES] ' + FINAL_JSON + '\n[FILES] ' + FINAL_CSV + '\n[CHECKPOINT] ' + CHECKPOINT);
    const interruptedOrClosed = contextClosed || stopping;
    runFinalizing = true;
    await context.close().catch(() => {});
    if (interruptedOrClosed || summary.successfulSearches !== 140 || summary.failedSearches !== 0) {
      console.error('[FAILED] Comparison incomplete. Do not use these results for phrase-quality conclusions.');
      process.exitCode = 2;
    } else {
      console.log('[COMPLETE] All 140 searches returned usable BLB results.');
    }
  }
}
main().catch(async error => {
  console.error('[FATAL]', error.stack || error);
  if (context) { runFinalizing = true; await context.close().catch(() => {}); }
  process.exitCode = 1;
});
