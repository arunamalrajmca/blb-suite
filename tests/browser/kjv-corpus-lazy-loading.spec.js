const { test, expect } = require('./fixtures');
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function readCorpusAbCheckpoint(performanceOutputPath, baselineSha) {
  const samples = [];
  const seenSamples = new Set();
  let staleBaselineCheckpoint = false;
  if (fs.existsSync(performanceOutputPath)) {
    const contents = fs.readFileSync(performanceOutputPath, 'utf8');
    const hasTerminatingNewline = /\r?\n$/.test(contents);
    const lines = contents.split(/\r?\n/);
    if (hasTerminatingNewline) lines.pop();
    for (const [lineIndex, line] of lines.entries()) {
      let record;
      try { record = JSON.parse(line); }
      catch {
        // An interrupted append can leave only the final JSONL record partial.
        // Discard that tail and let the missing sample/summary be regenerated;
        // malformed complete records or interior lines remain hard failures.
        if (!hasTerminatingNewline && lineIndex === lines.length - 1) {
          console.warn('Ignoring incomplete trailing corpus A/B checkpoint line ' + (lineIndex + 1));
          break;
        }
        throw new Error('Malformed corpus A/B checkpoint at line ' + (lineIndex + 1));
      }
      // The final summary record is regenerated after all 30 paired observations.
      if (!record.sample) continue;
      if (record.scenario !== 'kjv-short-whitelist-first-use-ab' ||
          !['baseline', 'candidate'].includes(record.sample.variant) ||
          !Number.isInteger(record.sample.repetition) || record.sample.repetition < 1 ||
          record.sample.repetition > 15) {
        throw new Error('Corpus A/B checkpoint has an invalid sample identity.');
      }
      if (record.baselineSha !== baselineSha) {
        staleBaselineCheckpoint = true;
        continue;
      }
      const key = record.sample.variant + '|' + record.sample.repetition;
      if (seenSamples.has(key)) throw new Error('Duplicate corpus A/B checkpoint: ' + key);
      seenSamples.add(key);
      samples.push(record.sample);
    }
  }
  if (staleBaselineCheckpoint) {
    samples.length = 0;
    seenSamples.clear();
  }
  return { samples, seenSamples };
}

test('profiles cold and warm paragraph classification subphases', async ({ extensionWorker }, testInfo) => {
  test.setTimeout(90000);
  const selectionText = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
  const profile = await extensionWorker.evaluate(async source => {
    const targetNames = [
      'ensureKjvVerseEntriesLoaded',
      'ensureKjvWordVerseIndexLoaded',
      'ensureKjvVerseCorpusLoaded',
      'ensureKjvPhraseIndexLoaded',
      'fetchPackagedGzipJson',
      'extractBibleRefsFromSelectedTextUncached',
      'findKjvVerseRangeForSelection',
      'getKjvVerseTextForSelectionRef',
      'removeKjvVerseTextFromSelection',
      'removeQuotedTextFromSelection',
      'extractKjvPassageSearchQuery',
      'residualPhraseExistsInCorpus',
      'decodeKjvResidualWordVerseIndexes',
      'hasSortedKjvVerseIndex',
      'residualPhraseDefinitelyAbsent',
      'isGeneratedKjvPhraseCandidate',
      'isKjvScannerCandidate',
      'findExactKjvPhraseInLoadedCorpus',
      'longestCommonKjvPassage',
      'normalizeKjvPassageWords'
    ];
    const originals = new Map();
    const originalFetch = globalThis.fetch;
    const originalDecompressionStream = globalThis.DecompressionStream;
    const originalResponseJson = Response.prototype.json;
    let metrics = {};
    let loadAttribution = {};
    const resetMetrics = () => {
      metrics = Object.fromEntries(targetNames.map(name => [name, {
        calls: 0, totalMs: 0, maxMs: 0, byAsset: {}
      }]));
      loadAttribution = {
        fetches: [],
        decompression: {calls: 0, totalMs: 0, outputBytes: 0},
        responseJsonCalls: 0,
        responseJsonMs: 0
      };
    };

    globalThis.fetch = async function (...args) {
      const input = args[0];
      const url = typeof input === 'string' ? input : String(input?.url || input || '');
      const filename = url.split('/').pop().split('?')[0];
      const started = performance.now();
      try {
        const response = await originalFetch.apply(this, args);
        if (filename.endsWith('.json.gz')) {
          loadAttribution.fetches.push({
            filename,
            fetchToHeadersMs: Number((performance.now() - started).toFixed(3)),
            contentLength: Number(response.headers.get('content-length')) || null,
            ok: response.ok
          });
        }
        return response;
      } catch (error) {
        if (filename.endsWith('.json.gz')) {
          loadAttribution.fetches.push({
            filename,
            fetchToHeadersMs: Number((performance.now() - started).toFixed(3)),
            failed: true
          });
        }
        throw error;
      }
    };

    if (typeof originalDecompressionStream === 'function') {
      globalThis.DecompressionStream = function (format) {
        const transform = new originalDecompressionStream(format);
        const reader = transform.readable.getReader();
        let readStartedAt = null;
        let outputBytes = 0;
        const readable = new ReadableStream({
          async pull(controller) {
            if (readStartedAt === null) readStartedAt = performance.now();
            const {value, done} = await reader.read();
            if (done) {
              loadAttribution.decompression.calls++;
              loadAttribution.decompression.totalMs += performance.now() - readStartedAt;
              loadAttribution.decompression.outputBytes += outputBytes;
              controller.close();
            } else {
              outputBytes += value?.byteLength || 0;
              controller.enqueue(value);
            }
          },
          async cancel(reason) {
            await reader.cancel(reason);
          }
        });
        return {readable, writable: transform.writable};
      };
    }

    Response.prototype.json = function (...args) {
      const started = performance.now();
      const result = originalResponseJson.apply(this, args);
      return result.finally(() => {
        loadAttribution.responseJsonCalls++;
        loadAttribution.responseJsonMs += performance.now() - started;
      });
    };
    const record = (name, started, args) => {
      const item = metrics[name];
      if (!item) return;
      item.calls++;
      // Count normalizer invocations without timing each tiny call; its
      // per-call timer overhead would distort the surrounding scanner profile.
      if (name === 'normalizeKjvPassageWords') return;
      const elapsed = performance.now() - started;
      item.totalMs += elapsed;
      item.maxMs = Math.max(item.maxMs, elapsed);
      if (name === 'fetchPackagedGzipJson') {
        const asset = String(args?.[0] || 'unknown');
        const current = item.byAsset[asset] || {calls: 0, totalMs: 0, maxMs: 0};
        current.calls++;
        current.totalMs += elapsed;
        current.maxMs = Math.max(current.maxMs, elapsed);
        item.byAsset[asset] = current;
      }
    };

    for (const name of targetNames) {
      const original = globalThis[name];
      if (typeof original !== 'function') continue;
      originals.set(name, original);
      globalThis[name] = function (...args) {
        const started = performance.now();
        let result;
        try {
          result = original.apply(this, args);
        } catch (error) {
          record(name, started, args);
          throw error;
        }
        if (result && typeof result.then === 'function') {
          return result.finally(() => record(name, started, args));
        }
        record(name, started, args);
        return result;
      };
    }

    const corpusState = () => ({
      verseEntriesLoaded: Array.isArray(globalThis.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!globalThis.KJV_CORPUS_WORD_VERSE_INDEX,
      phraseIndexLoaded: typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
    });
    const runOnce = async () => {
      resetMetrics();
      const started = performance.now();
      const result = await classifySelectionForBlb(source);
      return {
        durationMs: Number((performance.now() - started).toFixed(3)),
        result: {
          valid: !!result?.valid,
          type: String(result?.type || ''),
          referenceCount: Array.isArray(result?.refs) ? result.refs.length : 0,
          hasKjvPassageQuery: !!result?.kjvPassageQuery
        },
        metrics: JSON.parse(JSON.stringify(metrics)),
        loadAttribution: JSON.parse(JSON.stringify(loadAttribution)),
        corpusState: corpusState()
      };
    };

    const before = corpusState();
    try {
      const cold = await runOnce();
      const warm = await runOnce();
      return {selectionText:source, before, cold, warm, wrappedFunctions:[...originals.keys()]};
    } finally {
      for (const [name, original] of originals) globalThis[name] = original;
      globalThis.fetch = originalFetch;
      globalThis.DecompressionStream = originalDecompressionStream;
      Response.prototype.json = originalResponseJson;
    }
  }, selectionText);

  console.log('BLB_SELECTION_CLASSIFICATION_PROFILE ' + JSON.stringify(profile));
  expect(profile.cold.result.valid).toBe(true);
  expect(profile.cold.result.referenceCount).toBe(2);
  expect(profile.wrappedFunctions).toContain('decodeKjvResidualWordVerseIndexes');
  expect(profile.wrappedFunctions).toContain('hasSortedKjvVerseIndex');
  expect(profile.cold.corpusState.verseEntriesLoaded).toBe(true);
  expect(profile.cold.corpusState.wordVerseIndexLoaded).toBe(true);
  // Explicit-reference residual classification must not load the phrase index.
  expect(profile.cold.corpusState.phraseIndexLoaded).toBe(false);
  expect(profile.cold.loadAttribution.fetches.map(item => item.filename).sort()).toEqual([
    'kjv-corpus-verses.json.gz',
    'kjv-corpus-word-verse-index.json.gz'
  ]);
  expect(profile.cold.loadAttribution.decompression.calls).toBe(2);
  expect(profile.cold.loadAttribution.decompression.outputBytes).toBeGreaterThan(0);
  expect(profile.cold.loadAttribution.responseJsonCalls).toBe(2);
  expect(profile.warm.loadAttribution.fetches).toHaveLength(0);
  expect(profile.warm.loadAttribution.decompression.calls).toBe(0);
  expect(profile.warm.result.valid).toBe(true);

  for (const sample of [profile.cold, profile.warm]) {
    const load = sample.loadAttribution;
    load.approximateJsonParseAndResponseMs = Number(Math.max(
      0,
      load.responseJsonMs - load.decompression.totalMs
    ).toFixed(3));
  }
  const output = JSON.stringify(profile, null, 2);
  const profilePath = path.resolve(process.cwd(), 'test-results/kjv-corpus-cold-load-profile.json');
  fs.mkdirSync(path.dirname(profilePath), {recursive:true});
  fs.writeFileSync(profilePath, output + '\n');
  expect(fs.existsSync(profilePath)).toBe(true);
  expect(JSON.parse(fs.readFileSync(profilePath, 'utf8'))).toEqual(profile);
  await testInfo.attach('kjv-corpus-cold-load-profile.json', {
    body:Buffer.from(output),
    contentType:'application/json'
  });
  const outputPath = process.env.BLB_CLASSIFICATION_PROFILE_OUTPUT;
  if (outputPath) fs.writeFileSync(outputPath, output + '\n');
});

test('attributes cold KJV corpus and word-index initialization phases', async ({ extensionWorker }, testInfo) => {
  test.setTimeout(120000);
  const profile = await extensionWorker.evaluate(async () => {
    const before = {
      verseEntriesLoaded: Array.isArray(self.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!self.KJV_CORPUS_WORD_VERSE_INDEX
    };
    const originals = new Map();
    const loaderMetrics = {};
    for (const name of ['fetchPackagedGzipJson', 'ensureKjvVerseEntriesLoaded', 'ensureKjvWordVerseIndexLoaded']) {
      const original = globalThis[name];
      if (typeof original !== 'function') continue;
      originals.set(name, original);
      globalThis[name] = async function (...args) {
        const started = performance.now();
        try { return await original.apply(this, args); }
        finally {
          const item = loaderMetrics[name] || {calls:0,totalMs:0};
          item.calls++;
          item.totalMs += performance.now() - started;
          loaderMetrics[name] = item;
        }
      };
    }
    const median = values => {
      const sorted = [...values].sort((a,b)=>a-b);
      return sorted[Math.floor(sorted.length/2)];
    };
    const round = value => Number(value.toFixed(3));
    const componentProfiles = {};
    try {
      if (before.verseEntriesLoaded || before.wordVerseIndexLoaded) {
        throw new Error('Cold-load attribution requires an initially unloaded corpus and word index');
      }
      const coldStarted = performance.now();
      await Promise.all([ensureKjvVerseEntriesLoaded(), ensureKjvWordVerseIndexLoaded()]);
      const actualColdLoaderMs = performance.now() - coldStarted;

      for (const filename of ['kjv-corpus-verses.json.gz','kjv-corpus-word-verse-index.json.gz']) {
        const url = chrome.runtime.getURL(filename);
        const fetchSamples = [];
        const decompressSamples = [];
        const parseSamples = [];
        const constructSamples = [];
        let canonicalText = '';
        let canonicalParsed;
        let compressedByteCount = 0;
        for (let repetition=0; repetition<9; repetition++) {
          const fetchStarted = performance.now();
          const response = await fetch(url, {cache:'no-store'});
          if (!response.ok) throw new Error('Unable to fetch ' + filename + ': HTTP ' + response.status);
          const compressed = await response.arrayBuffer();
          fetchSamples.push(performance.now()-fetchStarted);
          compressedByteCount = compressed.byteLength;

          const decompressStarted = performance.now();
          const text = await new Response(
            new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
          ).text();
          decompressSamples.push(performance.now()-decompressStarted);

          const parseStarted = performance.now();
          const parsed = JSON.parse(text);
          parseSamples.push(performance.now()-parseStarted);

          let constructMs = 0;
          let constructed = parsed;
          if (filename === 'kjv-corpus-word-verse-index.json.gz') {
            const constructStarted = performance.now();
            constructed = Object.fromEntries(parsed);
            constructMs = performance.now()-constructStarted;
          }
          constructSamples.push(constructMs);
          if (repetition === 0) {
            canonicalText = text;
            canonicalParsed = parsed;
          } else if (filename === 'kjv-corpus-verses.json.gz') {
            if (parsed.length !== canonicalParsed.length) throw new Error('Corpus parse repeat changed entry count');
          } else if (Object.keys(constructed).length !== Object.keys(self.KJV_CORPUS_WORD_VERSE_INDEX).length) {
            throw new Error('Word-index construction repeat changed key count');
          }
        }
        componentProfiles[filename] = {
          compressedBytes:compressedByteCount,
          decompressedUtf8Bytes:new TextEncoder().encode(canonicalText).byteLength,
          parsedEntryCount:Array.isArray(canonicalParsed)?canonicalParsed.length:Object.keys(canonicalParsed).length,
          medianFetchAndBufferMs:round(median(fetchSamples)),
          medianDecompressAndDecodeTextMs:round(median(decompressSamples)),
          medianJsonParseMs:round(median(parseSamples)),
          medianObjectConstructionMs:round(median(constructSamples)),
          samples:fetchSamples.map((_,i)=>({
            repetition:i+1,
            fetchAndBufferMs:round(fetchSamples[i]),
            decompressAndDecodeTextMs:round(decompressSamples[i]),
            jsonParseMs:round(parseSamples[i]),
            objectConstructionMs:round(constructSamples[i])
          }))
        };
      }
      return {
        scenario:'fresh extension worker; first production loader invocation plus nine isolated asset phase samples',
        before,
        after:{
          verseEntriesLoaded:Array.isArray(self.KJV_CORPUS_VERSES),
          wordVerseIndexLoaded:!!self.KJV_CORPUS_WORD_VERSE_INDEX,
          verseCount:Array.isArray(self.KJV_CORPUS_VERSES)?self.KJV_CORPUS_VERSES.length:0,
          wordCount:self.KJV_CORPUS_WORD_VERSE_INDEX?Object.keys(self.KJV_CORPUS_WORD_VERSE_INDEX).length:0
        },
        actualColdLoaderMs:round(actualColdLoaderMs),
        loaderMetrics:Object.fromEntries(Object.entries(loaderMetrics).map(([name,item])=>[name,{
          calls:item.calls,totalMs:round(item.totalMs)
        }])),
        components:componentProfiles
      };
    } finally {
      for (const [name,original] of originals) globalThis[name]=original;
    }
  });
  expect(profile.before.verseEntriesLoaded).toBe(false);
  expect(profile.before.wordVerseIndexLoaded).toBe(false);
  expect(profile.after.verseCount).toBe(31102);
  expect(profile.after.wordCount).toBeGreaterThan(10000);
  expect(profile.loaderMetrics.ensureKjvVerseEntriesLoaded.calls).toBe(1);
  expect(profile.loaderMetrics.ensureKjvWordVerseIndexLoaded.calls).toBe(1);
  expect(profile.components['kjv-corpus-verses.json.gz'].medianJsonParseMs).toBeGreaterThan(0);
  expect(profile.components['kjv-corpus-word-verse-index.json.gz'].medianObjectConstructionMs).toBeGreaterThan(0);
  const output=JSON.stringify(profile,null,2);
  const profilePath=path.resolve(process.cwd(),'test-results/kjv-corpus-initialization-phase-profile.json');
  fs.mkdirSync(path.dirname(profilePath),{recursive:true});
  fs.writeFileSync(profilePath,output+'\n');
  expect(JSON.parse(fs.readFileSync(profilePath,'utf8'))).toEqual(profile);
  await testInfo.attach('kjv-corpus-initialization-phase-profile.json',{
    body:Buffer.from(output),contentType:'application/json'
  });
});

test('profiles KJV word-index array versus object JSON representation', async ({ extensionWorker }, testInfo) => {
  test.setTimeout(90000);
  const profile = await extensionWorker.evaluate(async () => {
    const assetUrl = chrome.runtime.getURL('kjv-corpus-word-verse-index.json.gz');
    const response = await fetch(assetUrl);
    if (!response.ok || !response.body) throw new Error('Unable to fetch packaged KJV word index');
    const compressedBytes = await response.arrayBuffer();
    const decompressedText = await new Response(
      new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).text();
    const entries = JSON.parse(decompressedText);
    if (!Array.isArray(entries) || !entries.length) {
      throw new Error('Packaged KJV word index did not decode to entry pairs');
    }

    const currentIndex = Object.fromEntries(entries);
    const objectJson = JSON.stringify(currentIndex);
    const objectGzipBytes = await new Response(
      new Blob([objectJson]).stream().pipeThrough(new CompressionStream('gzip'))
    ).arrayBuffer();

    const parseCurrentRepresentation = () => {
      const started = performance.now();
      const parsed = JSON.parse(decompressedText);
      const index = Object.fromEntries(parsed);
      return {durationMs: performance.now() - started, index};
    };
    const parseObjectRepresentation = () => {
      const started = performance.now();
      const index = JSON.parse(objectJson);
      return {durationMs: performance.now() - started, index};
    };
    const samples = [];
    for (let warmup = 0; warmup < 2; warmup++) {
      parseCurrentRepresentation();
      parseObjectRepresentation();
    }
    for (let repetition = 1; repetition <= 11; repetition++) {
      const currentFirst = repetition % 2 === 1;
      const first = currentFirst ? parseCurrentRepresentation() : parseObjectRepresentation();
      const second = currentFirst ? parseObjectRepresentation() : parseCurrentRepresentation();
      samples.push({
        repetition,
        currentArrayParseAndFromEntriesMs: Number((currentFirst ? first.durationMs : second.durationMs).toFixed(3)),
        directObjectParseMs: Number((currentFirst ? second.durationMs : first.durationMs).toFixed(3))
      });
    }
    const median = values => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    const sameKeys = Object.keys(currentIndex).length === Object.keys(entries).length;
    const valuesMatch = entries.every(([word, postings]) => currentIndex[word] === postings);
    const parsedObject = JSON.parse(objectJson);
    const objectMatches = Object.keys(currentIndex).length === Object.keys(parsedObject).length
      && Object.keys(currentIndex).every(word => currentIndex[word] === parsedObject[word]);

    return {
      asset: 'kjv-corpus-word-verse-index.json.gz',
      entryCount: entries.length,
      keyCount: Object.keys(currentIndex).length,
      compressedAssetBytes: compressedBytes.byteLength,
      currentJsonBytes: new TextEncoder().encode(decompressedText).byteLength,
      objectJsonBytes: new TextEncoder().encode(objectJson).byteLength,
      objectRepresentationGzipBytes: objectGzipBytes.byteLength,
      samples,
      mediansMs: {
        currentArrayParseAndFromEntries: median(samples.map(sample => sample.currentArrayParseAndFromEntriesMs)),
        directObjectParse: median(samples.map(sample => sample.directObjectParseMs))
      },
      equivalent: sameKeys && valuesMatch && objectMatches
    };
  });

  expect(profile.equivalent).toBe(true);
  expect(profile.keyCount).toBeGreaterThan(10000);
  const output = JSON.stringify(profile, null, 2);
  const profilePath = path.resolve(process.cwd(), 'test-results/kjv-word-index-json-representation-profile.json');
  fs.mkdirSync(path.dirname(profilePath), {recursive:true});
  fs.writeFileSync(profilePath, output + '\n');
  expect(JSON.parse(fs.readFileSync(profilePath, 'utf8'))).toEqual(profile);
  await testInfo.attach('kjv-word-index-json-representation-profile.json', {
    body:Buffer.from(output),
    contentType:'application/json'
  });
});

test('residual phrase absence checks preserve exact contiguous corpus semantics', async ({ extensionWorker }) => {
  const results = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const presentPhrases = [
      ['for', 'god', 'so'],
      ['for', 'god', 'so', 'loved'],
      ['for', 'god', 'so', 'loved', 'the']
    ];
    const absentCandidates = {
      3: [
        ['world', 'so', 'loved'], ['loved', 'so', 'god'],
        ['god', 'for', 'world'], ['world', 'god', 'for']
      ],
      4: [
        ['world', 'so', 'loved', 'for'], ['loved', 'so', 'god', 'for'],
        ['god', 'for', 'world', 'so']
      ],
      5: [
        ['world', 'so', 'loved', 'for', 'god'],
        ['loved', 'so', 'god', 'for', 'world'],
        ['god', 'for', 'world', 'so', 'loved']
      ]
    };
    const absentPhrases = {};
    for (const length of [3, 4, 5]) {
      absentPhrases[length] = absentCandidates[length].find(words =>
        words.every(word => !!KJV_CORPUS_WORD_VERSE_INDEX[word])
          && !findExactKjvPhraseInLoadedCorpus(words)
      );
      if (!absentPhrases[length]) throw new Error('Could not find deterministic absent phrase for length ' + length);
    }

    const cases = [
      ...presentPhrases.map(words => ({words, expectedAbsent:false})),
      ...Object.values(absentPhrases).map(words => ({words, expectedAbsent:true})),
      {words:['for','god','so','loved','the','world','not','in','vain'], expectedAbsent:false},
      {words:[...absentPhrases[5],'and','the','lord'], expectedAbsent:true}
    ];
    return cases.map(({words, expectedAbsent}) => {
      const oracleWords = words.length > 5 ? words.slice(0, 5) : words;
      const oracleAbsent = !findExactKjvPhraseInLoadedCorpus(oracleWords);
      return {
        words,
        expectedAbsent,
        oracleAbsent,
        actualAbsent:residualPhraseDefinitelyAbsent(words)
      };
    });
  });

  expect(results.every(result =>
    result.oracleAbsent === result.expectedAbsent
      && result.actualAbsent === result.expectedAbsent
  )).toBe(true);
});

test.describe('On-demand normalized KJV corpus loading', () => {
  test('corpus A/B checkpoint recovery discards only a malformed unterminated tail', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-corpus-checkpoint-test-'));
    const file = path.join(root, 'samples.jsonl');
    const baselineSha = 'a'.repeat(40);
    const sampleRecord = {
      scenario: 'kjv-short-whitelist-first-use-ab',
      baselineSha,
      sample: { variant: 'baseline', repetition: 1 }
    };
    const literalBackslashN = String.fromCharCode(92) + 'n';
    try {
      fs.writeFileSync(file,
        JSON.stringify(sampleRecord) + '\n' +
        JSON.stringify({ scenario: 'kjv-short-whitelist-first-use-ab', baselineSha }) + literalBackslashN
      );
      const recovered = readCorpusAbCheckpoint(file, baselineSha);
      expect(recovered.samples).toEqual([sampleRecord.sample]);
      expect([...recovered.seenSamples]).toEqual(['baseline|1']);

      fs.writeFileSync(file, JSON.stringify(sampleRecord) + '\n' + '{malformed}\n');
      expect(() => readCorpusAbCheckpoint(file, baselineSha)).toThrow('Malformed corpus A/B checkpoint at line 2');

      fs.writeFileSync(file, JSON.stringify(sampleRecord) + '\n' + '{malformed}\n' + JSON.stringify(sampleRecord) + '\n');
      expect(() => readCorpusAbCheckpoint(file, baselineSha)).toThrow('Malformed corpus A/B checkpoint at line 2');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  test('background defers KJV vocabulary module until first vocabulary classification', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const loadedAtStartup = KJV_CORPUS_WORD_INDEX instanceof Set;
      const reference = await classifySelectionForBlb('John 3:16');
      const loadedAfterReference = KJV_CORPUS_WORD_INDEX instanceof Set;
      const word = await classifySelectionForBlb('grace');
      return {
        loadedAtStartup,
        loadedAfterReference,
        loadedAfterWord: KJV_CORPUS_WORD_INDEX instanceof Set,
        referenceType: reference.type,
        wordType: word.type,
        hasGrace: KJV_CORPUS_WORD_INDEX.has('grace')
      };
    });

    expect(result).toEqual({
      loadedAtStartup:false,
      loadedAfterReference:false,
      loadedAfterWord:true,
      referenceType:'REFERENCE',
      wordType:'KJV_WORD',
      hasGrace:true
    });
  });

  test('background KJV vocabulary data is loaded once and preserves exact word membership', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const before = KJV_CORPUS_WORD_INDEX instanceof Set;
      await ensureKjvCorpusWordIndexLoaded();
      const afterFirstLoad = KJV_CORPUS_WORD_INDEX instanceof Set;
      const size = KJV_CORPUS_WORD_INDEX.size;
      const knownWord = KJV_CORPUS_WORD_INDEX.has('grace');
      const knownApostropheWord = KJV_CORPUS_WORD_INDEX.has("aaron's");
      const unknownWord = KJV_CORPUS_WORD_INDEX.has('notawordblbsuite');
      await ensureKjvCorpusWordIndexLoaded();
      return { before, afterFirstLoad, size, knownWord, knownApostropheWord, unknownWord, afterSecondLoad: KJV_CORPUS_WORD_INDEX instanceof Set };
    });
    expect(result).toEqual({
      before: false,
      afterFirstLoad: true,
      size: 12780,
      knownWord: true,
      knownApostropheWord: true,
      unknownWord: false,
      afterSecondLoad: true
    });
  });

  test('multi-word quoted omnibox exact matches defer the word-to-verse index', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.tabs.update;
      const originalRecordStudySearchTerm = recordStudySearchTerm;
      const navigations = [];
      chrome.tabs.update = async details => { navigations.push(details.url); return {}; };
      recordStudySearchTerm = async () => {};
      try {
        await handleBCommand('"For God so loved the world"', 'currentTab');
        return {
          navigations,
          versesLoaded: Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX
        };
      } finally {
        chrome.tabs.update = originalUpdate;
        recordStudySearchTerm = originalRecordStudySearchTerm;
      }
    });

    expect(result.navigations).toEqual(['https://www.blueletterbible.org/kjv/jhn/3/16/']);
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(false);
  });

  test('multi-word unquoted exact omnibox matches defer the word-to-verse index', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.tabs.update;
      const originalRecordStudyEntry = recordStudyEntry;
      const originalRecordStudySearchTerm = recordStudySearchTerm;
      const navigations = [];
      chrome.tabs.update = async details => { navigations.push(details.url); return {}; };
      recordStudyEntry = async () => {};
      recordStudySearchTerm = async () => {};
      try {
        await handleBCommand('For God so loved the world', 'currentTab');
        return {
          navigations,
          versesLoaded: Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX
        };
      } finally {
        chrome.tabs.update = originalUpdate;
        recordStudyEntry = originalRecordStudyEntry;
        recordStudySearchTerm = originalRecordStudySearchTerm;
      }
    });

    expect(result.navigations).toEqual(['https://www.blueletterbible.org/kjv/jhn/3/16/']);
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(false);
  });

  test('multi-word omnibox fallback still loads the word-to-verse index', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.tabs.update;
      const originalRecordStudyEntry = recordStudyEntry;
      const navigations = [];
      chrome.tabs.update = async details => { navigations.push(details.url); return {}; };
      recordStudyEntry = async () => {};
      try {
        await handleBCommand('the Lord said', 'currentTab');
        return {
          navigations,
          versesLoaded: Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX
        };
      } finally {
        chrome.tabs.update = originalUpdate;
        recordStudyEntry = originalRecordStudyEntry;
      }
    });

    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.navigations).toHaveLength(1);
    expect(result.navigations[0]).toContain('/search/search.cfm?Criteria=');
  });

  test('ordinary startup and reference-only classification do not load corpus data', async ({ extensionWorker }) => {
    const state = await extensionWorker.evaluate(async () => {
      const before = {
        verses: typeof KJV_CORPUS_VERSES !== 'undefined',
        wordVerseIndex: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
      };
      const reference = await classifySelectionForBlb('John 3:16');
      const word = await classifySelectionForBlb('grace');
      return {
        before,
        referenceType: reference.type,
        wordType: word.type,
        after: {
          verses: typeof KJV_CORPUS_VERSES !== 'undefined',
          wordVerseIndex: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
        }
      };
    });

    expect(state.before).toEqual({ verses: false, wordVerseIndex: false });
    expect(state.referenceType).toBe('REFERENCE');
    expect(state.wordType).toBe('KJV_WORD');
    expect(state.after).toEqual({ verses: false, wordVerseIndex: false });
  });

  test('quoted-only mixed-reference residual does not load corpus data', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('John 3:16 "For God so loved the world"');
      return {
        valid: !!decision.valid,
        type: decision.type,
        referenceCount: Array.isArray(decision.refs) ? decision.refs.length : 0,
        hasKjvPassageQuery: !!decision.kjvPassageQuery,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined',
        wordVerseIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
      };
    });
    expect(result.valid).toBe(true);
    expect(result.type).toBe('REFERENCE');
    expect(result.referenceCount).toBe(1);
    expect(result.hasKjvPassageQuery).toBe(false);
    expect(result.versesLoaded).toBe(false);
    expect(result.wordVerseIndexLoaded).toBe(false);
  });

  test('short mixed-reference residual loads verse entries without word postings', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('John 3:16 note');
      return {
        valid: !!decision.valid,
        referenceCount: Array.isArray(decision.refs) ? decision.refs.length : 0,
        versesLoaded: Array.isArray(KJV_CORPUS_VERSES),
        wordVerseIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
          && !!KJV_CORPUS_WORD_VERSE_INDEX,
        hasKjvPassageQuery: !!decision.kjvPassageQuery
      };
    });
    expect(result.valid).toBe(true);
    expect(result.referenceCount).toBe(1);
    expect(result.versesLoaded).toBe(true);
    expect(result.wordVerseIndexLoaded).toBe(false);
    expect(result.hasKjvPassageQuery).toBe(false);
  });

  test('first corpus-dependent classification loads both datasets and preserves exact verse matching', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('For God so loved the world');
      return {
        decisionType: decision.type,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        verseCount: KJV_CORPUS_VERSES?.length,
        indexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX)
          && typeof KJV_CORPUS_WORD_VERSE_INDEX === 'object',
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX,
        exactMatch: findSingleKjvPhraseMatch('For God so loved the world')?.slice(0, 3)
      };
    });

    expect(result.versesLoaded).toBe(true);
    expect(result.verseCount).toBe(31102);
    expect(result.indexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(false);
    expect(result.exactMatch).toEqual([43, 3, 16]);
    expect(['KJV_PHRASE', 'KJV_REFERENCE_RANGE']).toContain(result.decisionType);
  });

  test('standalone two- and three-word KJV selections allow any exact contiguous phrase', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const standalonePair = await classifySelectionForBlb('of God');
      const standaloneTriple = await classifySelectionForBlb('came to pass');
      const longer = await classifySelectionForBlb('For God so loved the world');
      return {
        pairType: standalonePair.type,
        pairQuery: standalonePair.kjvPassageQuery,
        tripleType: standaloneTriple.type,
        tripleQuery: standaloneTriple.kjvPassageQuery,
        longerType: longer.type,
        longerQuery: longer.kjvPassageQuery
      };
    });

    expect(result.pairType).toBe('KJV_PASSAGE');
    expect(result.pairQuery).toBe('"of god"');
    expect(result.tripleType).toBe('KJV_PASSAGE');
    expect(result.tripleQuery).toBe('"came to pass"');
    // A longer selection must continue through the established matching
    // path; it must not be reduced to the relaxed standalone "of god" rule.
    expect(['KJV_PHRASE', 'KJV_REFERENCE_RANGE']).toContain(result.longerType);
    expect(result.longerQuery).not.toBe('"of god"');
  });

  test('a unique KJV word or phrase resolves directly, while ambiguous Criteria queries do not', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const singleWord = await findSingleKjvCriteriaQueryMatch('Eutychus');
      const single = await findSingleKjvCriteriaQueryMatch('all scripture is given by inspiration of God');
      const sameVerseOr = await findSingleKjvCriteriaQueryMatch('"all scripture is given" OR "by inspiration of God"');
      const differentVerseOr = await findSingleKjvCriteriaQueryMatch('"Eutychus" OR "all scripture is given by inspiration of God"');
      const ambiguous = await findSingleKjvCriteriaQueryMatch('the Lord');
      const resolverCorpusState = {
        verseEntriesLoaded: Array.isArray(KJV_CORPUS_VERSES),
        wordVerseIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX,
        phraseIndexLoaded: typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
      };
      // A later indexed phrase classification must still load its required word index.
      const indexedPhrase = await classifySelectionForBlb('For God so loved');
      return {
        singleWord: singleWord?.slice(0, 3) || null,
        single: single?.slice(0, 3) || null,
        sameVerseOr: sameVerseOr?.slice(0, 3) || null,
        differentVerseOr: differentVerseOr?.slice(0, 3) || null,
        ambiguous: ambiguous?.slice(0, 3) || null,
        resolverCorpusState,
        indexedPhraseType: indexedPhrase.type,
        indexedPhraseWordIndexLoaded: !!KJV_CORPUS_WORD_VERSE_INDEX,
        indexedPhrasePhraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
      };
    });

    expect(result.singleWord).toEqual([44, 20, 9]);
    expect(result.single).toEqual([55, 3, 16]);
    expect(result.sameVerseOr).toEqual([55, 3, 16]);
    expect(result.differentVerseOr).toBeNull();
    expect(result.ambiguous).toBeNull();
    expect(result.resolverCorpusState).toEqual({verseEntriesLoaded:true, wordVerseIndexLoaded:false, phraseIndexLoaded:false});
    expect(result.indexedPhraseType).toBe('KJV_PASSAGE');
    expect(result.indexedPhraseWordIndexLoaded).toBe(true);
    expect(result.indexedPhrasePhraseIndexLoaded).toBe(true);
  });

  test('actual selection routing sends a paragraph with separate KJV quotations to Criteria Search', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const paragraph = 'All scripture is given by inspiration of God. For God so loved the world.';
      const originalOpen = openBlbDestination;
      const destinations = [];
      openBlbDestination = async (url, activeIfNew, activateExisting) => {
        destinations.push({ url, activeIfNew, activateExisting });
      };
      try {
        await openSelectedPdfBibleRefs(paragraph, {
          activeIfNew:true,
          activateExisting:true
        });
        return { destinations };
      } finally {
        openBlbDestination = originalOpen;
      }
    });

    expect(result.destinations).toHaveLength(1);
    const destination = result.destinations[0];
    expect(destination.url).toContain('/search/search.cfm?Criteria=');
    const query = decodeURIComponent(destination.url.split('Criteria=')[1].replace(/\+/g, ' '));
    // The established Criteria extractor keeps concise quoted KJV search
    // terms rather than reproducing every word of each selected quotation.
    // Both independent, concise search terms must survive extraction.
    // The routing test below verifies their combined result remains ambiguous.
    expect(query.toLowerCase()).toContain('"all scripture is"');
    expect(query.toLowerCase()).toContain('"for god so"');
    expect(destination.activeIfNew).toBe(true);
    expect(destination.activateExisting).toBe(true);
  });

  test('KJV Criteria routing opens one unique verse and preserves ambiguous, empty, OR, and tab behavior', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalOpen = openBlbDestination;
      const destinations = [];
      openBlbDestination = async (url, activeIfNew, activateExisting) => {
        destinations.push({ url, activeIfNew, activateExisting });
      };
      const criteriaUrl = query => buildBlbCriteriaSearchUrl(query);
      const tabBehavior = { activeIfNew: true, activateExisting: true };
      const cases = [
        { query: 'Eutychus', expected: `${BLB_HOME_URL}kjv/act/20/9/` },
        { query: 'all scripture is given by inspiration of God', expected: `${BLB_HOME_URL}kjv/2ti/3/16/` },
        { query: 'For God so loved the world,', expected: `${BLB_HOME_URL}kjv/jhn/3/16/` },
        { query: 'all scripture is', expected: `${BLB_HOME_URL}kjv/2ti/3/16/` },
        { query: 'for god so', expected: `${BLB_HOME_URL}kjv/jhn/3/16/` },
        {
          query: '"all scripture is" OR "for god so"',
          expected: criteriaUrl('"all scripture is" OR "for god so"')
        },
        { query: 'the Lord', expected: criteriaUrl('the Lord') },
        { query: 'notawordblbsuite', expected: criteriaUrl('notawordblbsuite') },
        {
          query: '"Eutychus" OR "all scripture is given by inspiration of God"',
          expected: criteriaUrl('"Eutychus" OR "all scripture is given by inspiration of God"')
        },
        {
          query: '"Eutychus" OR "phrase not found in the KJV corpus"',
          expected: criteriaUrl('"Eutychus" OR "phrase not found in the KJV corpus"')
        }
      ];
      try {
        for (const item of cases) {
          await openKjvCriteriaQueryDestination(item.query, tabBehavior);
        }
        return { cases, destinations };
      } finally {
        openBlbDestination = originalOpen;
      }
    });
  
    expect(result.destinations.map(item => item.url))
      .toEqual(result.cases.map(item => item.expected));
    expect(result.destinations).toHaveLength(result.cases.length);
    expect(result.destinations.every(item =>
      item.activeIfNew === true && item.activateExisting === true
    )).toBe(true);
  });

  test('short exact whitelist phrases return without loading corpus data', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('God is love');
      return {
        decisionType: decision.type,
        query: decision.kjvPassageQuery,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
      };
    });

    expect(result.decisionType).toBe('KJV_PASSAGE');
    expect(result.query).toBe('"god is love"');
    expect(result.versesLoaded).toBe(false);
    expect(result.wordIndexLoaded).toBe(false);
    expect(result.phraseIndexLoaded).toBe(false);
  });

  test('every curated short-whitelist phrase is present in the normalized KJV corpus', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      await ensureKjvVerseEntriesLoaded();
      const phrases = [...KJV_PASSAGE_SHORT_WHITELIST];
      const missing = phrases.filter(phrase =>
        !findExactKjvPhraseInLoadedCorpus(phrase.split(/\s+/))
      );
      return {phrases, missing};
    });

    expect(result.phrases.length).toBeGreaterThan(0);
    expect(result.missing).toEqual([]);
  });

  test('generated short phrases preserve Criteria Search and load the phrase index on demand', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('good conscience');
      return {
        decisionType: decision.type,
        query: decision.kjvPassageQuery,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
      };
    });

    expect(result.decisionType).toBe('KJV_PASSAGE');
    expect(result.query).toContain('good conscience');
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(true);
  });

  test('non-whitelist short phrases retain indexed corpus verification', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('For God so loved');
      return {
        decisionType: decision.type,
        query: decision.kjvPassageQuery,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
      };
    });

    expect(result.decisionType).toBe('KJV_PASSAGE');
    expect(result.query).toBeTruthy();
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(true);
  });

  test('lazy corpus state is safely reinitialized in a fresh service-worker process', async ({ extensionPath }) => {
    const launchExtensionContext = () => chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        '--headless=new',
        '--disable-extensions-except=' + extensionPath,
        '--load-extension=' + extensionPath,
        '--no-first-run',
        '--no-default-browser-check'
      ]
    });
    const waitForWorker = async context => {
      let [worker] = context.serviceWorkers();
      if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
      return worker;
    };

    const firstContext = await launchExtensionContext();
    try {
      const firstWorker = await waitForWorker(firstContext);
      const beforeRestart = await firstWorker.evaluate(async () => {
        const decision = await classifySelectionForBlb('God is love');
        return {
          type: decision.type,
          query: decision.kjvPassageQuery,
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
            && !!KJV_CORPUS_WORD_VERSE_INDEX,
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };
      });
      expect(beforeRestart).toEqual({
        type: 'KJV_PASSAGE',
        query: '"god is love"',
        versesLoaded: false,
        wordIndexLoaded: false,
        phraseIndexLoaded: false
      });
    } finally {
      await firstContext.close();
    }

    // A new persistent browser context creates a new extension service-worker
    // process with fresh module globals, matching the state boundary after a
    // browser-managed service-worker termination/restart.
    const restartedContext = await launchExtensionContext();
    try {
      const restartedWorker = await waitForWorker(restartedContext);
      const afterRestart = await restartedWorker.evaluate(async () => {
        const initial = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined',
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
        };
        const reference = await classifySelectionForBlb('John 3:16');
        const word = await classifySelectionForBlb('grace');
        const afterFastPaths = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined',
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
        };
        const phrase = await classifySelectionForBlb('God is love');
        const afterWhitelistPhrase = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
            && !!KJV_CORPUS_WORD_VERSE_INDEX,
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };
        const passage = await classifySelectionForBlb('For God so loved the world');
        return {
          initial,
          referenceType: reference.type,
          wordType: word.type,
          afterFastPaths,
          phraseType: phrase.type,
          phraseQuery: phrase.kjvPassageQuery,
          afterWhitelistPhrase,
          passageType: passage.type,
          versesLoadedAfterPassage: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoadedAfterPassage: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
            && !!KJV_CORPUS_WORD_VERSE_INDEX,
          phraseIndexLoadedAfterPassage: !!KJV_CORPUS_PHRASE_INDEX
        };
      });

      expect(afterRestart.initial).toEqual({ versesLoaded:false, wordIndexLoaded:false });
      expect(afterRestart.referenceType).toBe('REFERENCE');
      expect(afterRestart.wordType).toBe('KJV_WORD');
      expect(afterRestart.afterFastPaths).toEqual({ versesLoaded:false, wordIndexLoaded:false });
      expect(afterRestart.phraseType).toBe('KJV_PASSAGE');
      expect(afterRestart.phraseQuery).toBe('"god is love"');
      expect(afterRestart.afterWhitelistPhrase).toEqual({
        versesLoaded:false,
        wordIndexLoaded:false,
        phraseIndexLoaded:false
      });
      expect(afterRestart.passageType).toBe('KJV_REFERENCE_RANGE');
      expect(afterRestart.versesLoadedAfterPassage).toBe(true);
      expect(afterRestart.wordIndexLoadedAfterPassage).toBe(true);
      expect(afterRestart.phraseIndexLoadedAfterPassage).toBe(false);
    } finally {
      await restartedContext.close();
    }
  });

  test('rejected compressed-resource fetches fall back to original packaged JavaScript data', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalFetch = self.fetch;
      let gzipRequests = 0;
      let fallbackRequests = 0;
      self.fetch = async (input, ...args) => {
        const url = String(input);
        if (url.endsWith('.json.gz')) {
          gzipRequests++;
          throw new TypeError('Failed to fetch');
        }
        if (/kjv-corpus-(verses|word-verse-index|phrase-index)\.js(?:$|[?#])/.test(url)) {
          fallbackRequests++;
        }
        return originalFetch(input, ...args);
      };
      try {
        await ensureKjvVerseCorpusLoaded();
        await ensureKjvPhraseIndexLoaded();
        return {
          gzipRequests,
          fallbackRequests,
          verseCount: KJV_CORPUS_VERSES?.length,
          wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX,
          exactMatch: findSingleKjvPhraseMatch('For God so loved the world')?.slice(0, 3)
        };
      } finally {
        self.fetch = originalFetch;
      }
    });

    expect(result.gzipRequests).toBe(3);
    expect(result.fallbackRequests).toBe(3);
    expect(result.verseCount).toBe(31102);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(true);
    expect(result.exactMatch).toEqual([43, 3, 16]);
  });

  test('HTTP and corrupt compressed-sidecar failures fall back to original packaged data', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalFetch = self.fetch;
      const gzipFailures = [];
      const fallbackFiles = [];
      self.fetch = async (input, ...args) => {
        const url = String(input);
        if (url.endsWith('kjv-corpus-verses.json.gz')) {
          gzipFailures.push('http-503');
          return new Response('', { status:503 });
        }
        if (url.endsWith('kjv-corpus-word-verse-index.json.gz')) {
          gzipFailures.push('invalid-gzip');
          return new Response('not a gzip stream', { status:200 });
        }
        if (/kjv-corpus-(verses|word-verse-index)\.js(?:$|[?#])/.test(url)) {
          fallbackFiles.push(url.split('/').pop());
        }
        return originalFetch(input, ...args);
      };
      try {
        const [verses, wordVerseEntries] = await Promise.all([
          fetchPackagedGzipJson('kjv-corpus-verses.json.gz'),
          fetchPackagedGzipJson('kjv-corpus-word-verse-index.json.gz')
        ]);
        return {
          gzipFailures,
          fallbackFiles,
          verseCount:verses.length,
          wordEntryCount:wordVerseEntries.length
        };
      } finally {
        self.fetch = originalFetch;
      }
    });

    expect(result.gzipFailures).toEqual(['http-503', 'invalid-gzip']);
    expect(result.fallbackFiles).toEqual(expect.arrayContaining([
      'kjv-corpus-verses.js',
      'kjv-corpus-word-verse-index.js'
    ]));
    expect(result.verseCount).toBe(31102);
    expect(result.wordEntryCount).toBeGreaterThan(0);
  });

  test('concurrent loads are deduplicated and a failed load can be retried', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalFetch = self.fetch;
      let requests = 0;
      let gzipFailureInjected = false;
      let fallbackFailureInjected = false;
      self.fetch = async (input, ...args) => {
        requests++;
        const url = String(input);
        if (!gzipFailureInjected && url.endsWith('kjv-corpus-verses.json.gz')) {
          gzipFailureInjected = true;
          return new Response('', { status:503 });
        }
        if (!fallbackFailureInjected && url.endsWith('kjv-corpus-verses.js')) {
          fallbackFailureInjected = true;
          return new Response('', { status:503 });
        }
        return originalFetch(input, ...args);
      };
      let firstAttemptFailed = false;
      try {
        await ensureKjvVerseCorpusLoaded();
      } catch (_) {
        firstAttemptFailed = true;
      }
      await Promise.all([
        ensureKjvVerseCorpusLoaded(),
        ensureKjvVerseCorpusLoaded(),
        ensureKjvVerseCorpusLoaded()
      ]);
      self.fetch = originalFetch;
      return {
        firstAttemptFailed,
        requests,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        indexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX)
      };
    });

    expect(result.firstAttemptFailed).toBe(true);
    // The word index succeeds during the first parallel attempt and is retained;
    // only the failed verse asset is retried.
    expect(result.requests).toBe(4);
    expect(result.versesLoaded).toBe(true);
    expect(result.indexLoaded).toBe(true);
  });
});


test('interleaved 15-pair cold-start and first-corpus-use A/B against current main', async () => {
  // Keep ordinary browser suites fast; only the dedicated performance job
  // supplies BLB_PERF_OUTPUT and runs the paired benchmark.
  test.skip(!process.env.BLB_PERF_OUTPUT, 'runs only in the dedicated performance qualification job');
  test.setTimeout(300000);

  const repoRoot = path.resolve(__dirname, '../..');
  const baselineRef = process.env.GITHUB_BASE_REF || 'main';
  execFileSync('git', ['fetch', '--depth=1', 'origin', baselineRef], { cwd: repoRoot, stdio: 'pipe' });
  const baselineSha = execFileSync('git', ['rev-parse', 'FETCH_HEAD'], {
    cwd: repoRoot, encoding: 'utf8'
  }).trim();

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-corpus-ab-'));
  const baselineRoot = path.join(tempRoot, 'baseline');
  const candidateRoot = path.join(tempRoot, 'candidate');
  fs.mkdirSync(baselineRoot, { recursive: true });
  fs.cpSync(path.join(repoRoot, 'extension'), candidateRoot, { recursive: true });

  // Generate the exact compressed assets used by the production candidate.
  execFileSync(process.execPath, [
    path.resolve(repoRoot, 'scripts/generate-kjv-gzip-assets.cjs'),
    candidateRoot
  ], { cwd: repoRoot, stdio: 'pipe' });

  const archive = execFileSync('git', ['archive', baselineSha, 'extension'], {
    cwd: repoRoot,
    maxBuffer: 100 * 1024 * 1024
  });
  execFileSync('tar', ['-xf', '-', '-C', baselineRoot], { cwd: repoRoot, input: archive });

  // Build the same ignored gzip sidecars for the current-main baseline; without
  // them the baseline silently falls back to the slower uncompressed JS assets.
  execFileSync(process.execPath, [
    path.resolve(repoRoot, 'scripts/generate-kjv-gzip-assets.cjs'),
    path.join(baselineRoot, 'extension')
  ], { cwd: repoRoot, stdio: 'pipe' });

  const variants = {
    baseline: path.join(baselineRoot, 'extension'),
    candidate: candidateRoot
  };

  const instrument = extensionDir => {
    const backgroundPath = path.join(extensionDir, 'background.js');
    let source = fs.readFileSync(backgroundPath, 'utf8');
    let scripts = [];
    const legacyMatch = source.match(/^\uFEFF?\s*importScripts\(([^;]+)\);/);

    if (legacyMatch) {
      // The current-main baseline uses one importScripts(...) statement.
      scripts = [...legacyMatch[1].matchAll(/['"]([^'"]+\.js)['"]/g)].map(item => item[1]);
      if (!scripts.length) throw new Error('No service-worker imports were found for A/B timing');
      const replacement = 'const __blbProfileBootstrapAt = performance.now();\n'
        + 'const __blbProfilePhases = [];\n'
        + 'for (const __blbScript of ' + JSON.stringify(scripts) + ') {\n'
        + '  const __blbImportStartedAt = performance.now();\n'
        + '  importScripts(__blbScript);\n'
        + "  __blbProfilePhases.push({ phase: 'service-worker-importScript', script: __blbScript, durationMs: performance.now() - __blbImportStartedAt });\n"
        + '}\n'
        + 'globalThis.__BLB_PROFILE_STARTUP__ = { bootstrapAt: __blbProfileBootstrapAt, phases: __blbProfilePhases };\n'
        + 'globalThis.__BLB_PROFILE_LOAD__ = { events: [] };';
      source = source.replace(legacyMatch[0], replacement);
    } else {
      // The candidate now declares its ordered imports and imports each file
      // separately so startup failures can be attributed to a filename.
      const arrayMatch = source.match(/^\uFEFF?\s*const BLB_BACKGROUND_STARTUP_IMPORTS\s*=\s*(\[[\s\S]*?\]);/);
      const loopMatch = source.match(/for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/);
      if (!arrayMatch || !loopMatch) {
        throw new Error('Unable to instrument either legacy or per-file service-worker import bootstrap');
      }
      scripts = [...arrayMatch[1].matchAll(/['"]([^'"]+\.js)['"]/g)].map(item => item[1]);
      if (!scripts.length) throw new Error('No service-worker imports were found for A/B timing');
      const importCall = '    importScripts(scriptFile);';
      if (!loopMatch[0].includes(importCall)) {
        throw new Error('Per-file service-worker import loop did not contain its expected import call');
      }
      source = source.replace(arrayMatch[0],
        'const __blbProfileBootstrapAt = performance.now();\n'
        + 'const __blbProfilePhases = [];\n'
        + arrayMatch[0]);
      source = source.replace(importCall,
        '    const __blbImportStartedAt = performance.now();\n'
        + importCall + '\n'
        + "    __blbProfilePhases.push({ phase: 'service-worker-importScript', script: scriptFile, durationMs: performance.now() - __blbImportStartedAt });");
      const updatedLoopMatch = source.match(/for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{[\s\S]*?\n  \}\n\}/);
      if (!updatedLoopMatch) throw new Error('Unable to locate instrumented per-file import loop');
      source = source.replace(updatedLoopMatch[0],
        updatedLoopMatch[0] + '\n'
        + 'globalThis.__BLB_PROFILE_STARTUP__ = { bootstrapAt: __blbProfileBootstrapAt, phases: __blbProfilePhases };\n'
        + 'globalThis.__BLB_PROFILE_LOAD__ = { events: [] };');
    }

    const assignmentStart = source.indexOf('async function fetchPackagedJsonAssignment(');
    const assignmentEnd = source.indexOf('\nasync function fetchPackagedGzipJson(', assignmentStart);
    if (assignmentStart < 0 || assignmentEnd <= assignmentStart) {
      throw new Error('Unable to isolate packaged JSON fetch/read/parse helper');
    }
    let assignmentLoader = source.slice(assignmentStart, assignmentEnd);
    const fetchStart = "  const response = await fetch(chrome.runtime.getURL(filename));";
    const fetchEnd = "  const source = (await response.text()).replace(/\\r\\n?/g, '\\n');";
    const extractStart = "  const start = source.indexOf(assignment);";
    const extractEnd = "  const json = source.slice(start + assignment.length, end).trim();";
    const parseLine = assignmentLoader.split('\n').find(line =>
      line.trim().startsWith('return JSON.parse(allowTrailingObjectComma ? json.replace(')
    );
    if (!assignmentLoader.includes(fetchStart) || !assignmentLoader.includes(fetchEnd) || !parseLine) {
      throw new Error('Unable to instrument packaged JSON fetch/read/parse phases');
    }
    assignmentLoader = assignmentLoader.replace(fetchStart,
      "  const __blbFetchStarted = performance.now();\n" + fetchStart);
    assignmentLoader = assignmentLoader.replace("  if (!response.ok) {",
      "  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-fetch', file: filename, durationMs: performance.now() - __blbFetchStarted });\n  if (!response.ok) {");
    assignmentLoader = assignmentLoader.replace(fetchEnd,
      "  const __blbReadStarted = performance.now();\n" + fetchEnd +
      "\n  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-read', file: filename, durationMs: performance.now() - __blbReadStarted });");
    assignmentLoader = assignmentLoader.replace(extractStart,
      "  const __blbExtractStarted = performance.now();\n" + extractStart);
    assignmentLoader = assignmentLoader.replace(extractEnd,
      extractEnd + "\n  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-extract', file: filename, durationMs: performance.now() - __blbExtractStarted });");
    assignmentLoader = assignmentLoader.replace(parseLine,
      "  const __blbParseStarted = performance.now();\n" +
      "  const __blbParsed = JSON.parse(allowTrailingObjectComma ? json.replace(/,(\\s*})$/, '$1') : json);\n" +
      "  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-parse', file: filename, durationMs: performance.now() - __blbParseStarted });\n" +
      "  return __blbParsed;");
    source = source.slice(0, assignmentStart) + assignmentLoader + source.slice(assignmentEnd);
    const gzipStart = source.indexOf('async function fetchPackagedGzipJson(filename) {');
    const gzipEnd = source.indexOf('\nasync function ensureKjvVerseCorpusLoaded()', gzipStart);
    if (gzipStart >= 0 && gzipEnd > gzipStart) {
      let gzipLoader = source.slice(gzipStart, gzipEnd);
      const gzipFetchCall = 'const response = await fetch(chrome.runtime.getURL(filename));';
      const gzipDecodeCall = "const decompressed = response.body.pipeThrough(new DecompressionStream('gzip'));";
      const gzipJsonReturn = 'return await new Response(decompressed).json();';
      if (!gzipLoader.includes(gzipFetchCall)
          || !gzipLoader.includes(gzipDecodeCall)
          || !gzipLoader.includes(gzipJsonReturn)) {
        throw new Error('Unable to instrument gzip fetch/decompress/parse phases');
      }
      gzipLoader = gzipLoader.replace(gzipFetchCall,
        'const __blbGzipFetchStarted = performance.now();\n    ' + gzipFetchCall
        + "\n    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-gzip-fetch', file: filename, durationMs: performance.now() - __blbGzipFetchStarted });");
      gzipLoader = gzipLoader.replace(gzipDecodeCall,
        'const __blbGzipDecodeStarted = performance.now();\n    ' + gzipDecodeCall);
      gzipLoader = gzipLoader.replace(gzipJsonReturn,
        'const __blbDecompressedText = await new Response(decompressed).text();\n'
        + "    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-gzip-decompress-read', file: filename, durationMs: performance.now() - __blbGzipDecodeStarted });\n"
        + '    const __blbJsonParseStarted = performance.now();\n'
        + '    const __blbDecoded = JSON.parse(__blbDecompressedText);\n'
        + "    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-gzip-json-parse', file: filename, durationMs: performance.now() - __blbJsonParseStarted });\n"
        + '    return __blbDecoded;');
      source = source.slice(0, gzipStart) + gzipLoader + source.slice(gzipEnd);
    }
    const fromEntries = "      const wordVerseIndex = Object.fromEntries(wordVerseEntries);";
    source = source.replace(fromEntries,
      "      const __blbIndexBuildStarted = performance.now();\n" + fromEntries +
      "\n      globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'word-verse-index-build', durationMs: performance.now() - __blbIndexBuildStarted });");
    const corpusValidationStart = "      if (!Array.isArray(verseEntries) || verseEntries.length !== 31102) {";
    source = source.replace(corpusValidationStart,
      "      const __blbCorpusValidationStarted = performance.now();\n" + corpusValidationStart);
    const wordIndexValidationStart = "      if (!wordVerseIndex || typeof wordVerseIndex !== 'object'";
    source = source.replace(wordIndexValidationStart,
      "      const __blbWordIndexValidationStarted = performance.now();\n" + wordIndexValidationStart);
    const verseAssignment = "      self.KJV_CORPUS_VERSES = verseEntries;";
    source = source.replace(verseAssignment,
      "      globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'corpus-data-validation', durationMs: performance.now() - __blbCorpusValidationStarted });\n" + verseAssignment);
    const wordIndexAssignment = "      self.KJV_CORPUS_WORD_VERSE_INDEX = wordVerseIndex;";
    source = source.replace(wordIndexAssignment,
      "      globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'word-index-validation', durationMs: performance.now() - __blbWordIndexValidationStarted });\n" + wordIndexAssignment);
    const rangeCall = "    const corpusRange = findKjvVerseRangeForSelection(source);";
    source = source.replace(rangeCall,
      "    const __blbRangeStarted = performance.now();\n" + rangeCall +
      "\n    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'downstream-corpus-classification', durationMs: performance.now() - __blbRangeStarted });");
    const shortPhraseCall = "if (findExactKjvPhraseInLoadedCorpus(shortPhraseWords)) {";
    if (source.includes(shortPhraseCall)) {
      source = source.replace(shortPhraseCall,
        "const __blbShortPhraseStarted = performance.now();\n"
        + "const __blbShortPhraseMatch = findExactKjvPhraseInLoadedCorpus(shortPhraseWords);\n"
        + "globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'short-whitelist-exact-verification', durationMs: performance.now() - __blbShortPhraseStarted });\n"
        + "if (__blbShortPhraseMatch) {");
    }
    const criteriaExtractionCall = "passageQuery = extractKjvPassageSearchQuery(remainingText, excludedVerseTexts);";
    if (source.includes(criteriaExtractionCall)) {
      source = source.replace(criteriaExtractionCall,
        "const __blbCriteriaExtractionStarted = performance.now();\n"
        + criteriaExtractionCall + "\n"
        + "globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'criteria-passage-extraction', durationMs: performance.now() - __blbCriteriaExtractionStarted });");
    }
    fs.writeFileSync(backgroundPath, source);
  };
  instrument(variants.baseline);
  instrument(variants.candidate);

  const measureColdRun = async (extensionDir, variant, repetition) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        '--headless=new',
        '--disable-extensions-except=' + extensionDir,
        '--load-extension=' + extensionDir,
        '--no-first-run',
        '--no-default-browser-check'
      ]
    });
    try {
      let [worker] = context.serviceWorkers();
      if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
      await worker.evaluate(async () => {
        const deadline = performance.now() + 10000;
        while (!globalThis.__BLB_PROFILE_STARTUP__ && performance.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        if (!globalThis.__BLB_PROFILE_STARTUP__) {
          throw new Error('Service-worker startup instrumentation was not initialized before measurement');
        }
      });
      return await worker.evaluate(async ({ variant, repetition }) => {
        const startup = globalThis.__BLB_PROFILE_STARTUP__;
        if (!startup || !Array.isArray(startup.phases)) {
          throw new Error('Service-worker startup timing instrumentation was not initialized');
        }
        const startupToFirstEvaluationMs = performance.now() - startup.bootstrapAt;
        const importPhases = startup.phases.filter(phase => phase.phase === 'service-worker-importScript');
        const importScriptsMs = importPhases.reduce((sum, phase) => sum + phase.durationMs, 0);
        const corpusLoadedAtStartup = typeof KJV_CORPUS_VERSES !== 'undefined'
          && typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined';
        const wordVocabularyLoadedAtStartup = KJV_CORPUS_WORD_INDEX instanceof Set;

        const referenceStartedAt = performance.now();
        const reference = await classifySelectionForBlb('John 3:16');
        const referenceOnlyMs = performance.now() - referenceStartedAt;
        const wordVocabularyLoadedAfterReference = KJV_CORPUS_WORD_INDEX instanceof Set;

        const wordStartedAt = performance.now();
        const word = await classifySelectionForBlb('grace');
        const singleWordMs = performance.now() - wordStartedAt;
        const wordVocabularyLoadedAfterSingleWord = KJV_CORPUS_WORD_INDEX instanceof Set;
        const corpusStillLoadedAfterFastPaths = typeof KJV_CORPUS_VERSES !== 'undefined'
          && typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined';

        // Both current-main and candidate use the short-phrase whitelist:
        // verify against normalized verse text without loading either large index.
        // The A/B comparison measures startup and deferred indexed-use costs.
        const firstPhraseStartedAt = performance.now();
        const phrase = await classifySelectionForBlb('God is love');
        const firstPhraseUseMs = performance.now() - firstPhraseStartedAt;
        const firstUseProfileEvents = [...(globalThis.__BLB_PROFILE_LOAD__?.events || [])];
        const afterFirstPhrase = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };

        // A longer exact passage needs the indexed word→verse resolver. This
        // measures the deferred index load separately from the short-phrase path.
        const deferredStartedAt = performance.now();
        const passage = await classifySelectionForBlb('For God so loved the world');
        const deferredWordIndexUseMs = performance.now() - deferredStartedAt;
        const deferredUseProfileEvents = [...(globalThis.__BLB_PROFILE_LOAD__?.events || [])];
        const afterDeferredUse = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };

        const warmStartedAt = performance.now();
        const warmPassage = await classifySelectionForBlb('For God so loved the world');
        const warmCorpusUseMs = performance.now() - warmStartedAt;
        const warmUseProfileEvents = [...(globalThis.__BLB_PROFILE_LOAD__?.events || [])];

        return {
          variant,
          repetition,
          startupToFirstEvaluationMs,
          importScriptsMs,
          importedScripts: importPhases.map(phase => ({
            script: phase.script,
            durationMs: phase.durationMs
          })),
          corpusLoadedAtStartup,
          wordVocabularyLoadedAtStartup,
          wordVocabularyLoadedAfterReference,
          wordVocabularyLoadedAfterSingleWord,
          corpusStillLoadedAfterFastPaths,
          afterFirstPhrase,
          afterDeferredUse,
          referenceType: reference.type,
          wordType: word.type,
          passageType: passage.type,
          warmPassageType: warmPassage.type,
          phraseType: phrase.type,
          phraseQuery: phrase.kjvPassageQuery || phrase.text,
          passageRef: passage.directRef ? {
            book: passage.directRef.book,
            chapter: passage.directRef.chapter,
            from: passage.directRef.from,
            to: passage.directRef.to
          } : null,
          referenceOnlyMs,
          singleWordMs,
          firstCorpusUseMs: firstPhraseUseMs,
          firstUseProfileEvents,
          firstPhraseUseMs,
          deferredWordIndexUseMs,
          deferredUseProfileEvents,
          warmCorpusUseMs,
          warmUseProfileEvents
        };
      }, { variant, repetition });
    } finally {
      await context.close();
    }
  };

  const performanceOutputPath = process.env.BLB_PERF_OUTPUT || path.join(repoRoot, 'blb-corpus-ab-results.jsonl');
  fs.mkdirSync(path.dirname(performanceOutputPath), { recursive: true });
  const { samples, seenSamples } = readCorpusAbCheckpoint(performanceOutputPath, baselineSha);
  // Strip any stale summary line while preserving every validated raw sample.
  fs.writeFileSync(performanceOutputPath, samples.map(sample => JSON.stringify({
    scenario:'kjv-short-whitelist-first-use-ab', baselineSha, sample
  })).join('\n') + (samples.length ? '\n' : ''));
  try {
    for (let repetition = 1; repetition <= 15; repetition++) {
      const order = repetition % 2 === 1
        ? ['baseline', 'candidate']
        : ['candidate', 'baseline'];
      for (const variant of order) {
        const key = variant + '|' + repetition;
        if (seenSamples.has(key)) {
          console.log('BLB_CORPUS_AB_REUSE ' + key);
          continue;
        }
        const sample = await measureColdRun(variants[variant], variant, repetition);
        samples.push(sample);
        seenSamples.add(key);
        // Save each completed baseline/candidate observation immediately.
        fs.appendFileSync(performanceOutputPath, JSON.stringify({
          scenario:'kjv-short-whitelist-first-use-ab',
          baselineSha,
          sample
        }) + '\n');
        console.log('BLB_CORPUS_AB_SAMPLE ' + JSON.stringify(sample));
      }
    }
    if (samples.length !== 30 || seenSamples.size !== 30) {
      throw new Error('Corpus A/B checkpoint is incomplete: ' + samples.length + '/30 observations.');
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const summarize = variant => {
    const rows = samples.filter(sample => sample.variant === variant);
    return {
      repetitions: rows.length,
      startupToFirstEvaluationMs: median(rows.map(row => row.startupToFirstEvaluationMs)),
      importScriptsMs: median(rows.map(row => row.importScriptsMs)),
      referenceOnlyMs: median(rows.map(row => row.referenceOnlyMs)),
      singleWordMs: median(rows.map(row => row.singleWordMs)),
      startupPlusReferenceMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.referenceOnlyMs)),
      startupPlusSingleWordMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.singleWordMs)),
      firstCorpusUseMs: median(rows.map(row => row.firstCorpusUseMs)),
      firstPhraseUseMs: median(rows.map(row => row.firstPhraseUseMs)),
      deferredWordIndexUseMs: median(rows.map(row => row.deferredWordIndexUseMs)),
      warmCorpusUseMs: median(rows.map(row => row.warmCorpusUseMs)),
      startupPlusFirstPhraseMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.firstPhraseUseMs)),
      firstPhrasePlusDeferredMs: median(rows.map(row => row.firstPhraseUseMs + row.deferredWordIndexUseMs)),
      startupPlusFirstPhrasePlusDeferredMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.firstPhraseUseMs + row.deferredWordIndexUseMs))
    };
  };
  const metricValue = (sample, key) => {
    if (key === 'startupPlusReferenceMs') return sample.startupToFirstEvaluationMs + sample.referenceOnlyMs;
    if (key === 'startupPlusSingleWordMs') return sample.startupToFirstEvaluationMs + sample.singleWordMs;
    if (key === 'startupPlusFirstPhraseMs') return sample.startupToFirstEvaluationMs + sample.firstPhraseUseMs;
    if (key === 'firstPhrasePlusDeferredMs') return sample.firstPhraseUseMs + sample.deferredWordIndexUseMs;
    if (key === 'startupPlusFirstPhrasePlusDeferredMs') return sample.startupToFirstEvaluationMs + sample.firstPhraseUseMs + sample.deferredWordIndexUseMs;
    return sample[key];
  };
  const metricKeys = [
    'startupToFirstEvaluationMs',
    'importScriptsMs',
    'firstPhraseUseMs',
    'deferredWordIndexUseMs',
    'warmCorpusUseMs',
    'referenceOnlyMs',
    'singleWordMs',
    'startupPlusReferenceMs',
    'startupPlusSingleWordMs',
    'startupPlusFirstPhraseMs',
    'firstPhrasePlusDeferredMs',
    'startupPlusFirstPhrasePlusDeferredMs'
  ];
  const pairedChanges = Object.fromEntries(metricKeys.map(key => {
    const pairs = [];
    for (let repetition = 1; repetition <= 15; repetition++) {
      const baseline = samples.find(row => row.variant === 'baseline' && row.repetition === repetition);
      const candidate = samples.find(row => row.variant === 'candidate' && row.repetition === repetition);
      if (!baseline || !candidate) continue;
      const before = metricValue(baseline, key);
      const after = metricValue(candidate, key);
      pairs.push({
        repetition,
        baselineMs:before,
        candidateMs:after,
        deltaMs:after-before,
        percentChange:before ? (after-before)/before*100 : null
      });
    }
    const deltas = pairs.map(pair => pair.deltaMs);
    const percentages = pairs.map(pair => pair.percentChange).filter(Number.isFinite);
    return [key, {
      pairs:pairs.length,
      medianDeltaMs:median(deltas),
      medianPercentChange:median(percentages),
      improvedPairs:pairs.filter(pair => pair.deltaMs < 0).length,
      paired:pairs
    }];
  }));
  const summary = {
    baselineSha,
    baseline: summarize('baseline'),
    candidate: summarize('candidate'),
    pairedChanges,
    rawSamples: samples
  };
  const output = JSON.stringify({ scenario: 'kjv-short-whitelist-first-use-ab', ...summary });
  fs.appendFileSync(performanceOutputPath, output + '\n');
  console.log('BLB_CORPUS_AB_OUTPUT ' + performanceOutputPath);
  console.log('BLB_CORPUS_AB_SUMMARY ' + output);

  for (const sample of samples) {
    expect(sample.referenceType).toBe('REFERENCE');
    expect(sample.wordType).toBe('KJV_WORD');
    expect(sample.passageType).toBe('KJV_REFERENCE_RANGE');
    // The lazy-loading experiment must preserve the baseline classification
    // for both variants; only the data-loading timing is allowed to differ.
    expect(sample.phraseType).toBe('KJV_PASSAGE');
    expect(sample.phraseQuery).toBe('"god is love"');
    expect(sample.passageRef).toEqual({ book: 'john', chapter: 3, from: 16, to: 16 });
    // Both variants inherit the already-merged short-whitelist fast path:
    // neither loads verse entries or the word index for this exact short phrase.
    // The later indexed passage request still loads both datasets.
    expect(sample.corpusLoadedAtStartup).toBe(false);
    expect(sample.corpusStillLoadedAfterFastPaths).toBe(false);
    expect(sample.wordVocabularyLoadedAtStartup).toBe(false);
    expect(sample.wordVocabularyLoadedAfterReference).toBe(false);
    expect(sample.wordVocabularyLoadedAfterSingleWord).toBe(true);
    expect(sample.afterFirstPhrase.versesLoaded).toBe(false);
    expect(sample.afterDeferredUse.versesLoaded).toBe(true);
    expect(sample.afterDeferredUse.wordIndexLoaded).toBe(true);
    // Only the candidate bypasses verse-corpus loading for the curated
    // whitelist phrase. Both variants defer the word and phrase indexes.
    expect(sample.afterFirstPhrase.wordIndexLoaded).toBe(false);
    expect(sample.afterFirstPhrase.phraseIndexLoaded).toBe(false);
    // The longer exact passage loads the word index, but not the phrase index.
    expect(sample.afterDeferredUse.phraseIndexLoaded).toBe(false);
    expect(sample.warmPassageType).toBe('KJV_REFERENCE_RANGE');
  }
});

test('measures whether explicit-reference residual classification requires the phrase index', async ({ extensionWorker }) => {
  const selectionText = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
  const comparison = await extensionWorker.evaluate(async source => {
    const originalLoader = ensureKjvPhraseIndexLoaded;
    const originalIndex = KJV_CORPUS_PHRASE_INDEX;
    try {
      // First run without loading the generated phrase candidate index.
      globalThis.ensureKjvPhraseIndexLoaded = async () => {};
      const withoutPhraseIndex = await classifySelectionForBlb(source);
      const phraseIndexStayedUnloaded = !KJV_CORPUS_PHRASE_INDEX;

      // Restore the real loader, explicitly load the index, then compare
      // against the established indexed-corpus result. The optimized path
      // intentionally does not request this loader itself.
      globalThis.ensureKjvPhraseIndexLoaded = originalLoader;
      await ensureKjvPhraseIndexLoaded();
      const withPhraseIndex = await classifySelectionForBlb(source);
      const summarize = result => ({
        valid: !!result?.valid,
        type: String(result?.type || ''),
        refs: Array.isArray(result?.refs) ? result.refs.map(ref => JSON.stringify(ref)) : [],
        kjvPassageQuery: String(result?.kjvPassageQuery || '')
      });
      return {
        phraseIndexStayedUnloaded,
        withoutPhraseIndex: summarize(withoutPhraseIndex),
        withPhraseIndex: summarize(withPhraseIndex),
        phraseIndexLoadedAfterComparison: !!KJV_CORPUS_PHRASE_INDEX
      };
    } finally {
      globalThis.ensureKjvPhraseIndexLoaded = originalLoader;
      if (!originalIndex && KJV_CORPUS_PHRASE_INDEX) {
        // Keep the real loaded index intact for the remainder of this worker.
      }
    }
  }, selectionText);

  console.log('BLB_PHRASE_INDEX_REFERENCE_COMPARISON ' + JSON.stringify(comparison));
  expect(comparison.phraseIndexStayedUnloaded).toBe(true);
  expect(comparison.phraseIndexLoadedAfterComparison).toBe(true);
  expect(comparison.withoutPhraseIndex.valid).toBe(true);
  expect(comparison.withoutPhraseIndex.type).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(comparison.withoutPhraseIndex.refs).toHaveLength(2);
  expect(comparison.withoutPhraseIndex.type).toBe(comparison.withPhraseIndex.type);
  expect(comparison.withoutPhraseIndex.refs).toEqual(comparison.withPhraseIndex.refs);
  expect(comparison.withoutPhraseIndex.kjvPassageQuery).toBe(comparison.withPhraseIndex.kjvPassageQuery);
});


test('profile background service-worker startup with individual versus batched imports', async () => {
  test.skip(process.env.BLB_PROFILE_BACKGROUND_IMPORT_BATCHING !== '1',
    'background import batching is measured only in its dedicated profiling workflow');
  test.setTimeout(20 * 60 * 1000);

  const sampleCount = Number(process.env.BLB_BACKGROUND_IMPORT_PROFILE_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_BACKGROUND_IMPORT_PROFILE_OUTPUT ||
    path.join(__dirname, '../../test-results/background-import-profile.jsonl')
  );
  const sourceExtensionPath = path.resolve(
    process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension')
  );
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_BACKGROUND_IMPORT_PROFILE_SAMPLES must be an integer of at least 11');
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-background-import-profile-'));
  const variants = {
    individual: path.join(tempRoot, 'individual'),
    batched: path.join(tempRoot, 'batched')
  };
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  let expectedImportNames = null;

  try {
    for (const [variant, extensionDir] of Object.entries(variants)) {
      fs.cpSync(sourceExtensionPath, extensionDir, { recursive: true });
      const backgroundPath = path.join(extensionDir, 'background.js');
      let source = fs.readFileSync(backgroundPath, 'utf8');
      const arrayMatch = source.match(/^\uFEFF?\s*const BLB_BACKGROUND_STARTUP_IMPORTS\s*=\s*(\[[\s\S]*?\]);/);
      const loopMatch = source.match(/for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/);
      if (!arrayMatch || !loopMatch) {
        throw new Error('Unable to locate the ordered background startup imports for A/B profiling');
      }
      const scriptNames = [...arrayMatch[1].matchAll(/['"]([^'"]+\.js)['"]/g)].map(match => match[1]);
      if (!scriptNames.length || new Set(scriptNames).size !== scriptNames.length) {
        throw new Error('Expected a non-empty, duplicate-free ordered background import list');
      }
      if (expectedImportNames && JSON.stringify(scriptNames) !== JSON.stringify(expectedImportNames)) {
        throw new Error('Background import list differs between profiling variants');
      }
      expectedImportNames = scriptNames;

      source = source.replace(arrayMatch[0],
        'const __BLB_IMPORT_PROFILE_BOOTSTRAP_AT = performance.now();\n' + arrayMatch[0]);

      let replacement;
      if (variant === 'individual') {
        replacement = [
          'const __BLB_IMPORT_PROFILE_PHASES = [];',
          'for (const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS) {',
          '  const __blbImportStartedAt = performance.now();',
          '  try { importScripts(scriptFile); }',
          "  catch (error) { console.error('KJV Scripture Tools background startup import failed:', scriptFile, error); throw error; }",
          '  __BLB_IMPORT_PROFILE_PHASES.push({ script:scriptFile, durationMs:performance.now() - __blbImportStartedAt });',
          '}',
          'globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__ = {',
          "  mode:'individual',",
          '  bootstrapAt:__BLB_IMPORT_PROFILE_BOOTSTRAP_AT,',
          '  importCount:__BLB_IMPORT_PROFILE_PHASES.length,',
          '  importDurationMs:__BLB_IMPORT_PROFILE_PHASES.reduce((sum, phase) => sum + phase.durationMs, 0),',
          '  phases:__BLB_IMPORT_PROFILE_PHASES',
          '};'
        ].join('\n') + '\n';
      } else {
        replacement = [
          'const __BLB_IMPORT_PROFILE_STARTED_AT = performance.now();',
          'try { importScripts(...BLB_BACKGROUND_STARTUP_IMPORTS); }',
          "catch (error) { console.error('KJV Scripture Tools batched background startup imports failed:', BLB_BACKGROUND_STARTUP_IMPORTS, error); throw error; }",
          'globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__ = {',
          "  mode:'batched',",
          '  bootstrapAt:__BLB_IMPORT_PROFILE_BOOTSTRAP_AT,',
          '  importCount:BLB_BACKGROUND_STARTUP_IMPORTS.length,',
          '  importDurationMs:performance.now() - __BLB_IMPORT_PROFILE_STARTED_AT,',
          '  phases:[]',
          '};'
        ].join('\n') + '\n';
      }
      source = source.replace(loopMatch[0], replacement);
      fs.writeFileSync(backgroundPath, source);
    }

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, '');
    const samples = [];

    const measure = async (variant, repetition) => {
      const extensionDir = variants[variant];
      const context = await chromium.launchPersistentContext('', {
        channel: 'chromium',
        headless: true,
        args: [
          '--headless=new',
          '--disable-extensions-except=' + extensionDir,
          '--load-extension=' + extensionDir,
          '--no-first-run',
          '--no-default-browser-check'
        ]
      });
      try {
        let [worker] = context.serviceWorkers();
        if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
        const result = await worker.evaluate(async () => {
          const deadline = performance.now() + 10000;
          while (!globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__ && performance.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 5));
          }
          const profile = globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__;
          if (!profile) throw new Error('Background import profile was not initialized');
          return {
            mode: profile.mode,
            startupToFirstEvaluationMs: performance.now() - profile.bootstrapAt,
            importDurationMs: profile.importDurationMs,
            importCount: profile.importCount,
            phases: Array.isArray(profile.phases) ? profile.phases.map(phase => ({
              script: phase.script,
              durationMs: phase.durationMs
            })) : [],
            requiredFunctionsAvailable:
              typeof classifySelectionForBlb === 'function' &&
              typeof resolveBibleReference === 'function' &&
              Array.isArray(BOOKS),
            vocabularyDeferred: !(KJV_CORPUS_WORD_INDEX instanceof Set)
          };
        });
        expect(result.mode).toBe(variant);
        expect(result.importCount).toBe(expectedImportNames.length);
        expect(result.phases).toHaveLength(variant === 'individual' ? expectedImportNames.length : 0);
        if (variant === 'individual') {
          expect(result.phases.every(phase =>
            typeof phase.script === 'string' && Number.isFinite(phase.durationMs) &&
            phase.durationMs >= 0)).toBe(true);
        }
        expect(result.requiredFunctionsAvailable).toBe(true);
        expect(result.vocabularyDeferred).toBe(true);
        expect(Number.isFinite(result.startupToFirstEvaluationMs)).toBe(true);
        expect(Number.isFinite(result.importDurationMs)).toBe(true);
        return { variant, repetition, ...result };
      } finally {
        await context.close();
      }
    };

    for (let repetition = 1; repetition <= sampleCount; repetition++) {
      const order = repetition % 2 === 1
        ? ['individual', 'batched']
        : ['batched', 'individual'];
      for (const variant of order) {
        const sample = await measure(variant, repetition);
        samples.push(sample);
        fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
        console.log('BLB_BACKGROUND_IMPORT_PROFILE_SAMPLE ' + JSON.stringify(sample));
      }
    }

    const summarize = variant => {
      const rows = samples.filter(sample => sample.variant === variant);
      return {
        repetitions: rows.length,
        startupToFirstEvaluationMs: median(rows.map(row => row.startupToFirstEvaluationMs)),
        importDurationMs: median(rows.map(row => row.importDurationMs))
      };
    };
    const paired = [];
    for (let repetition = 1; repetition <= sampleCount; repetition++) {
      const individual = samples.find(row => row.variant === 'individual' && row.repetition === repetition);
      const batched = samples.find(row => row.variant === 'batched' && row.repetition === repetition);
      if (!individual || !batched) continue;
      paired.push({
        repetition,
        individualImportMs: individual.importDurationMs,
        batchedImportMs: batched.importDurationMs,
        importDeltaMs: batched.importDurationMs - individual.importDurationMs,
        individualStartupMs: individual.startupToFirstEvaluationMs,
        batchedStartupMs: batched.startupToFirstEvaluationMs,
        startupDeltaMs: batched.startupToFirstEvaluationMs - individual.startupToFirstEvaluationMs
      });
    }
    const report = {
      samplesPerVariant: sampleCount,
      importedScriptCount: 12,
      individual: summarize('individual'),
      batched: summarize('batched'),
      paired: {
        repetitions: paired.length,
        medianImportDeltaMs: median(paired.map(row => row.importDeltaMs)),
        medianStartupDeltaMs: median(paired.map(row => row.startupDeltaMs)),
        importImprovedPairs: paired.filter(row => row.importDeltaMs < 0).length,
        startupImprovedPairs: paired.filter(row => row.startupDeltaMs < 0).length,
        rows: paired
      }
    };
    console.log('BLB_BACKGROUND_IMPORT_PROFILE_SUMMARY ' + JSON.stringify(report));
    expect(samples).toHaveLength(sampleCount * 2);
    expect(paired).toHaveLength(sampleCount);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});


test('profile background worker top-level execution separately from startup imports', async () => {
  test.skip(process.env.BLB_PROFILE_BACKGROUND_WORKER_TOP_LEVEL !== '1',
    'background worker top-level profiling runs only in its dedicated workflow');
  test.setTimeout(20 * 60 * 1000);

  const sampleCount = Number(process.env.BLB_BACKGROUND_WORKER_PROFILE_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_BACKGROUND_WORKER_PROFILE_OUTPUT ||
    path.join(__dirname, '../../test-results/background-worker-top-level-profile.jsonl')
  );
  const sourceExtensionPath = path.resolve(
    process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension')
  );
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_BACKGROUND_WORKER_PROFILE_SAMPLES must be an integer of at least 11');
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-background-worker-profile-'));
  const extensionDir = path.join(tempRoot, 'instrumented-extension');
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  try {
    fs.cpSync(sourceExtensionPath, extensionDir, { recursive: true });
    const backgroundPath = path.join(extensionDir, 'background.js');
    let source = fs.readFileSync(backgroundPath, 'utf8');
    const importArrayMatch = source.match(/const BLB_BACKGROUND_STARTUP_IMPORTS\s*=\s*(\[[\s\S]*?\]);/);
    const expectedImportCount = importArrayMatch
      ? [...importArrayMatch[1].matchAll(/[\"']([^\"']+\.js)[\"']/g)].length
      : 0;
    if (!expectedImportCount) throw new Error('Unable to determine the background startup import count');
    const importLoop = /for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/;
    if (!source.includes('const BLB_BACKGROUND_STARTUP_IMPORTS = [') || !importLoop.test(source)) {
      throw new Error('Unable to locate background startup import block for instrumentation');
    }
    source = 'globalThis.__BLB_BACKGROUND_PROFILE_STARTED_AT__ = performance.now();\n' + source;
    source = source.replace(importLoop, match =>
      match + '\nglobalThis.__BLB_BACKGROUND_PROFILE_IMPORTS_FINISHED_AT__ = performance.now();'
    );
    source += '\nglobalThis.__BLB_BACKGROUND_PROFILE_SCRIPT_FINISHED_AT__ = performance.now();\n';
    fs.writeFileSync(backgroundPath, source);

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, '');
    const samples = [];

    for (let repetition = 1; repetition <= sampleCount; repetition++) {
      const context = await chromium.launchPersistentContext('', {
        channel: 'chromium',
        headless: true,
        args: [
          '--headless=new',
          '--disable-extensions-except=' + extensionDir,
          '--load-extension=' + extensionDir,
          '--no-first-run',
          '--no-default-browser-check'
        ]
      });
      try {
        let [worker] = context.serviceWorkers();
        if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
        const sample = await worker.evaluate(async repetitionNumber => {
          const deadline = performance.now() + 10000;
          while (
            (!Number.isFinite(globalThis.__BLB_BACKGROUND_PROFILE_STARTED_AT__) ||
             !Number.isFinite(globalThis.__BLB_BACKGROUND_PROFILE_IMPORTS_FINISHED_AT__) ||
             !Number.isFinite(globalThis.__BLB_BACKGROUND_PROFILE_SCRIPT_FINISHED_AT__)) &&
            performance.now() < deadline
          ) {
            await new Promise(resolve => setTimeout(resolve, 5));
          }
          const startedAt = globalThis.__BLB_BACKGROUND_PROFILE_STARTED_AT__;
          const importsFinishedAt = globalThis.__BLB_BACKGROUND_PROFILE_IMPORTS_FINISHED_AT__;
          const scriptFinishedAt = globalThis.__BLB_BACKGROUND_PROFILE_SCRIPT_FINISHED_AT__;
          if (![startedAt, importsFinishedAt, scriptFinishedAt].every(Number.isFinite)) {
            throw new Error('Background worker top-level timing markers were not initialized');
          }
          return {
            repetition: repetitionNumber,
            importsMs: importsFinishedAt - startedAt,
            postImportTopLevelMs: scriptFinishedAt - importsFinishedAt,
            totalTopLevelMs: scriptFinishedAt - startedAt,
            importCount: BLB_BACKGROUND_STARTUP_IMPORTS.length,
            requiredFunctionsAvailable:
              typeof classifySelectionForBlb === 'function' &&
              typeof resolveBibleReference === 'function' &&
              Array.isArray(BOOKS),
            vocabularyDeferred: !(KJV_CORPUS_WORD_INDEX instanceof Set)
          };
        }, repetition);
        expect(sample.importCount).toBe(expectedImportCount);
        expect(sample.requiredFunctionsAvailable).toBe(true);
        expect(sample.vocabularyDeferred).toBe(true);
        for (const key of ['importsMs', 'postImportTopLevelMs', 'totalTopLevelMs']) {
          expect(Number.isFinite(sample[key])).toBe(true);
          expect(sample[key]).toBeGreaterThanOrEqual(0);
        }
        samples.push(sample);
        fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
        console.log('BLB_BACKGROUND_WORKER_TOP_LEVEL_SAMPLE ' + JSON.stringify(sample));
      } finally {
        await context.close();
      }
    }

    const report = {
      samples: samples.length,
      importCount: expectedImportCount,
      medianImportsMs: median(samples.map(sample => sample.importsMs)),
      medianPostImportTopLevelMs: median(samples.map(sample => sample.postImportTopLevelMs)),
      medianTotalTopLevelMs: median(samples.map(sample => sample.totalTopLevelMs)),
      samplesData: samples
    };
    console.log('BLB_BACKGROUND_WORKER_TOP_LEVEL_SUMMARY ' + JSON.stringify(report));
    expect(samples).toHaveLength(sampleCount);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});


test('Study search-term cold vocabulary load holds unrelated Study mutations', async ({ extensionPath }) => {
  const outputPath = process.env.BLB_STUDY_QUEUE_PERF_OUTPUT;
  test.skip(!outputPath, 'dedicated Study queue timing audit only');
  test.setTimeout(8 * 60 * 1000);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, '');
  const samples = [];
  const sampleCount = 15;

  for (let repetition = 1; repetition <= sampleCount; repetition++) {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        '--headless=new',
        '--disable-extensions-except=' + extensionPath,
        '--load-extension=' + extensionPath,
        '--no-first-run',
        '--no-default-browser-check'
      ]
    });

    try {
      let [worker] = context.serviceWorkers();
      if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
      const sample = await worker.evaluate(async repetitionNumber => {
        let initialized = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          const { masterEnabled } = await chrome.storage.local.get({ masterEnabled:null });
          if (masterEnabled !== null) {
            initialized = true;
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        if (!initialized) throw new Error('Extension storage did not initialize');
        if (KJV_CORPUS_WORD_INDEX instanceof Set) {
          throw new Error('KJV vocabulary unexpectedly loaded before the cold Study capture');
        }

        const topic = 'Study queue cold vocabulary ' + repetitionNumber + ' ' + Date.now();
        const started = await startStudyTopicFromPopup(topic);
        if (!started?.ok) throw new Error('Could not start Study topic: ' + JSON.stringify(started));

        const originalFetch = globalThis.fetch;
        let vocabularyFetchMs = null;
        globalThis.fetch = async (...args) => {
          const input = args[0];
          const requestUrl = typeof input === 'string' ? input : String(input?.url || '');
          if (!requestUrl.includes('kjv-corpus-word-index.js')) {
            return originalFetch.apply(globalThis, args);
          }
          const fetchStartedAt = performance.now();
          const response = await originalFetch.apply(globalThis, args);
          vocabularyFetchMs = performance.now() - fetchStartedAt;
          return response;
        };

        let coldRecorded;
        let coldQueueProbeAt;
        let coldCaptureMs;
        let coldQueueWaitMs;
        try {
          const coldStartedAt = performance.now();
          const coldCapture = recordStudySearchTerm('grace');
          const coldQueueProbe = runStudyMutation(() => performance.now());
          [coldRecorded, coldQueueProbeAt] = await Promise.all([coldCapture, coldQueueProbe]);
          coldCaptureMs = performance.now() - coldStartedAt;
          coldQueueWaitMs = coldQueueProbeAt - coldStartedAt;
        } finally {
          globalThis.fetch = originalFetch;
        }

        const warmStartedAt = performance.now();
        const warmCapture = recordStudySearchTerm('mercy');
        const warmQueueProbe = runStudyMutation(() => performance.now());
        const [warmRecorded, warmQueueProbeAt] = await Promise.all([warmCapture, warmQueueProbe]);
        return {
          repetition: repetitionNumber,
          vocabularyFetchMs,
          coldCaptureMs,
          coldQueueWaitMs,
          warmCaptureMs: performance.now() - warmStartedAt,
          warmQueueWaitMs: warmQueueProbeAt - warmStartedAt,
          coldRecorded,
          warmRecorded,
          vocabularyWords: KJV_CORPUS_WORD_INDEX?.size || 0
        };
      }, repetition);

      expect(sample.vocabularyFetchMs).not.toBeNull();
      expect(sample.coldRecorded).toBe(true);
      expect(sample.warmRecorded).toBe(true);
      expect(sample.vocabularyWords).toBe(12780);
      for (const key of ['vocabularyFetchMs', 'coldCaptureMs', 'coldQueueWaitMs', 'warmCaptureMs', 'warmQueueWaitMs']) {
        expect(Number.isFinite(sample[key])).toBe(true);
        expect(sample[key]).toBeGreaterThanOrEqual(0);
      }
      samples.push(sample);
      fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
      console.log('BLB_STUDY_QUEUE_COLD_VOCABULARY_SAMPLE ' + JSON.stringify(sample));
    } finally {
      await context.close();
    }
  }

  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const p95 = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(sorted.length * 0.95) - 1];
  };
  const report = {
    samples: samples.length,
    medianVocabularyFetchMs: median(samples.map(sample => sample.vocabularyFetchMs)),
    medianColdCaptureMs: median(samples.map(sample => sample.coldCaptureMs)),
    medianColdQueueWaitMs: median(samples.map(sample => sample.coldQueueWaitMs)),
    p95ColdQueueWaitMs: p95(samples.map(sample => sample.coldQueueWaitMs)),
    medianWarmCaptureMs: median(samples.map(sample => sample.warmCaptureMs)),
    medianWarmQueueWaitMs: median(samples.map(sample => sample.warmQueueWaitMs)),
    pairedColdMinusWarmQueueWaitMs: median(samples.map(sample => sample.coldQueueWaitMs - sample.warmQueueWaitMs))
  };
  console.log('BLB_STUDY_QUEUE_COLD_VOCABULARY_SUMMARY ' + JSON.stringify(report));
  expect(samples).toHaveLength(sampleCount);
});


test('Study UI state aggregation queue wait scales with history', async ({ extensionStorage, extensionWorker }) => {
  const outputPath = process.env.BLB_STUDY_QUEUE_PERF_OUTPUT;
  test.skip(!outputPath, 'dedicated Study queue timing audit only');
  test.setTimeout(4 * 60 * 1000);
  await extensionStorage.clear();

  const historySizes = [10, 50, 100, 250, 500];
  const samplesPerSize = 5;
  const samples = [];
  for (const size of historySizes) {
    const topics = Array.from({ length:size }, (_, index) => 'Queue history topic ' + index);
    const sessions = topics.map((title, index) => ({
      id:'queue-history-' + size + '-' + index,
      title,
      date:'2026-12-15',
      dateLabel:'15 December 2026',
      refs:[],
      strongs:[],
      searchTerms:[],
      notes:[]
    }));
    await extensionStorage.set({
      studySessions:sessions,
      studyTopics:topics,
      currentStudySessionId:null,
      studyPausedTopic:'',
      studyPauseReason:''
    });
    await extensionWorker.evaluate(async () => { await pendingStudyMutation; });

    for (let repetition = 1; repetition <= samplesPerSize; repetition++) {
      const sample = await extensionWorker.evaluate(async ({ historySize, sampleNumber }) => {
        const startedAt = performance.now();
        const statePromise = getStudyUiState();
        const queueProbe = runStudyMutation(() => performance.now());
        const [state, queueProbeAt] = await Promise.all([statePromise, queueProbe]);
        return {
          scenario:'study-ui-state-aggregation',
          historySize,
          repetition:sampleNumber,
          topicCount:state.topics.length,
          queueWaitMs:queueProbeAt - startedAt
        };
      }, { historySize:size, sampleNumber:repetition });
      expect(sample.topicCount).toBe(size);
      expect(Number.isFinite(sample.queueWaitMs)).toBe(true);
      expect(sample.queueWaitMs).toBeGreaterThanOrEqual(0);
      samples.push(sample);
      fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
      console.log('BLB_STUDY_UI_QUEUE_SAMPLE ' + JSON.stringify(sample));
    }
  }

  for (const size of historySizes) {
    const values = samples.filter(sample => sample.historySize === size).map(sample => sample.queueWaitMs).sort((a,b) => a-b);
    console.log('BLB_STUDY_UI_QUEUE_SUMMARY ' + JSON.stringify({
      historySize:size,
      samples:values.length,
      medianQueueWaitMs:values[Math.floor(values.length / 2)],
      maxQueueWaitMs:values[values.length - 1]
    }));
  }
  expect(samples).toHaveLength(historySizes.length * samplesPerSize);
});


test('Study start and stop alarm refresh queue wait', async ({ extensionStorage, extensionWorker }) => {
  const outputPath = process.env.BLB_STUDY_QUEUE_PERF_OUTPUT;
  test.skip(!outputPath, 'dedicated Study queue timing audit only');
  test.setTimeout(3 * 60 * 1000);
  await extensionStorage.clear();

  const samples = [];
  for (let repetition = 1; repetition <= 7; repetition++) {
    const sample = await extensionWorker.evaluate(async sampleNumber => {
      const startAt = performance.now();
      const startPromise = startStudyTopicFromPopup('Queue alarm timing ' + sampleNumber);
      const startProbe = runStudyMutation(() => performance.now());
      const [started, startProbeAt] = await Promise.all([startPromise, startProbe]);

      const stopAt = performance.now();
      const stopPromise = stopStudyRecording();
      const stopProbe = runStudyMutation(() => performance.now());
      const [stopped, stopProbeAt] = await Promise.all([stopPromise, stopProbe]);
      return {
        scenario:'study-start-stop-alarm-queue',
        repetition:sampleNumber,
        startQueueWaitMs:startProbeAt - startAt,
        stopQueueWaitMs:stopProbeAt - stopAt,
        startSucceeded:started?.ok === true,
        stopSucceeded:stopped?.ok === true
      };
    }, repetition);
    expect(sample.startSucceeded).toBe(true);
    expect(sample.stopSucceeded).toBe(true);
    expect(Number.isFinite(sample.startQueueWaitMs)).toBe(true);
    expect(Number.isFinite(sample.stopQueueWaitMs)).toBe(true);
    samples.push(sample);
    fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
    console.log('BLB_STUDY_ALARM_QUEUE_SAMPLE ' + JSON.stringify(sample));
  }

  const median = values => {
    const sorted = [...values].sort((a,b) => a-b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  console.log('BLB_STUDY_ALARM_QUEUE_SUMMARY ' + JSON.stringify({
    samples:samples.length,
    medianStartQueueWaitMs:median(samples.map(sample => sample.startQueueWaitMs)),
    medianStopQueueWaitMs:median(samples.map(sample => sample.stopQueueWaitMs))
  }));
  expect(samples).toHaveLength(7);
});


test('single-reference selections combine a unique residual Criteria verse into MultiVerse', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({url, activeIfNew, activateExisting});
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs('Romans 3:23 and young man named Eutychus', {
        activeIfNew:true,
        activateExisting:true
      });
      return {destinations, multiVerseCalls};
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
  });

  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/rom/3/23/'),
    expect.stringContaining('/kjv/act/20/9/')
  ]));
  expect(result.destinations).toHaveLength(0);
});

test('multi-reference residual Criteria routing shares the literal and Criteria uniqueness scans', async ({ extensionWorker }) => {
  const selection = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
  const result = await extensionWorker.evaluate(async selectionText => {
    const originalFindSingle = findSingleKjvCriteriaQueryMatch;
    const originalFindMany = findSingleKjvCriteriaQueryMatches;
    const originalCriteriaDestination = openKjvCriteriaQueryDestination;
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const singleQueries = [];
    const batchQueries = [];
    const criteriaQueries = [];
    findSingleKjvCriteriaQueryMatch = async function (query) {
      singleQueries.push(String(query || ''));
      return await originalFindSingle.apply(this, arguments);
    };
    findSingleKjvCriteriaQueryMatches = async function (queries) {
      batchQueries.push([...queries].map(query => String(query || '')));
      return await originalFindMany.apply(this, arguments);
    };
    openKjvCriteriaQueryDestination = async function (...args) {
      criteriaQueries.push(String(args[0] || ''));
      return await originalCriteriaDestination.apply(this, args);
    };
    openBlbDestination = async () => ({ok:true});
    openBlbMultiVerseRefs = async () => ({ok:true});
    try {
      await openSelectedPdfBibleRefs(selectionText, {
        activeIfNew:true,
        activateExisting:true
      });
      return {singleQueries, batchQueries, criteriaQueries};
    } finally {
      findSingleKjvCriteriaQueryMatch = originalFindSingle;
      findSingleKjvCriteriaQueryMatches = originalFindMany;
      openKjvCriteriaQueryDestination = originalCriteriaDestination;
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
  }, selection);

  expect(result.singleQueries).toHaveLength(0);
  expect(result.batchQueries).toEqual([[
    'teach that the free gift is offered through christ',
    '"the free gift" OR "through christ"'
  ]]);
  expect(result.criteriaQueries).toEqual(['"the free gift" OR "through christ"']);
});

test('shared KJV residual matcher matches independent results across corpus-derived query classes', async ({ extensionWorker }) => {
  test.setTimeout(120000);
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseEntriesLoaded();
    const phraseQueries = [];
    const verseCount = KJV_CORPUS_VERSES.length;
    const stride = Math.max(1, Math.floor(verseCount / 48));
    for (let i=0; i<verseCount && phraseQueries.length<48; i+=stride) {
      const entry=KJV_CORPUS_VERSES[i];
      if(!entry||!entry[3])continue;
      const words=normalizeOmniboxSearchPhrase(entry[3]).split(/\s+/).filter(Boolean);
      if(words.length<5)continue;
      const start=(phraseQueries.length*7)%(words.length-3);
      const phrase=words.slice(start,start+4).join(' ');
      if(phrase&&!phraseQueries.includes(phrase))phraseQueries.push(phrase);
    }
    if(phraseQueries.length<40)throw new Error('Insufficient corpus-derived query fixtures: '+phraseQueries.length);
    const queries=[
      ...phraseQueries.map(phrase=>'"'+phrase+'"'),
      ...Array.from({length:24},(_,i)=>'"'+phraseQueries[i]+'" OR "'+phraseQueries[(i+1)%phraseQueries.length]+'"'),
      '"the Lord"',
      '"zqxv impossible kjv phrase"',
      '"faith" AND "grace"',
      '"the Lord" NOT "God"',
      '""',
      '"for God so loved the world" OR "gave his only begotten Son"',
      '"for God so loved the world" OR "gave his only begotten Son"'
    ];
    const signature=match=>match?[Number(match[0]),Number(match[1]),Number(match[2])]:null;
    const expected=[];
    for(const query of queries)expected.push(signature(await findSingleKjvCriteriaQueryMatch(query)));
    const actual=(await findSingleKjvCriteriaQueryMatches(queries)).map(signature);
    const mismatches=[];
    for(let i=0;i<queries.length;i++)if(JSON.stringify(expected[i])!==JSON.stringify(actual[i]))mismatches.push({query:queries[i],expected:expected[i],actual:actual[i]});
    return {
      corpusVerses:verseCount,
      uniquePhraseFixtures:phraseQueries.length,
      totalQueries:queries.length,
      duplicateQueryIncluded:true,
      mismatches:mismatches.length,
      firstMismatches:mismatches.slice(0,5)
    };
  });
  expect(result.uniquePhraseFixtures).toBeGreaterThanOrEqual(40);
  expect(result.totalQueries).toBeGreaterThanOrEqual(75);
  expect(result.mismatches).toBe(0);
});

test('multi-reference shared residual scan preserves a unique Criteria verse', async ({ extensionWorker }) => {
  const result=await extensionWorker.evaluate(async()=>{
    const originalFindMany=findSingleKjvCriteriaQueryMatches;
    const originalFindSingle=findSingleKjvCriteriaQueryMatch;
    const originalOpen=openBlbDestination;
    const originalMulti=openBlbMultiVerseRefs;
    const originalCriteria=openKjvCriteriaQueryDestination;
    const batchCalls=[],singleCalls=[],multiVerseCalls=[],criteriaCalls=[];
    findSingleKjvCriteriaQueryMatches=async function(queries){
      batchCalls.push([...queries]);
      return await originalFindMany.apply(this,arguments);
    };
    findSingleKjvCriteriaQueryMatch=async function(query){
      singleCalls.push(String(query||''));
      return await originalFindSingle.apply(this,arguments);
    };
    openBlbDestination=async()=>({ok:true});
    openBlbMultiVerseRefs=async refs=>{multiVerseCalls.push(refs);return {ok:true};};
    openKjvCriteriaQueryDestination=async query=>{criteriaCalls.push(String(query||''));return {ok:true};};
    try{
      await openSelectedPdfBibleRefs('Romans 6:23 and John 3:16 teach that God commendeth his love toward us.',{activeIfNew:true,activateExisting:true});
      return {batchCalls,singleCalls,multiVerseCalls,criteriaCalls};
    }finally{
      findSingleKjvCriteriaQueryMatches=originalFindMany;
      findSingleKjvCriteriaQueryMatch=originalFindSingle;
      openBlbDestination=originalOpen;
      openBlbMultiVerseRefs=originalMulti;
      openKjvCriteriaQueryDestination=originalCriteria;
    }
  });
  expect(result.batchCalls).toEqual([[
    'teach that god commendeth his love toward us',
    '"god commendeth his love toward us"'
  ]]);
  expect(result.singleCalls).toHaveLength(0);
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0].map(ref=>ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/rom/5/8/')
  ]));
  expect(result.criteriaCalls).toHaveLength(0);
});


test('multi-reference selections route unique residual KJV wording directly while preserving MultiVerse', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({url, activeIfNew, activateExisting});
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs('Romans 3:23, John 3:16, and young man named Eutychus', {
        activeIfNew:true,
        activateExisting:true
      });
      return {destinations, multiVerseCalls};
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
  });

  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/act/20/9/')
  ]));
  expect(result.destinations).toHaveLength(0);
});

test('Grace Life mixed-reference paragraph preserves clean residual wording', async ({ extensionWorker }) => {
  const selection = 'The Exercise of Godliness\n\nScripture tells us to “exercise thyself unto godliness” (1 Timothy 4:7). This isn’t a passive suggestion—it’s an active command. Godliness requires work, effort, and intentionality. Just as someone committed to physical fitness doesn’t accidentally stumble into peak condition, believers don’t accidentally grow in spiritual maturity.\n\nThe Apostle Paul instructs us to “work out your own salvation with fear and trembling” (Philippians 2:12). This isn’t about earning salvation—that’s a free gift of God’s grace—but about taking the life Christ has placed within us and manifesting it outwardly through our actions, attitudes, and relationships.';
  const result = await extensionWorker.evaluate(async selectionText => {
    const decision = await classifySelectionForBlb(selectionText);
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({url, activeIfNew, activateExisting});
      return {ok:true};
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs(selectionText, {activeIfNew:true, activateExisting:true});
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
    return {
      type:decision.type,
      refs:(decision.refs || []).map(ref => String(ref.book) + ' ' + ref.chapter + ':' + ref.from),
      remainingText:decision.remainingText || '',
      query:decision.kjvPassageQuery || '',
      destinations,
      multiVerseCalls
    };
  }, selection);

  expect(result.type).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.refs.map(ref => ref.toLowerCase())).toEqual(['1 timothy 4:7', 'philippians 2:12']);
  expect(result.remainingText).not.toMatch(/\+\+\+|\(\s*\)/);
  expect(result.query).not.toMatch(/\+\+\+|\(\s*\)/);
  expect(result.remainingText).toContain('This isn’t a passive suggestion');
  expect(result.remainingText).toContain('This isn’t about earning salvation');
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/1ti/4/7/'),
    expect.stringContaining('/kjv/phl/2/12/')
  ]));
  const criteria = result.destinations.find(item => item.url.includes('Criteria='));
  expect(criteria).toBeTruthy();
  expect(decodeURIComponent(criteria.url)).not.toMatch(/\+\+\+|\(\s*\)/);
});


test('ampersand-separated same-book references preserve every verse in MultiVerse routing', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const selection = 'Romans 3:10, 3:28 & 5:8';
    const refs = extractBibleRefsFromSelectedTextUncached(selection).map(ref => ({
      book: String(ref.book).toLowerCase(),
      chapter: ref.chapter,
      from: ref.from,
      to: ref.to,
      url: ref.url
    }));
    const originalMultiVerse = openBlbMultiVerseRefs;
    const originalOpen = openBlbDestination;
    const calls = [];
    const destinations = [];
    openBlbMultiVerseRefs = async (...args) => {
      calls.push(args);
      return {ok:true};
    };
    openBlbDestination = async (...args) => {
      destinations.push(args);
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs(selection, {
        activeIfNew:true,
        activateExisting:true
      });
      return {refs, calls, destinations};
    } finally {
      openBlbMultiVerseRefs = originalMultiVerse;
      openBlbDestination = originalOpen;
    }
  });

  expect(result.refs.map(({book, chapter, from, to}) => ({book, chapter, from, to}))).toEqual([
    {book:'romans', chapter:3, from:10, to:10},
    {book:'romans', chapter:3, from:28, to:28},
    {book:'romans', chapter:5, from:8, to:8}
  ]);
  expect(result.calls).toHaveLength(1);
  expect(result.calls[0][0].map(ref => ref.url)).toEqual([
    expect.stringContaining('/kjv/rom/3/10/'),
    expect.stringContaining('/kjv/rom/3/28/'),
    expect.stringContaining('/kjv/rom/5/8/')
  ]);
  expect(result.destinations).toEqual([]);
});

test('standalone connector does not become a verse reference and unrelated prose is rejected', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const inputs = ['and', 'quantum mechanics and gravitational waves', 'xyzabcqwerty'];
    const decisions = [];
    const opened = [];
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const originalCriteria = openKjvCriteriaQueryDestination;
    openBlbDestination = async (...args) => { opened.push({kind:'verse', args}); };
    openBlbMultiVerseRefs = async (...args) => { opened.push({kind:'multiverse', args}); };
    openKjvCriteriaQueryDestination = async (...args) => { opened.push({kind:'criteria', args}); };
    try {
      for (const text of inputs) {
        const decision = await classifySelectionForBlb(text);
        decisions.push({text, valid:decision.valid, type:decision.type});
        await openSelectedPdfBibleRefs(text, {
          activeIfNew:true,
          activateExisting:true
        });
      }
      return {decisions, opened};
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
      openKjvCriteriaQueryDestination = originalCriteria;
    }
  });

  // "and" is a KJV vocabulary word, so its ordinary word-search route is
  // Criteria Search; it must never be promoted to a direct verse or MultiVerse.
  expect(result.decisions[0]).toMatchObject({text:'and', valid:true, type:'KJV_WORD'});
  expect(result.decisions[1].valid).toBe(false);
  expect(result.decisions[2].valid).toBe(false);
  expect(result.opened.every(item => item.kind === 'criteria')).toBe(true);
  expect(result.opened).toHaveLength(1);
  expect(result.opened[0].args[0]).toBe('and');
});

const CONTROLLING_114_DIRECT_CASES = [
  {
    "index": 1,
    "sourcePoint": 3,
    "phrase": "his eternal power",
    "expectedReference": "Rom 1:20",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/1/20/"
  },
  {
    "index": 2,
    "sourcePoint": 15,
    "phrase": "newness of life",
    "expectedReference": "Rom 6:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/6/4/"
  },
  {
    "index": 3,
    "sourcePoint": 16,
    "phrase": "our old man is crucified with him",
    "expectedReference": "Rom 6:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/6/6/"
  },
  {
    "index": 4,
    "sourcePoint": 18,
    "phrase": "fruit unto holiness",
    "expectedReference": "Rom 6:22",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/6/22/"
  },
  {
    "index": 5,
    "sourcePoint": 31,
    "phrase": "the manifestation of the sons of god",
    "expectedReference": "Rom 8:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/19/"
  },
  {
    "index": 6,
    "sourcePoint": 49,
    "phrase": "follow after the things which make for peace",
    "expectedReference": "Rom 14:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/14/19/"
  },
  {
    "index": 7,
    "sourcePoint": 49,
    "phrase": "things wherewith one may edify another",
    "expectedReference": "Rom 14:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/14/19/"
  },
  {
    "index": 8,
    "sourcePoint": 52,
    "phrase": "peace in believing",
    "expectedReference": "Rom 15:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/15/13/"
  },
  {
    "index": 9,
    "sourcePoint": 58,
    "phrase": "spiritual things with spiritual",
    "expectedReference": "1Co 2:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1co/2/13/"
  },
  {
    "index": 10,
    "sourcePoint": 63,
    "phrase": "joined unto the lord",
    "expectedReference": "1Co 6:17",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1co/6/17/"
  },
  {
    "index": 11,
    "sourcePoint": 68,
    "phrase": "pray with the spirit",
    "expectedReference": "1Co 14:15",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1co/14/15/"
  },
  {
    "index": 12,
    "sourcePoint": 69,
    "phrase": "sing with the spirit",
    "expectedReference": "1Co 14:15",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1co/14/15/"
  },
  {
    "index": 13,
    "sourcePoint": 70,
    "phrase": "comforteth us in all our tribulation",
    "expectedReference": "2Co 1:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/1/4/"
  },
  {
    "index": 14,
    "sourcePoint": 71,
    "phrase": "all the promises of God in him",
    "expectedReference": "2Co 1:20",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/1/20/"
  },
  {
    "index": 15,
    "sourcePoint": 77,
    "phrase": "causeth us to triumph in Christ",
    "expectedReference": "2Co 2:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/2/14/"
  },
  {
    "index": 16,
    "sourcePoint": 82,
    "phrase": "the light of the knowledge of the glory of god",
    "expectedReference": "2Co 4:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/4/6/"
  },
  {
    "index": 17,
    "sourcePoint": 90,
    "phrase": "cleanse ourselves from all filthiness of the flesh",
    "expectedReference": "2Co 7:1",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/7/1/"
  },
  {
    "index": 18,
    "sourcePoint": 101,
    "phrase": "hearts crying abba father",
    "expectedReference": "Gal 4:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/gal/4/6/"
  },
  {
    "index": 19,
    "sourcePoint": 102,
    "phrase": "children of promise",
    "expectedReference": "Gal 4:28",
    "expectedUrl": "https://www.blueletterbible.org/kjv/gal/4/28/"
  },
  {
    "index": 20,
    "sourcePoint": 104,
    "phrase": "wait for the hope of righteousness",
    "expectedReference": "Gal 5:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/gal/5/5/"
  },
  {
    "index": 21,
    "sourcePoint": 112,
    "phrase": "revelation in the knowledge of him",
    "expectedReference": "Eph 1:17",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/1/17/"
  },
  {
    "index": 22,
    "sourcePoint": 117,
    "phrase": "made us sit together in heavenly places in Christ Jesus",
    "expectedReference": "Eph 2:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/2/6/"
  },
  {
    "index": 23,
    "sourcePoint": 120,
    "phrase": "holy temple in the lord",
    "expectedReference": "Eph 2:21",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/2/21/"
  },
  {
    "index": 24,
    "sourcePoint": 121,
    "phrase": "his holy apostles",
    "expectedReference": "Eph 3:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/5/"
  },
  {
    "index": 25,
    "sourcePoint": 128,
    "phrase": "grounded in love",
    "expectedReference": "Eph 3:17",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/17/"
  },
  {
    "index": 26,
    "sourcePoint": 131,
    "phrase": "do exceeding abundantly above all that we ask or think",
    "expectedReference": "Eph 3:20",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/20/"
  },
  {
    "index": 27,
    "sourcePoint": 135,
    "phrase": "unto the edifying of itself in love",
    "expectedReference": "Eph 4:16",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/4/16/"
  },
  {
    "index": 28,
    "sourcePoint": 139,
    "phrase": "in all goodness",
    "expectedReference": "Eph 5:9",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/5/9/"
  },
  {
    "index": 29,
    "sourcePoint": 148,
    "phrase": "he which hath begun a good work in you",
    "expectedReference": "Phl 1:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/1/6/"
  },
  {
    "index": 30,
    "sourcePoint": 149,
    "phrase": "that your love may abound yet more",
    "expectedReference": "Phl 1:9",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/1/9/"
  },
  {
    "index": 31,
    "sourcePoint": 150,
    "phrase": "approve things that are excellent",
    "expectedReference": "Phl 1:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/1/10/"
  },
  {
    "index": 32,
    "sourcePoint": 151,
    "phrase": "without offence till the day of christ",
    "expectedReference": "Phl 1:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/1/10/"
  },
  {
    "index": 33,
    "sourcePoint": 157,
    "phrase": "among whom ye shine as lights in the world",
    "expectedReference": "Phl 2:15",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/2/15/"
  },
  {
    "index": 34,
    "sourcePoint": 161,
    "phrase": "press toward the mark",
    "expectedReference": "Phl 3:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/3/14/"
  },
  {
    "index": 35,
    "sourcePoint": 168,
    "phrase": "be filled with the knowledge of his will",
    "expectedReference": "Col 1:9",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/9/"
  },
  {
    "index": 36,
    "sourcePoint": 169,
    "phrase": "walk worthy of the lord",
    "expectedReference": "Col 1:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/10/"
  },
  {
    "index": 37,
    "sourcePoint": 170,
    "phrase": "strengthened with all might",
    "expectedReference": "Col 1:11",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/11/"
  },
  {
    "index": 38,
    "sourcePoint": 171,
    "phrase": "delivered us from the power of darkness",
    "expectedReference": "Col 1:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/13/"
  },
  {
    "index": 39,
    "sourcePoint": 172,
    "phrase": "translated us into the kingdom of his dear son",
    "expectedReference": "Col 1:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/13/"
  },
  {
    "index": 40,
    "sourcePoint": 175,
    "phrase": "unreproveable in his sight",
    "expectedReference": "Col 1:22",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/22/"
  },
  {
    "index": 41,
    "sourcePoint": 186,
    "phrase": "walk in wisdom",
    "expectedReference": "Col 4:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/4/5/"
  },
  {
    "index": 42,
    "sourcePoint": 188,
    "phrase": "your work of faith",
    "expectedReference": "1Th 1:3",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1th/1/3/"
  },
  {
    "index": 43,
    "sourcePoint": 197,
    "phrase": "in every good word",
    "expectedReference": "2Th 2:17",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2th/2/17/"
  },
  {
    "index": 44,
    "sourcePoint": 198,
    "phrase": "if ye stand fast in the Lord",
    "expectedReference": "1Th 3:8",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1th/3/8/"
  },
  {
    "index": 45,
    "sourcePoint": 203,
    "phrase": "abstain from all appearance of evil",
    "expectedReference": "1Th 5:22",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1th/5/22/"
  },
  {
    "index": 46,
    "sourcePoint": 204,
    "phrase": "be preserved blameless",
    "expectedReference": "1Th 5:23",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1th/5/23/"
  },
  {
    "index": 47,
    "sourcePoint": 207,
    "phrase": "he who now letteth will let",
    "expectedReference": "2Th 2:7",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2th/2/7/"
  },
  {
    "index": 48,
    "sourcePoint": 208,
    "phrase": "to the obtaining of the glory of our Lord Jesus Christ",
    "expectedReference": "2Th 2:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2th/2/14/"
  },
  {
    "index": 49,
    "sourcePoint": 209,
    "phrase": "good hope through grace",
    "expectedReference": "2Th 2:16",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2th/2/16/"
  },
  {
    "index": 50,
    "sourcePoint": 210,
    "phrase": "direct your hearts into the love of God",
    "expectedReference": "2Th 3:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2th/3/5/"
  },
  {
    "index": 51,
    "sourcePoint": 211,
    "phrase": "charity out of a pure heart",
    "expectedReference": "1Ti 1:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1ti/1/5/"
  },
  {
    "index": 52,
    "sourcePoint": 221,
    "phrase": "nourished up in the words of faith",
    "expectedReference": "1Ti 4:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1ti/4/6/"
  },
  {
    "index": 53,
    "sourcePoint": 227,
    "phrase": "follow after righteousness, godliness",
    "expectedReference": "1Ti 6:11",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1ti/6/11/"
  },
  {
    "index": 54,
    "sourcePoint": 228,
    "phrase": "fight the good fight of faith",
    "expectedReference": "1Ti 6:12",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1ti/6/12/"
  },
  {
    "index": 55,
    "sourcePoint": 230,
    "phrase": "god hath not given us the spirit of fear",
    "expectedReference": "2Ti 1:7",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/1/7/"
  },
  {
    "index": 56,
    "sourcePoint": 232,
    "phrase": "be strong in the grace that is in christ jesus",
    "expectedReference": "2Ti 2:1",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/2/1/"
  },
  {
    "index": 57,
    "sourcePoint": 233,
    "phrase": "to faithful men",
    "expectedReference": "2Ti 2:2",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/2/2/"
  },
  {
    "index": 58,
    "sourcePoint": 237,
    "phrase": "the foundation of God standeth sure",
    "expectedReference": "2Ti 2:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/2/19/"
  },
  {
    "index": 59,
    "sourcePoint": 238,
    "phrase": "be gentle unto all men",
    "expectedReference": "2Ti 2:24",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/2/24/"
  },
  {
    "index": 60,
    "sourcePoint": 238,
    "phrase": "in meekness instructing those that oppose themselves",
    "expectedReference": "2Ti 2:25",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/2/25/"
  },
  {
    "index": 61,
    "sourcePoint": 242,
    "phrase": "that the aged men be sober, grave, temperate",
    "expectedReference": "Tit 2:2",
    "expectedUrl": "https://www.blueletterbible.org/kjv/tit/2/2/"
  },
  {
    "index": 62,
    "sourcePoint": 246,
    "phrase": "the washing of regeneration",
    "expectedReference": "Tit 3:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/tit/3/5/"
  },
  {
    "index": 63,
    "sourcePoint": 8,
    "phrase": "the love of God is shed abroad in our hearts",
    "expectedReference": "Rom 5:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/5/5/"
  },
  {
    "index": 64,
    "sourcePoint": 14,
    "phrase": "raised up Christ from the dead",
    "expectedReference": "Rom 8:11",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/11/"
  },
  {
    "index": 65,
    "sourcePoint": 20,
    "phrase": "the law of the Spirit of life in Christ Jesus",
    "expectedReference": "Rom 8:2",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/2/"
  },
  {
    "index": 66,
    "sourcePoint": 21,
    "phrase": "the righteousness of the law might be fulfilled in us",
    "expectedReference": "Rom 8:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/4/"
  },
  {
    "index": 67,
    "sourcePoint": 22,
    "phrase": "they that are after the Spirit the things of the Spirit",
    "expectedReference": "Rom 8:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/5/"
  },
  {
    "index": 68,
    "sourcePoint": 28,
    "phrase": "led by the Spirit of God",
    "expectedReference": "Rom 8:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/14/"
  },
  {
    "index": 69,
    "sourcePoint": 29,
    "phrase": "the Spirit of adoption, whereby we cry, Abba, Father",
    "expectedReference": "Rom 8:15",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/15/"
  },
  {
    "index": 70,
    "sourcePoint": 30,
    "phrase": "the Spirit itself beareth witness with our spirit",
    "expectedReference": "Rom 8:16",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/16/"
  },
  {
    "index": 71,
    "sourcePoint": 32,
    "phrase": "the redemption of our body",
    "expectedReference": "Rom 8:23",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/23/"
  },
  {
    "index": 72,
    "sourcePoint": 35,
    "phrase": "whom he justified, them he also glorified",
    "expectedReference": "Rom 8:30",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/30/"
  },
  {
    "index": 73,
    "sourcePoint": 39,
    "phrase": "the casting away of them",
    "expectedReference": "Rom 11:15",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/11/15/"
  },
  {
    "index": 74,
    "sourcePoint": 44,
    "phrase": "put ye on the Lord Jesus Christ",
    "expectedReference": "Rom 13:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/13/14/"
  },
  {
    "index": 75,
    "sourcePoint": 62,
    "phrase": "shall raise up us also",
    "expectedReference": "2Co 4:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/4/14/"
  },
  {
    "index": 76,
    "sourcePoint": 66,
    "phrase": "by one Spirit are we all baptized into one body",
    "expectedReference": "1Co 12:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1co/12/13/"
  },
  {
    "index": 77,
    "sourcePoint": 73,
    "phrase": "hath anointed us",
    "expectedReference": "2Co 1:21",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/1/21/"
  },
  {
    "index": 78,
    "sourcePoint": 84,
    "phrase": "the inward man is renewed day by day",
    "expectedReference": "2Co 4:16",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/4/16/"
  },
  {
    "index": 79,
    "sourcePoint": 90,
    "phrase": "perfecting holiness in the fear of God",
    "expectedReference": "2Co 7:1",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/7/1/"
  },
  {
    "index": 80,
    "sourcePoint": 92,
    "phrase": "God is able to make all grace abound toward you",
    "expectedReference": "2Co 9:8",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/9/8/"
  },
  {
    "index": 81,
    "sourcePoint": 110,
    "phrase": "who hath blessed us with all spiritual blessings in heavenly places in Christ",
    "expectedReference": "Eph 1:3",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/1/3/"
  },
  {
    "index": 82,
    "sourcePoint": 111,
    "phrase": "sealed with that holy Spirit of promise",
    "expectedReference": "Eph 1:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/1/13/"
  },
  {
    "index": 83,
    "sourcePoint": 116,
    "phrase": "the working of his mighty power",
    "expectedReference": "Eph 1:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/1/19/"
  },
  {
    "index": 84,
    "sourcePoint": 124,
    "phrase": "the manifold wisdom of God",
    "expectedReference": "Eph 3:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/10/"
  },
  {
    "index": 85,
    "sourcePoint": 125,
    "phrase": "access with confidence",
    "expectedReference": "Eph 3:12",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/12/"
  },
  {
    "index": 86,
    "sourcePoint": 129,
    "phrase": "may be able to comprehend with all saints",
    "expectedReference": "Eph 3:18",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/18/"
  },
  {
    "index": 87,
    "sourcePoint": 130,
    "phrase": "filled with all the fulness of God",
    "expectedReference": "Eph 3:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/19/"
  },
  {
    "index": 88,
    "sourcePoint": 133,
    "phrase": "he gave some apostles",
    "expectedReference": "Eph 4:11",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/4/11/"
  },
  {
    "index": 89,
    "sourcePoint": 136,
    "phrase": "put off concerning the former conversation the old man",
    "expectedReference": "Eph 4:22",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/4/22/"
  },
  {
    "index": 90,
    "sourcePoint": 141,
    "phrase": "giving thanks always for all things unto God",
    "expectedReference": "Eph 5:20",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/5/20/"
  },
  {
    "index": 91,
    "sourcePoint": 144,
    "phrase": "be strong in the lord",
    "expectedReference": "Eph 6:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/6/10/"
  },
  {
    "index": 92,
    "sourcePoint": 145,
    "phrase": "having done all, to stand",
    "expectedReference": "Eph 6:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/6/13/"
  },
  {
    "index": 93,
    "sourcePoint": 153,
    "phrase": "let your conversation be as it becometh the gospel of Christ",
    "expectedReference": "Phl 1:27",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/1/27/"
  },
  {
    "index": 94,
    "sourcePoint": 156,
    "phrase": "let this mind be in you, which was also in Christ Jesus",
    "expectedReference": "Phl 2:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/2/5/"
  },
  {
    "index": 95,
    "sourcePoint": 158,
    "phrase": "holding forth the word of life; that I may rejoice in the day of Christ",
    "expectedReference": "Phl 2:16",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/2/16/"
  },
  {
    "index": 96,
    "sourcePoint": 160,
    "phrase": "the power of his resurrection",
    "expectedReference": "Phl 3:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/3/10/"
  },
  {
    "index": 97,
    "sourcePoint": 164,
    "phrase": "shall change our vile body",
    "expectedReference": "Phl 3:21",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/3/21/"
  },
  {
    "index": 98,
    "sourcePoint": 165,
    "phrase": "Rejoice in the Lord alway",
    "expectedReference": "Phl 4:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/4/4/"
  },
  {
    "index": 99,
    "sourcePoint": 167,
    "phrase": "your love in the Spirit",
    "expectedReference": "Col 1:8",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/8/"
  },
  {
    "index": 100,
    "sourcePoint": 174,
    "phrase": "by him all things consist",
    "expectedReference": "Col 1:17",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/17/"
  },
  {
    "index": 101,
    "sourcePoint": 179,
    "phrase": "seek those things which are above",
    "expectedReference": "Col 3:1",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/3/1/"
  },
  {
    "index": 102,
    "sourcePoint": 184,
    "phrase": "whatsoever ye do, do it heartily, as to the Lord",
    "expectedReference": "Col 3:23",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/3/23/"
  },
  {
    "index": 103,
    "sourcePoint": 184,
    "phrase": "of the Lord ye shall receive the reward of the inheritance",
    "expectedReference": "Col 3:24",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/3/24/"
  },
  {
    "index": 104,
    "sourcePoint": 185,
    "phrase": "that I may make it manifest, as I ought to speak",
    "expectedReference": "Col 4:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/4/4/"
  },
  {
    "index": 105,
    "sourcePoint": 187,
    "phrase": "speech be alway with grace, seasoned with salt",
    "expectedReference": "Col 4:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/4/6/"
  },
  {
    "index": 106,
    "sourcePoint": 189,
    "phrase": "knowing, brethren beloved, your election of God",
    "expectedReference": "1Th 1:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1th/1/4/"
  },
  {
    "index": 107,
    "sourcePoint": 190,
    "phrase": "immortality to light through the gospel",
    "expectedReference": "2Ti 1:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/1/10/"
  },
  {
    "index": 108,
    "sourcePoint": 229,
    "phrase": "stir up the gift of God, which is in thee",
    "expectedReference": "2Ti 1:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/1/6/"
  },
  {
    "index": 109,
    "sourcePoint": 231,
    "phrase": "the Holy Ghost which dwelleth in us",
    "expectedReference": "2Ti 1:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/1/14/"
  },
  {
    "index": 110,
    "sourcePoint": 239,
    "phrase": "in the last days perilous times shall come",
    "expectedReference": "2Ti 3:1",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/3/1/"
  },
  {
    "index": 111,
    "sourcePoint": 243,
    "phrase": "in all things shewing thyself a pattern of good works",
    "expectedReference": "Tit 2:7",
    "expectedUrl": "https://www.blueletterbible.org/kjv/tit/2/7/"
  },
  {
    "index": 112,
    "sourcePoint": 244,
    "phrase": "teaching us that denying ungodliness",
    "expectedReference": "Tit 2:12",
    "expectedUrl": "https://www.blueletterbible.org/kjv/tit/2/12/"
  },
  {
    "index": 113,
    "sourcePoint": 247,
    "phrase": "that they which have believed in God might be careful to maintain good works",
    "expectedReference": "Tit 3:8",
    "expectedUrl": "https://www.blueletterbible.org/kjv/tit/3/8/"
  },
  {
    "index": 114,
    "sourcePoint": 248,
    "phrase": "communication of thy faith may become effectual",
    "expectedReference": "Phm 1:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phm/1/6/"
  }
];

test('all 114 controlling DIRECT phrases route to their live-validated unique KJV verse', async ({ extensionWorker }) => {
  test.setTimeout(120000);
  const result = await extensionWorker.evaluate(async cases => {
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];
    const errors = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({ url, activeIfNew, activateExisting });
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return { ok:true };
    };
    try {
      for (const item of cases) {
        try {
          await openSelectedPdfBibleRefs(item.phrase, {
            activeIfNew:true,
            activateExisting:true
          });
        } catch (error) {
          errors.push({ index:item.index, phrase:item.phrase, error:String(error?.message || error) });
        }
      }
      return { destinations, multiVerseCalls, errors };
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
  }, CONTROLLING_114_DIRECT_CASES);

  expect(result.errors, JSON.stringify(result.errors, null, 2)).toEqual([]);
  expect(result.multiVerseCalls, 'DIRECT phrases must not be sent to MultiVerse').toEqual([]);
  expect(result.destinations).toHaveLength(CONTROLLING_114_DIRECT_CASES.length);

  const mismatches = CONTROLLING_114_DIRECT_CASES.flatMap((item, index) => {
    const actual = result.destinations[index];
    if (actual?.url === item.expectedUrl &&
        actual.activeIfNew === true &&
        actual.activateExisting === true) return [];
    return [{
      index:item.index,
      sourcePoint:item.sourcePoint,
      phrase:item.phrase,
      expectedReference:item.expectedReference,
      expectedUrl:item.expectedUrl,
      actual
    }];
  });
  expect(mismatches, JSON.stringify(mismatches, null, 2)).toEqual([]);
});

test('profile 31 fresh-worker cold and warm paragraph classification samples', async () => {
  test.skip(process.env.BLB_CLASSIFICATION_REPEAT_PROFILE !== '1',
    'repeatability profile runs only in its dedicated performance workflow');
  test.setTimeout(15 * 60 * 1000);
  const sampleCount = Number(process.env.BLB_CLASSIFICATION_REPEAT_SAMPLES || 31);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) throw new Error('Sample count must be at least 11');
  const extensionPath = path.resolve(process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension'));
  const outputPath = path.resolve(process.env.BLB_CLASSIFICATION_REPEAT_OUTPUT || path.join(__dirname, '../../test-results/paragraph-classification-repeatability.jsonl'));
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-classification-repeatability-'));
  const source = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
  const names = [
    'ensureKjvVerseEntriesLoaded','ensureKjvWordVerseIndexLoaded','ensureKjvVerseCorpusLoaded',
    'ensureKjvPhraseIndexLoaded','fetchPackagedGzipJson','extractBibleRefsFromSelectedTextUncached',
    'findKjvVerseRangeForSelection','getKjvVerseTextForSelectionRef','removeKjvVerseTextFromSelection',
    'removeQuotedTextFromSelection','extractKjvPassageSearchQuery','residualPhraseExistsInCorpus',
    'decodeKjvResidualWordVerseIndexes','hasSortedKjvVerseIndex','residualPhraseDefinitelyAbsent',
    'isGeneratedKjvPhraseCandidate','isKjvScannerCandidate','findExactKjvPhraseInLoadedCorpus','longestCommonKjvPassage'
  ];
  const median = values => {
    const sorted = [...values].sort((a,b)=>a-b);
    return sorted[Math.floor(sorted.length/2)];
  };
  const p95 = values => {
    const sorted = [...values].sort((a,b)=>a-b);
    return sorted[Math.max(0,Math.ceil(sorted.length*0.95)-1)];
  };
  fs.mkdirSync(path.dirname(outputPath),{recursive:true});
  fs.writeFileSync(outputPath,'');
  const samples=[];
  try {
    for(let sample=1;sample<=sampleCount;sample++){
      const context=await chromium.launchPersistentContext(path.join(tempRoot,'profile-'+sample),{
        channel:'chromium',headless:true,
        args:['--headless=new','--disable-extensions-except='+extensionPath,'--load-extension='+extensionPath,'--no-first-run','--no-default-browser-check']
      });
      try{
        let [worker]=context.serviceWorkers();
        if(!worker) worker=await context.waitForEvent('serviceworker',{timeout:20000});
        const record=await worker.evaluate(async({source,names,sample})=>{
          const originals=new Map();
          let metrics={};
          let genericMetrics={};
          const reset=()=>{
            metrics=Object.fromEntries(names.map(name=>[name,{calls:0,totalMs:0,maxMs:0,byAsset:{}}]));
            genericMetrics={discoveryMs:0,qualificationMs:0,discoveryCalls:0,qualificationCalls:0,diagnostics:null};
          };
          const record=(name,started,args)=>{
            const item=metrics[name]; if(!item)return;
            item.calls++;
            const elapsed=performance.now()-started;
            item.totalMs+=elapsed; item.maxMs=Math.max(item.maxMs,elapsed);
            if(name==='fetchPackagedGzipJson'){
              const asset=String(args?.[0]||'unknown');
              const current=item.byAsset[asset]||{calls:0,totalMs:0,maxMs:0};
              current.calls++; current.totalMs+=elapsed; current.maxMs=Math.max(current.maxMs,elapsed);
              item.byAsset[asset]=current;
            }
          };
          for(const name of names){
            const original=globalThis[name]; if(typeof original!=='function')continue;
            originals.set(name,original);
            globalThis[name]=function(...args){
              const started=performance.now(); let result;
              try{result=original.apply(this,args);}catch(error){record(name,started,args);throw error;}
              if(result&&typeof result.then==='function')return result.finally(()=>record(name,started,args));
              record(name,started,args); return result;
            };
          }
          const discoveryModule=globalThis.BLBGenericClauseDiscovery;
          const originalDiscover=discoveryModule?.discoverGenericClauseCandidates;
          const originalQualify=discoveryModule?.qualifyCriteriaTerms;
          if(typeof originalDiscover==='function'){
            discoveryModule.discoverGenericClauseCandidates=async(...args)=>{
              const started=performance.now();
              genericMetrics.discoveryCalls++;
              try{
                const result=await originalDiscover(...args);
                genericMetrics.discoveryMs+=performance.now()-started;
                genericMetrics.diagnostics=result?.diagnostics||null;
                return result;
              }catch(error){
                genericMetrics.discoveryMs+=performance.now()-started;
                throw error;
              }
            };
          }
          if(typeof originalQualify==='function'){
            discoveryModule.qualifyCriteriaTerms=async(...args)=>{
              const started=performance.now();
              genericMetrics.qualificationCalls++;
              try{return await originalQualify(...args);}
              finally{genericMetrics.qualificationMs+=performance.now()-started;}
            };
          }
          const corpus=()=>({
            verseEntriesLoaded:Array.isArray(globalThis.KJV_CORPUS_VERSES),
            wordVerseIndexLoaded:!!globalThis.KJV_CORPUS_WORD_VERSE_INDEX,
            phraseIndexLoaded:typeof KJV_CORPUS_PHRASE_INDEX!=='undefined'&&!!KJV_CORPUS_PHRASE_INDEX
          });
          const run=async()=>{
            reset(); const started=performance.now();
            const result=await classifySelectionForBlb(source);
            return {
              durationMs:Number((performance.now()-started).toFixed(3)),
              result:{valid:!!result?.valid,type:String(result?.type||''),referenceCount:Array.isArray(result?.refs)?result.refs.length:0},
              metrics:JSON.parse(JSON.stringify(metrics)),
              genericMetrics:JSON.parse(JSON.stringify(genericMetrics)),
              corpusState:corpus()
            };
          };
          const before=corpus();
          try{return {sample,before,cold:await run(),warm:await run(),wrappedFunctions:[...originals.keys()]};}
          finally{
            for(const [name,original] of originals)globalThis[name]=original;
            if(discoveryModule&&typeof originalDiscover==='function')discoveryModule.discoverGenericClauseCandidates=originalDiscover;
            if(discoveryModule&&typeof originalQualify==='function')discoveryModule.qualifyCriteriaTerms=originalQualify;
          }
        },{source,names,sample});
        expect(record.before.verseEntriesLoaded,'fresh worker must begin without verse entries').toBe(false);
        expect(record.before.wordVerseIndexLoaded,'fresh worker must begin without word-to-verse index').toBe(false);
        expect(record.cold.result.valid).toBe(true);
        expect(record.cold.result.referenceCount).toBe(2);
        expect(record.warm.result.valid).toBe(true);
        expect(record.warm.result.referenceCount).toBe(2);
        expect(record.cold.corpusState.verseEntriesLoaded).toBe(true);
        expect(record.cold.corpusState.wordVerseIndexLoaded).toBe(true);
        expect(record.cold.corpusState.phraseIndexLoaded,'phrase index should remain unloaded').toBe(false);
        samples.push(record);
        fs.appendFileSync(outputPath,JSON.stringify(record)+'\n');
        console.log('BLB_CLASSIFICATION_REPEAT_SAMPLE '+JSON.stringify({
          sample,coldMs:record.cold.durationMs,warmMs:record.warm.durationMs,
          assets:record.cold.metrics.fetchPackagedGzipJson?.byAsset||{}
        }));
      }finally{await context.close();}
    }
    const report={
      scenario:'31 fresh extension service workers; mixed-reference paragraph classification; first call cold, immediate second call warm',
      samples:samples.length,
      cold:{medianMs:Number(median(samples.map(x=>x.cold.durationMs)).toFixed(3)),p95Ms:Number(p95(samples.map(x=>x.cold.durationMs)).toFixed(3))},
      warm:{medianMs:Number(median(samples.map(x=>x.warm.durationMs)).toFixed(3)),p95Ms:Number(p95(samples.map(x=>x.warm.durationMs)).toFixed(3))},
      medianColdByPhase:names.map(name=>({
        phase:name,
        medianMs:Number(median(samples.map(x=>x.cold.metrics[name]?.totalMs||0)).toFixed(3)),
        medianCalls:median(samples.map(x=>x.cold.metrics[name]?.calls||0))
      })).filter(x=>x.medianMs>0||x.medianCalls>0).sort((a,b)=>b.medianMs-a.medianMs),
      genericDiscovery:{
        medianMs:Number(median(samples.map(x=>x.cold.genericMetrics.discoveryMs||0)).toFixed(3)),
        medianQualificationMs:Number(median(samples.map(x=>x.cold.genericMetrics.qualificationMs||0)).toFixed(3)),
        medianEvaluatedClauses:median(samples.map(x=>x.cold.genericMetrics.diagnostics?.evaluatedClauseCount||0)),
        medianGrammaticalClauses:median(samples.map(x=>x.cold.genericMetrics.diagnostics?.grammaticalClauseCount||0)),
        medianRelevantClauses:median(samples.map(x=>x.cold.genericMetrics.diagnostics?.kjvRelevantClauseCount||0)),
        medianRetainedClauses:median(samples.map(x=>x.cold.genericMetrics.diagnostics?.retainedClauseCount||0))
      },
      medianColdAssetLoads:[...new Set(samples.flatMap(x=>Object.keys(x.cold.metrics.fetchPackagedGzipJson?.byAsset||{})))].map(asset=>({
        asset,medianMs:Number(median(samples.map(x=>x.cold.metrics.fetchPackagedGzipJson?.byAsset?.[asset]?.totalMs||0)).toFixed(3))
      })).sort((a,b)=>b.medianMs-a.medianMs)
    };
    fs.appendFileSync(outputPath,JSON.stringify({summary:report})+'\n');
    console.log('BLB_CLASSIFICATION_REPEAT_SUMMARY '+JSON.stringify(report));
    expect(samples).toHaveLength(sampleCount);
  }finally{fs.rmSync(tempRoot,{recursive:true,force:true});}
});



test('profiles normalized KJV verse corpus JSON versus compact TSV representation', async ({ extensionWorker }, testInfo) => {
  test.setTimeout(120000);
  const profile = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseEntriesLoaded();
    const corpus = self.KJV_CORPUS_VERSES;
    if (!Array.isArray(corpus) || corpus.length !== 31102) {
      throw new Error('Expected the complete normalized KJV verse corpus before format comparison');
    }
    const baselineText = JSON.stringify(corpus);
    const candidateText = corpus.map(entry => entry.join('\t')).join('\n') + '\n';
    if (candidateText.includes('\r')) throw new Error('TSV candidate unexpectedly contains carriage returns');
    for (const entry of corpus) {
      if (String(entry[3]).includes('\t') || String(entry[3]).includes('\n')) {
        throw new Error('A normalized verse contains a TSV delimiter');
      }
    }

    const compress = async text => new Response(
      new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
    ).arrayBuffer();
    const baselineCompressed = await compress(baselineText);
    const candidateCompressed = await compress(candidateText);

    const decode = async compressed => new Response(
      new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).text();
    const parseJson = text => JSON.parse(text);
    const parseTsv = text => {
      const entries = [];
      let offset = 0;
      while (offset < text.length) {
        const lineEnd = text.indexOf('\n', offset);
        if (lineEnd < 0) throw new Error('TSV corpus ended without a terminating newline');
        const first = text.indexOf('\t', offset);
        const second = text.indexOf('\t', first + 1);
        const third = text.indexOf('\t', second + 1);
        if (first < 0 || second < 0 || third < 0 || third >= lineEnd) {
          throw new Error('Malformed TSV verse record at entry ' + entries.length);
        }
        entries.push([
          Number(text.slice(offset, first)),
          Number(text.slice(first + 1, second)),
          Number(text.slice(second + 1, third)),
          text.slice(third + 1, lineEnd)
        ]);
        offset = lineEnd + 1;
      }
      return entries;
    };
    const assertEquivalent = (actual, label) => {
      if (!Array.isArray(actual) || actual.length !== corpus.length) {
        throw new Error(label + ' produced an unexpected verse count');
      }
      for (let index = 0; index < corpus.length; index++) {
        const expected = corpus[index], found = actual[index];
        if (!Array.isArray(found) || found.length !== 4 ||
            found[0] !== expected[0] || found[1] !== expected[1] ||
            found[2] !== expected[2] || found[3] !== expected[3]) {
          throw new Error(label + ' differs from canonical verse entry ' + index);
        }
      }
    };

    // Warm both code paths before alternating paired observations.
    for (let i = 0; i < 2; i++) {
      parseJson(await decode(baselineCompressed));
      parseTsv(await decode(candidateCompressed));
    }
    const samples = [];
    for (let repetition = 1; repetition <= 15; repetition++) {
      const run = async (format, compressed) => {
        const started = performance.now();
        const decodeStarted = performance.now();
        const text = await decode(compressed);
        const decodeMs = performance.now() - decodeStarted;
        const parseStarted = performance.now();
        const entries = format === 'json' ? parseJson(text) : parseTsv(text);
        const parseMs = performance.now() - parseStarted;
        const totalMs = performance.now() - started;
        assertEquivalent(entries, format);
        return {
          totalMs,
          decompressAndDecodeMs: decodeMs,
          parseAndConstructMs: parseMs
        };
      };
      const jsonFirst = repetition % 2 === 1;
      const first = jsonFirst
        ? await run('json', baselineCompressed)
        : await run('tsv', candidateCompressed);
      const second = jsonFirst
        ? await run('tsv', candidateCompressed)
        : await run('json', baselineCompressed);
      samples.push({
        repetition,
        json: jsonFirst ? first : second,
        tsv: jsonFirst ? second : first
      });
    }
    const median = values => {
      const sorted = [...values].sort((a,b) => a-b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    const summarize = key => ({
      medianTotalMs: Number(median(samples.map(x => x[key].totalMs)).toFixed(3)),
      medianDecompressAndDecodeMs: Number(median(samples.map(x => x[key].decompressAndDecodeMs)).toFixed(3)),
      medianParseAndConstructMs: Number(median(samples.map(x => x[key].parseAndConstructMs)).toFixed(3))
    });
    return {
      scenario: 'Chromium extension service worker; in-memory generated representations; 2 warmups + 15 alternating paired samples',
      verseCount: corpus.length,
      canonicalEntryShape: '[bookNumber, chapter, verse, normalizedText]',
      formats: {
        json: {
          rawUtf8Bytes: new TextEncoder().encode(baselineText).byteLength,
          gzipBytes: baselineCompressed.byteLength,
          ...summarize('json')
        },
        tsv: {
          rawUtf8Bytes: new TextEncoder().encode(candidateText).byteLength,
          gzipBytes: candidateCompressed.byteLength,
          ...summarize('tsv')
        }
      },
      exactEntryEquality: true,
      samples,
      limitations: [
        'Compression time is not included in load timings; gzip sizes are measured from CompressionStream output.',
        'The TSV candidate is reconstructed into the exact existing four-element array shape before comparison.',
        'This is a Chromium CI representation experiment, not a production-device or JavaScript heap-memory benchmark.',
        'No packaged asset, runtime loader, KJV data, or production behavior is changed.'
      ]
    };
  });

  expect(profile.verseCount).toBe(31102);
  expect(profile.exactEntryEquality).toBe(true);
  expect(profile.formats.json.gzipBytes).toBeGreaterThan(0);
  expect(profile.formats.tsv.gzipBytes).toBeGreaterThan(0);
  const output = JSON.stringify(profile, null, 2);
  const profilePath = path.resolve(process.cwd(), 'test-results/kjv-verse-corpus-format-ab-profile.json');
  fs.mkdirSync(path.dirname(profilePath), {recursive:true});
  fs.writeFileSync(profilePath, output + '\n');
  expect(JSON.parse(fs.readFileSync(profilePath, 'utf8'))).toEqual(profile);
  await testInfo.attach('kjv-verse-corpus-format-ab-profile.json', {
    body:Buffer.from(output),
    contentType:'application/json'
  });
});


const SELECTION = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';

test('profiles the complete mixed-reference selection action through first BLB tab creation', async ({
  page, extensionStorage, extensionWorker
}, testInfo) => {
  test.setTimeout(90000);
  await extensionStorage.set({ masterEnabled: true });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.bringToFront();

  const tabId = await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs.find(item => new URL(item.url || '').hostname === 'example.com');
    if (!tab?.id) throw new Error('The active example.com content-script tab was not found');
    return tab.id;
  });

  const profile = await extensionWorker.evaluate(async ({ tabId, selection, condition }) => {
    const originals = new Map();
    const timings = {};
    const matchLookupCalls = [];
    let criteriaQuery = '';
    let multiVerseReferenceCount = 0;
    const stateBefore = {
      verseEntriesLoaded: Array.isArray(self.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!self.KJV_CORPUS_WORD_VERSE_INDEX,
      phraseIndexLoaded: typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
    };
    if (stateBefore.verseEntriesLoaded || stateBefore.wordVerseIndexLoaded) {
      throw new Error('The end-to-end profile requires a fresh, unloaded extension worker');
    }

    const round = value => Number(value.toFixed(3));
    const names = [
      'openSharedSelectionAction',
      'openSelectedPdfBibleRefs',
      'ensureKjvVerseEntriesLoaded',
      'ensureKjvWordVerseIndexLoaded',
      'ensureKjvVerseCorpusLoaded',
      'extractKjvPassageSearchQuery',
      'findSingleKjvCriteriaQueryMatch',
      'openBlbMultiVerseRefs',
      'openKjvCriteriaQueryDestination',
      'openBlbDestination'
    ];
    for (const name of names) {
      const original = globalThis[name];
      if (typeof original !== 'function') continue;
      originals.set(name, original);
      globalThis[name] = async function (...args) {
        const started = performance.now();
        try {
          const result = await original.apply(this, args);
          if (name === 'openKjvCriteriaQueryDestination') criteriaQuery = String(args[0] || '');
          if (name === 'openBlbMultiVerseRefs') {
            multiVerseReferenceCount = Array.isArray(args[0]) ? args[0].length : 0;
          }
          return result;
        } finally {
          const item = timings[name] || { calls: 0, totalMs: 0, maxMs: 0 };
          const elapsed = performance.now() - started;
          if (name === 'findSingleKjvCriteriaQueryMatch') matchLookupCalls.push({query:String(args[0] || ''), durationMs:round(elapsed)});
          item.calls++;
          item.totalMs += elapsed;
          item.maxMs = Math.max(item.maxMs, elapsed);
          timings[name] = item;
        }
      };
    }

    const beforeTabs = await chrome.tabs.query({});
    const beforeIds = new Set(beforeTabs.map(tab => tab.id));
    const startedAt = performance.now();
    let response = null;
    let actionError = '';
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'ISOLATED',
        args: [selection],
        func: async text => chrome.runtime.sendMessage({
          type: 'blbSuiteOpenSelectionText',
          text,
          requestId: 'cpu-profile-' + Math.random().toString(36).slice(2),
          tabBehavior: { activeIfNew: true, activateExisting: true }
        })
      });
      response = results?.[0]?.result || null;
    } catch (error) {
      actionError = String(error);
    }
    const actionDurationMs = round(performance.now() - startedAt);
    for (const {target,method,original} of apiOriginals.reverse()) target[method] = original;
    const afterTabs = await chrome.tabs.query({});
    const newTabs = afterTabs.filter(tab => !beforeIds.has(tab.id)).map(tab => ({
      url: String(tab.url || tab.pendingUrl || ''),
      status: String(tab.status || '')
    }));
    const stateAfter = {
      verseEntriesLoaded: Array.isArray(self.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!self.KJV_CORPUS_WORD_VERSE_INDEX,
      phraseIndexLoaded: typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
    };

    for (const [name, original] of originals) globalThis[name] = original;
    return {
      condition,
      selection,
      actionDurationMs,
      response,
      actionError,
      criteriaQuery,
      multiVerseReferenceCount,
      matchLookupCalls,
      timings: Object.fromEntries(Object.entries(timings).map(([name, item]) => [name, {
        calls: item.calls,
        totalMs: round(item.totalMs),
        maxMs: round(item.maxMs),
        samples: item.samples
      }])),
      stateBefore,
      stateAfter,
      newTabs
    };
  }, {
    tabId,
    selection: SELECTION,
    condition: process.env.BLB_SELECTION_PROFILE_CONDITION || 'unspecified'
  });

  console.log('BLB_FULL_SELECTION_ACTION_PROFILE ' + JSON.stringify(profile));
  expect(profile.actionError).toBe('');
  expect(profile.response?.ok).toBe(true);
  expect(profile.multiVerseReferenceCount).toBeGreaterThanOrEqual(2);
  expect(profile.criteriaQuery.length).toBeGreaterThan(0);
  expect(profile.timings.openSelectedPdfBibleRefs?.calls).toBeGreaterThan(0);
  expect(profile.timings.openBlbMultiVerseRefs?.calls).toBeGreaterThan(0);
  expect(profile.timings.openKjvCriteriaQueryDestination?.calls).toBeGreaterThan(0);
  expect(profile.newTabs.length).toBeGreaterThan(0);
  expect(profile.newTabs.some(tab => /blueletterbible\.org/i.test(tab.url) || /multiverse-post\.html/i.test(tab.url))).toBe(true);
  expect(profile.stateAfter.verseEntriesLoaded).toBe(true);
  expect(profile.stateAfter.wordVerseIndexLoaded).toBe(true);
  expect(profile.stateAfter.phraseIndexLoaded).toBe(false);

  const outputPath = process.env.BLB_SELECTION_PROFILE_OUTPUT;
  if (outputPath) {
    const fs = require('node:fs');
    const path = require('node:path');
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.appendFileSync(outputPath, JSON.stringify(profile) + '\n');
    await testInfo.attach('full-selection-action-profile.json', {
      body: Buffer.from(JSON.stringify(profile, null, 2)),
      contentType: 'application/json'
    });
  }
});


test('profiles MultiVerse handoff internals through extension tab reservation', async ({
  page, extensionStorage, extensionWorker
}, testInfo) => {
  test.setTimeout(90000);
  await extensionStorage.set({ masterEnabled: true });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.bringToFront();

  const tabId = await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs.find(item => new URL(item.url || '').hostname === 'example.com');
    if (!tab?.id) throw new Error('The active example.com content-script tab was not found');
    return tab.id;
  });

  const pageEvents = [];
  const capturePage = observedPage => {
    const record = { url: observedPage.url(), events: [] };
    pageEvents.push(record);
    const add = event => {
      record.url = observedPage.url();
      record.events.push({ ...event, at: Date.now() });
    };
    observedPage.on('domcontentloaded', () => add({ stage: 'domcontentloaded' }));
    observedPage.on('load', () => add({ stage: 'load' }));
    observedPage.on('console', message => {
      const value = message.text();
      const prefix = '[BLB MV timing] ';
      if (!value.startsWith(prefix)) return;
      try {
        const timing = JSON.parse(value.slice(prefix.length));
        add({ stage: 'handoff-console', timing });
      } catch (_) {
        add({ stage: 'handoff-console-unparsed', message: value });
      }
    });
  };
  page.context().on('page', capturePage);

  const profile = await extensionWorker.evaluate(async ({ tabId, selection, condition }) => {
    const originals = new Map();
    const timings = {};
    const installed = [];
    const names = [
      'openBlbMultiVerseRefs',
      'openBlbMultiVerseRefsSingleBatch',
      'openBlbDestinationByIdentity',
      'grantMultiVersePostSlot',
      'updateTrackedMultiVerseTabs',
      'getTrackedMultiVerseTabs',
      'findMatchingMultiVerseTab',
      'updateTabWithTransientRetry'
    ];
    const round = value => Number(value.toFixed(3));
    for (const name of names) {
      const original = globalThis[name];
      if (typeof original !== 'function') continue;
      originals.set(name, original);
      installed.push(name);
      globalThis[name] = async function (...args) {
        const started = performance.now();
        try {
          return await original.apply(this, args);
        } finally {
          const item = timings[name] || { calls: 0, totalMs: 0, maxMs: 0, samples: [] };
          const elapsed = performance.now() - started;
          item.calls++;
          item.totalMs += elapsed;
          item.maxMs = Math.max(item.maxMs, elapsed);
          const sample = { durationMs: round(elapsed) };
          if (name === 'getTrackedMultiVerseTabs' || name === 'grantMultiVersePostSlot' ||
              name === 'updateTrackedMultiVerseTabs') {
            sample.callsite = String(new Error().stack || '').split('\n').slice(2, 7);
          }
          item.samples.push(sample);
          timings[name] = item;
        }
      };
    }

const { test, expect } = require('./fixtures');
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function readCorpusAbCheckpoint(performanceOutputPath, baselineSha) {
  const samples = [];
  const seenSamples = new Set();
  let staleBaselineCheckpoint = false;
  if (fs.existsSync(performanceOutputPath)) {
    const contents = fs.readFileSync(performanceOutputPath, 'utf8');
    const hasTerminatingNewline = /\r?\n$/.test(contents);
    const lines = contents.split(/\r?\n/);
    if (hasTerminatingNewline) lines.pop();
    for (const [lineIndex, line] of lines.entries()) {
      let record;
      try { record = JSON.parse(line); }
      catch {
        // An interrupted append can leave only the final JSONL record partial.
        // Discard that tail and let the missing sample/summary be regenerated;
        // malformed complete records or interior lines remain hard failures.
        if (!hasTerminatingNewline && lineIndex === lines.length - 1) {
          console.warn('Ignoring incomplete trailing corpus A/B checkpoint line ' + (lineIndex + 1));
          break;
        }
        throw new Error('Malformed corpus A/B checkpoint at line ' + (lineIndex + 1));
      }
      // The final summary record is regenerated after all 30 paired observations.
      if (!record.sample) continue;
      if (record.scenario !== 'kjv-short-whitelist-first-use-ab' ||
          !['baseline', 'candidate'].includes(record.sample.variant) ||
          !Number.isInteger(record.sample.repetition) || record.sample.repetition < 1 ||
          record.sample.repetition > 15) {
        throw new Error('Corpus A/B checkpoint has an invalid sample identity.');
      }
      if (record.baselineSha !== baselineSha) {
        staleBaselineCheckpoint = true;
        continue;
      }
      const key = record.sample.variant + '|' + record.sample.repetition;
      if (seenSamples.has(key)) throw new Error('Duplicate corpus A/B checkpoint: ' + key);
      seenSamples.add(key);
      samples.push(record.sample);
    }
  }
  if (staleBaselineCheckpoint) {
    samples.length = 0;
    seenSamples.clear();
  }
  return { samples, seenSamples };
}

test('profiles cold and warm paragraph classification subphases', async ({ extensionWorker }, testInfo) => {
  test.setTimeout(90000);
  const selectionText = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
  const profile = await extensionWorker.evaluate(async source => {
    const targetNames = [
      'ensureKjvVerseEntriesLoaded',
      'ensureKjvWordVerseIndexLoaded',
      'ensureKjvVerseCorpusLoaded',
      'ensureKjvPhraseIndexLoaded',
      'fetchPackagedGzipJson',
      'extractBibleRefsFromSelectedTextUncached',
      'findKjvVerseRangeForSelection',
      'getKjvVerseTextForSelectionRef',
      'removeKjvVerseTextFromSelection',
      'removeQuotedTextFromSelection',
      'extractKjvPassageSearchQuery',
      'residualPhraseExistsInCorpus',
      'decodeKjvResidualWordVerseIndexes',
      'hasSortedKjvVerseIndex',
      'residualPhraseDefinitelyAbsent',
      'isGeneratedKjvPhraseCandidate',
      'isKjvScannerCandidate',
      'findExactKjvPhraseInLoadedCorpus',
      'longestCommonKjvPassage',
      'normalizeKjvPassageWords'
    ];
    const originals = new Map();
    const originalFetch = globalThis.fetch;
    const originalDecompressionStream = globalThis.DecompressionStream;
    const originalResponseJson = Response.prototype.json;
    let metrics = {};
    let loadAttribution = {};
    const resetMetrics = () => {
      metrics = Object.fromEntries(targetNames.map(name => [name, {
        calls: 0, totalMs: 0, maxMs: 0, byAsset: {}
      }]));
      loadAttribution = {
        fetches: [],
        decompression: {calls: 0, totalMs: 0, outputBytes: 0},
        responseJsonCalls: 0,
        responseJsonMs: 0
      };
    };

    globalThis.fetch = async function (...args) {
      const input = args[0];
      const url = typeof input === 'string' ? input : String(input?.url || input || '');
      const filename = url.split('/').pop().split('?')[0];
      const started = performance.now();
      try {
        const response = await originalFetch.apply(this, args);
        if (filename.endsWith('.json.gz')) {
          loadAttribution.fetches.push({
            filename,
            fetchToHeadersMs: Number((performance.now() - started).toFixed(3)),
            contentLength: Number(response.headers.get('content-length')) || null,
            ok: response.ok
          });
        }
        return response;
      } catch (error) {
        if (filename.endsWith('.json.gz')) {
          loadAttribution.fetches.push({
            filename,
            fetchToHeadersMs: Number((performance.now() - started).toFixed(3)),
            failed: true
          });
        }
        throw error;
      }
    };

    if (typeof originalDecompressionStream === 'function') {
      globalThis.DecompressionStream = function (format) {
        const transform = new originalDecompressionStream(format);
        const reader = transform.readable.getReader();
        let readStartedAt = null;
        let outputBytes = 0;
        const readable = new ReadableStream({
          async pull(controller) {
            if (readStartedAt === null) readStartedAt = performance.now();
            const {value, done} = await reader.read();
            if (done) {
              loadAttribution.decompression.calls++;
              loadAttribution.decompression.totalMs += performance.now() - readStartedAt;
              loadAttribution.decompression.outputBytes += outputBytes;
              controller.close();
            } else {
              outputBytes += value?.byteLength || 0;
              controller.enqueue(value);
            }
          },
          async cancel(reason) {
            await reader.cancel(reason);
          }
        });
        return {readable, writable: transform.writable};
      };
    }

    Response.prototype.json = function (...args) {
      const started = performance.now();
      const result = originalResponseJson.apply(this, args);
      return result.finally(() => {
        loadAttribution.responseJsonCalls++;
        loadAttribution.responseJsonMs += performance.now() - started;
      });
    };
    const record = (name, started, args) => {
      const item = metrics[name];
      if (!item) return;
      item.calls++;
      // Count normalizer invocations without timing each tiny call; its
      // per-call timer overhead would distort the surrounding scanner profile.
      if (name === 'normalizeKjvPassageWords') return;
      const elapsed = performance.now() - started;
      item.totalMs += elapsed;
      item.maxMs = Math.max(item.maxMs, elapsed);
      if (name === 'fetchPackagedGzipJson') {
        const asset = String(args?.[0] || 'unknown');
        const current = item.byAsset[asset] || {calls: 0, totalMs: 0, maxMs: 0};
        current.calls++;
        current.totalMs += elapsed;
        current.maxMs = Math.max(current.maxMs, elapsed);
        item.byAsset[asset] = current;
      }
    };

    for (const name of targetNames) {
      const original = globalThis[name];
      if (typeof original !== 'function') continue;
      originals.set(name, original);
      globalThis[name] = function (...args) {
        const started = performance.now();
        let result;
        try {
          result = original.apply(this, args);
        } catch (error) {
          record(name, started, args);
          throw error;
        }
        if (result && typeof result.then === 'function') {
          return result.finally(() => record(name, started, args));
        }
        record(name, started, args);
        return result;
      };
    }

    const corpusState = () => ({
      verseEntriesLoaded: Array.isArray(globalThis.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!globalThis.KJV_CORPUS_WORD_VERSE_INDEX,
      phraseIndexLoaded: typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
    });
    const runOnce = async () => {
      resetMetrics();
      const started = performance.now();
      const result = await classifySelectionForBlb(source);
      return {
        durationMs: Number((performance.now() - started).toFixed(3)),
        result: {
          valid: !!result?.valid,
          type: String(result?.type || ''),
          referenceCount: Array.isArray(result?.refs) ? result.refs.length : 0,
          hasKjvPassageQuery: !!result?.kjvPassageQuery
        },
        metrics: JSON.parse(JSON.stringify(metrics)),
        loadAttribution: JSON.parse(JSON.stringify(loadAttribution)),
        corpusState: corpusState()
      };
    };

    const before = corpusState();
    try {
      const cold = await runOnce();
      const warm = await runOnce();
      return {selectionText:source, before, cold, warm, wrappedFunctions:[...originals.keys()]};
    } finally {
      for (const [name, original] of originals) globalThis[name] = original;
      globalThis.fetch = originalFetch;
      globalThis.DecompressionStream = originalDecompressionStream;
      Response.prototype.json = originalResponseJson;
    }
  }, selectionText);

  console.log('BLB_SELECTION_CLASSIFICATION_PROFILE ' + JSON.stringify(profile));
  expect(profile.cold.result.valid).toBe(true);
  expect(profile.cold.result.referenceCount).toBe(2);
  expect(profile.wrappedFunctions).toContain('decodeKjvResidualWordVerseIndexes');
  expect(profile.wrappedFunctions).toContain('hasSortedKjvVerseIndex');
  expect(profile.cold.corpusState.verseEntriesLoaded).toBe(true);
  expect(profile.cold.corpusState.wordVerseIndexLoaded).toBe(true);
  // Explicit-reference residual classification must not load the phrase index.
  expect(profile.cold.corpusState.phraseIndexLoaded).toBe(false);
  expect(profile.cold.loadAttribution.fetches.map(item => item.filename).sort()).toEqual([
    'kjv-corpus-verses.json.gz',
    'kjv-corpus-word-verse-index.json.gz'
  ]);
  expect(profile.cold.loadAttribution.decompression.calls).toBe(2);
  expect(profile.cold.loadAttribution.decompression.outputBytes).toBeGreaterThan(0);
  expect(profile.cold.loadAttribution.responseJsonCalls).toBe(2);
  expect(profile.warm.loadAttribution.fetches).toHaveLength(0);
  expect(profile.warm.loadAttribution.decompression.calls).toBe(0);
  expect(profile.warm.result.valid).toBe(true);

  for (const sample of [profile.cold, profile.warm]) {
    const load = sample.loadAttribution;
    load.approximateJsonParseAndResponseMs = Number(Math.max(
      0,
      load.responseJsonMs - load.decompression.totalMs
    ).toFixed(3));
  }
  const output = JSON.stringify(profile, null, 2);
  const profilePath = path.resolve(process.cwd(), 'test-results/kjv-corpus-cold-load-profile.json');
  fs.mkdirSync(path.dirname(profilePath), {recursive:true});
  fs.writeFileSync(profilePath, output + '\n');
  expect(fs.existsSync(profilePath)).toBe(true);
  expect(JSON.parse(fs.readFileSync(profilePath, 'utf8'))).toEqual(profile);
  await testInfo.attach('kjv-corpus-cold-load-profile.json', {
    body:Buffer.from(output),
    contentType:'application/json'
  });
  const outputPath = process.env.BLB_CLASSIFICATION_PROFILE_OUTPUT;
  if (outputPath) fs.writeFileSync(outputPath, output + '\n');
});

test('attributes cold KJV corpus and word-index initialization phases', async ({ extensionWorker }, testInfo) => {
  test.setTimeout(120000);
  const profile = await extensionWorker.evaluate(async () => {
    const before = {
      verseEntriesLoaded: Array.isArray(self.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!self.KJV_CORPUS_WORD_VERSE_INDEX
    };
    const originals = new Map();
    const loaderMetrics = {};
    for (const name of ['fetchPackagedGzipJson', 'ensureKjvVerseEntriesLoaded', 'ensureKjvWordVerseIndexLoaded']) {
      const original = globalThis[name];
      if (typeof original !== 'function') continue;
      originals.set(name, original);
      globalThis[name] = async function (...args) {
        const started = performance.now();
        try { return await original.apply(this, args); }
        finally {
          const item = loaderMetrics[name] || {calls:0,totalMs:0};
          item.calls++;
          item.totalMs += performance.now() - started;
          loaderMetrics[name] = item;
        }
      };
    }
    const median = values => {
      const sorted = [...values].sort((a,b)=>a-b);
      return sorted[Math.floor(sorted.length/2)];
    };
    const round = value => Number(value.toFixed(3));
    const componentProfiles = {};
    try {
      if (before.verseEntriesLoaded || before.wordVerseIndexLoaded) {
        throw new Error('Cold-load attribution requires an initially unloaded corpus and word index');
      }
      const coldStarted = performance.now();
      await Promise.all([ensureKjvVerseEntriesLoaded(), ensureKjvWordVerseIndexLoaded()]);
      const actualColdLoaderMs = performance.now() - coldStarted;

      for (const filename of ['kjv-corpus-verses.json.gz','kjv-corpus-word-verse-index.json.gz']) {
        const url = chrome.runtime.getURL(filename);
        const fetchSamples = [];
        const decompressSamples = [];
        const parseSamples = [];
        const constructSamples = [];
        let canonicalText = '';
        let canonicalParsed;
        let compressedByteCount = 0;
        for (let repetition=0; repetition<9; repetition++) {
          const fetchStarted = performance.now();
          const response = await fetch(url, {cache:'no-store'});
          if (!response.ok) throw new Error('Unable to fetch ' + filename + ': HTTP ' + response.status);
          const compressed = await response.arrayBuffer();
          fetchSamples.push(performance.now()-fetchStarted);
          compressedByteCount = compressed.byteLength;

          const decompressStarted = performance.now();
          const text = await new Response(
            new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
          ).text();
          decompressSamples.push(performance.now()-decompressStarted);

          const parseStarted = performance.now();
          const parsed = JSON.parse(text);
          parseSamples.push(performance.now()-parseStarted);

          let constructMs = 0;
          let constructed = parsed;
          if (filename === 'kjv-corpus-word-verse-index.json.gz') {
            const constructStarted = performance.now();
            constructed = Object.fromEntries(parsed);
            constructMs = performance.now()-constructStarted;
          }
          constructSamples.push(constructMs);
          if (repetition === 0) {
            canonicalText = text;
            canonicalParsed = parsed;
          } else if (filename === 'kjv-corpus-verses.json.gz') {
            if (parsed.length !== canonicalParsed.length) throw new Error('Corpus parse repeat changed entry count');
          } else if (Object.keys(constructed).length !== Object.keys(self.KJV_CORPUS_WORD_VERSE_INDEX).length) {
            throw new Error('Word-index construction repeat changed key count');
          }
        }
        componentProfiles[filename] = {
          compressedBytes:compressedByteCount,
          decompressedUtf8Bytes:new TextEncoder().encode(canonicalText).byteLength,
          parsedEntryCount:Array.isArray(canonicalParsed)?canonicalParsed.length:Object.keys(canonicalParsed).length,
          medianFetchAndBufferMs:round(median(fetchSamples)),
          medianDecompressAndDecodeTextMs:round(median(decompressSamples)),
          medianJsonParseMs:round(median(parseSamples)),
          medianObjectConstructionMs:round(median(constructSamples)),
          samples:fetchSamples.map((_,i)=>({
            repetition:i+1,
            fetchAndBufferMs:round(fetchSamples[i]),
            decompressAndDecodeTextMs:round(decompressSamples[i]),
            jsonParseMs:round(parseSamples[i]),
            objectConstructionMs:round(constructSamples[i])
          }))
        };
      }
      return {
        scenario:'fresh extension worker; first production loader invocation plus nine isolated asset phase samples',
        before,
        after:{
          verseEntriesLoaded:Array.isArray(self.KJV_CORPUS_VERSES),
          wordVerseIndexLoaded:!!self.KJV_CORPUS_WORD_VERSE_INDEX,
          verseCount:Array.isArray(self.KJV_CORPUS_VERSES)?self.KJV_CORPUS_VERSES.length:0,
          wordCount:self.KJV_CORPUS_WORD_VERSE_INDEX?Object.keys(self.KJV_CORPUS_WORD_VERSE_INDEX).length:0
        },
        actualColdLoaderMs:round(actualColdLoaderMs),
        loaderMetrics:Object.fromEntries(Object.entries(loaderMetrics).map(([name,item])=>[name,{
          calls:item.calls,totalMs:round(item.totalMs)
        }])),
        components:componentProfiles
      };
    } finally {
      for (const [name,original] of originals) globalThis[name]=original;
    }
  });
  expect(profile.before.verseEntriesLoaded).toBe(false);
  expect(profile.before.wordVerseIndexLoaded).toBe(false);
  expect(profile.after.verseCount).toBe(31102);
  expect(profile.after.wordCount).toBeGreaterThan(10000);
  expect(profile.loaderMetrics.ensureKjvVerseEntriesLoaded.calls).toBe(1);
  expect(profile.loaderMetrics.ensureKjvWordVerseIndexLoaded.calls).toBe(1);
  expect(profile.components['kjv-corpus-verses.json.gz'].medianJsonParseMs).toBeGreaterThan(0);
  expect(profile.components['kjv-corpus-word-verse-index.json.gz'].medianObjectConstructionMs).toBeGreaterThan(0);
  const output=JSON.stringify(profile,null,2);
  const profilePath=path.resolve(process.cwd(),'test-results/kjv-corpus-initialization-phase-profile.json');
  fs.mkdirSync(path.dirname(profilePath),{recursive:true});
  fs.writeFileSync(profilePath,output+'\n');
  expect(JSON.parse(fs.readFileSync(profilePath,'utf8'))).toEqual(profile);
  await testInfo.attach('kjv-corpus-initialization-phase-profile.json',{
    body:Buffer.from(output),contentType:'application/json'
  });
});

test('profiles KJV word-index array versus object JSON representation', async ({ extensionWorker }, testInfo) => {
  test.setTimeout(90000);
  const profile = await extensionWorker.evaluate(async () => {
    const assetUrl = chrome.runtime.getURL('kjv-corpus-word-verse-index.json.gz');
    const response = await fetch(assetUrl);
    if (!response.ok || !response.body) throw new Error('Unable to fetch packaged KJV word index');
    const compressedBytes = await response.arrayBuffer();
    const decompressedText = await new Response(
      new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).text();
    const entries = JSON.parse(decompressedText);
    if (!Array.isArray(entries) || !entries.length) {
      throw new Error('Packaged KJV word index did not decode to entry pairs');
    }

    const currentIndex = Object.fromEntries(entries);
    const objectJson = JSON.stringify(currentIndex);
    const objectGzipBytes = await new Response(
      new Blob([objectJson]).stream().pipeThrough(new CompressionStream('gzip'))
    ).arrayBuffer();

    const parseCurrentRepresentation = () => {
      const started = performance.now();
      const parsed = JSON.parse(decompressedText);
      const index = Object.fromEntries(parsed);
      return {durationMs: performance.now() - started, index};
    };
    const parseObjectRepresentation = () => {
      const started = performance.now();
      const index = JSON.parse(objectJson);
      return {durationMs: performance.now() - started, index};
    };
    const samples = [];
    for (let warmup = 0; warmup < 2; warmup++) {
      parseCurrentRepresentation();
      parseObjectRepresentation();
    }
    for (let repetition = 1; repetition <= 11; repetition++) {
      const currentFirst = repetition % 2 === 1;
      const first = currentFirst ? parseCurrentRepresentation() : parseObjectRepresentation();
      const second = currentFirst ? parseObjectRepresentation() : parseCurrentRepresentation();
      samples.push({
        repetition,
        currentArrayParseAndFromEntriesMs: Number((currentFirst ? first.durationMs : second.durationMs).toFixed(3)),
        directObjectParseMs: Number((currentFirst ? second.durationMs : first.durationMs).toFixed(3))
      });
    }
    const median = values => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    const sameKeys = Object.keys(currentIndex).length === Object.keys(entries).length;
    const valuesMatch = entries.every(([word, postings]) => currentIndex[word] === postings);
    const parsedObject = JSON.parse(objectJson);
    const objectMatches = Object.keys(currentIndex).length === Object.keys(parsedObject).length
      && Object.keys(currentIndex).every(word => currentIndex[word] === parsedObject[word]);

    return {
      asset: 'kjv-corpus-word-verse-index.json.gz',
      entryCount: entries.length,
      keyCount: Object.keys(currentIndex).length,
      compressedAssetBytes: compressedBytes.byteLength,
      currentJsonBytes: new TextEncoder().encode(decompressedText).byteLength,
      objectJsonBytes: new TextEncoder().encode(objectJson).byteLength,
      objectRepresentationGzipBytes: objectGzipBytes.byteLength,
      samples,
      mediansMs: {
        currentArrayParseAndFromEntries: median(samples.map(sample => sample.currentArrayParseAndFromEntriesMs)),
        directObjectParse: median(samples.map(sample => sample.directObjectParseMs))
      },
      equivalent: sameKeys && valuesMatch && objectMatches
    };
  });

  expect(profile.equivalent).toBe(true);
  expect(profile.keyCount).toBeGreaterThan(10000);
  const output = JSON.stringify(profile, null, 2);
  const profilePath = path.resolve(process.cwd(), 'test-results/kjv-word-index-json-representation-profile.json');
  fs.mkdirSync(path.dirname(profilePath), {recursive:true});
  fs.writeFileSync(profilePath, output + '\n');
  expect(JSON.parse(fs.readFileSync(profilePath, 'utf8'))).toEqual(profile);
  await testInfo.attach('kjv-word-index-json-representation-profile.json', {
    body:Buffer.from(output),
    contentType:'application/json'
  });
});

test('residual phrase absence checks preserve exact contiguous corpus semantics', async ({ extensionWorker }) => {
  const results = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseCorpusLoaded();
    const presentPhrases = [
      ['for', 'god', 'so'],
      ['for', 'god', 'so', 'loved'],
      ['for', 'god', 'so', 'loved', 'the']
    ];
    const absentCandidates = {
      3: [
        ['world', 'so', 'loved'], ['loved', 'so', 'god'],
        ['god', 'for', 'world'], ['world', 'god', 'for']
      ],
      4: [
        ['world', 'so', 'loved', 'for'], ['loved', 'so', 'god', 'for'],
        ['god', 'for', 'world', 'so']
      ],
      5: [
        ['world', 'so', 'loved', 'for', 'god'],
        ['loved', 'so', 'god', 'for', 'world'],
        ['god', 'for', 'world', 'so', 'loved']
      ]
    };
    const absentPhrases = {};
    for (const length of [3, 4, 5]) {
      absentPhrases[length] = absentCandidates[length].find(words =>
        words.every(word => !!KJV_CORPUS_WORD_VERSE_INDEX[word])
          && !findExactKjvPhraseInLoadedCorpus(words)
      );
      if (!absentPhrases[length]) throw new Error('Could not find deterministic absent phrase for length ' + length);
    }

    const cases = [
      ...presentPhrases.map(words => ({words, expectedAbsent:false})),
      ...Object.values(absentPhrases).map(words => ({words, expectedAbsent:true})),
      {words:['for','god','so','loved','the','world','not','in','vain'], expectedAbsent:false},
      {words:[...absentPhrases[5],'and','the','lord'], expectedAbsent:true}
    ];
    return cases.map(({words, expectedAbsent}) => {
      const oracleWords = words.length > 5 ? words.slice(0, 5) : words;
      const oracleAbsent = !findExactKjvPhraseInLoadedCorpus(oracleWords);
      return {
        words,
        expectedAbsent,
        oracleAbsent,
        actualAbsent:residualPhraseDefinitelyAbsent(words)
      };
    });
  });

  expect(results.every(result =>
    result.oracleAbsent === result.expectedAbsent
      && result.actualAbsent === result.expectedAbsent
  )).toBe(true);
});

test.describe('On-demand normalized KJV corpus loading', () => {
  test('corpus A/B checkpoint recovery discards only a malformed unterminated tail', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-corpus-checkpoint-test-'));
    const file = path.join(root, 'samples.jsonl');
    const baselineSha = 'a'.repeat(40);
    const sampleRecord = {
      scenario: 'kjv-short-whitelist-first-use-ab',
      baselineSha,
      sample: { variant: 'baseline', repetition: 1 }
    };
    const literalBackslashN = String.fromCharCode(92) + 'n';
    try {
      fs.writeFileSync(file,
        JSON.stringify(sampleRecord) + '\n' +
        JSON.stringify({ scenario: 'kjv-short-whitelist-first-use-ab', baselineSha }) + literalBackslashN
      );
      const recovered = readCorpusAbCheckpoint(file, baselineSha);
      expect(recovered.samples).toEqual([sampleRecord.sample]);
      expect([...recovered.seenSamples]).toEqual(['baseline|1']);

      fs.writeFileSync(file, JSON.stringify(sampleRecord) + '\n' + '{malformed}\n');
      expect(() => readCorpusAbCheckpoint(file, baselineSha)).toThrow('Malformed corpus A/B checkpoint at line 2');

      fs.writeFileSync(file, JSON.stringify(sampleRecord) + '\n' + '{malformed}\n' + JSON.stringify(sampleRecord) + '\n');
      expect(() => readCorpusAbCheckpoint(file, baselineSha)).toThrow('Malformed corpus A/B checkpoint at line 2');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  test('background defers KJV vocabulary module until first vocabulary classification', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const loadedAtStartup = KJV_CORPUS_WORD_INDEX instanceof Set;
      const reference = await classifySelectionForBlb('John 3:16');
      const loadedAfterReference = KJV_CORPUS_WORD_INDEX instanceof Set;
      const word = await classifySelectionForBlb('grace');
      return {
        loadedAtStartup,
        loadedAfterReference,
        loadedAfterWord: KJV_CORPUS_WORD_INDEX instanceof Set,
        referenceType: reference.type,
        wordType: word.type,
        hasGrace: KJV_CORPUS_WORD_INDEX.has('grace')
      };
    });

    expect(result).toEqual({
      loadedAtStartup:false,
      loadedAfterReference:false,
      loadedAfterWord:true,
      referenceType:'REFERENCE',
      wordType:'KJV_WORD',
      hasGrace:true
    });
  });

  test('background KJV vocabulary data is loaded once and preserves exact word membership', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const before = KJV_CORPUS_WORD_INDEX instanceof Set;
      await ensureKjvCorpusWordIndexLoaded();
      const afterFirstLoad = KJV_CORPUS_WORD_INDEX instanceof Set;
      const size = KJV_CORPUS_WORD_INDEX.size;
      const knownWord = KJV_CORPUS_WORD_INDEX.has('grace');
      const knownApostropheWord = KJV_CORPUS_WORD_INDEX.has("aaron's");
      const unknownWord = KJV_CORPUS_WORD_INDEX.has('notawordblbsuite');
      await ensureKjvCorpusWordIndexLoaded();
      return { before, afterFirstLoad, size, knownWord, knownApostropheWord, unknownWord, afterSecondLoad: KJV_CORPUS_WORD_INDEX instanceof Set };
    });
    expect(result).toEqual({
      before: false,
      afterFirstLoad: true,
      size: 12780,
      knownWord: true,
      knownApostropheWord: true,
      unknownWord: false,
      afterSecondLoad: true
    });
  });

  test('multi-word quoted omnibox exact matches defer the word-to-verse index', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.tabs.update;
      const originalRecordStudySearchTerm = recordStudySearchTerm;
      const navigations = [];
      chrome.tabs.update = async details => { navigations.push(details.url); return {}; };
      recordStudySearchTerm = async () => {};
      try {
        await handleBCommand('"For God so loved the world"', 'currentTab');
        return {
          navigations,
          versesLoaded: Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX
        };
      } finally {
        chrome.tabs.update = originalUpdate;
        recordStudySearchTerm = originalRecordStudySearchTerm;
      }
    });

    expect(result.navigations).toEqual(['https://www.blueletterbible.org/kjv/jhn/3/16/']);
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(false);
  });

  test('multi-word unquoted exact omnibox matches defer the word-to-verse index', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.tabs.update;
      const originalRecordStudyEntry = recordStudyEntry;
      const originalRecordStudySearchTerm = recordStudySearchTerm;
      const navigations = [];
      chrome.tabs.update = async details => { navigations.push(details.url); return {}; };
      recordStudyEntry = async () => {};
      recordStudySearchTerm = async () => {};
      try {
        await handleBCommand('For God so loved the world', 'currentTab');
        return {
          navigations,
          versesLoaded: Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX
        };
      } finally {
        chrome.tabs.update = originalUpdate;
        recordStudyEntry = originalRecordStudyEntry;
        recordStudySearchTerm = originalRecordStudySearchTerm;
      }
    });

    expect(result.navigations).toEqual(['https://www.blueletterbible.org/kjv/jhn/3/16/']);
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(false);
  });

  test('multi-word omnibox fallback still loads the word-to-verse index', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalUpdate = chrome.tabs.update;
      const originalRecordStudyEntry = recordStudyEntry;
      const navigations = [];
      chrome.tabs.update = async details => { navigations.push(details.url); return {}; };
      recordStudyEntry = async () => {};
      try {
        await handleBCommand('the Lord said', 'currentTab');
        return {
          navigations,
          versesLoaded: Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX
        };
      } finally {
        chrome.tabs.update = originalUpdate;
        recordStudyEntry = originalRecordStudyEntry;
      }
    });

    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.navigations).toHaveLength(1);
    expect(result.navigations[0]).toContain('/search/search.cfm?Criteria=');
  });

  test('ordinary startup and reference-only classification do not load corpus data', async ({ extensionWorker }) => {
    const state = await extensionWorker.evaluate(async () => {
      const before = {
        verses: typeof KJV_CORPUS_VERSES !== 'undefined',
        wordVerseIndex: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
      };
      const reference = await classifySelectionForBlb('John 3:16');
      const word = await classifySelectionForBlb('grace');
      return {
        before,
        referenceType: reference.type,
        wordType: word.type,
        after: {
          verses: typeof KJV_CORPUS_VERSES !== 'undefined',
          wordVerseIndex: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
        }
      };
    });

    expect(state.before).toEqual({ verses: false, wordVerseIndex: false });
    expect(state.referenceType).toBe('REFERENCE');
    expect(state.wordType).toBe('KJV_WORD');
    expect(state.after).toEqual({ verses: false, wordVerseIndex: false });
  });

  test('quoted-only mixed-reference residual does not load corpus data', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('John 3:16 "For God so loved the world"');
      return {
        valid: !!decision.valid,
        type: decision.type,
        referenceCount: Array.isArray(decision.refs) ? decision.refs.length : 0,
        hasKjvPassageQuery: !!decision.kjvPassageQuery,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined',
        wordVerseIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
      };
    });
    expect(result.valid).toBe(true);
    expect(result.type).toBe('REFERENCE');
    expect(result.referenceCount).toBe(1);
    expect(result.hasKjvPassageQuery).toBe(false);
    expect(result.versesLoaded).toBe(false);
    expect(result.wordVerseIndexLoaded).toBe(false);
  });

  test('short mixed-reference residual loads verse entries without word postings', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('John 3:16 note');
      return {
        valid: !!decision.valid,
        referenceCount: Array.isArray(decision.refs) ? decision.refs.length : 0,
        versesLoaded: Array.isArray(KJV_CORPUS_VERSES),
        wordVerseIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
          && !!KJV_CORPUS_WORD_VERSE_INDEX,
        hasKjvPassageQuery: !!decision.kjvPassageQuery
      };
    });
    expect(result.valid).toBe(true);
    expect(result.referenceCount).toBe(1);
    expect(result.versesLoaded).toBe(true);
    expect(result.wordVerseIndexLoaded).toBe(false);
    expect(result.hasKjvPassageQuery).toBe(false);
  });

  test('first corpus-dependent classification loads both datasets and preserves exact verse matching', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('For God so loved the world');
      return {
        decisionType: decision.type,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        verseCount: KJV_CORPUS_VERSES?.length,
        indexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX)
          && typeof KJV_CORPUS_WORD_VERSE_INDEX === 'object',
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX,
        exactMatch: findSingleKjvPhraseMatch('For God so loved the world')?.slice(0, 3)
      };
    });

    expect(result.versesLoaded).toBe(true);
    expect(result.verseCount).toBe(31102);
    expect(result.indexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(false);
    expect(result.exactMatch).toEqual([43, 3, 16]);
    expect(['KJV_PHRASE', 'KJV_REFERENCE_RANGE']).toContain(result.decisionType);
  });

  test('standalone two- and three-word KJV selections allow any exact contiguous phrase', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const standalonePair = await classifySelectionForBlb('of God');
      const standaloneTriple = await classifySelectionForBlb('came to pass');
      const longer = await classifySelectionForBlb('For God so loved the world');
      return {
        pairType: standalonePair.type,
        pairQuery: standalonePair.kjvPassageQuery,
        tripleType: standaloneTriple.type,
        tripleQuery: standaloneTriple.kjvPassageQuery,
        longerType: longer.type,
        longerQuery: longer.kjvPassageQuery
      };
    });

    expect(result.pairType).toBe('KJV_PASSAGE');
    expect(result.pairQuery).toBe('"of god"');
    expect(result.tripleType).toBe('KJV_PASSAGE');
    expect(result.tripleQuery).toBe('"came to pass"');
    // A longer selection must continue through the established matching
    // path; it must not be reduced to the relaxed standalone "of god" rule.
    expect(['KJV_PHRASE', 'KJV_REFERENCE_RANGE']).toContain(result.longerType);
    expect(result.longerQuery).not.toBe('"of god"');
  });

  test('a unique KJV word or phrase resolves directly, while ambiguous Criteria queries do not', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const singleWord = await findSingleKjvCriteriaQueryMatch('Eutychus');
      const single = await findSingleKjvCriteriaQueryMatch('all scripture is given by inspiration of God');
      const sameVerseOr = await findSingleKjvCriteriaQueryMatch('"all scripture is given" OR "by inspiration of God"');
      const differentVerseOr = await findSingleKjvCriteriaQueryMatch('"Eutychus" OR "all scripture is given by inspiration of God"');
      const ambiguous = await findSingleKjvCriteriaQueryMatch('the Lord');
      const resolverCorpusState = {
        verseEntriesLoaded: Array.isArray(KJV_CORPUS_VERSES),
        wordVerseIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX,
        phraseIndexLoaded: typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
      };
      // A later indexed phrase classification must still load its required word index.
      const indexedPhrase = await classifySelectionForBlb('For God so loved');
      return {
        singleWord: singleWord?.slice(0, 3) || null,
        single: single?.slice(0, 3) || null,
        sameVerseOr: sameVerseOr?.slice(0, 3) || null,
        differentVerseOr: differentVerseOr?.slice(0, 3) || null,
        ambiguous: ambiguous?.slice(0, 3) || null,
        resolverCorpusState,
        indexedPhraseType: indexedPhrase.type,
        indexedPhraseWordIndexLoaded: !!KJV_CORPUS_WORD_VERSE_INDEX,
        indexedPhrasePhraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
      };
    });

    expect(result.singleWord).toEqual([44, 20, 9]);
    expect(result.single).toEqual([55, 3, 16]);
    expect(result.sameVerseOr).toEqual([55, 3, 16]);
    expect(result.differentVerseOr).toBeNull();
    expect(result.ambiguous).toBeNull();
    expect(result.resolverCorpusState).toEqual({verseEntriesLoaded:true, wordVerseIndexLoaded:false, phraseIndexLoaded:false});
    expect(result.indexedPhraseType).toBe('KJV_PASSAGE');
    expect(result.indexedPhraseWordIndexLoaded).toBe(true);
    expect(result.indexedPhrasePhraseIndexLoaded).toBe(true);
  });

  test('actual selection routing sends a paragraph with separate KJV quotations to Criteria Search', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const paragraph = 'All scripture is given by inspiration of God. For God so loved the world.';
      const originalOpen = openBlbDestination;
      const destinations = [];
      openBlbDestination = async (url, activeIfNew, activateExisting) => {
        destinations.push({ url, activeIfNew, activateExisting });
      };
      try {
        await openSelectedPdfBibleRefs(paragraph, {
          activeIfNew:true,
          activateExisting:true
        });
        return { destinations };
      } finally {
        openBlbDestination = originalOpen;
      }
    });

    expect(result.destinations).toHaveLength(1);
    const destination = result.destinations[0];
    expect(destination.url).toContain('/search/search.cfm?Criteria=');
    const query = decodeURIComponent(destination.url.split('Criteria=')[1].replace(/\+/g, ' '));
    // The established Criteria extractor keeps concise quoted KJV search
    // terms rather than reproducing every word of each selected quotation.
    // Both independent, concise search terms must survive extraction.
    // The routing test below verifies their combined result remains ambiguous.
    expect(query.toLowerCase()).toContain('"all scripture is"');
    expect(query.toLowerCase()).toContain('"for god so"');
    expect(destination.activeIfNew).toBe(true);
    expect(destination.activateExisting).toBe(true);
  });

  test('KJV Criteria routing opens one unique verse and preserves ambiguous, empty, OR, and tab behavior', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalOpen = openBlbDestination;
      const destinations = [];
      openBlbDestination = async (url, activeIfNew, activateExisting) => {
        destinations.push({ url, activeIfNew, activateExisting });
      };
      const criteriaUrl = query => buildBlbCriteriaSearchUrl(query);
      const tabBehavior = { activeIfNew: true, activateExisting: true };
      const cases = [
        { query: 'Eutychus', expected: `${BLB_HOME_URL}kjv/act/20/9/` },
        { query: 'all scripture is given by inspiration of God', expected: `${BLB_HOME_URL}kjv/2ti/3/16/` },
        { query: 'For God so loved the world,', expected: `${BLB_HOME_URL}kjv/jhn/3/16/` },
        { query: 'all scripture is', expected: `${BLB_HOME_URL}kjv/2ti/3/16/` },
        { query: 'for god so', expected: `${BLB_HOME_URL}kjv/jhn/3/16/` },
        {
          query: '"all scripture is" OR "for god so"',
          expected: criteriaUrl('"all scripture is" OR "for god so"')
        },
        { query: 'the Lord', expected: criteriaUrl('the Lord') },
        { query: 'notawordblbsuite', expected: criteriaUrl('notawordblbsuite') },
        {
          query: '"Eutychus" OR "all scripture is given by inspiration of God"',
          expected: criteriaUrl('"Eutychus" OR "all scripture is given by inspiration of God"')
        },
        {
          query: '"Eutychus" OR "phrase not found in the KJV corpus"',
          expected: criteriaUrl('"Eutychus" OR "phrase not found in the KJV corpus"')
        }
      ];
      try {
        for (const item of cases) {
          await openKjvCriteriaQueryDestination(item.query, tabBehavior);
        }
        return { cases, destinations };
      } finally {
        openBlbDestination = originalOpen;
      }
    });
  
    expect(result.destinations.map(item => item.url))
      .toEqual(result.cases.map(item => item.expected));
    expect(result.destinations).toHaveLength(result.cases.length);
    expect(result.destinations.every(item =>
      item.activeIfNew === true && item.activateExisting === true
    )).toBe(true);
  });

  test('short exact whitelist phrases return without loading corpus data', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('God is love');
      return {
        decisionType: decision.type,
        query: decision.kjvPassageQuery,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
      };
    });

    expect(result.decisionType).toBe('KJV_PASSAGE');
    expect(result.query).toBe('"god is love"');
    expect(result.versesLoaded).toBe(false);
    expect(result.wordIndexLoaded).toBe(false);
    expect(result.phraseIndexLoaded).toBe(false);
  });

  test('every curated short-whitelist phrase is present in the normalized KJV corpus', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      await ensureKjvVerseEntriesLoaded();
      const phrases = [...KJV_PASSAGE_SHORT_WHITELIST];
      const missing = phrases.filter(phrase =>
        !findExactKjvPhraseInLoadedCorpus(phrase.split(/\s+/))
      );
      return {phrases, missing};
    });

    expect(result.phrases.length).toBeGreaterThan(0);
    expect(result.missing).toEqual([]);
  });

  test('generated short phrases preserve Criteria Search and load the phrase index on demand', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('good conscience');
      return {
        decisionType: decision.type,
        query: decision.kjvPassageQuery,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
      };
    });

    expect(result.decisionType).toBe('KJV_PASSAGE');
    expect(result.query).toContain('good conscience');
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(true);
  });

  test('non-whitelist short phrases retain indexed corpus verification', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const decision = await classifySelectionForBlb('For God so loved');
      return {
        decisionType: decision.type,
        query: decision.kjvPassageQuery,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
        phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
      };
    });

    expect(result.decisionType).toBe('KJV_PASSAGE');
    expect(result.query).toBeTruthy();
    expect(result.versesLoaded).toBe(true);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(true);
  });

  test('lazy corpus state is safely reinitialized in a fresh service-worker process', async ({ extensionPath }) => {
    const launchExtensionContext = () => chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        '--headless=new',
        '--disable-extensions-except=' + extensionPath,
        '--load-extension=' + extensionPath,
        '--no-first-run',
        '--no-default-browser-check'
      ]
    });
    const waitForWorker = async context => {
      let [worker] = context.serviceWorkers();
      if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
      return worker;
    };

    const firstContext = await launchExtensionContext();
    try {
      const firstWorker = await waitForWorker(firstContext);
      const beforeRestart = await firstWorker.evaluate(async () => {
        const decision = await classifySelectionForBlb('God is love');
        return {
          type: decision.type,
          query: decision.kjvPassageQuery,
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
            && !!KJV_CORPUS_WORD_VERSE_INDEX,
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };
      });
      expect(beforeRestart).toEqual({
        type: 'KJV_PASSAGE',
        query: '"god is love"',
        versesLoaded: false,
        wordIndexLoaded: false,
        phraseIndexLoaded: false
      });
    } finally {
      await firstContext.close();
    }

    // A new persistent browser context creates a new extension service-worker
    // process with fresh module globals, matching the state boundary after a
    // browser-managed service-worker termination/restart.
    const restartedContext = await launchExtensionContext();
    try {
      const restartedWorker = await waitForWorker(restartedContext);
      const afterRestart = await restartedWorker.evaluate(async () => {
        const initial = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined',
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
        };
        const reference = await classifySelectionForBlb('John 3:16');
        const word = await classifySelectionForBlb('grace');
        const afterFastPaths = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined',
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
        };
        const phrase = await classifySelectionForBlb('God is love');
        const afterWhitelistPhrase = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
            && !!KJV_CORPUS_WORD_VERSE_INDEX,
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };
        const passage = await classifySelectionForBlb('For God so loved the world');
        return {
          initial,
          referenceType: reference.type,
          wordType: word.type,
          afterFastPaths,
          phraseType: phrase.type,
          phraseQuery: phrase.kjvPassageQuery,
          afterWhitelistPhrase,
          passageType: passage.type,
          versesLoadedAfterPassage: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoadedAfterPassage: typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined'
            && !!KJV_CORPUS_WORD_VERSE_INDEX,
          phraseIndexLoadedAfterPassage: !!KJV_CORPUS_PHRASE_INDEX
        };
      });

      expect(afterRestart.initial).toEqual({ versesLoaded:false, wordIndexLoaded:false });
      expect(afterRestart.referenceType).toBe('REFERENCE');
      expect(afterRestart.wordType).toBe('KJV_WORD');
      expect(afterRestart.afterFastPaths).toEqual({ versesLoaded:false, wordIndexLoaded:false });
      expect(afterRestart.phraseType).toBe('KJV_PASSAGE');
      expect(afterRestart.phraseQuery).toBe('"god is love"');
      expect(afterRestart.afterWhitelistPhrase).toEqual({
        versesLoaded:false,
        wordIndexLoaded:false,
        phraseIndexLoaded:false
      });
      expect(afterRestart.passageType).toBe('KJV_REFERENCE_RANGE');
      expect(afterRestart.versesLoadedAfterPassage).toBe(true);
      expect(afterRestart.wordIndexLoadedAfterPassage).toBe(true);
      expect(afterRestart.phraseIndexLoadedAfterPassage).toBe(false);
    } finally {
      await restartedContext.close();
    }
  });

  test('rejected compressed-resource fetches fall back to original packaged JavaScript data', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalFetch = self.fetch;
      let gzipRequests = 0;
      let fallbackRequests = 0;
      self.fetch = async (input, ...args) => {
        const url = String(input);
        if (url.endsWith('.json.gz')) {
          gzipRequests++;
          throw new TypeError('Failed to fetch');
        }
        if (/kjv-corpus-(verses|word-verse-index|phrase-index)\.js(?:$|[?#])/.test(url)) {
          fallbackRequests++;
        }
        return originalFetch(input, ...args);
      };
      try {
        await ensureKjvVerseCorpusLoaded();
        await ensureKjvPhraseIndexLoaded();
        return {
          gzipRequests,
          fallbackRequests,
          verseCount: KJV_CORPUS_VERSES?.length,
          wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX,
          exactMatch: findSingleKjvPhraseMatch('For God so loved the world')?.slice(0, 3)
        };
      } finally {
        self.fetch = originalFetch;
      }
    });

    expect(result.gzipRequests).toBe(3);
    expect(result.fallbackRequests).toBe(3);
    expect(result.verseCount).toBe(31102);
    expect(result.wordIndexLoaded).toBe(true);
    expect(result.phraseIndexLoaded).toBe(true);
    expect(result.exactMatch).toEqual([43, 3, 16]);
  });

  test('HTTP and corrupt compressed-sidecar failures fall back to original packaged data', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalFetch = self.fetch;
      const gzipFailures = [];
      const fallbackFiles = [];
      self.fetch = async (input, ...args) => {
        const url = String(input);
        if (url.endsWith('kjv-corpus-verses.json.gz')) {
          gzipFailures.push('http-503');
          return new Response('', { status:503 });
        }
        if (url.endsWith('kjv-corpus-word-verse-index.json.gz')) {
          gzipFailures.push('invalid-gzip');
          return new Response('not a gzip stream', { status:200 });
        }
        if (/kjv-corpus-(verses|word-verse-index)\.js(?:$|[?#])/.test(url)) {
          fallbackFiles.push(url.split('/').pop());
        }
        return originalFetch(input, ...args);
      };
      try {
        const [verses, wordVerseEntries] = await Promise.all([
          fetchPackagedGzipJson('kjv-corpus-verses.json.gz'),
          fetchPackagedGzipJson('kjv-corpus-word-verse-index.json.gz')
        ]);
        return {
          gzipFailures,
          fallbackFiles,
          verseCount:verses.length,
          wordEntryCount:wordVerseEntries.length
        };
      } finally {
        self.fetch = originalFetch;
      }
    });

    expect(result.gzipFailures).toEqual(['http-503', 'invalid-gzip']);
    expect(result.fallbackFiles).toEqual(expect.arrayContaining([
      'kjv-corpus-verses.js',
      'kjv-corpus-word-verse-index.js'
    ]));
    expect(result.verseCount).toBe(31102);
    expect(result.wordEntryCount).toBeGreaterThan(0);
  });

  test('concurrent loads are deduplicated and a failed load can be retried', async ({ extensionWorker }) => {
    const result = await extensionWorker.evaluate(async () => {
      const originalFetch = self.fetch;
      let requests = 0;
      let gzipFailureInjected = false;
      let fallbackFailureInjected = false;
      self.fetch = async (input, ...args) => {
        requests++;
        const url = String(input);
        if (!gzipFailureInjected && url.endsWith('kjv-corpus-verses.json.gz')) {
          gzipFailureInjected = true;
          return new Response('', { status:503 });
        }
        if (!fallbackFailureInjected && url.endsWith('kjv-corpus-verses.js')) {
          fallbackFailureInjected = true;
          return new Response('', { status:503 });
        }
        return originalFetch(input, ...args);
      };
      let firstAttemptFailed = false;
      try {
        await ensureKjvVerseCorpusLoaded();
      } catch (_) {
        firstAttemptFailed = true;
      }
      await Promise.all([
        ensureKjvVerseCorpusLoaded(),
        ensureKjvVerseCorpusLoaded(),
        ensureKjvVerseCorpusLoaded()
      ]);
      self.fetch = originalFetch;
      return {
        firstAttemptFailed,
        requests,
        versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
        indexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX)
      };
    });

    expect(result.firstAttemptFailed).toBe(true);
    // The word index succeeds during the first parallel attempt and is retained;
    // only the failed verse asset is retried.
    expect(result.requests).toBe(4);
    expect(result.versesLoaded).toBe(true);
    expect(result.indexLoaded).toBe(true);
  });
});


test('interleaved 15-pair cold-start and first-corpus-use A/B against current main', async () => {
  // Keep ordinary browser suites fast; only the dedicated performance job
  // supplies BLB_PERF_OUTPUT and runs the paired benchmark.
  test.skip(!process.env.BLB_PERF_OUTPUT, 'runs only in the dedicated performance qualification job');
  test.setTimeout(300000);

  const repoRoot = path.resolve(__dirname, '../..');
  const baselineRef = process.env.GITHUB_BASE_REF || 'main';
  execFileSync('git', ['fetch', '--depth=1', 'origin', baselineRef], { cwd: repoRoot, stdio: 'pipe' });
  const baselineSha = execFileSync('git', ['rev-parse', 'FETCH_HEAD'], {
    cwd: repoRoot, encoding: 'utf8'
  }).trim();

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-corpus-ab-'));
  const baselineRoot = path.join(tempRoot, 'baseline');
  const candidateRoot = path.join(tempRoot, 'candidate');
  fs.mkdirSync(baselineRoot, { recursive: true });
  fs.cpSync(path.join(repoRoot, 'extension'), candidateRoot, { recursive: true });

  // Generate the exact compressed assets used by the production candidate.
  execFileSync(process.execPath, [
    path.resolve(repoRoot, 'scripts/generate-kjv-gzip-assets.cjs'),
    candidateRoot
  ], { cwd: repoRoot, stdio: 'pipe' });

  const archive = execFileSync('git', ['archive', baselineSha, 'extension'], {
    cwd: repoRoot,
    maxBuffer: 100 * 1024 * 1024
  });
  execFileSync('tar', ['-xf', '-', '-C', baselineRoot], { cwd: repoRoot, input: archive });

  // Build the same ignored gzip sidecars for the current-main baseline; without
  // them the baseline silently falls back to the slower uncompressed JS assets.
  execFileSync(process.execPath, [
    path.resolve(repoRoot, 'scripts/generate-kjv-gzip-assets.cjs'),
    path.join(baselineRoot, 'extension')
  ], { cwd: repoRoot, stdio: 'pipe' });

  const variants = {
    baseline: path.join(baselineRoot, 'extension'),
    candidate: candidateRoot
  };

  const instrument = extensionDir => {
    const backgroundPath = path.join(extensionDir, 'background.js');
    let source = fs.readFileSync(backgroundPath, 'utf8');
    let scripts = [];
    const legacyMatch = source.match(/^\uFEFF?\s*importScripts\(([^;]+)\);/);

    if (legacyMatch) {
      // The current-main baseline uses one importScripts(...) statement.
      scripts = [...legacyMatch[1].matchAll(/['"]([^'"]+\.js)['"]/g)].map(item => item[1]);
      if (!scripts.length) throw new Error('No service-worker imports were found for A/B timing');
      const replacement = 'const __blbProfileBootstrapAt = performance.now();\n'
        + 'const __blbProfilePhases = [];\n'
        + 'for (const __blbScript of ' + JSON.stringify(scripts) + ') {\n'
        + '  const __blbImportStartedAt = performance.now();\n'
        + '  importScripts(__blbScript);\n'
        + "  __blbProfilePhases.push({ phase: 'service-worker-importScript', script: __blbScript, durationMs: performance.now() - __blbImportStartedAt });\n"
        + '}\n'
        + 'globalThis.__BLB_PROFILE_STARTUP__ = { bootstrapAt: __blbProfileBootstrapAt, phases: __blbProfilePhases };\n'
        + 'globalThis.__BLB_PROFILE_LOAD__ = { events: [] };';
      source = source.replace(legacyMatch[0], replacement);
    } else {
      // The candidate now declares its ordered imports and imports each file
      // separately so startup failures can be attributed to a filename.
      const arrayMatch = source.match(/^\uFEFF?\s*const BLB_BACKGROUND_STARTUP_IMPORTS\s*=\s*(\[[\s\S]*?\]);/);
      const loopMatch = source.match(/for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/);
      if (!arrayMatch || !loopMatch) {
        throw new Error('Unable to instrument either legacy or per-file service-worker import bootstrap');
      }
      scripts = [...arrayMatch[1].matchAll(/['"]([^'"]+\.js)['"]/g)].map(item => item[1]);
      if (!scripts.length) throw new Error('No service-worker imports were found for A/B timing');
      const importCall = '    importScripts(scriptFile);';
      if (!loopMatch[0].includes(importCall)) {
        throw new Error('Per-file service-worker import loop did not contain its expected import call');
      }
      source = source.replace(arrayMatch[0],
        'const __blbProfileBootstrapAt = performance.now();\n'
        + 'const __blbProfilePhases = [];\n'
        + arrayMatch[0]);
      source = source.replace(importCall,
        '    const __blbImportStartedAt = performance.now();\n'
        + importCall + '\n'
        + "    __blbProfilePhases.push({ phase: 'service-worker-importScript', script: scriptFile, durationMs: performance.now() - __blbImportStartedAt });");
      const updatedLoopMatch = source.match(/for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{[\s\S]*?\n  \}\n\}/);
      if (!updatedLoopMatch) throw new Error('Unable to locate instrumented per-file import loop');
      source = source.replace(updatedLoopMatch[0],
        updatedLoopMatch[0] + '\n'
        + 'globalThis.__BLB_PROFILE_STARTUP__ = { bootstrapAt: __blbProfileBootstrapAt, phases: __blbProfilePhases };\n'
        + 'globalThis.__BLB_PROFILE_LOAD__ = { events: [] };');
    }

    const assignmentStart = source.indexOf('async function fetchPackagedJsonAssignment(');
    const assignmentEnd = source.indexOf('\nasync function fetchPackagedGzipJson(', assignmentStart);
    if (assignmentStart < 0 || assignmentEnd <= assignmentStart) {
      throw new Error('Unable to isolate packaged JSON fetch/read/parse helper');
    }
    let assignmentLoader = source.slice(assignmentStart, assignmentEnd);
    const fetchStart = "  const response = await fetch(chrome.runtime.getURL(filename));";
    const fetchEnd = "  const source = (await response.text()).replace(/\\r\\n?/g, '\\n');";
    const extractStart = "  const start = source.indexOf(assignment);";
    const extractEnd = "  const json = source.slice(start + assignment.length, end).trim();";
    const parseLine = assignmentLoader.split('\n').find(line =>
      line.trim().startsWith('return JSON.parse(allowTrailingObjectComma ? json.replace(')
    );
    if (!assignmentLoader.includes(fetchStart) || !assignmentLoader.includes(fetchEnd) || !parseLine) {
      throw new Error('Unable to instrument packaged JSON fetch/read/parse phases');
    }
    assignmentLoader = assignmentLoader.replace(fetchStart,
      "  const __blbFetchStarted = performance.now();\n" + fetchStart);
    assignmentLoader = assignmentLoader.replace("  if (!response.ok) {",
      "  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-fetch', file: filename, durationMs: performance.now() - __blbFetchStarted });\n  if (!response.ok) {");
    assignmentLoader = assignmentLoader.replace(fetchEnd,
      "  const __blbReadStarted = performance.now();\n" + fetchEnd +
      "\n  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-read', file: filename, durationMs: performance.now() - __blbReadStarted });");
    assignmentLoader = assignmentLoader.replace(extractStart,
      "  const __blbExtractStarted = performance.now();\n" + extractStart);
    assignmentLoader = assignmentLoader.replace(extractEnd,
      extractEnd + "\n  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-extract', file: filename, durationMs: performance.now() - __blbExtractStarted });");
    assignmentLoader = assignmentLoader.replace(parseLine,
      "  const __blbParseStarted = performance.now();\n" +
      "  const __blbParsed = JSON.parse(allowTrailingObjectComma ? json.replace(/,(\\s*})$/, '$1') : json);\n" +
      "  globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-json-parse', file: filename, durationMs: performance.now() - __blbParseStarted });\n" +
      "  return __blbParsed;");
    source = source.slice(0, assignmentStart) + assignmentLoader + source.slice(assignmentEnd);
    const gzipStart = source.indexOf('async function fetchPackagedGzipJson(filename) {');
    const gzipEnd = source.indexOf('\nasync function ensureKjvVerseCorpusLoaded()', gzipStart);
    if (gzipStart >= 0 && gzipEnd > gzipStart) {
      let gzipLoader = source.slice(gzipStart, gzipEnd);
      const gzipFetchCall = 'const response = await fetch(chrome.runtime.getURL(filename));';
      const gzipDecodeCall = "const decompressed = response.body.pipeThrough(new DecompressionStream('gzip'));";
      const gzipJsonReturn = 'return await new Response(decompressed).json();';
      if (!gzipLoader.includes(gzipFetchCall)
          || !gzipLoader.includes(gzipDecodeCall)
          || !gzipLoader.includes(gzipJsonReturn)) {
        throw new Error('Unable to instrument gzip fetch/decompress/parse phases');
      }
      gzipLoader = gzipLoader.replace(gzipFetchCall,
        'const __blbGzipFetchStarted = performance.now();\n    ' + gzipFetchCall
        + "\n    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-gzip-fetch', file: filename, durationMs: performance.now() - __blbGzipFetchStarted });");
      gzipLoader = gzipLoader.replace(gzipDecodeCall,
        'const __blbGzipDecodeStarted = performance.now();\n    ' + gzipDecodeCall);
      gzipLoader = gzipLoader.replace(gzipJsonReturn,
        'const __blbDecompressedText = await new Response(decompressed).text();\n'
        + "    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-gzip-decompress-read', file: filename, durationMs: performance.now() - __blbGzipDecodeStarted });\n"
        + '    const __blbJsonParseStarted = performance.now();\n'
        + '    const __blbDecoded = JSON.parse(__blbDecompressedText);\n'
        + "    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'packaged-gzip-json-parse', file: filename, durationMs: performance.now() - __blbJsonParseStarted });\n"
        + '    return __blbDecoded;');
      source = source.slice(0, gzipStart) + gzipLoader + source.slice(gzipEnd);
    }
    const fromEntries = "      const wordVerseIndex = Object.fromEntries(wordVerseEntries);";
    source = source.replace(fromEntries,
      "      const __blbIndexBuildStarted = performance.now();\n" + fromEntries +
      "\n      globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'word-verse-index-build', durationMs: performance.now() - __blbIndexBuildStarted });");
    const corpusValidationStart = "      if (!Array.isArray(verseEntries) || verseEntries.length !== 31102) {";
    source = source.replace(corpusValidationStart,
      "      const __blbCorpusValidationStarted = performance.now();\n" + corpusValidationStart);
    const wordIndexValidationStart = "      if (!wordVerseIndex || typeof wordVerseIndex !== 'object'";
    source = source.replace(wordIndexValidationStart,
      "      const __blbWordIndexValidationStarted = performance.now();\n" + wordIndexValidationStart);
    const verseAssignment = "      self.KJV_CORPUS_VERSES = verseEntries;";
    source = source.replace(verseAssignment,
      "      globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'corpus-data-validation', durationMs: performance.now() - __blbCorpusValidationStarted });\n" + verseAssignment);
    const wordIndexAssignment = "      self.KJV_CORPUS_WORD_VERSE_INDEX = wordVerseIndex;";
    source = source.replace(wordIndexAssignment,
      "      globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'word-index-validation', durationMs: performance.now() - __blbWordIndexValidationStarted });\n" + wordIndexAssignment);
    const rangeCall = "    const corpusRange = findKjvVerseRangeForSelection(source);";
    source = source.replace(rangeCall,
      "    const __blbRangeStarted = performance.now();\n" + rangeCall +
      "\n    globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'downstream-corpus-classification', durationMs: performance.now() - __blbRangeStarted });");
    const shortPhraseCall = "if (findExactKjvPhraseInLoadedCorpus(shortPhraseWords)) {";
    if (source.includes(shortPhraseCall)) {
      source = source.replace(shortPhraseCall,
        "const __blbShortPhraseStarted = performance.now();\n"
        + "const __blbShortPhraseMatch = findExactKjvPhraseInLoadedCorpus(shortPhraseWords);\n"
        + "globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'short-whitelist-exact-verification', durationMs: performance.now() - __blbShortPhraseStarted });\n"
        + "if (__blbShortPhraseMatch) {");
    }
    const criteriaExtractionCall = "passageQuery = extractKjvPassageSearchQuery(remainingText, excludedVerseTexts);";
    if (source.includes(criteriaExtractionCall)) {
      source = source.replace(criteriaExtractionCall,
        "const __blbCriteriaExtractionStarted = performance.now();\n"
        + criteriaExtractionCall + "\n"
        + "globalThis.__BLB_PROFILE_LOAD__?.events.push({ phase: 'criteria-passage-extraction', durationMs: performance.now() - __blbCriteriaExtractionStarted });");
    }
    fs.writeFileSync(backgroundPath, source);
  };
  instrument(variants.baseline);
  instrument(variants.candidate);

  const measureColdRun = async (extensionDir, variant, repetition) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        '--headless=new',
        '--disable-extensions-except=' + extensionDir,
        '--load-extension=' + extensionDir,
        '--no-first-run',
        '--no-default-browser-check'
      ]
    });
    try {
      let [worker] = context.serviceWorkers();
      if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
      await worker.evaluate(async () => {
        const deadline = performance.now() + 10000;
        while (!globalThis.__BLB_PROFILE_STARTUP__ && performance.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        if (!globalThis.__BLB_PROFILE_STARTUP__) {
          throw new Error('Service-worker startup instrumentation was not initialized before measurement');
        }
      });
      return await worker.evaluate(async ({ variant, repetition }) => {
        const startup = globalThis.__BLB_PROFILE_STARTUP__;
        if (!startup || !Array.isArray(startup.phases)) {
          throw new Error('Service-worker startup timing instrumentation was not initialized');
        }
        const startupToFirstEvaluationMs = performance.now() - startup.bootstrapAt;
        const importPhases = startup.phases.filter(phase => phase.phase === 'service-worker-importScript');
        const importScriptsMs = importPhases.reduce((sum, phase) => sum + phase.durationMs, 0);
        const corpusLoadedAtStartup = typeof KJV_CORPUS_VERSES !== 'undefined'
          && typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined';
        const wordVocabularyLoadedAtStartup = KJV_CORPUS_WORD_INDEX instanceof Set;

        const referenceStartedAt = performance.now();
        const reference = await classifySelectionForBlb('John 3:16');
        const referenceOnlyMs = performance.now() - referenceStartedAt;
        const wordVocabularyLoadedAfterReference = KJV_CORPUS_WORD_INDEX instanceof Set;

        const wordStartedAt = performance.now();
        const word = await classifySelectionForBlb('grace');
        const singleWordMs = performance.now() - wordStartedAt;
        const wordVocabularyLoadedAfterSingleWord = KJV_CORPUS_WORD_INDEX instanceof Set;
        const corpusStillLoadedAfterFastPaths = typeof KJV_CORPUS_VERSES !== 'undefined'
          && typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined';

        // Both current-main and candidate use the short-phrase whitelist:
        // verify against normalized verse text without loading either large index.
        // The A/B comparison measures startup and deferred indexed-use costs.
        const firstPhraseStartedAt = performance.now();
        const phrase = await classifySelectionForBlb('God is love');
        const firstPhraseUseMs = performance.now() - firstPhraseStartedAt;
        const firstUseProfileEvents = [...(globalThis.__BLB_PROFILE_LOAD__?.events || [])];
        const afterFirstPhrase = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };

        // A longer exact passage needs the indexed word→verse resolver. This
        // measures the deferred index load separately from the short-phrase path.
        const deferredStartedAt = performance.now();
        const passage = await classifySelectionForBlb('For God so loved the world');
        const deferredWordIndexUseMs = performance.now() - deferredStartedAt;
        const deferredUseProfileEvents = [...(globalThis.__BLB_PROFILE_LOAD__?.events || [])];
        const afterDeferredUse = {
          versesLoaded: typeof KJV_CORPUS_VERSES !== 'undefined' && Array.isArray(KJV_CORPUS_VERSES),
          wordIndexLoaded: (typeof KJV_CORPUS_WORD_VERSE_INDEX !== 'undefined' && !!KJV_CORPUS_WORD_VERSE_INDEX),
          phraseIndexLoaded: !!KJV_CORPUS_PHRASE_INDEX
        };

        const warmStartedAt = performance.now();
        const warmPassage = await classifySelectionForBlb('For God so loved the world');
        const warmCorpusUseMs = performance.now() - warmStartedAt;
        const warmUseProfileEvents = [...(globalThis.__BLB_PROFILE_LOAD__?.events || [])];

        return {
          variant,
          repetition,
          startupToFirstEvaluationMs,
          importScriptsMs,
          importedScripts: importPhases.map(phase => ({
            script: phase.script,
            durationMs: phase.durationMs
          })),
          corpusLoadedAtStartup,
          wordVocabularyLoadedAtStartup,
          wordVocabularyLoadedAfterReference,
          wordVocabularyLoadedAfterSingleWord,
          corpusStillLoadedAfterFastPaths,
          afterFirstPhrase,
          afterDeferredUse,
          referenceType: reference.type,
          wordType: word.type,
          passageType: passage.type,
          warmPassageType: warmPassage.type,
          phraseType: phrase.type,
          phraseQuery: phrase.kjvPassageQuery || phrase.text,
          passageRef: passage.directRef ? {
            book: passage.directRef.book,
            chapter: passage.directRef.chapter,
            from: passage.directRef.from,
            to: passage.directRef.to
          } : null,
          referenceOnlyMs,
          singleWordMs,
          firstCorpusUseMs: firstPhraseUseMs,
          firstUseProfileEvents,
          firstPhraseUseMs,
          deferredWordIndexUseMs,
          deferredUseProfileEvents,
          warmCorpusUseMs,
          warmUseProfileEvents
        };
      }, { variant, repetition });
    } finally {
      await context.close();
    }
  };

  const performanceOutputPath = process.env.BLB_PERF_OUTPUT || path.join(repoRoot, 'blb-corpus-ab-results.jsonl');
  fs.mkdirSync(path.dirname(performanceOutputPath), { recursive: true });
  const { samples, seenSamples } = readCorpusAbCheckpoint(performanceOutputPath, baselineSha);
  // Strip any stale summary line while preserving every validated raw sample.
  fs.writeFileSync(performanceOutputPath, samples.map(sample => JSON.stringify({
    scenario:'kjv-short-whitelist-first-use-ab', baselineSha, sample
  })).join('\n') + (samples.length ? '\n' : ''));
  try {
    for (let repetition = 1; repetition <= 15; repetition++) {
      const order = repetition % 2 === 1
        ? ['baseline', 'candidate']
        : ['candidate', 'baseline'];
      for (const variant of order) {
        const key = variant + '|' + repetition;
        if (seenSamples.has(key)) {
          console.log('BLB_CORPUS_AB_REUSE ' + key);
          continue;
        }
        const sample = await measureColdRun(variants[variant], variant, repetition);
        samples.push(sample);
        seenSamples.add(key);
        // Save each completed baseline/candidate observation immediately.
        fs.appendFileSync(performanceOutputPath, JSON.stringify({
          scenario:'kjv-short-whitelist-first-use-ab',
          baselineSha,
          sample
        }) + '\n');
        console.log('BLB_CORPUS_AB_SAMPLE ' + JSON.stringify(sample));
      }
    }
    if (samples.length !== 30 || seenSamples.size !== 30) {
      throw new Error('Corpus A/B checkpoint is incomplete: ' + samples.length + '/30 observations.');
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const summarize = variant => {
    const rows = samples.filter(sample => sample.variant === variant);
    return {
      repetitions: rows.length,
      startupToFirstEvaluationMs: median(rows.map(row => row.startupToFirstEvaluationMs)),
      importScriptsMs: median(rows.map(row => row.importScriptsMs)),
      referenceOnlyMs: median(rows.map(row => row.referenceOnlyMs)),
      singleWordMs: median(rows.map(row => row.singleWordMs)),
      startupPlusReferenceMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.referenceOnlyMs)),
      startupPlusSingleWordMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.singleWordMs)),
      firstCorpusUseMs: median(rows.map(row => row.firstCorpusUseMs)),
      firstPhraseUseMs: median(rows.map(row => row.firstPhraseUseMs)),
      deferredWordIndexUseMs: median(rows.map(row => row.deferredWordIndexUseMs)),
      warmCorpusUseMs: median(rows.map(row => row.warmCorpusUseMs)),
      startupPlusFirstPhraseMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.firstPhraseUseMs)),
      firstPhrasePlusDeferredMs: median(rows.map(row => row.firstPhraseUseMs + row.deferredWordIndexUseMs)),
      startupPlusFirstPhrasePlusDeferredMs: median(rows.map(row => row.startupToFirstEvaluationMs + row.firstPhraseUseMs + row.deferredWordIndexUseMs))
    };
  };
  const metricValue = (sample, key) => {
    if (key === 'startupPlusReferenceMs') return sample.startupToFirstEvaluationMs + sample.referenceOnlyMs;
    if (key === 'startupPlusSingleWordMs') return sample.startupToFirstEvaluationMs + sample.singleWordMs;
    if (key === 'startupPlusFirstPhraseMs') return sample.startupToFirstEvaluationMs + sample.firstPhraseUseMs;
    if (key === 'firstPhrasePlusDeferredMs') return sample.firstPhraseUseMs + sample.deferredWordIndexUseMs;
    if (key === 'startupPlusFirstPhrasePlusDeferredMs') return sample.startupToFirstEvaluationMs + sample.firstPhraseUseMs + sample.deferredWordIndexUseMs;
    return sample[key];
  };
  const metricKeys = [
    'startupToFirstEvaluationMs',
    'importScriptsMs',
    'firstPhraseUseMs',
    'deferredWordIndexUseMs',
    'warmCorpusUseMs',
    'referenceOnlyMs',
    'singleWordMs',
    'startupPlusReferenceMs',
    'startupPlusSingleWordMs',
    'startupPlusFirstPhraseMs',
    'firstPhrasePlusDeferredMs',
    'startupPlusFirstPhrasePlusDeferredMs'
  ];
  const pairedChanges = Object.fromEntries(metricKeys.map(key => {
    const pairs = [];
    for (let repetition = 1; repetition <= 15; repetition++) {
      const baseline = samples.find(row => row.variant === 'baseline' && row.repetition === repetition);
      const candidate = samples.find(row => row.variant === 'candidate' && row.repetition === repetition);
      if (!baseline || !candidate) continue;
      const before = metricValue(baseline, key);
      const after = metricValue(candidate, key);
      pairs.push({
        repetition,
        baselineMs:before,
        candidateMs:after,
        deltaMs:after-before,
        percentChange:before ? (after-before)/before*100 : null
      });
    }
    const deltas = pairs.map(pair => pair.deltaMs);
    const percentages = pairs.map(pair => pair.percentChange).filter(Number.isFinite);
    return [key, {
      pairs:pairs.length,
      medianDeltaMs:median(deltas),
      medianPercentChange:median(percentages),
      improvedPairs:pairs.filter(pair => pair.deltaMs < 0).length,
      paired:pairs
    }];
  }));
  const summary = {
    baselineSha,
    baseline: summarize('baseline'),
    candidate: summarize('candidate'),
    pairedChanges,
    rawSamples: samples
  };
  const output = JSON.stringify({ scenario: 'kjv-short-whitelist-first-use-ab', ...summary });
  fs.appendFileSync(performanceOutputPath, output + '\n');
  console.log('BLB_CORPUS_AB_OUTPUT ' + performanceOutputPath);
  console.log('BLB_CORPUS_AB_SUMMARY ' + output);

  for (const sample of samples) {
    expect(sample.referenceType).toBe('REFERENCE');
    expect(sample.wordType).toBe('KJV_WORD');
    expect(sample.passageType).toBe('KJV_REFERENCE_RANGE');
    // The lazy-loading experiment must preserve the baseline classification
    // for both variants; only the data-loading timing is allowed to differ.
    expect(sample.phraseType).toBe('KJV_PASSAGE');
    expect(sample.phraseQuery).toBe('"god is love"');
    expect(sample.passageRef).toEqual({ book: 'john', chapter: 3, from: 16, to: 16 });
    // Both variants inherit the already-merged short-whitelist fast path:
    // neither loads verse entries or the word index for this exact short phrase.
    // The later indexed passage request still loads both datasets.
    expect(sample.corpusLoadedAtStartup).toBe(false);
    expect(sample.corpusStillLoadedAfterFastPaths).toBe(false);
    expect(sample.wordVocabularyLoadedAtStartup).toBe(false);
    expect(sample.wordVocabularyLoadedAfterReference).toBe(false);
    expect(sample.wordVocabularyLoadedAfterSingleWord).toBe(true);
    expect(sample.afterFirstPhrase.versesLoaded).toBe(false);
    expect(sample.afterDeferredUse.versesLoaded).toBe(true);
    expect(sample.afterDeferredUse.wordIndexLoaded).toBe(true);
    // Only the candidate bypasses verse-corpus loading for the curated
    // whitelist phrase. Both variants defer the word and phrase indexes.
    expect(sample.afterFirstPhrase.wordIndexLoaded).toBe(false);
    expect(sample.afterFirstPhrase.phraseIndexLoaded).toBe(false);
    // The longer exact passage loads the word index, but not the phrase index.
    expect(sample.afterDeferredUse.phraseIndexLoaded).toBe(false);
    expect(sample.warmPassageType).toBe('KJV_REFERENCE_RANGE');
  }
});

test('measures whether explicit-reference residual classification requires the phrase index', async ({ extensionWorker }) => {
  const selectionText = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
  const comparison = await extensionWorker.evaluate(async source => {
    const originalLoader = ensureKjvPhraseIndexLoaded;
    const originalIndex = KJV_CORPUS_PHRASE_INDEX;
    try {
      // First run without loading the generated phrase candidate index.
      globalThis.ensureKjvPhraseIndexLoaded = async () => {};
      const withoutPhraseIndex = await classifySelectionForBlb(source);
      const phraseIndexStayedUnloaded = !KJV_CORPUS_PHRASE_INDEX;

      // Restore the real loader, explicitly load the index, then compare
      // against the established indexed-corpus result. The optimized path
      // intentionally does not request this loader itself.
      globalThis.ensureKjvPhraseIndexLoaded = originalLoader;
      await ensureKjvPhraseIndexLoaded();
      const withPhraseIndex = await classifySelectionForBlb(source);
      const summarize = result => ({
        valid: !!result?.valid,
        type: String(result?.type || ''),
        refs: Array.isArray(result?.refs) ? result.refs.map(ref => JSON.stringify(ref)) : [],
        kjvPassageQuery: String(result?.kjvPassageQuery || '')
      });
      return {
        phraseIndexStayedUnloaded,
        withoutPhraseIndex: summarize(withoutPhraseIndex),
        withPhraseIndex: summarize(withPhraseIndex),
        phraseIndexLoadedAfterComparison: !!KJV_CORPUS_PHRASE_INDEX
      };
    } finally {
      globalThis.ensureKjvPhraseIndexLoaded = originalLoader;
      if (!originalIndex && KJV_CORPUS_PHRASE_INDEX) {
        // Keep the real loaded index intact for the remainder of this worker.
      }
    }
  }, selectionText);

  console.log('BLB_PHRASE_INDEX_REFERENCE_COMPARISON ' + JSON.stringify(comparison));
  expect(comparison.phraseIndexStayedUnloaded).toBe(true);
  expect(comparison.phraseIndexLoadedAfterComparison).toBe(true);
  expect(comparison.withoutPhraseIndex.valid).toBe(true);
  expect(comparison.withoutPhraseIndex.type).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(comparison.withoutPhraseIndex.refs).toHaveLength(2);
  expect(comparison.withoutPhraseIndex.type).toBe(comparison.withPhraseIndex.type);
  expect(comparison.withoutPhraseIndex.refs).toEqual(comparison.withPhraseIndex.refs);
  expect(comparison.withoutPhraseIndex.kjvPassageQuery).toBe(comparison.withPhraseIndex.kjvPassageQuery);
});


test('profile background service-worker startup with individual versus batched imports', async () => {
  test.skip(process.env.BLB_PROFILE_BACKGROUND_IMPORT_BATCHING !== '1',
    'background import batching is measured only in its dedicated profiling workflow');
  test.setTimeout(20 * 60 * 1000);

  const sampleCount = Number(process.env.BLB_BACKGROUND_IMPORT_PROFILE_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_BACKGROUND_IMPORT_PROFILE_OUTPUT ||
    path.join(__dirname, '../../test-results/background-import-profile.jsonl')
  );
  const sourceExtensionPath = path.resolve(
    process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension')
  );
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_BACKGROUND_IMPORT_PROFILE_SAMPLES must be an integer of at least 11');
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-background-import-profile-'));
  const variants = {
    individual: path.join(tempRoot, 'individual'),
    batched: path.join(tempRoot, 'batched')
  };
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  let expectedImportNames = null;

  try {
    for (const [variant, extensionDir] of Object.entries(variants)) {
      fs.cpSync(sourceExtensionPath, extensionDir, { recursive: true });
      const backgroundPath = path.join(extensionDir, 'background.js');
      let source = fs.readFileSync(backgroundPath, 'utf8');
      const arrayMatch = source.match(/^\uFEFF?\s*const BLB_BACKGROUND_STARTUP_IMPORTS\s*=\s*(\[[\s\S]*?\]);/);
      const loopMatch = source.match(/for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/);
      if (!arrayMatch || !loopMatch) {
        throw new Error('Unable to locate the ordered background startup imports for A/B profiling');
      }
      const scriptNames = [...arrayMatch[1].matchAll(/['"]([^'"]+\.js)['"]/g)].map(match => match[1]);
      if (!scriptNames.length || new Set(scriptNames).size !== scriptNames.length) {
        throw new Error('Expected a non-empty, duplicate-free ordered background import list');
      }
      if (expectedImportNames && JSON.stringify(scriptNames) !== JSON.stringify(expectedImportNames)) {
        throw new Error('Background import list differs between profiling variants');
      }
      expectedImportNames = scriptNames;

      source = source.replace(arrayMatch[0],
        'const __BLB_IMPORT_PROFILE_BOOTSTRAP_AT = performance.now();\n' + arrayMatch[0]);

      let replacement;
      if (variant === 'individual') {
        replacement = [
          'const __BLB_IMPORT_PROFILE_PHASES = [];',
          'for (const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS) {',
          '  const __blbImportStartedAt = performance.now();',
          '  try { importScripts(scriptFile); }',
          "  catch (error) { console.error('KJV Scripture Tools background startup import failed:', scriptFile, error); throw error; }",
          '  __BLB_IMPORT_PROFILE_PHASES.push({ script:scriptFile, durationMs:performance.now() - __blbImportStartedAt });',
          '}',
          'globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__ = {',
          "  mode:'individual',",
          '  bootstrapAt:__BLB_IMPORT_PROFILE_BOOTSTRAP_AT,',
          '  importCount:__BLB_IMPORT_PROFILE_PHASES.length,',
          '  importDurationMs:__BLB_IMPORT_PROFILE_PHASES.reduce((sum, phase) => sum + phase.durationMs, 0),',
          '  phases:__BLB_IMPORT_PROFILE_PHASES',
          '};'
        ].join('\n') + '\n';
      } else {
        replacement = [
          'const __BLB_IMPORT_PROFILE_STARTED_AT = performance.now();',
          'try { importScripts(...BLB_BACKGROUND_STARTUP_IMPORTS); }',
          "catch (error) { console.error('KJV Scripture Tools batched background startup imports failed:', BLB_BACKGROUND_STARTUP_IMPORTS, error); throw error; }",
          'globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__ = {',
          "  mode:'batched',",
          '  bootstrapAt:__BLB_IMPORT_PROFILE_BOOTSTRAP_AT,',
          '  importCount:BLB_BACKGROUND_STARTUP_IMPORTS.length,',
          '  importDurationMs:performance.now() - __BLB_IMPORT_PROFILE_STARTED_AT,',
          '  phases:[]',
          '};'
        ].join('\n') + '\n';
      }
      source = source.replace(loopMatch[0], replacement);
      fs.writeFileSync(backgroundPath, source);
    }

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, '');
    const samples = [];

    const measure = async (variant, repetition) => {
      const extensionDir = variants[variant];
      const context = await chromium.launchPersistentContext('', {
        channel: 'chromium',
        headless: true,
        args: [
          '--headless=new',
          '--disable-extensions-except=' + extensionDir,
          '--load-extension=' + extensionDir,
          '--no-first-run',
          '--no-default-browser-check'
        ]
      });
      try {
        let [worker] = context.serviceWorkers();
        if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
        const result = await worker.evaluate(async () => {
          const deadline = performance.now() + 10000;
          while (!globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__ && performance.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 5));
          }
          const profile = globalThis.__BLB_BACKGROUND_IMPORT_PROFILE__;
          if (!profile) throw new Error('Background import profile was not initialized');
          return {
            mode: profile.mode,
            startupToFirstEvaluationMs: performance.now() - profile.bootstrapAt,
            importDurationMs: profile.importDurationMs,
            importCount: profile.importCount,
            phases: Array.isArray(profile.phases) ? profile.phases.map(phase => ({
              script: phase.script,
              durationMs: phase.durationMs
            })) : [],
            requiredFunctionsAvailable:
              typeof classifySelectionForBlb === 'function' &&
              typeof resolveBibleReference === 'function' &&
              Array.isArray(BOOKS),
            vocabularyDeferred: !(KJV_CORPUS_WORD_INDEX instanceof Set)
          };
        });
        expect(result.mode).toBe(variant);
        expect(result.importCount).toBe(expectedImportNames.length);
        expect(result.phases).toHaveLength(variant === 'individual' ? expectedImportNames.length : 0);
        if (variant === 'individual') {
          expect(result.phases.every(phase =>
            typeof phase.script === 'string' && Number.isFinite(phase.durationMs) &&
            phase.durationMs >= 0)).toBe(true);
        }
        expect(result.requiredFunctionsAvailable).toBe(true);
        expect(result.vocabularyDeferred).toBe(true);
        expect(Number.isFinite(result.startupToFirstEvaluationMs)).toBe(true);
        expect(Number.isFinite(result.importDurationMs)).toBe(true);
        return { variant, repetition, ...result };
      } finally {
        await context.close();
      }
    };

    for (let repetition = 1; repetition <= sampleCount; repetition++) {
      const order = repetition % 2 === 1
        ? ['individual', 'batched']
        : ['batched', 'individual'];
      for (const variant of order) {
        const sample = await measure(variant, repetition);
        samples.push(sample);
        fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
        console.log('BLB_BACKGROUND_IMPORT_PROFILE_SAMPLE ' + JSON.stringify(sample));
      }
    }

    const summarize = variant => {
      const rows = samples.filter(sample => sample.variant === variant);
      return {
        repetitions: rows.length,
        startupToFirstEvaluationMs: median(rows.map(row => row.startupToFirstEvaluationMs)),
        importDurationMs: median(rows.map(row => row.importDurationMs))
      };
    };
    const paired = [];
    for (let repetition = 1; repetition <= sampleCount; repetition++) {
      const individual = samples.find(row => row.variant === 'individual' && row.repetition === repetition);
      const batched = samples.find(row => row.variant === 'batched' && row.repetition === repetition);
      if (!individual || !batched) continue;
      paired.push({
        repetition,
        individualImportMs: individual.importDurationMs,
        batchedImportMs: batched.importDurationMs,
        importDeltaMs: batched.importDurationMs - individual.importDurationMs,
        individualStartupMs: individual.startupToFirstEvaluationMs,
        batchedStartupMs: batched.startupToFirstEvaluationMs,
        startupDeltaMs: batched.startupToFirstEvaluationMs - individual.startupToFirstEvaluationMs
      });
    }
    const report = {
      samplesPerVariant: sampleCount,
      importedScriptCount: 12,
      individual: summarize('individual'),
      batched: summarize('batched'),
      paired: {
        repetitions: paired.length,
        medianImportDeltaMs: median(paired.map(row => row.importDeltaMs)),
        medianStartupDeltaMs: median(paired.map(row => row.startupDeltaMs)),
        importImprovedPairs: paired.filter(row => row.importDeltaMs < 0).length,
        startupImprovedPairs: paired.filter(row => row.startupDeltaMs < 0).length,
        rows: paired
      }
    };
    console.log('BLB_BACKGROUND_IMPORT_PROFILE_SUMMARY ' + JSON.stringify(report));
    expect(samples).toHaveLength(sampleCount * 2);
    expect(paired).toHaveLength(sampleCount);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});


test('profile background worker top-level execution separately from startup imports', async () => {
  test.skip(process.env.BLB_PROFILE_BACKGROUND_WORKER_TOP_LEVEL !== '1',
    'background worker top-level profiling runs only in its dedicated workflow');
  test.setTimeout(20 * 60 * 1000);

  const sampleCount = Number(process.env.BLB_BACKGROUND_WORKER_PROFILE_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_BACKGROUND_WORKER_PROFILE_OUTPUT ||
    path.join(__dirname, '../../test-results/background-worker-top-level-profile.jsonl')
  );
  const sourceExtensionPath = path.resolve(
    process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension')
  );
  if (!Number.isInteger(sampleCount) || sampleCount < 11) {
    throw new Error('BLB_BACKGROUND_WORKER_PROFILE_SAMPLES must be an integer of at least 11');
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-background-worker-profile-'));
  const extensionDir = path.join(tempRoot, 'instrumented-extension');
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  try {
    fs.cpSync(sourceExtensionPath, extensionDir, { recursive: true });
    const backgroundPath = path.join(extensionDir, 'background.js');
    let source = fs.readFileSync(backgroundPath, 'utf8');
    const importArrayMatch = source.match(/const BLB_BACKGROUND_STARTUP_IMPORTS\s*=\s*(\[[\s\S]*?\]);/);
    const expectedImportCount = importArrayMatch
      ? [...importArrayMatch[1].matchAll(/[\"']([^\"']+\.js)[\"']/g)].length
      : 0;
    if (!expectedImportCount) throw new Error('Unable to determine the background startup import count');
    const importLoop = /for\s*\(const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS\)\s*\{\s*try\s*\{\s*importScripts\(scriptFile\);\s*\}\s*catch\s*\(error\)\s*\{[\s\S]*?\n  \}\n\}/;
    if (!source.includes('const BLB_BACKGROUND_STARTUP_IMPORTS = [') || !importLoop.test(source)) {
      throw new Error('Unable to locate background startup import block for instrumentation');
    }
    source = 'globalThis.__BLB_BACKGROUND_PROFILE_STARTED_AT__ = performance.now();\n' + source;
    source = source.replace(importLoop, match =>
      match + '\nglobalThis.__BLB_BACKGROUND_PROFILE_IMPORTS_FINISHED_AT__ = performance.now();'
    );
    source += '\nglobalThis.__BLB_BACKGROUND_PROFILE_SCRIPT_FINISHED_AT__ = performance.now();\n';
    fs.writeFileSync(backgroundPath, source);

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, '');
    const samples = [];

    for (let repetition = 1; repetition <= sampleCount; repetition++) {
      const context = await chromium.launchPersistentContext('', {
        channel: 'chromium',
        headless: true,
        args: [
          '--headless=new',
          '--disable-extensions-except=' + extensionDir,
          '--load-extension=' + extensionDir,
          '--no-first-run',
          '--no-default-browser-check'
        ]
      });
      try {
        let [worker] = context.serviceWorkers();
        if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
        const sample = await worker.evaluate(async repetitionNumber => {
          const deadline = performance.now() + 10000;
          while (
            (!Number.isFinite(globalThis.__BLB_BACKGROUND_PROFILE_STARTED_AT__) ||
             !Number.isFinite(globalThis.__BLB_BACKGROUND_PROFILE_IMPORTS_FINISHED_AT__) ||
             !Number.isFinite(globalThis.__BLB_BACKGROUND_PROFILE_SCRIPT_FINISHED_AT__)) &&
            performance.now() < deadline
          ) {
            await new Promise(resolve => setTimeout(resolve, 5));
          }
          const startedAt = globalThis.__BLB_BACKGROUND_PROFILE_STARTED_AT__;
          const importsFinishedAt = globalThis.__BLB_BACKGROUND_PROFILE_IMPORTS_FINISHED_AT__;
          const scriptFinishedAt = globalThis.__BLB_BACKGROUND_PROFILE_SCRIPT_FINISHED_AT__;
          if (![startedAt, importsFinishedAt, scriptFinishedAt].every(Number.isFinite)) {
            throw new Error('Background worker top-level timing markers were not initialized');
          }
          return {
            repetition: repetitionNumber,
            importsMs: importsFinishedAt - startedAt,
            postImportTopLevelMs: scriptFinishedAt - importsFinishedAt,
            totalTopLevelMs: scriptFinishedAt - startedAt,
            importCount: BLB_BACKGROUND_STARTUP_IMPORTS.length,
            requiredFunctionsAvailable:
              typeof classifySelectionForBlb === 'function' &&
              typeof resolveBibleReference === 'function' &&
              Array.isArray(BOOKS),
            vocabularyDeferred: !(KJV_CORPUS_WORD_INDEX instanceof Set)
          };
        }, repetition);
        expect(sample.importCount).toBe(expectedImportCount);
        expect(sample.requiredFunctionsAvailable).toBe(true);
        expect(sample.vocabularyDeferred).toBe(true);
        for (const key of ['importsMs', 'postImportTopLevelMs', 'totalTopLevelMs']) {
          expect(Number.isFinite(sample[key])).toBe(true);
          expect(sample[key]).toBeGreaterThanOrEqual(0);
        }
        samples.push(sample);
        fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
        console.log('BLB_BACKGROUND_WORKER_TOP_LEVEL_SAMPLE ' + JSON.stringify(sample));
      } finally {
        await context.close();
      }
    }

    const report = {
      samples: samples.length,
      importCount: expectedImportCount,
      medianImportsMs: median(samples.map(sample => sample.importsMs)),
      medianPostImportTopLevelMs: median(samples.map(sample => sample.postImportTopLevelMs)),
      medianTotalTopLevelMs: median(samples.map(sample => sample.totalTopLevelMs)),
      samplesData: samples
    };
    console.log('BLB_BACKGROUND_WORKER_TOP_LEVEL_SUMMARY ' + JSON.stringify(report));
    expect(samples).toHaveLength(sampleCount);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});


test('Study search-term cold vocabulary load holds unrelated Study mutations', async ({ extensionPath }) => {
  const outputPath = process.env.BLB_STUDY_QUEUE_PERF_OUTPUT;
  test.skip(!outputPath, 'dedicated Study queue timing audit only');
  test.setTimeout(8 * 60 * 1000);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, '');
  const samples = [];
  const sampleCount = 15;

  for (let repetition = 1; repetition <= sampleCount; repetition++) {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        '--headless=new',
        '--disable-extensions-except=' + extensionPath,
        '--load-extension=' + extensionPath,
        '--no-first-run',
        '--no-default-browser-check'
      ]
    });

    try {
      let [worker] = context.serviceWorkers();
      if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
      const sample = await worker.evaluate(async repetitionNumber => {
        let initialized = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          const { masterEnabled } = await chrome.storage.local.get({ masterEnabled:null });
          if (masterEnabled !== null) {
            initialized = true;
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        if (!initialized) throw new Error('Extension storage did not initialize');
        if (KJV_CORPUS_WORD_INDEX instanceof Set) {
          throw new Error('KJV vocabulary unexpectedly loaded before the cold Study capture');
        }

        const topic = 'Study queue cold vocabulary ' + repetitionNumber + ' ' + Date.now();
        const started = await startStudyTopicFromPopup(topic);
        if (!started?.ok) throw new Error('Could not start Study topic: ' + JSON.stringify(started));

        const originalFetch = globalThis.fetch;
        let vocabularyFetchMs = null;
        globalThis.fetch = async (...args) => {
          const input = args[0];
          const requestUrl = typeof input === 'string' ? input : String(input?.url || '');
          if (!requestUrl.includes('kjv-corpus-word-index.js')) {
            return originalFetch.apply(globalThis, args);
          }
          const fetchStartedAt = performance.now();
          const response = await originalFetch.apply(globalThis, args);
          vocabularyFetchMs = performance.now() - fetchStartedAt;
          return response;
        };

        let coldRecorded;
        let coldQueueProbeAt;
        let coldCaptureMs;
        let coldQueueWaitMs;
        try {
          const coldStartedAt = performance.now();
          const coldCapture = recordStudySearchTerm('grace');
          const coldQueueProbe = runStudyMutation(() => performance.now());
          [coldRecorded, coldQueueProbeAt] = await Promise.all([coldCapture, coldQueueProbe]);
          coldCaptureMs = performance.now() - coldStartedAt;
          coldQueueWaitMs = coldQueueProbeAt - coldStartedAt;
        } finally {
          globalThis.fetch = originalFetch;
        }

        const warmStartedAt = performance.now();
        const warmCapture = recordStudySearchTerm('mercy');
        const warmQueueProbe = runStudyMutation(() => performance.now());
        const [warmRecorded, warmQueueProbeAt] = await Promise.all([warmCapture, warmQueueProbe]);
        return {
          repetition: repetitionNumber,
          vocabularyFetchMs,
          coldCaptureMs,
          coldQueueWaitMs,
          warmCaptureMs: performance.now() - warmStartedAt,
          warmQueueWaitMs: warmQueueProbeAt - warmStartedAt,
          coldRecorded,
          warmRecorded,
          vocabularyWords: KJV_CORPUS_WORD_INDEX?.size || 0
        };
      }, repetition);

      expect(sample.vocabularyFetchMs).not.toBeNull();
      expect(sample.coldRecorded).toBe(true);
      expect(sample.warmRecorded).toBe(true);
      expect(sample.vocabularyWords).toBe(12780);
      for (const key of ['vocabularyFetchMs', 'coldCaptureMs', 'coldQueueWaitMs', 'warmCaptureMs', 'warmQueueWaitMs']) {
        expect(Number.isFinite(sample[key])).toBe(true);
        expect(sample[key]).toBeGreaterThanOrEqual(0);
      }
      samples.push(sample);
      fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
      console.log('BLB_STUDY_QUEUE_COLD_VOCABULARY_SAMPLE ' + JSON.stringify(sample));
    } finally {
      await context.close();
    }
  }

  const median = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const p95 = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(sorted.length * 0.95) - 1];
  };
  const report = {
    samples: samples.length,
    medianVocabularyFetchMs: median(samples.map(sample => sample.vocabularyFetchMs)),
    medianColdCaptureMs: median(samples.map(sample => sample.coldCaptureMs)),
    medianColdQueueWaitMs: median(samples.map(sample => sample.coldQueueWaitMs)),
    p95ColdQueueWaitMs: p95(samples.map(sample => sample.coldQueueWaitMs)),
    medianWarmCaptureMs: median(samples.map(sample => sample.warmCaptureMs)),
    medianWarmQueueWaitMs: median(samples.map(sample => sample.warmQueueWaitMs)),
    pairedColdMinusWarmQueueWaitMs: median(samples.map(sample => sample.coldQueueWaitMs - sample.warmQueueWaitMs))
  };
  console.log('BLB_STUDY_QUEUE_COLD_VOCABULARY_SUMMARY ' + JSON.stringify(report));
  expect(samples).toHaveLength(sampleCount);
});


test('Study UI state aggregation queue wait scales with history', async ({ extensionStorage, extensionWorker }) => {
  const outputPath = process.env.BLB_STUDY_QUEUE_PERF_OUTPUT;
  test.skip(!outputPath, 'dedicated Study queue timing audit only');
  test.setTimeout(4 * 60 * 1000);
  await extensionStorage.clear();

  const historySizes = [10, 50, 100, 250, 500];
  const samplesPerSize = 5;
  const samples = [];
  for (const size of historySizes) {
    const topics = Array.from({ length:size }, (_, index) => 'Queue history topic ' + index);
    const sessions = topics.map((title, index) => ({
      id:'queue-history-' + size + '-' + index,
      title,
      date:'2026-12-15',
      dateLabel:'15 December 2026',
      refs:[],
      strongs:[],
      searchTerms:[],
      notes:[]
    }));
    await extensionStorage.set({
      studySessions:sessions,
      studyTopics:topics,
      currentStudySessionId:null,
      studyPausedTopic:'',
      studyPauseReason:''
    });
    await extensionWorker.evaluate(async () => { await pendingStudyMutation; });

    for (let repetition = 1; repetition <= samplesPerSize; repetition++) {
      const sample = await extensionWorker.evaluate(async ({ historySize, sampleNumber }) => {
        const startedAt = performance.now();
        const statePromise = getStudyUiState();
        const queueProbe = runStudyMutation(() => performance.now());
        const [state, queueProbeAt] = await Promise.all([statePromise, queueProbe]);
        return {
          scenario:'study-ui-state-aggregation',
          historySize,
          repetition:sampleNumber,
          topicCount:state.topics.length,
          queueWaitMs:queueProbeAt - startedAt
        };
      }, { historySize:size, sampleNumber:repetition });
      expect(sample.topicCount).toBe(size);
      expect(Number.isFinite(sample.queueWaitMs)).toBe(true);
      expect(sample.queueWaitMs).toBeGreaterThanOrEqual(0);
      samples.push(sample);
      fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
      console.log('BLB_STUDY_UI_QUEUE_SAMPLE ' + JSON.stringify(sample));
    }
  }

  for (const size of historySizes) {
    const values = samples.filter(sample => sample.historySize === size).map(sample => sample.queueWaitMs).sort((a,b) => a-b);
    console.log('BLB_STUDY_UI_QUEUE_SUMMARY ' + JSON.stringify({
      historySize:size,
      samples:values.length,
      medianQueueWaitMs:values[Math.floor(values.length / 2)],
      maxQueueWaitMs:values[values.length - 1]
    }));
  }
  expect(samples).toHaveLength(historySizes.length * samplesPerSize);
});


test('Study start and stop alarm refresh queue wait', async ({ extensionStorage, extensionWorker }) => {
  const outputPath = process.env.BLB_STUDY_QUEUE_PERF_OUTPUT;
  test.skip(!outputPath, 'dedicated Study queue timing audit only');
  test.setTimeout(3 * 60 * 1000);
  await extensionStorage.clear();

  const samples = [];
  for (let repetition = 1; repetition <= 7; repetition++) {
    const sample = await extensionWorker.evaluate(async sampleNumber => {
      const startAt = performance.now();
      const startPromise = startStudyTopicFromPopup('Queue alarm timing ' + sampleNumber);
      const startProbe = runStudyMutation(() => performance.now());
      const [started, startProbeAt] = await Promise.all([startPromise, startProbe]);

      const stopAt = performance.now();
      const stopPromise = stopStudyRecording();
      const stopProbe = runStudyMutation(() => performance.now());
      const [stopped, stopProbeAt] = await Promise.all([stopPromise, stopProbe]);
      return {
        scenario:'study-start-stop-alarm-queue',
        repetition:sampleNumber,
        startQueueWaitMs:startProbeAt - startAt,
        stopQueueWaitMs:stopProbeAt - stopAt,
        startSucceeded:started?.ok === true,
        stopSucceeded:stopped?.ok === true
      };
    }, repetition);
    expect(sample.startSucceeded).toBe(true);
    expect(sample.stopSucceeded).toBe(true);
    expect(Number.isFinite(sample.startQueueWaitMs)).toBe(true);
    expect(Number.isFinite(sample.stopQueueWaitMs)).toBe(true);
    samples.push(sample);
    fs.appendFileSync(outputPath, JSON.stringify(sample) + '\n');
    console.log('BLB_STUDY_ALARM_QUEUE_SAMPLE ' + JSON.stringify(sample));
  }

  const median = values => {
    const sorted = [...values].sort((a,b) => a-b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  console.log('BLB_STUDY_ALARM_QUEUE_SUMMARY ' + JSON.stringify({
    samples:samples.length,
    medianStartQueueWaitMs:median(samples.map(sample => sample.startQueueWaitMs)),
    medianStopQueueWaitMs:median(samples.map(sample => sample.stopQueueWaitMs))
  }));
  expect(samples).toHaveLength(7);
});


test('single-reference selections combine a unique residual Criteria verse into MultiVerse', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({url, activeIfNew, activateExisting});
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs('Romans 3:23 and young man named Eutychus', {
        activeIfNew:true,
        activateExisting:true
      });
      return {destinations, multiVerseCalls};
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
  });

  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/rom/3/23/'),
    expect.stringContaining('/kjv/act/20/9/')
  ]));
  expect(result.destinations).toHaveLength(0);
});

test('multi-reference residual Criteria routing shares the literal and Criteria uniqueness scans', async ({ extensionWorker }) => {
  const selection = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
  const result = await extensionWorker.evaluate(async selectionText => {
    const originalFindSingle = findSingleKjvCriteriaQueryMatch;
    const originalFindMany = findSingleKjvCriteriaQueryMatches;
    const originalCriteriaDestination = openKjvCriteriaQueryDestination;
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const singleQueries = [];
    const batchQueries = [];
    const criteriaQueries = [];
    findSingleKjvCriteriaQueryMatch = async function (query) {
      singleQueries.push(String(query || ''));
      return await originalFindSingle.apply(this, arguments);
    };
    findSingleKjvCriteriaQueryMatches = async function (queries) {
      batchQueries.push([...queries].map(query => String(query || '')));
      return await originalFindMany.apply(this, arguments);
    };
    openKjvCriteriaQueryDestination = async function (...args) {
      criteriaQueries.push(String(args[0] || ''));
      return await originalCriteriaDestination.apply(this, args);
    };
    openBlbDestination = async () => ({ok:true});
    openBlbMultiVerseRefs = async () => ({ok:true});
    try {
      await openSelectedPdfBibleRefs(selectionText, {
        activeIfNew:true,
        activateExisting:true
      });
      return {singleQueries, batchQueries, criteriaQueries};
    } finally {
      findSingleKjvCriteriaQueryMatch = originalFindSingle;
      findSingleKjvCriteriaQueryMatches = originalFindMany;
      openKjvCriteriaQueryDestination = originalCriteriaDestination;
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
  }, selection);

  expect(result.singleQueries).toHaveLength(0);
  expect(result.batchQueries).toEqual([[
    'teach that the free gift is offered through christ',
    '"the free gift" OR "through christ"'
  ]]);
  expect(result.criteriaQueries).toEqual(['"the free gift" OR "through christ"']);
});

test('shared KJV residual matcher matches independent results across corpus-derived query classes', async ({ extensionWorker }) => {
  test.setTimeout(120000);
  const result = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseEntriesLoaded();
    const phraseQueries = [];
    const verseCount = KJV_CORPUS_VERSES.length;
    const stride = Math.max(1, Math.floor(verseCount / 48));
    for (let i=0; i<verseCount && phraseQueries.length<48; i+=stride) {
      const entry=KJV_CORPUS_VERSES[i];
      if(!entry||!entry[3])continue;
      const words=normalizeOmniboxSearchPhrase(entry[3]).split(/\s+/).filter(Boolean);
      if(words.length<5)continue;
      const start=(phraseQueries.length*7)%(words.length-3);
      const phrase=words.slice(start,start+4).join(' ');
      if(phrase&&!phraseQueries.includes(phrase))phraseQueries.push(phrase);
    }
    if(phraseQueries.length<40)throw new Error('Insufficient corpus-derived query fixtures: '+phraseQueries.length);
    const queries=[
      ...phraseQueries.map(phrase=>'"'+phrase+'"'),
      ...Array.from({length:24},(_,i)=>'"'+phraseQueries[i]+'" OR "'+phraseQueries[(i+1)%phraseQueries.length]+'"'),
      '"the Lord"',
      '"zqxv impossible kjv phrase"',
      '"faith" AND "grace"',
      '"the Lord" NOT "God"',
      '""',
      '"for God so loved the world" OR "gave his only begotten Son"',
      '"for God so loved the world" OR "gave his only begotten Son"'
    ];
    const signature=match=>match?[Number(match[0]),Number(match[1]),Number(match[2])]:null;
    const expected=[];
    for(const query of queries)expected.push(signature(await findSingleKjvCriteriaQueryMatch(query)));
    const actual=(await findSingleKjvCriteriaQueryMatches(queries)).map(signature);
    const mismatches=[];
    for(let i=0;i<queries.length;i++)if(JSON.stringify(expected[i])!==JSON.stringify(actual[i]))mismatches.push({query:queries[i],expected:expected[i],actual:actual[i]});
    return {
      corpusVerses:verseCount,
      uniquePhraseFixtures:phraseQueries.length,
      totalQueries:queries.length,
      duplicateQueryIncluded:true,
      mismatches:mismatches.length,
      firstMismatches:mismatches.slice(0,5)
    };
  });
  expect(result.uniquePhraseFixtures).toBeGreaterThanOrEqual(40);
  expect(result.totalQueries).toBeGreaterThanOrEqual(75);
  expect(result.mismatches).toBe(0);
});

test('multi-reference shared residual scan preserves a unique Criteria verse', async ({ extensionWorker }) => {
  const result=await extensionWorker.evaluate(async()=>{
    const originalFindMany=findSingleKjvCriteriaQueryMatches;
    const originalFindSingle=findSingleKjvCriteriaQueryMatch;
    const originalOpen=openBlbDestination;
    const originalMulti=openBlbMultiVerseRefs;
    const originalCriteria=openKjvCriteriaQueryDestination;
    const batchCalls=[],singleCalls=[],multiVerseCalls=[],criteriaCalls=[];
    findSingleKjvCriteriaQueryMatches=async function(queries){
      batchCalls.push([...queries]);
      return await originalFindMany.apply(this,arguments);
    };
    findSingleKjvCriteriaQueryMatch=async function(query){
      singleCalls.push(String(query||''));
      return await originalFindSingle.apply(this,arguments);
    };
    openBlbDestination=async()=>({ok:true});
    openBlbMultiVerseRefs=async refs=>{multiVerseCalls.push(refs);return {ok:true};};
    openKjvCriteriaQueryDestination=async query=>{criteriaCalls.push(String(query||''));return {ok:true};};
    try{
      await openSelectedPdfBibleRefs('Romans 6:23 and John 3:16 teach that God commendeth his love toward us.',{activeIfNew:true,activateExisting:true});
      return {batchCalls,singleCalls,multiVerseCalls,criteriaCalls};
    }finally{
      findSingleKjvCriteriaQueryMatches=originalFindMany;
      findSingleKjvCriteriaQueryMatch=originalFindSingle;
      openBlbDestination=originalOpen;
      openBlbMultiVerseRefs=originalMulti;
      openKjvCriteriaQueryDestination=originalCriteria;
    }
  });
  expect(result.batchCalls).toEqual([[
    'teach that god commendeth his love toward us',
    '"god commendeth his love toward us"'
  ]]);
  expect(result.singleCalls).toHaveLength(0);
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0].map(ref=>ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/rom/5/8/')
  ]));
  expect(result.criteriaCalls).toHaveLength(0);
});


test('multi-reference selections route unique residual KJV wording directly while preserving MultiVerse', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({url, activeIfNew, activateExisting});
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs('Romans 3:23, John 3:16, and young man named Eutychus', {
        activeIfNew:true,
        activateExisting:true
      });
      return {destinations, multiVerseCalls};
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
  });

  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/act/20/9/')
  ]));
  expect(result.destinations).toHaveLength(0);
});

test('Grace Life mixed-reference paragraph preserves clean residual wording', async ({ extensionWorker }) => {
  const selection = 'The Exercise of Godliness\n\nScripture tells us to “exercise thyself unto godliness” (1 Timothy 4:7). This isn’t a passive suggestion—it’s an active command. Godliness requires work, effort, and intentionality. Just as someone committed to physical fitness doesn’t accidentally stumble into peak condition, believers don’t accidentally grow in spiritual maturity.\n\nThe Apostle Paul instructs us to “work out your own salvation with fear and trembling” (Philippians 2:12). This isn’t about earning salvation—that’s a free gift of God’s grace—but about taking the life Christ has placed within us and manifesting it outwardly through our actions, attitudes, and relationships.';
  const result = await extensionWorker.evaluate(async selectionText => {
    const decision = await classifySelectionForBlb(selectionText);
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({url, activeIfNew, activateExisting});
      return {ok:true};
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs(selectionText, {activeIfNew:true, activateExisting:true});
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
    return {
      type:decision.type,
      refs:(decision.refs || []).map(ref => String(ref.book) + ' ' + ref.chapter + ':' + ref.from),
      remainingText:decision.remainingText || '',
      query:decision.kjvPassageQuery || '',
      destinations,
      multiVerseCalls
    };
  }, selection);

  expect(result.type).toBe('REFERENCE_AND_KJV_PASSAGE');
  expect(result.refs.map(ref => ref.toLowerCase())).toEqual(['1 timothy 4:7', 'philippians 2:12']);
  expect(result.remainingText).not.toMatch(/\+\+\+|\(\s*\)/);
  expect(result.query).not.toMatch(/\+\+\+|\(\s*\)/);
  expect(result.remainingText).toContain('This isn’t a passive suggestion');
  expect(result.remainingText).toContain('This isn’t about earning salvation');
  expect(result.multiVerseCalls).toHaveLength(1);
  expect(result.multiVerseCalls[0][0].map(ref => ref.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/kjv/1ti/4/7/'),
    expect.stringContaining('/kjv/phl/2/12/')
  ]));
  const criteria = result.destinations.find(item => item.url.includes('Criteria='));
  expect(criteria).toBeTruthy();
  expect(decodeURIComponent(criteria.url)).not.toMatch(/\+\+\+|\(\s*\)/);
});


test('ampersand-separated same-book references preserve every verse in MultiVerse routing', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const selection = 'Romans 3:10, 3:28 & 5:8';
    const refs = extractBibleRefsFromSelectedTextUncached(selection).map(ref => ({
      book: String(ref.book).toLowerCase(),
      chapter: ref.chapter,
      from: ref.from,
      to: ref.to,
      url: ref.url
    }));
    const originalMultiVerse = openBlbMultiVerseRefs;
    const originalOpen = openBlbDestination;
    const calls = [];
    const destinations = [];
    openBlbMultiVerseRefs = async (...args) => {
      calls.push(args);
      return {ok:true};
    };
    openBlbDestination = async (...args) => {
      destinations.push(args);
      return {ok:true};
    };
    try {
      await openSelectedPdfBibleRefs(selection, {
        activeIfNew:true,
        activateExisting:true
      });
      return {refs, calls, destinations};
    } finally {
      openBlbMultiVerseRefs = originalMultiVerse;
      openBlbDestination = originalOpen;
    }
  });

  expect(result.refs.map(({book, chapter, from, to}) => ({book, chapter, from, to}))).toEqual([
    {book:'romans', chapter:3, from:10, to:10},
    {book:'romans', chapter:3, from:28, to:28},
    {book:'romans', chapter:5, from:8, to:8}
  ]);
  expect(result.calls).toHaveLength(1);
  expect(result.calls[0][0].map(ref => ref.url)).toEqual([
    expect.stringContaining('/kjv/rom/3/10/'),
    expect.stringContaining('/kjv/rom/3/28/'),
    expect.stringContaining('/kjv/rom/5/8/')
  ]);
  expect(result.destinations).toEqual([]);
});

test('standalone connector does not become a verse reference and unrelated prose is rejected', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(async () => {
    const inputs = ['and', 'quantum mechanics and gravitational waves', 'xyzabcqwerty'];
    const decisions = [];
    const opened = [];
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const originalCriteria = openKjvCriteriaQueryDestination;
    openBlbDestination = async (...args) => { opened.push({kind:'verse', args}); };
    openBlbMultiVerseRefs = async (...args) => { opened.push({kind:'multiverse', args}); };
    openKjvCriteriaQueryDestination = async (...args) => { opened.push({kind:'criteria', args}); };
    try {
      for (const text of inputs) {
        const decision = await classifySelectionForBlb(text);
        decisions.push({text, valid:decision.valid, type:decision.type});
        await openSelectedPdfBibleRefs(text, {
          activeIfNew:true,
          activateExisting:true
        });
      }
      return {decisions, opened};
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
      openKjvCriteriaQueryDestination = originalCriteria;
    }
  });

  // "and" is a KJV vocabulary word, so its ordinary word-search route is
  // Criteria Search; it must never be promoted to a direct verse or MultiVerse.
  expect(result.decisions[0]).toMatchObject({text:'and', valid:true, type:'KJV_WORD'});
  expect(result.decisions[1].valid).toBe(false);
  expect(result.decisions[2].valid).toBe(false);
  expect(result.opened.every(item => item.kind === 'criteria')).toBe(true);
  expect(result.opened).toHaveLength(1);
  expect(result.opened[0].args[0]).toBe('and');
});

const CONTROLLING_114_DIRECT_CASES = [
  {
    "index": 1,
    "sourcePoint": 3,
    "phrase": "his eternal power",
    "expectedReference": "Rom 1:20",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/1/20/"
  },
  {
    "index": 2,
    "sourcePoint": 15,
    "phrase": "newness of life",
    "expectedReference": "Rom 6:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/6/4/"
  },
  {
    "index": 3,
    "sourcePoint": 16,
    "phrase": "our old man is crucified with him",
    "expectedReference": "Rom 6:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/6/6/"
  },
  {
    "index": 4,
    "sourcePoint": 18,
    "phrase": "fruit unto holiness",
    "expectedReference": "Rom 6:22",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/6/22/"
  },
  {
    "index": 5,
    "sourcePoint": 31,
    "phrase": "the manifestation of the sons of god",
    "expectedReference": "Rom 8:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/19/"
  },
  {
    "index": 6,
    "sourcePoint": 49,
    "phrase": "follow after the things which make for peace",
    "expectedReference": "Rom 14:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/14/19/"
  },
  {
    "index": 7,
    "sourcePoint": 49,
    "phrase": "things wherewith one may edify another",
    "expectedReference": "Rom 14:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/14/19/"
  },
  {
    "index": 8,
    "sourcePoint": 52,
    "phrase": "peace in believing",
    "expectedReference": "Rom 15:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/15/13/"
  },
  {
    "index": 9,
    "sourcePoint": 58,
    "phrase": "spiritual things with spiritual",
    "expectedReference": "1Co 2:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1co/2/13/"
  },
  {
    "index": 10,
    "sourcePoint": 63,
    "phrase": "joined unto the lord",
    "expectedReference": "1Co 6:17",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1co/6/17/"
  },
  {
    "index": 11,
    "sourcePoint": 68,
    "phrase": "pray with the spirit",
    "expectedReference": "1Co 14:15",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1co/14/15/"
  },
  {
    "index": 12,
    "sourcePoint": 69,
    "phrase": "sing with the spirit",
    "expectedReference": "1Co 14:15",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1co/14/15/"
  },
  {
    "index": 13,
    "sourcePoint": 70,
    "phrase": "comforteth us in all our tribulation",
    "expectedReference": "2Co 1:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/1/4/"
  },
  {
    "index": 14,
    "sourcePoint": 71,
    "phrase": "all the promises of God in him",
    "expectedReference": "2Co 1:20",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/1/20/"
  },
  {
    "index": 15,
    "sourcePoint": 77,
    "phrase": "causeth us to triumph in Christ",
    "expectedReference": "2Co 2:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/2/14/"
  },
  {
    "index": 16,
    "sourcePoint": 82,
    "phrase": "the light of the knowledge of the glory of god",
    "expectedReference": "2Co 4:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/4/6/"
  },
  {
    "index": 17,
    "sourcePoint": 90,
    "phrase": "cleanse ourselves from all filthiness of the flesh",
    "expectedReference": "2Co 7:1",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/7/1/"
  },
  {
    "index": 18,
    "sourcePoint": 101,
    "phrase": "hearts crying abba father",
    "expectedReference": "Gal 4:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/gal/4/6/"
  },
  {
    "index": 19,
    "sourcePoint": 102,
    "phrase": "children of promise",
    "expectedReference": "Gal 4:28",
    "expectedUrl": "https://www.blueletterbible.org/kjv/gal/4/28/"
  },
  {
    "index": 20,
    "sourcePoint": 104,
    "phrase": "wait for the hope of righteousness",
    "expectedReference": "Gal 5:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/gal/5/5/"
  },
  {
    "index": 21,
    "sourcePoint": 112,
    "phrase": "revelation in the knowledge of him",
    "expectedReference": "Eph 1:17",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/1/17/"
  },
  {
    "index": 22,
    "sourcePoint": 117,
    "phrase": "made us sit together in heavenly places in Christ Jesus",
    "expectedReference": "Eph 2:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/2/6/"
  },
  {
    "index": 23,
    "sourcePoint": 120,
    "phrase": "holy temple in the lord",
    "expectedReference": "Eph 2:21",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/2/21/"
  },
  {
    "index": 24,
    "sourcePoint": 121,
    "phrase": "his holy apostles",
    "expectedReference": "Eph 3:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/5/"
  },
  {
    "index": 25,
    "sourcePoint": 128,
    "phrase": "grounded in love",
    "expectedReference": "Eph 3:17",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/17/"
  },
  {
    "index": 26,
    "sourcePoint": 131,
    "phrase": "do exceeding abundantly above all that we ask or think",
    "expectedReference": "Eph 3:20",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/20/"
  },
  {
    "index": 27,
    "sourcePoint": 135,
    "phrase": "unto the edifying of itself in love",
    "expectedReference": "Eph 4:16",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/4/16/"
  },
  {
    "index": 28,
    "sourcePoint": 139,
    "phrase": "in all goodness",
    "expectedReference": "Eph 5:9",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/5/9/"
  },
  {
    "index": 29,
    "sourcePoint": 148,
    "phrase": "he which hath begun a good work in you",
    "expectedReference": "Phl 1:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/1/6/"
  },
  {
    "index": 30,
    "sourcePoint": 149,
    "phrase": "that your love may abound yet more",
    "expectedReference": "Phl 1:9",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/1/9/"
  },
  {
    "index": 31,
    "sourcePoint": 150,
    "phrase": "approve things that are excellent",
    "expectedReference": "Phl 1:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/1/10/"
  },
  {
    "index": 32,
    "sourcePoint": 151,
    "phrase": "without offence till the day of christ",
    "expectedReference": "Phl 1:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/1/10/"
  },
  {
    "index": 33,
    "sourcePoint": 157,
    "phrase": "among whom ye shine as lights in the world",
    "expectedReference": "Phl 2:15",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/2/15/"
  },
  {
    "index": 34,
    "sourcePoint": 161,
    "phrase": "press toward the mark",
    "expectedReference": "Phl 3:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/3/14/"
  },
  {
    "index": 35,
    "sourcePoint": 168,
    "phrase": "be filled with the knowledge of his will",
    "expectedReference": "Col 1:9",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/9/"
  },
  {
    "index": 36,
    "sourcePoint": 169,
    "phrase": "walk worthy of the lord",
    "expectedReference": "Col 1:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/10/"
  },
  {
    "index": 37,
    "sourcePoint": 170,
    "phrase": "strengthened with all might",
    "expectedReference": "Col 1:11",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/11/"
  },
  {
    "index": 38,
    "sourcePoint": 171,
    "phrase": "delivered us from the power of darkness",
    "expectedReference": "Col 1:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/13/"
  },
  {
    "index": 39,
    "sourcePoint": 172,
    "phrase": "translated us into the kingdom of his dear son",
    "expectedReference": "Col 1:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/13/"
  },
  {
    "index": 40,
    "sourcePoint": 175,
    "phrase": "unreproveable in his sight",
    "expectedReference": "Col 1:22",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/22/"
  },
  {
    "index": 41,
    "sourcePoint": 186,
    "phrase": "walk in wisdom",
    "expectedReference": "Col 4:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/4/5/"
  },
  {
    "index": 42,
    "sourcePoint": 188,
    "phrase": "your work of faith",
    "expectedReference": "1Th 1:3",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1th/1/3/"
  },
  {
    "index": 43,
    "sourcePoint": 197,
    "phrase": "in every good word",
    "expectedReference": "2Th 2:17",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2th/2/17/"
  },
  {
    "index": 44,
    "sourcePoint": 198,
    "phrase": "if ye stand fast in the Lord",
    "expectedReference": "1Th 3:8",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1th/3/8/"
  },
  {
    "index": 45,
    "sourcePoint": 203,
    "phrase": "abstain from all appearance of evil",
    "expectedReference": "1Th 5:22",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1th/5/22/"
  },
  {
    "index": 46,
    "sourcePoint": 204,
    "phrase": "be preserved blameless",
    "expectedReference": "1Th 5:23",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1th/5/23/"
  },
  {
    "index": 47,
    "sourcePoint": 207,
    "phrase": "he who now letteth will let",
    "expectedReference": "2Th 2:7",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2th/2/7/"
  },
  {
    "index": 48,
    "sourcePoint": 208,
    "phrase": "to the obtaining of the glory of our Lord Jesus Christ",
    "expectedReference": "2Th 2:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2th/2/14/"
  },
  {
    "index": 49,
    "sourcePoint": 209,
    "phrase": "good hope through grace",
    "expectedReference": "2Th 2:16",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2th/2/16/"
  },
  {
    "index": 50,
    "sourcePoint": 210,
    "phrase": "direct your hearts into the love of God",
    "expectedReference": "2Th 3:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2th/3/5/"
  },
  {
    "index": 51,
    "sourcePoint": 211,
    "phrase": "charity out of a pure heart",
    "expectedReference": "1Ti 1:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1ti/1/5/"
  },
  {
    "index": 52,
    "sourcePoint": 221,
    "phrase": "nourished up in the words of faith",
    "expectedReference": "1Ti 4:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1ti/4/6/"
  },
  {
    "index": 53,
    "sourcePoint": 227,
    "phrase": "follow after righteousness, godliness",
    "expectedReference": "1Ti 6:11",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1ti/6/11/"
  },
  {
    "index": 54,
    "sourcePoint": 228,
    "phrase": "fight the good fight of faith",
    "expectedReference": "1Ti 6:12",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1ti/6/12/"
  },
  {
    "index": 55,
    "sourcePoint": 230,
    "phrase": "god hath not given us the spirit of fear",
    "expectedReference": "2Ti 1:7",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/1/7/"
  },
  {
    "index": 56,
    "sourcePoint": 232,
    "phrase": "be strong in the grace that is in christ jesus",
    "expectedReference": "2Ti 2:1",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/2/1/"
  },
  {
    "index": 57,
    "sourcePoint": 233,
    "phrase": "to faithful men",
    "expectedReference": "2Ti 2:2",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/2/2/"
  },
  {
    "index": 58,
    "sourcePoint": 237,
    "phrase": "the foundation of God standeth sure",
    "expectedReference": "2Ti 2:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/2/19/"
  },
  {
    "index": 59,
    "sourcePoint": 238,
    "phrase": "be gentle unto all men",
    "expectedReference": "2Ti 2:24",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/2/24/"
  },
  {
    "index": 60,
    "sourcePoint": 238,
    "phrase": "in meekness instructing those that oppose themselves",
    "expectedReference": "2Ti 2:25",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/2/25/"
  },
  {
    "index": 61,
    "sourcePoint": 242,
    "phrase": "that the aged men be sober, grave, temperate",
    "expectedReference": "Tit 2:2",
    "expectedUrl": "https://www.blueletterbible.org/kjv/tit/2/2/"
  },
  {
    "index": 62,
    "sourcePoint": 246,
    "phrase": "the washing of regeneration",
    "expectedReference": "Tit 3:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/tit/3/5/"
  },
  {
    "index": 63,
    "sourcePoint": 8,
    "phrase": "the love of God is shed abroad in our hearts",
    "expectedReference": "Rom 5:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/5/5/"
  },
  {
    "index": 64,
    "sourcePoint": 14,
    "phrase": "raised up Christ from the dead",
    "expectedReference": "Rom 8:11",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/11/"
  },
  {
    "index": 65,
    "sourcePoint": 20,
    "phrase": "the law of the Spirit of life in Christ Jesus",
    "expectedReference": "Rom 8:2",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/2/"
  },
  {
    "index": 66,
    "sourcePoint": 21,
    "phrase": "the righteousness of the law might be fulfilled in us",
    "expectedReference": "Rom 8:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/4/"
  },
  {
    "index": 67,
    "sourcePoint": 22,
    "phrase": "they that are after the Spirit the things of the Spirit",
    "expectedReference": "Rom 8:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/5/"
  },
  {
    "index": 68,
    "sourcePoint": 28,
    "phrase": "led by the Spirit of God",
    "expectedReference": "Rom 8:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/14/"
  },
  {
    "index": 69,
    "sourcePoint": 29,
    "phrase": "the Spirit of adoption, whereby we cry, Abba, Father",
    "expectedReference": "Rom 8:15",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/15/"
  },
  {
    "index": 70,
    "sourcePoint": 30,
    "phrase": "the Spirit itself beareth witness with our spirit",
    "expectedReference": "Rom 8:16",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/16/"
  },
  {
    "index": 71,
    "sourcePoint": 32,
    "phrase": "the redemption of our body",
    "expectedReference": "Rom 8:23",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/23/"
  },
  {
    "index": 72,
    "sourcePoint": 35,
    "phrase": "whom he justified, them he also glorified",
    "expectedReference": "Rom 8:30",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/8/30/"
  },
  {
    "index": 73,
    "sourcePoint": 39,
    "phrase": "the casting away of them",
    "expectedReference": "Rom 11:15",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/11/15/"
  },
  {
    "index": 74,
    "sourcePoint": 44,
    "phrase": "put ye on the Lord Jesus Christ",
    "expectedReference": "Rom 13:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/rom/13/14/"
  },
  {
    "index": 75,
    "sourcePoint": 62,
    "phrase": "shall raise up us also",
    "expectedReference": "2Co 4:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/4/14/"
  },
  {
    "index": 76,
    "sourcePoint": 66,
    "phrase": "by one Spirit are we all baptized into one body",
    "expectedReference": "1Co 12:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1co/12/13/"
  },
  {
    "index": 77,
    "sourcePoint": 73,
    "phrase": "hath anointed us",
    "expectedReference": "2Co 1:21",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/1/21/"
  },
  {
    "index": 78,
    "sourcePoint": 84,
    "phrase": "the inward man is renewed day by day",
    "expectedReference": "2Co 4:16",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/4/16/"
  },
  {
    "index": 79,
    "sourcePoint": 90,
    "phrase": "perfecting holiness in the fear of God",
    "expectedReference": "2Co 7:1",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/7/1/"
  },
  {
    "index": 80,
    "sourcePoint": 92,
    "phrase": "God is able to make all grace abound toward you",
    "expectedReference": "2Co 9:8",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2co/9/8/"
  },
  {
    "index": 81,
    "sourcePoint": 110,
    "phrase": "who hath blessed us with all spiritual blessings in heavenly places in Christ",
    "expectedReference": "Eph 1:3",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/1/3/"
  },
  {
    "index": 82,
    "sourcePoint": 111,
    "phrase": "sealed with that holy Spirit of promise",
    "expectedReference": "Eph 1:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/1/13/"
  },
  {
    "index": 83,
    "sourcePoint": 116,
    "phrase": "the working of his mighty power",
    "expectedReference": "Eph 1:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/1/19/"
  },
  {
    "index": 84,
    "sourcePoint": 124,
    "phrase": "the manifold wisdom of God",
    "expectedReference": "Eph 3:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/10/"
  },
  {
    "index": 85,
    "sourcePoint": 125,
    "phrase": "access with confidence",
    "expectedReference": "Eph 3:12",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/12/"
  },
  {
    "index": 86,
    "sourcePoint": 129,
    "phrase": "may be able to comprehend with all saints",
    "expectedReference": "Eph 3:18",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/18/"
  },
  {
    "index": 87,
    "sourcePoint": 130,
    "phrase": "filled with all the fulness of God",
    "expectedReference": "Eph 3:19",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/3/19/"
  },
  {
    "index": 88,
    "sourcePoint": 133,
    "phrase": "he gave some apostles",
    "expectedReference": "Eph 4:11",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/4/11/"
  },
  {
    "index": 89,
    "sourcePoint": 136,
    "phrase": "put off concerning the former conversation the old man",
    "expectedReference": "Eph 4:22",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/4/22/"
  },
  {
    "index": 90,
    "sourcePoint": 141,
    "phrase": "giving thanks always for all things unto God",
    "expectedReference": "Eph 5:20",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/5/20/"
  },
  {
    "index": 91,
    "sourcePoint": 144,
    "phrase": "be strong in the lord",
    "expectedReference": "Eph 6:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/6/10/"
  },
  {
    "index": 92,
    "sourcePoint": 145,
    "phrase": "having done all, to stand",
    "expectedReference": "Eph 6:13",
    "expectedUrl": "https://www.blueletterbible.org/kjv/eph/6/13/"
  },
  {
    "index": 93,
    "sourcePoint": 153,
    "phrase": "let your conversation be as it becometh the gospel of Christ",
    "expectedReference": "Phl 1:27",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/1/27/"
  },
  {
    "index": 94,
    "sourcePoint": 156,
    "phrase": "let this mind be in you, which was also in Christ Jesus",
    "expectedReference": "Phl 2:5",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/2/5/"
  },
  {
    "index": 95,
    "sourcePoint": 158,
    "phrase": "holding forth the word of life; that I may rejoice in the day of Christ",
    "expectedReference": "Phl 2:16",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/2/16/"
  },
  {
    "index": 96,
    "sourcePoint": 160,
    "phrase": "the power of his resurrection",
    "expectedReference": "Phl 3:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/3/10/"
  },
  {
    "index": 97,
    "sourcePoint": 164,
    "phrase": "shall change our vile body",
    "expectedReference": "Phl 3:21",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/3/21/"
  },
  {
    "index": 98,
    "sourcePoint": 165,
    "phrase": "Rejoice in the Lord alway",
    "expectedReference": "Phl 4:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phl/4/4/"
  },
  {
    "index": 99,
    "sourcePoint": 167,
    "phrase": "your love in the Spirit",
    "expectedReference": "Col 1:8",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/8/"
  },
  {
    "index": 100,
    "sourcePoint": 174,
    "phrase": "by him all things consist",
    "expectedReference": "Col 1:17",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/1/17/"
  },
  {
    "index": 101,
    "sourcePoint": 179,
    "phrase": "seek those things which are above",
    "expectedReference": "Col 3:1",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/3/1/"
  },
  {
    "index": 102,
    "sourcePoint": 184,
    "phrase": "whatsoever ye do, do it heartily, as to the Lord",
    "expectedReference": "Col 3:23",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/3/23/"
  },
  {
    "index": 103,
    "sourcePoint": 184,
    "phrase": "of the Lord ye shall receive the reward of the inheritance",
    "expectedReference": "Col 3:24",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/3/24/"
  },
  {
    "index": 104,
    "sourcePoint": 185,
    "phrase": "that I may make it manifest, as I ought to speak",
    "expectedReference": "Col 4:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/4/4/"
  },
  {
    "index": 105,
    "sourcePoint": 187,
    "phrase": "speech be alway with grace, seasoned with salt",
    "expectedReference": "Col 4:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/col/4/6/"
  },
  {
    "index": 106,
    "sourcePoint": 189,
    "phrase": "knowing, brethren beloved, your election of God",
    "expectedReference": "1Th 1:4",
    "expectedUrl": "https://www.blueletterbible.org/kjv/1th/1/4/"
  },
  {
    "index": 107,
    "sourcePoint": 190,
    "phrase": "immortality to light through the gospel",
    "expectedReference": "2Ti 1:10",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/1/10/"
  },
  {
    "index": 108,
    "sourcePoint": 229,
    "phrase": "stir up the gift of God, which is in thee",
    "expectedReference": "2Ti 1:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/1/6/"
  },
  {
    "index": 109,
    "sourcePoint": 231,
    "phrase": "the Holy Ghost which dwelleth in us",
    "expectedReference": "2Ti 1:14",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/1/14/"
  },
  {
    "index": 110,
    "sourcePoint": 239,
    "phrase": "in the last days perilous times shall come",
    "expectedReference": "2Ti 3:1",
    "expectedUrl": "https://www.blueletterbible.org/kjv/2ti/3/1/"
  },
  {
    "index": 111,
    "sourcePoint": 243,
    "phrase": "in all things shewing thyself a pattern of good works",
    "expectedReference": "Tit 2:7",
    "expectedUrl": "https://www.blueletterbible.org/kjv/tit/2/7/"
  },
  {
    "index": 112,
    "sourcePoint": 244,
    "phrase": "teaching us that denying ungodliness",
    "expectedReference": "Tit 2:12",
    "expectedUrl": "https://www.blueletterbible.org/kjv/tit/2/12/"
  },
  {
    "index": 113,
    "sourcePoint": 247,
    "phrase": "that they which have believed in God might be careful to maintain good works",
    "expectedReference": "Tit 3:8",
    "expectedUrl": "https://www.blueletterbible.org/kjv/tit/3/8/"
  },
  {
    "index": 114,
    "sourcePoint": 248,
    "phrase": "communication of thy faith may become effectual",
    "expectedReference": "Phm 1:6",
    "expectedUrl": "https://www.blueletterbible.org/kjv/phm/1/6/"
  }
];

test('all 114 controlling DIRECT phrases route to their live-validated unique KJV verse', async ({ extensionWorker }) => {
  test.setTimeout(120000);
  const result = await extensionWorker.evaluate(async cases => {
    const originalOpen = openBlbDestination;
    const originalMultiVerse = openBlbMultiVerseRefs;
    const destinations = [];
    const multiVerseCalls = [];
    const errors = [];
    openBlbDestination = async (url, activeIfNew, activateExisting) => {
      destinations.push({ url, activeIfNew, activateExisting });
    };
    openBlbMultiVerseRefs = async (...args) => {
      multiVerseCalls.push(args);
      return { ok:true };
    };
    try {
      for (const item of cases) {
        try {
          await openSelectedPdfBibleRefs(item.phrase, {
            activeIfNew:true,
            activateExisting:true
          });
        } catch (error) {
          errors.push({ index:item.index, phrase:item.phrase, error:String(error?.message || error) });
        }
      }
      return { destinations, multiVerseCalls, errors };
    } finally {
      openBlbDestination = originalOpen;
      openBlbMultiVerseRefs = originalMultiVerse;
    }
  }, CONTROLLING_114_DIRECT_CASES);

  expect(result.errors, JSON.stringify(result.errors, null, 2)).toEqual([]);
  expect(result.multiVerseCalls, 'DIRECT phrases must not be sent to MultiVerse').toEqual([]);
  expect(result.destinations).toHaveLength(CONTROLLING_114_DIRECT_CASES.length);

  const mismatches = CONTROLLING_114_DIRECT_CASES.flatMap((item, index) => {
    const actual = result.destinations[index];
    if (actual?.url === item.expectedUrl &&
        actual.activeIfNew === true &&
        actual.activateExisting === true) return [];
    return [{
      index:item.index,
      sourcePoint:item.sourcePoint,
      phrase:item.phrase,
      expectedReference:item.expectedReference,
      expectedUrl:item.expectedUrl,
      actual
    }];
  });
  expect(mismatches, JSON.stringify(mismatches, null, 2)).toEqual([]);
});

test('profile 31 fresh-worker cold and warm paragraph classification samples', async () => {
  test.skip(process.env.BLB_CLASSIFICATION_REPEAT_PROFILE !== '1',
    'repeatability profile runs only in its dedicated performance workflow');
  test.setTimeout(15 * 60 * 1000);
  const sampleCount = Number(process.env.BLB_CLASSIFICATION_REPEAT_SAMPLES || 31);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) throw new Error('Sample count must be at least 11');
  const extensionPath = path.resolve(process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension'));
  const outputPath = path.resolve(process.env.BLB_CLASSIFICATION_REPEAT_OUTPUT || path.join(__dirname, '../../test-results/paragraph-classification-repeatability.jsonl'));
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-classification-repeatability-'));
  const source = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';
  const names = [
    'ensureKjvVerseEntriesLoaded','ensureKjvWordVerseIndexLoaded','ensureKjvVerseCorpusLoaded',
    'ensureKjvPhraseIndexLoaded','fetchPackagedGzipJson','extractBibleRefsFromSelectedTextUncached',
    'findKjvVerseRangeForSelection','getKjvVerseTextForSelectionRef','removeKjvVerseTextFromSelection',
    'removeQuotedTextFromSelection','extractKjvPassageSearchQuery','residualPhraseExistsInCorpus',
    'decodeKjvResidualWordVerseIndexes','hasSortedKjvVerseIndex','residualPhraseDefinitelyAbsent',
    'isGeneratedKjvPhraseCandidate','isKjvScannerCandidate','findExactKjvPhraseInLoadedCorpus','longestCommonKjvPassage'
  ];
  const median = values => {
    const sorted = [...values].sort((a,b)=>a-b);
    return sorted[Math.floor(sorted.length/2)];
  };
  const p95 = values => {
    const sorted = [...values].sort((a,b)=>a-b);
    return sorted[Math.max(0,Math.ceil(sorted.length*0.95)-1)];
  };
  fs.mkdirSync(path.dirname(outputPath),{recursive:true});
  fs.writeFileSync(outputPath,'');
  const samples=[];
  try {
    for(let sample=1;sample<=sampleCount;sample++){
      const context=await chromium.launchPersistentContext(path.join(tempRoot,'profile-'+sample),{
        channel:'chromium',headless:true,
        args:['--headless=new','--disable-extensions-except='+extensionPath,'--load-extension='+extensionPath,'--no-first-run','--no-default-browser-check']
      });
      try{
        let [worker]=context.serviceWorkers();
        if(!worker) worker=await context.waitForEvent('serviceworker',{timeout:20000});
        const record=await worker.evaluate(async({source,names,sample})=>{
          const originals=new Map();
          let metrics={};
          let genericMetrics={};
          const reset=()=>{
            metrics=Object.fromEntries(names.map(name=>[name,{calls:0,totalMs:0,maxMs:0,byAsset:{}}]));
            genericMetrics={discoveryMs:0,qualificationMs:0,discoveryCalls:0,qualificationCalls:0,diagnostics:null};
          };
          const record=(name,started,args)=>{
            const item=metrics[name]; if(!item)return;
            item.calls++;
            const elapsed=performance.now()-started;
            item.totalMs+=elapsed; item.maxMs=Math.max(item.maxMs,elapsed);
            if(name==='fetchPackagedGzipJson'){
              const asset=String(args?.[0]||'unknown');
              const current=item.byAsset[asset]||{calls:0,totalMs:0,maxMs:0};
              current.calls++; current.totalMs+=elapsed; current.maxMs=Math.max(current.maxMs,elapsed);
              item.byAsset[asset]=current;
            }
          };
          for(const name of names){
            const original=globalThis[name]; if(typeof original!=='function')continue;
            originals.set(name,original);
            globalThis[name]=function(...args){
              const started=performance.now(); let result;
              try{result=original.apply(this,args);}catch(error){record(name,started,args);throw error;}
              if(result&&typeof result.then==='function')return result.finally(()=>record(name,started,args));
              record(name,started,args); return result;
            };
          }
          const discoveryModule=globalThis.BLBGenericClauseDiscovery;
          const originalDiscover=discoveryModule?.discoverGenericClauseCandidates;
          const originalQualify=discoveryModule?.qualifyCriteriaTerms;
          if(typeof originalDiscover==='function'){
            discoveryModule.discoverGenericClauseCandidates=async(...args)=>{
              const started=performance.now();
              genericMetrics.discoveryCalls++;
              try{
                const result=await originalDiscover(...args);
                genericMetrics.discoveryMs+=performance.now()-started;
                genericMetrics.diagnostics=result?.diagnostics||null;
                return result;
              }catch(error){
                genericMetrics.discoveryMs+=performance.now()-started;
                throw error;
              }
            };
          }
          if(typeof originalQualify==='function'){
            discoveryModule.qualifyCriteriaTerms=async(...args)=>{
              const started=performance.now();
              genericMetrics.qualificationCalls++;
              try{return await originalQualify(...args);}
              finally{genericMetrics.qualificationMs+=performance.now()-started;}
            };
          }
          const corpus=()=>({
            verseEntriesLoaded:Array.isArray(globalThis.KJV_CORPUS_VERSES),
            wordVerseIndexLoaded:!!globalThis.KJV_CORPUS_WORD_VERSE_INDEX,
            phraseIndexLoaded:typeof KJV_CORPUS_PHRASE_INDEX!=='undefined'&&!!KJV_CORPUS_PHRASE_INDEX
          });
          const run=async()=>{
            reset(); const started=performance.now();
            const result=await classifySelectionForBlb(source);
            return {
              durationMs:Number((performance.now()-started).toFixed(3)),
              result:{valid:!!result?.valid,type:String(result?.type||''),referenceCount:Array.isArray(result?.refs)?result.refs.length:0},
              metrics:JSON.parse(JSON.stringify(metrics)),
              genericMetrics:JSON.parse(JSON.stringify(genericMetrics)),
              corpusState:corpus()
            };
          };
          const before=corpus();
          try{return {sample,before,cold:await run(),warm:await run(),wrappedFunctions:[...originals.keys()]};}
          finally{
            for(const [name,original] of originals)globalThis[name]=original;
            if(discoveryModule&&typeof originalDiscover==='function')discoveryModule.discoverGenericClauseCandidates=originalDiscover;
            if(discoveryModule&&typeof originalQualify==='function')discoveryModule.qualifyCriteriaTerms=originalQualify;
          }
        },{source,names,sample});
        expect(record.before.verseEntriesLoaded,'fresh worker must begin without verse entries').toBe(false);
        expect(record.before.wordVerseIndexLoaded,'fresh worker must begin without word-to-verse index').toBe(false);
        expect(record.cold.result.valid).toBe(true);
        expect(record.cold.result.referenceCount).toBe(2);
        expect(record.warm.result.valid).toBe(true);
        expect(record.warm.result.referenceCount).toBe(2);
        expect(record.cold.corpusState.verseEntriesLoaded).toBe(true);
        expect(record.cold.corpusState.wordVerseIndexLoaded).toBe(true);
        expect(record.cold.corpusState.phraseIndexLoaded,'phrase index should remain unloaded').toBe(false);
        samples.push(record);
        fs.appendFileSync(outputPath,JSON.stringify(record)+'\n');
        console.log('BLB_CLASSIFICATION_REPEAT_SAMPLE '+JSON.stringify({
          sample,coldMs:record.cold.durationMs,warmMs:record.warm.durationMs,
          assets:record.cold.metrics.fetchPackagedGzipJson?.byAsset||{}
        }));
      }finally{await context.close();}
    }
    const report={
      scenario:'31 fresh extension service workers; mixed-reference paragraph classification; first call cold, immediate second call warm',
      samples:samples.length,
      cold:{medianMs:Number(median(samples.map(x=>x.cold.durationMs)).toFixed(3)),p95Ms:Number(p95(samples.map(x=>x.cold.durationMs)).toFixed(3))},
      warm:{medianMs:Number(median(samples.map(x=>x.warm.durationMs)).toFixed(3)),p95Ms:Number(p95(samples.map(x=>x.warm.durationMs)).toFixed(3))},
      medianColdByPhase:names.map(name=>({
        phase:name,
        medianMs:Number(median(samples.map(x=>x.cold.metrics[name]?.totalMs||0)).toFixed(3)),
        medianCalls:median(samples.map(x=>x.cold.metrics[name]?.calls||0))
      })).filter(x=>x.medianMs>0||x.medianCalls>0).sort((a,b)=>b.medianMs-a.medianMs),
      genericDiscovery:{
        medianMs:Number(median(samples.map(x=>x.cold.genericMetrics.discoveryMs||0)).toFixed(3)),
        medianQualificationMs:Number(median(samples.map(x=>x.cold.genericMetrics.qualificationMs||0)).toFixed(3)),
        medianEvaluatedClauses:median(samples.map(x=>x.cold.genericMetrics.diagnostics?.evaluatedClauseCount||0)),
        medianGrammaticalClauses:median(samples.map(x=>x.cold.genericMetrics.diagnostics?.grammaticalClauseCount||0)),
        medianRelevantClauses:median(samples.map(x=>x.cold.genericMetrics.diagnostics?.kjvRelevantClauseCount||0)),
        medianRetainedClauses:median(samples.map(x=>x.cold.genericMetrics.diagnostics?.retainedClauseCount||0))
      },
      medianColdAssetLoads:[...new Set(samples.flatMap(x=>Object.keys(x.cold.metrics.fetchPackagedGzipJson?.byAsset||{})))].map(asset=>({
        asset,medianMs:Number(median(samples.map(x=>x.cold.metrics.fetchPackagedGzipJson?.byAsset?.[asset]?.totalMs||0)).toFixed(3))
      })).sort((a,b)=>b.medianMs-a.medianMs)
    };
    fs.appendFileSync(outputPath,JSON.stringify({summary:report})+'\n');
    console.log('BLB_CLASSIFICATION_REPEAT_SUMMARY '+JSON.stringify(report));
    expect(samples).toHaveLength(sampleCount);
  }finally{fs.rmSync(tempRoot,{recursive:true,force:true});}
});



test('profiles normalized KJV verse corpus JSON versus compact TSV representation', async ({ extensionWorker }, testInfo) => {
  test.setTimeout(120000);
  const profile = await extensionWorker.evaluate(async () => {
    await ensureKjvVerseEntriesLoaded();
    const corpus = self.KJV_CORPUS_VERSES;
    if (!Array.isArray(corpus) || corpus.length !== 31102) {
      throw new Error('Expected the complete normalized KJV verse corpus before format comparison');
    }
    const baselineText = JSON.stringify(corpus);
    const candidateText = corpus.map(entry => entry.join('\t')).join('\n') + '\n';
    if (candidateText.includes('\r')) throw new Error('TSV candidate unexpectedly contains carriage returns');
    for (const entry of corpus) {
      if (String(entry[3]).includes('\t') || String(entry[3]).includes('\n')) {
        throw new Error('A normalized verse contains a TSV delimiter');
      }
    }

    const compress = async text => new Response(
      new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
    ).arrayBuffer();
    const baselineCompressed = await compress(baselineText);
    const candidateCompressed = await compress(candidateText);

    const decode = async compressed => new Response(
      new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).text();
    const parseJson = text => JSON.parse(text);
    const parseTsv = text => {
      const entries = [];
      let offset = 0;
      while (offset < text.length) {
        const lineEnd = text.indexOf('\n', offset);
        if (lineEnd < 0) throw new Error('TSV corpus ended without a terminating newline');
        const first = text.indexOf('\t', offset);
        const second = text.indexOf('\t', first + 1);
        const third = text.indexOf('\t', second + 1);
        if (first < 0 || second < 0 || third < 0 || third >= lineEnd) {
          throw new Error('Malformed TSV verse record at entry ' + entries.length);
        }
        entries.push([
          Number(text.slice(offset, first)),
          Number(text.slice(first + 1, second)),
          Number(text.slice(second + 1, third)),
          text.slice(third + 1, lineEnd)
        ]);
        offset = lineEnd + 1;
      }
      return entries;
    };
    const assertEquivalent = (actual, label) => {
      if (!Array.isArray(actual) || actual.length !== corpus.length) {
        throw new Error(label + ' produced an unexpected verse count');
      }
      for (let index = 0; index < corpus.length; index++) {
        const expected = corpus[index], found = actual[index];
        if (!Array.isArray(found) || found.length !== 4 ||
            found[0] !== expected[0] || found[1] !== expected[1] ||
            found[2] !== expected[2] || found[3] !== expected[3]) {
          throw new Error(label + ' differs from canonical verse entry ' + index);
        }
      }
    };

    // Warm both code paths before alternating paired observations.
    for (let i = 0; i < 2; i++) {
      parseJson(await decode(baselineCompressed));
      parseTsv(await decode(candidateCompressed));
    }
    const samples = [];
    for (let repetition = 1; repetition <= 15; repetition++) {
      const run = async (format, compressed) => {
        const started = performance.now();
        const decodeStarted = performance.now();
        const text = await decode(compressed);
        const decodeMs = performance.now() - decodeStarted;
        const parseStarted = performance.now();
        const entries = format === 'json' ? parseJson(text) : parseTsv(text);
        const parseMs = performance.now() - parseStarted;
        const totalMs = performance.now() - started;
        assertEquivalent(entries, format);
        return {
          totalMs,
          decompressAndDecodeMs: decodeMs,
          parseAndConstructMs: parseMs
        };
      };
      const jsonFirst = repetition % 2 === 1;
      const first = jsonFirst
        ? await run('json', baselineCompressed)
        : await run('tsv', candidateCompressed);
      const second = jsonFirst
        ? await run('tsv', candidateCompressed)
        : await run('json', baselineCompressed);
      samples.push({
        repetition,
        json: jsonFirst ? first : second,
        tsv: jsonFirst ? second : first
      });
    }
    const median = values => {
      const sorted = [...values].sort((a,b) => a-b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    const summarize = key => ({
      medianTotalMs: Number(median(samples.map(x => x[key].totalMs)).toFixed(3)),
      medianDecompressAndDecodeMs: Number(median(samples.map(x => x[key].decompressAndDecodeMs)).toFixed(3)),
      medianParseAndConstructMs: Number(median(samples.map(x => x[key].parseAndConstructMs)).toFixed(3))
    });
    return {
      scenario: 'Chromium extension service worker; in-memory generated representations; 2 warmups + 15 alternating paired samples',
      verseCount: corpus.length,
      canonicalEntryShape: '[bookNumber, chapter, verse, normalizedText]',
      formats: {
        json: {
          rawUtf8Bytes: new TextEncoder().encode(baselineText).byteLength,
          gzipBytes: baselineCompressed.byteLength,
          ...summarize('json')
        },
        tsv: {
          rawUtf8Bytes: new TextEncoder().encode(candidateText).byteLength,
          gzipBytes: candidateCompressed.byteLength,
          ...summarize('tsv')
        }
      },
      exactEntryEquality: true,
      samples,
      limitations: [
        'Compression time is not included in load timings; gzip sizes are measured from CompressionStream output.',
        'The TSV candidate is reconstructed into the exact existing four-element array shape before comparison.',
        'This is a Chromium CI representation experiment, not a production-device or JavaScript heap-memory benchmark.',
        'No packaged asset, runtime loader, KJV data, or production behavior is changed.'
      ]
    };
  });

  expect(profile.verseCount).toBe(31102);
  expect(profile.exactEntryEquality).toBe(true);
  expect(profile.formats.json.gzipBytes).toBeGreaterThan(0);
  expect(profile.formats.tsv.gzipBytes).toBeGreaterThan(0);
  const output = JSON.stringify(profile, null, 2);
  const profilePath = path.resolve(process.cwd(), 'test-results/kjv-verse-corpus-format-ab-profile.json');
  fs.mkdirSync(path.dirname(profilePath), {recursive:true});
  fs.writeFileSync(profilePath, output + '\n');
  expect(JSON.parse(fs.readFileSync(profilePath, 'utf8'))).toEqual(profile);
  await testInfo.attach('kjv-verse-corpus-format-ab-profile.json', {
    body:Buffer.from(output),
    contentType:'application/json'
  });
});


const SELECTION = 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.';

test('profiles the complete mixed-reference selection action through first BLB tab creation', async ({
  page, extensionStorage, extensionWorker
}, testInfo) => {
  test.setTimeout(90000);
  await extensionStorage.set({ masterEnabled: true });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.bringToFront();

  const tabId = await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs.find(item => new URL(item.url || '').hostname === 'example.com');
    if (!tab?.id) throw new Error('The active example.com content-script tab was not found');
    return tab.id;
  });

  const profile = await extensionWorker.evaluate(async ({ tabId, selection, condition }) => {
    const originals = new Map();
    const timings = {};
    const matchLookupCalls = [];
    let criteriaQuery = '';
    let multiVerseReferenceCount = 0;
    const stateBefore = {
      verseEntriesLoaded: Array.isArray(self.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!self.KJV_CORPUS_WORD_VERSE_INDEX,
      phraseIndexLoaded: typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
    };
    if (stateBefore.verseEntriesLoaded || stateBefore.wordVerseIndexLoaded) {
      throw new Error('The end-to-end profile requires a fresh, unloaded extension worker');
    }

    const round = value => Number(value.toFixed(3));
    const names = [
      'openSharedSelectionAction',
      'openSelectedPdfBibleRefs',
      'ensureKjvVerseEntriesLoaded',
      'ensureKjvWordVerseIndexLoaded',
      'ensureKjvVerseCorpusLoaded',
      'extractKjvPassageSearchQuery',
      'findSingleKjvCriteriaQueryMatch',
      'openBlbMultiVerseRefs',
      'openKjvCriteriaQueryDestination',
      'openBlbDestination'
    ];
    for (const name of names) {
      const original = globalThis[name];
      if (typeof original !== 'function') continue;
      originals.set(name, original);
      globalThis[name] = async function (...args) {
        const started = performance.now();
        try {
          const result = await original.apply(this, args);
          if (name === 'openKjvCriteriaQueryDestination') criteriaQuery = String(args[0] || '');
          if (name === 'openBlbMultiVerseRefs') {
            multiVerseReferenceCount = Array.isArray(args[0]) ? args[0].length : 0;
          }
          return result;
        } finally {
          const item = timings[name] || { calls: 0, totalMs: 0, maxMs: 0 };
          const elapsed = performance.now() - started;
          if (name === 'findSingleKjvCriteriaQueryMatch') matchLookupCalls.push({query:String(args[0] || ''), durationMs:round(elapsed)});
          item.calls++;
          item.totalMs += elapsed;
          item.maxMs = Math.max(item.maxMs, elapsed);
          timings[name] = item;
        }
      };
    }

    const beforeTabs = await chrome.tabs.query({});
    const beforeIds = new Set(beforeTabs.map(tab => tab.id));
    const apiTimings = {};
    const apiOriginals = [];
    const instrumentApi = (target, method, label) => {
      if (!target || typeof target[method] !== 'function') return;
      const original = target[method];
      apiOriginals.push({target, method, original});
      target[method] = function (...args) {
        const started = performance.now();
        const callsite = String(new Error().stack || '').split('\\n').slice(2, 7);
        let result;
        try { result = original.apply(this, args); }
        catch (error) {
          const item = apiTimings[label] || {calls:0,totalMs:0,maxMs:0,samples:[]};
          const durationMs = round(performance.now()-started);
          item.calls++; item.totalMs += durationMs; item.maxMs = Math.max(item.maxMs,durationMs);
          item.samples.push({durationMs,failed:true,callsite}); apiTimings[label]=item;
          throw error;
        }
        if (result && typeof result.then === 'function') {
          return result.finally(() => {
            const item = apiTimings[label] || {calls:0,totalMs:0,maxMs:0,samples:[]};
            const durationMs = round(performance.now()-started);
            item.calls++; item.totalMs += durationMs; item.maxMs = Math.max(item.maxMs,durationMs);
            item.samples.push({durationMs,callsite}); apiTimings[label]=item;
          });
        }
        const item = apiTimings[label] || {calls:0,totalMs:0,maxMs:0,samples:[]};
        const durationMs = round(performance.now()-started);
        item.calls++; item.totalMs += durationMs; item.maxMs = Math.max(item.maxMs,durationMs);
        item.samples.push({durationMs,callsite}); apiTimings[label]=item;
        return result;
      };
    };
    for (const [areaName, area] of [['local',chrome.storage.local],['session',chrome.storage.session]]) {
      if (!area) continue;
      instrumentApi(area,'get','chrome.storage.'+areaName+'.get');
      instrumentApi(area,'set','chrome.storage.'+areaName+'.set');
    }
    for (const method of ['query','get','create','update']) {
      instrumentApi(chrome.tabs,method,'chrome.tabs.'+method);
    }
    const startedAt = performance.now();
    let response = null;
    let actionError = '';
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'ISOLATED',
        args: [selection],
        func: async text => chrome.runtime.sendMessage({
          type: 'blbSuiteOpenSelectionText',
          text,
          requestId: 'cpu-profile-' + Math.random().toString(36).slice(2),
          tabBehavior: { activeIfNew: true, activateExisting: true }
        })
      });
      response = results?.[0]?.result || null;
    } catch (error) {
      actionError = String(error);
    }
    const actionDurationMs = round(performance.now() - startedAt);
    const afterTabs = await chrome.tabs.query({});
    const newTabs = afterTabs.filter(tab => !beforeIds.has(tab.id)).map(tab => ({
      url: String(tab.url || tab.pendingUrl || ''),
      status: String(tab.status || '')
    }));
    const stateAfter = {
      verseEntriesLoaded: Array.isArray(self.KJV_CORPUS_VERSES),
      wordVerseIndexLoaded: !!self.KJV_CORPUS_WORD_VERSE_INDEX,
      phraseIndexLoaded: typeof KJV_CORPUS_PHRASE_INDEX !== 'undefined' && !!KJV_CORPUS_PHRASE_INDEX
    };

    for (const [name, original] of originals) globalThis[name] = original;
    return {
      condition,
      selection,
      actionDurationMs,
      response,
      actionError,
      criteriaQuery,
      multiVerseReferenceCount,
      matchLookupCalls,
      timings: Object.fromEntries(Object.entries(timings).map(([name, item]) => [name, {
        calls: item.calls,
        totalMs: round(item.totalMs),
        maxMs: round(item.maxMs),
        samples: item.samples
      }])),
      stateBefore,
      stateAfter,
      newTabs
    };
  }, {
    tabId,
    selection: SELECTION,
    condition: process.env.BLB_SELECTION_PROFILE_CONDITION || 'unspecified'
  });

  console.log('BLB_FULL_SELECTION_ACTION_PROFILE ' + JSON.stringify(profile));
  expect(profile.actionError).toBe('');
  expect(profile.response?.ok).toBe(true);
  expect(profile.multiVerseReferenceCount).toBeGreaterThanOrEqual(2);
  expect(profile.criteriaQuery.length).toBeGreaterThan(0);
  expect(profile.timings.openSelectedPdfBibleRefs?.calls).toBeGreaterThan(0);
  expect(profile.timings.openBlbMultiVerseRefs?.calls).toBeGreaterThan(0);
  expect(profile.timings.openKjvCriteriaQueryDestination?.calls).toBeGreaterThan(0);
  expect(profile.newTabs.length).toBeGreaterThan(0);
  expect(profile.newTabs.some(tab => /blueletterbible\.org/i.test(tab.url) || /multiverse-post\.html/i.test(tab.url))).toBe(true);
  expect(profile.stateAfter.verseEntriesLoaded).toBe(true);
  expect(profile.stateAfter.wordVerseIndexLoaded).toBe(true);
  expect(profile.stateAfter.phraseIndexLoaded).toBe(false);

  const outputPath = process.env.BLB_SELECTION_PROFILE_OUTPUT;
  if (outputPath) {
    const fs = require('node:fs');
    const path = require('node:path');
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.appendFileSync(outputPath, JSON.stringify(profile) + '\n');
    await testInfo.attach('full-selection-action-profile.json', {
      body: Buffer.from(JSON.stringify(profile, null, 2)),
      contentType: 'application/json'
    });
  }
});


test('profiles MultiVerse handoff internals through extension tab reservation', async ({
  page, extensionStorage, extensionWorker
}, testInfo) => {
  test.setTimeout(90000);
  await extensionStorage.set({ masterEnabled: true });
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.bringToFront();

  const tabId = await extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs.find(item => new URL(item.url || '').hostname === 'example.com');
    if (!tab?.id) throw new Error('The active example.com content-script tab was not found');
    return tab.id;
  });

  const pageEvents = [];
  const capturePage = observedPage => {
    const record = { url: observedPage.url(), events: [] };
    pageEvents.push(record);
    const add = event => {
      record.url = observedPage.url();
      record.events.push({ ...event, at: Date.now() });
    };
    observedPage.on('domcontentloaded', () => add({ stage: 'domcontentloaded' }));
    observedPage.on('load', () => add({ stage: 'load' }));
    observedPage.on('console', message => {
      const value = message.text();
      const prefix = '[BLB MV timing] ';
      if (!value.startsWith(prefix)) return;
      try {
        const timing = JSON.parse(value.slice(prefix.length));
        add({ stage: 'handoff-console', timing });
      } catch (_) {
        add({ stage: 'handoff-console-unparsed', message: value });
      }
    });
  };
  page.context().on('page', capturePage);

  const profile = await extensionWorker.evaluate(async ({ tabId, selection, condition }) => {
    const originals = new Map();
    const timings = {};
    const installed = [];
    const names = [
      'openBlbMultiVerseRefs',
      'openBlbMultiVerseRefsSingleBatch',
      'openBlbDestinationByIdentity',
      'grantMultiVersePostSlot',
      'updateTrackedMultiVerseTabs',
      'getTrackedMultiVerseTabs',
      'findMatchingMultiVerseTab',
      'updateTabWithTransientRetry'
    ];
    const round = value => Number(value.toFixed(3));
    for (const name of names) {
      const original = globalThis[name];
      if (typeof original !== 'function') continue;
      originals.set(name, original);
      installed.push(name);
      globalThis[name] = async function (...args) {
        const started = performance.now();
        try {
          return await original.apply(this, args);
        } finally {
          const item = timings[name] || { calls: 0, totalMs: 0, maxMs: 0, samples: [] };
          const elapsed = performance.now() - started;
          item.calls++;
          item.totalMs += elapsed;
          item.maxMs = Math.max(item.maxMs, elapsed);
          const sample = { durationMs: round(elapsed) };
          if (name === 'getTrackedMultiVerseTabs' || name === 'grantMultiVersePostSlot' ||
              name === 'updateTrackedMultiVerseTabs') {
            sample.callsite = String(new Error().stack || '').split('\n').slice(2, 7);
          }
          item.samples.push(sample);
          timings[name] = item;
        }
      };
    }


    let response = null;
    let actionError = '';
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'ISOLATED',
        args: [selection],
        func: async text => chrome.runtime.sendMessage({
          type: 'blbSuiteOpenSelectionText',
          text,
          requestId: 'mv-handoff-profile-' + Math.random().toString(36).slice(2),
          tabBehavior: { activeIfNew: true, activateExisting: true }
        })
      });
      response = results?.[0]?.result || null;
    } catch (error) {
      actionError = String(error);
    }
    const actionDurationMs = round(performance.now() - startedAt);
    const afterTabs = await chrome.tabs.query({});
    const newTabs = afterTabs.filter(tab => !beforeIds.has(tab.id)).map(tab => ({
      id: tab.id,
      url: String(tab.url || tab.pendingUrl || ''),
      status: String(tab.status || '')
    }));
    for (const [name, original] of originals) globalThis[name] = original;

    return {
      condition,
      selection,
      actionDurationMs,
      response,
      actionError,
      installed,
      timings: Object.fromEntries(Object.entries(timings).map(([name, item]) => [name, {
        calls: item.calls,
        totalMs: round(item.totalMs),
        maxMs: round(item.maxMs),
        samples: item.samples
      }])),
      apiTimings: Object.fromEntries(Object.entries(apiTimings).map(([name,item])=>[name,{
        calls:item.calls,totalMs:round(item.totalMs),maxMs:round(item.maxMs),samples:item.samples
      }])),
      newTabs
    };
  }, {
    tabId,
    selection: 'Romans 6:23 and John 3:16 teach that the free gift is offered through Christ.',
    condition: process.env.BLB_MULTIVERSE_HANDOFF_PROFILE_CONDITION || 'unspecified'
  });

  await page.waitForTimeout(500);
  page.context().off('page', capturePage);
  profile.pageEvents = pageEvents;
  console.log('BLB_MULTIVERSE_HANDOFF_PROFILE ' + JSON.stringify(profile));

  expect(profile.actionError).toBe('');
  expect(profile.response?.ok).toBe(true);
  expect(profile.installed).toContain('openBlbMultiVerseRefsSingleBatch');
  expect(profile.installed).toContain('openBlbDestinationByIdentity');
  expect(profile.installed).toContain('grantMultiVersePostSlot');
  expect(profile.timings.openBlbMultiVerseRefsSingleBatch?.calls).toBeGreaterThan(0);
  expect(profile.timings.openBlbDestinationByIdentity?.calls).toBeGreaterThan(0);
  expect(profile.timings.grantMultiVersePostSlot?.calls).toBeGreaterThan(0);
  expect(profile.newTabs.some(tab => /multiverse-post\.html/i.test(tab.url))).toBe(true);

  const outputPath = process.env.BLB_MULTIVERSE_HANDOFF_PROFILE_OUTPUT;
  if (outputPath) {
    const fs = require('node:fs');
    const path = require('node:path');
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.appendFileSync(outputPath, JSON.stringify(profile) + '\n');
    await testInfo.attach('multiverse-handoff-profile.json', {
      body: Buffer.from(JSON.stringify(profile, null, 2)),
      contentType: 'application/json'
    });
  }
});
