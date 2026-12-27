#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..');
const EXTENSION_SOURCE = path.join(ROOT, 'extension');
const FIXTURE = path.join(ROOT, 'tests/fixtures/holy-spirit-250-point-selection.txt');
const OUT_DIR = path.join(ROOT, 'artifacts/pr1541-live-blb-criteria-comparison');
const CHECKPOINT = path.join(OUT_DIR, 'checkpoint.json');
const FINAL_JSON = path.join(OUT_DIR, 'results.json');
const FINAL_CSV = path.join(OUT_DIR, 'results.csv');
const CONCURRENCY = Math.max(1, Math.min(4, Number(process.env.BLB_SEARCH_CONCURRENCY || 2)));
const NAV_TIMEOUT = Math.max(15000, Number(process.env.BLB_SEARCH_TIMEOUT_MS || 45000));
const HEARTBEAT_MS = 30000;

// Research-only expansions of the four shared phrases. These are quoted KJV
// clauses adjacent to the matching words in the live BLB verse snippets.
// They are deliberately kept outside both production extractor term sets.
const CONTEXT_RESEARCH = [
  { phrase:'created all things by Jesus Christ', family:'created all things', source:'Ephesians 3:9' },
  { phrase:'thou hast created all things', family:'created all things', source:'Revelation 4:11' },
  { phrase:'for thy pleasure they are and were created', family:'created all things', source:'Revelation 4:11' },
  { phrase:'the love of God is shed abroad in our hearts', family:'love of God', source:'Romans 5:5' },
  { phrase:'shed abroad in our hearts', family:'love of God', source:'Romans 5:5' },
  { phrase:'direct your hearts into the love of God', family:'love of God', source:'2 Thessalonians 3:5' },
  { phrase:'the Lord direct your hearts', family:'love of God', source:'2 Thessalonians 3:5' },
  { phrase:'separate us from the love of God', family:'love of God', source:'Romans 8:39' },
  { phrase:'which is in Christ Jesus our Lord', family:'love of God', source:'Romans 8:39' },
  { phrase:'God hath not given us the spirit of fear', family:'spirit the word', source:'2 Timothy 1:7' },
  { phrase:'God hath not given us the spirit of fear; but of power, and of love, and of a sound mind', family:'spirit the word', source:'2 Timothy 1:7' },
  { phrase:'God gave them up unto vile affections', family:'god gave', source:'Romans 1:26' },
  { phrase:'God gave them over to a reprobate mind', family:'god gave', source:'Romans 1:28' },
  { phrase:'of power and of love and of a sound mind', family:'spirit the word', source:'2 Timothy 1:7' },
  { phrase:'the word of wisdom', family:'spirit the word', source:'1 Corinthians 12:8' },
  { phrase:'the word of knowledge by the same Spirit', family:'spirit the word', source:'1 Corinthians 12:8' },
  { phrase:'God gave them up', family:'god gave', source:'Romans 1:26' },
  { phrase:'gave them up unto vile affections', family:'god gave', source:'Romans 1:26' },
  { phrase:'God gave them over', family:'god gave', source:'Romans 1:28' },
  { phrase:'gave them over to a reprobate mind', family:'god gave', source:'Romans 1:28' },
  { phrase:'did not like to retain God in their knowledge', family:'god gave', source:'Romans 1:28' }
];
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
function normalizedWords(value) {
  return String(value || '').toLowerCase().replace(/[’']/g, "'").match(/[a-z0-9]+/g) || [];
}
function findSourceContexts(phrase, selection) {
  const target = normalizedWords(phrase);
  if (!target.length) return { points:[], contexts:[], matchType:'none' };
  const exact = [], ordered = [];
  for (const line of String(selection || '').split(/\r?\n/)) {
    const match = /^\s*(\d+)\.\s*(.+)$/.exec(line);
    if (!match) continue;
    const tokens = normalizedWords(match[2]);
    let contiguous = false;
    for (let start = 0; start <= tokens.length - target.length; start++) {
      if (target.every((word, offset) => tokens[start + offset] === word)) {
        contiguous = true;
        break;
      }
    }
    if (contiguous) {
      exact.push({ point:match[1], context:match[2].trim() });
      continue;
    }
    // Preserve source attribution for phrase candidates whose KJV word order
    // is retained but whose source sentence inserts a short connector (e.g.
    // "Spirit and the Word" -> "spirit the word").
    let previous = -1, totalGap = 0, matched = true;
    for (const word of target) {
      const next = tokens.indexOf(word, previous + 1);
      if (next < 0) { matched = false; break; }
      if (previous >= 0) totalGap += next - previous - 1;
      previous = next;
    }
    if (matched && totalGap <= 3) ordered.push({ point:match[1], context:match[2].trim() });
  }
  const matches = exact.length ? exact : ordered;
  return {
    points:[...new Set(matches.map(item => item.point))],
    contexts:matches.map(item => 'Point ' + item.point + ': ' + item.context),
    matchType:exact.length ? 'exact' : (ordered.length ? 'ordered-token-subsequence' : 'none')
  };
}
async function readKjvVerseRows(page) {
  return page.locator('a[href*="/kjv/"]').evaluateAll(anchors => {
    const seen = new Set(), rows = [];
    for (const a of anchors) {
      let pathname = '';
      try { pathname = new URL(a.href).pathname; } catch { continue; }
      if (!/^\/kjv\/[a-z0-9]+\/\d+\/\d+(?:\/|$)/i.test(pathname)) continue;
      if (seen.has(a.href)) continue;
      seen.add(a.href);
      const reference = (a.innerText || a.textContent || '').trim();
      let snippet = '';
      let node = a;
      // BLB places the reference link beside, rather than around, the verse
      // text. Walk upward to the smallest compact result container containing
      // both; the old fixed parent selector captured only the reference.
      for (let depth = 0; node && depth < 7; depth++, node = node.parentElement) {
        const candidate = (node.innerText || node.textContent || '').trim().replace(/\s+/g,' ');
        if (candidate.length > reference.length + 20 && candidate.length <= 1200 &&
            candidate.toLowerCase().includes(reference.toLowerCase())) {
          snippet = candidate.slice(0,1000);
          break;
        }
      }
      rows.push({ reference, href:a.href, snippet });
    }
    return rows;
  });
}
function saveReports(rows, metadata) {
  const complete = rows.filter(Boolean);
  const summary = {
    method: 'Real Playwright browser navigations to official Blue Letter Bible KJV Criteria Search pages',
    productionRoutingChanged: false,
    sourceFixture: 'tests/fixtures/holy-spirit-250-point-selection.txt',
    comparisonTarget: 'independently invoked legacy residual extractor (with production verse-coverage qualification) vs enhanced residual Criteria extraction',
    baselineMethod: 'extractKjvPassageSearchQueryLegacy + qualifyCriteriaTerms using the same excluded references',
    enhancedMethod: 'extractKjvPassageSearchQuery with allowResidualProseTerms and excludedVerseRefs',
    preflight: metadata.preflight,
    baselinePhraseCount: metadata.productionTerms.length,
    enhancedPhraseCount: metadata.experimentalTerms.length,
    sharedPhraseCount: metadata.productionTerms.filter(x => metadata.experimentalSet.has(x)).length,
    uniquePhraseCount: metadata.allRows.length,
    attemptedSearches: complete.length,
    completedSearches: complete.filter(x => x.httpStatus === 200 && x.hostname === 'www.blueletterbible.org' && !x.navigationError).length,
    successfulSearches: complete.filter(x => x.httpStatus === 200 && x.hostname === 'www.blueletterbible.org' && !x.navigationError && (x.noResults || x.uniqueKjvVerseLinkCount > 0)).length,
    failedSearches: complete.filter(x => !(x.httpStatus === 200 && x.hostname === 'www.blueletterbible.org' && !x.navigationError && (x.noResults || x.uniqueKjvVerseLinkCount > 0))).length,
    updatedAt: new Date().toISOString(),
    results: complete
  };
  atomicWrite(CHECKPOINT, JSON.stringify({ metadata: { productionTerms: metadata.productionTerms, experimentalTerms: metadata.experimentalTerms, preflight: metadata.preflight }, summary }, null, 2));
  atomicWrite(FINAL_JSON, JSON.stringify(summary, null, 2));
  const columns = ['phrase','baseline','experimental','quality_status','source_point','source_match_type','research_family','http_status','occurrences','kjv_verse_count','unique_kjv_verse_links','exact_phrase_snippet_verse_count','no_results','criteria_url','useful_references','source_context','navigation_error'];
  const csv = [columns.map(csvCell).join(','), ...complete.map(x => [
    x.phrase,x.baseline,x.experimental,x.qualityStatus,x.sourcePoint,x.sourceMatchType,x.researchFamily || '',x.httpStatus,x.occurrenceCount,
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
    channel: 'chromium',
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
  console.log('[SETUP] Extension service worker ready; deriving baseline and enhanced phrase sets from the actual PR #1541 production functions.');
  const comparison = await worker.evaluate(async ({rawSelection, researchPhrases}) => {
    await ensureKjvVerseCorpusLoaded();
    const decision = await classifySelectionForBlb(rawSelection);
    if (!decision?.valid) throw new Error('The source fixture did not produce a valid selection classification.');
    const refs = Array.isArray(decision.refs) ? decision.refs : [];
    if (!refs.length) throw new Error('Expected explicit Bible references in the source fixture; found none.');
    const excludedVerseTexts = refs.map(ref => getKjvVerseTextForSelectionRef(ref)).filter(Boolean);
    const excludedVerseRefs = refs.map(ref => {
      const book = bookData.find(item => String(item.name || '').trim().toLowerCase() === String(ref.book || '').trim().toLowerCase());
      return { bookNumber:Number(ref.bookNumber ?? book?.bookNumber), chapter:Number(ref.chapter), from:Number(ref.from), to:Number(ref.to ?? ref.from) };
    }).filter(ref => Number.isInteger(ref.bookNumber) && Number.isInteger(ref.chapter) && Number.isInteger(ref.from) && Number.isInteger(ref.to));
    if (!String(decision.remainingText || '').trim()) throw new Error('The classifier produced no residual prose after reference and quotation exclusions.');
    const parseTerms = query => [...String(query || '').matchAll(/\"([^\"]+)\"/g)].map(match => normalizeKjvPassageWords(match[1]).join(' ')).filter(Boolean);
    // Build the baseline independently from the legacy extractor. Do not use
    // decision.kjvPassageQuery here: classifySelectionForBlb already invokes
    // the enhanced extractor on this PR, which would compare the enhanced
    // implementation against itself and produce a false legacy baseline.
    const legacyRawQuery = extractKjvPassageSearchQueryLegacy(
      decision.remainingText,
      excludedVerseTexts,
      { allowResidualProseTerms:true }
    ) || '';
    const legacyTerms = [...new Set(parseTerms(legacyRawQuery))];
    const isExcludedVerseWording = createCitedVerseWordingExcluder(excludedVerseTexts);
    const eligibleLegacyTerms = legacyTerms.filter(term => !isExcludedVerseWording(term));
    const qualifiedLegacy = await globalThis.BLBGenericClauseDiscovery.qualifyCriteriaTerms(
      eligibleLegacyTerms,
      KJV_CORPUS_VERSES,
      self.KJV_CORPUS_WORD_VERSE_INDEX,
      excludedVerseRefs
    );
    // Apply the same verse-coverage qualification used by the production
    // residual builder before treating legacy terms as the baseline.
    const baselineQuery = makeQuotedCriteriaOrQuery(qualifiedLegacy.map(item => item.term)) || '';
    // This is the actual enhanced production API used by mixed-reference
    // residual extraction. It independently qualifies legacy and generic terms.
    const enhancedQuery = await extractKjvPassageSearchQuery(
      decision.remainingText,
      excludedVerseTexts,
      { allowResidualProseTerms:true, excludedVerseRefs }
    );
    const productionTerms = [...new Set(parseTerms(baselineQuery))];
    const experimentalTerms = [...new Set(parseTerms(enhancedQuery))];
    const allResearchMatches = await globalThis.BLBGenericClauseDiscovery.qualifyCriteriaTerms(
      researchPhrases, KJV_CORPUS_VERSES, self.KJV_CORPUS_WORD_VERSE_INDEX, []
    );
    const qualifiedResearch = await globalThis.BLBGenericClauseDiscovery.qualifyCriteriaTerms(
      researchPhrases, KJV_CORPUS_VERSES, self.KJV_CORPUS_WORD_VERSE_INDEX, excludedVerseRefs
    );
    const qualifiedResearchSet = new Set(qualifiedResearch.map(item => item.term));
    const contextResearchQualification = {
      inputCount:researchPhrases.length,
      retainedPhrases:researchPhrases.filter(phrase => qualifiedResearchSet.has(normalizeKjvPassageWords(phrase).join(' '))),
      notRetainedPhrases:researchPhrases.filter(phrase => !qualifiedResearchSet.has(normalizeKjvPassageWords(phrase).join(' '))),
      exactKjvMatches:allResearchMatches.map(item => ({
        term:item.term,
        matchingVerses:item.matchingVerses.map(verse => ({
          id:verse.id, book:verse.book, chapter:verse.chapter, verse:verse.verse
        }))
      })),
      qualifiedTerms:qualifiedResearch.map(item => ({
        term:item.term,
        matchingVerses:item.matchingVerses.map(verse => ({
          id:verse.id, book:verse.book, chapter:verse.chapter, verse:verse.verse
        }))
      }))
    };
    if (!productionTerms.length && !experimentalTerms.length) throw new Error('Both production extractors returned no searchable Criteria phrases.');
    return { productionTerms, experimentalTerms, contextResearchQualification, searchBaseUrl:BLBShared.urls.blbSearch, residualWordCount:String(decision.remainingText).trim().split(/\s+/).filter(Boolean).length, excludedReferenceCount:refs.length, excludedVerseTextCount:excludedVerseTexts.length, excludedVerseRefCount:excludedVerseRefs.length, baselineQuery, enhancedQuery };
  }, {rawSelection:selection, researchPhrases:CONTEXT_RESEARCH.map(item => item.phrase)});
  const productionSet = new Set(comparison.productionTerms);
  const experimentalSet = new Set(comparison.experimentalTerms);
  const allTerms = [...new Set([...comparison.productionTerms, ...comparison.experimentalTerms])];
  if (!allTerms.length) throw new Error('The baseline/enhanced union contains no unique phrases.');
  const researchByPhrase = new Map(CONTEXT_RESEARCH.map(item => [item.phrase, item]));
  const searchTerms = [...new Set([...allTerms, ...CONTEXT_RESEARCH.map(item => item.phrase)])];
  const allRows = searchTerms.map(phrase => {
    const url = new URL(comparison.searchBaseUrl);
    url.searchParams.set('Criteria', '"' + phrase + '"');
    url.searchParams.set('t', 'KJV');
    const baseline = productionSet.has(phrase);
    const experimental = experimentalSet.has(phrase);
    const research = researchByPhrase.get(phrase);
    const source = findSourceContexts(phrase, selection);
    return { phrase, baseline, experimental,
      qualityStatus: research ? 'context-research' : (baseline && experimental ? 'shared' : (experimental ? 'enhanced-only' : 'baseline-only')),
      sourcePoint:research ? research.source : source.points.join('; '),
      sourceMatchType:research ? 'adjacent-kjv-clause' : source.matchType,
      sourceContext:research ? 'Research expansion of "' + research.family + '" using adjacent KJV wording (' + research.source + ').' : source.contexts.join(' || '),
      researchFamily:research?.family || '',
      url:url.toString() };
  });
  const metadata = { productionTerms: comparison.productionTerms, experimentalTerms: comparison.experimentalTerms, experimentalSet, allRows, preflight:comparison };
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
  console.log('[PREFLIGHT] baseline=' + comparison.productionTerms.length + ' enhanced=' + comparison.experimentalTerms.length + ' shared=' + comparison.productionTerms.filter(x => experimentalSet.has(x)).length + ' unique=' + allRows.length + ' residualWords=' + comparison.residualWordCount + ' excludedRefs=' + comparison.excludedReferenceCount + '.');
  console.log('[START] ' + allRows.length + ' unique real BLB searches; concurrency=' + CONCURRENCY + '; heartbeat=30s.');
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
        let response = null, navigationError = null, finalUrl = '', title = '', bodyText = '', verseRows = [], occurrenceCount = null, verseCount = null, retryDiagnostics = null;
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
          verseRows = await readKjvVerseRows(page);
          // A successful HTTP response can precede BLB's asynchronous Criteria results.
          // Retry only when neither verse links nor an explicit no-results state was rendered.
          if (response?.status() === 200 && verseRows.length === 0 && !/no results|no verses found/i.test(bodyText)) {
            retryDiagnostics = { firstTitle:title, firstUrl:finalUrl, firstBodyExcerpt:bodyText.slice(0,900) };
            console.log('[RETRY] No recognizable BLB result state for "' + row.phrase + '"; reloading once and waiting for rendered Criteria results.');
            await page.reload({ waitUntil:'domcontentloaded', timeout:NAV_TIMEOUT });
            await page.waitForFunction(() => {
              const body = document.body?.innerText || '';
              return /PRIMARY RESULTS|occurs?\s+[\d,]+\s+(?:times?|occurrences?)\s+in\s+[\d,]+\s+verses?\s+in\s+the\s+KJV/i.test(body) ||
                /no results|no verses found/i.test(body);
            }, { timeout:25000 }).catch(() => {});
            const retryPrimary = page.getByText(/^Primary(?:\s*[\d,]+)?$/).first();
            if (await retryPrimary.count().catch(() => 0)) await retryPrimary.click({ timeout:5000 }).catch(() => {});
            await page.waitForTimeout(1500);
            finalUrl = page.url();
            title = await page.title().catch(() => '');
            bodyText = await page.locator('body').innerText().catch(() => '');
            verseRows = await readKjvVerseRows(page);
            retryDiagnostics = { ...retryDiagnostics, retryTitle:title, retryUrl:finalUrl,
              retryBodyExcerpt:bodyText.slice(0,1200), retryVerseLinkCount:verseRows.length,
              retryNoResults:/no results|no verses found/i.test(bodyText) };
            const retrySummary = bodyText.match(/(?:occurs?\s+)?([\d,]+)\s+(?:occurrences?|times?)\s+in\s+([\d,]+)\s+verses?\s+in\s+the\s+KJV/i) ||
              bodyText.match(/([\d,]+)\s+KJV\s+verses?\s*[,;:]?\s*([\d,]+)\s+(?:occurrences?|times?)/i);
            if (retrySummary) { occurrenceCount = Number(retrySummary[1].replace(/,/g,'')); verseCount = Number(retrySummary[2].replace(/,/g,'')); }
            console.log('[RETRY-DONE] "' + row.phrase + '" | title="' + title + '" | verseLinks=' + verseRows.length +
              ' | noResults=' + /no results|no verses found/i.test(bodyText));
          }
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
          pageErrors, navigationError, retryDiagnostics: typeof retryDiagnostics === 'undefined' ? null : retryDiagnostics };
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
      console.log('[COMPLETE] All ' + allRows.length + ' baseline/enhanced union searches returned usable BLB results.');
    }
  }
}
main().catch(async error => {
  console.error('[FATAL]', error.stack || error);
  if (context) { runFinalizing = true; await context.close().catch(() => {}); }
  process.exitCode = 1;
});
