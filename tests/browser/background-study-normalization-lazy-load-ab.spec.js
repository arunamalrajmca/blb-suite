const { test, expect } = require('./fixtures');
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('compares eager and first-use lazy Study normalization loading in fresh workers', async () => {
  test.skip(process.env.BLB_PROFILE_STUDY_NORMALIZATION_LAZY_AB !== '1',
    'Study normalization lazy-load A/B runs only in its dedicated performance workflow');
  test.setTimeout(20 * 60 * 1000);
  const count = Number(process.env.BLB_STUDY_NORMALIZATION_LAZY_AB_SAMPLES || 31);
  const output = path.resolve(process.env.BLB_STUDY_NORMALIZATION_LAZY_AB_OUTPUT ||
    path.join(__dirname, '../../test-results/background-study-normalization-lazy-ab.jsonl'));
  const sourcePath = path.resolve(process.env.BLB_EXTENSION_PATH || path.join(__dirname, '../../extension'));
  if (!Number.isInteger(count) || count < 11) throw new Error('Sample count must be an integer of at least 11');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blb-study-normalization-lazy-ab-'));
  const dirs = {};
  const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const fixture = [
    {id:'study-one', title:'Grace', refs:[
      {book:'Genesis',chapter:1,from:1,to:1,version:'kjv'},
      {book:'Gen',chapter:1,from:1,to:1,version:'KJV'},
      {book:'John',chapter:3,from:16,to:16,version:'kjv'}
    ], strongs:['G0001','H0002','G1','invalid'], searchTerms:[' grace ','Grace','faith'],
    notes:['jesus','the grace of god','the grace of god','  walk   by faith  ']},
    {id:'study-two', title:'Grace', refs:[{book:'Romans',chapter:5,from:1,to:1,version:'kjv'}],
      strongs:['H2','G3'], searchTerms:['Faith','hope'], notes:['Walk By Faith','The Love of God']}
  ];
  try {
    for (const variant of ['eager','lazy']) {
      const dir = path.join(root, variant);
      fs.cpSync(sourcePath, dir, {recursive:true});
      const file = path.join(dir, 'background.js');
      let source = fs.readFileSync(file, 'utf8');
      if (variant === 'lazy') {
        const importEntry = /^\s*"study-session-normalization\.js",\r?\n/m;
        if (!importEntry.test(source)) throw new Error('Study normalization import not found');
        source = source.replace(importEntry, '');
        const eager = 'const { normalizeStudyNoteKey, titleCaseStudyNote, canonicalStoredStrong, studyTopicStorageKey, sanitizeStudySessions } = BLBStudySessionNormalization.createStudySessionNormalizationHelpers({ canonicalStoredRef });';
        if (!source.includes(eager)) throw new Error('Study normalization factory call not found');
        const lazy = [
          'let __BLB_STUDY_NORMALIZATION_HELPERS = null;',
          'function __BLB_GET_STUDY_NORMALIZATION_HELPERS() {',
          '  if (!__BLB_STUDY_NORMALIZATION_HELPERS) {',
          '    const startedAt = performance.now();',
          "    importScripts('study-session-normalization.js');",
          '    __BLB_STUDY_NORMALIZATION_HELPERS = BLBStudySessionNormalization.createStudySessionNormalizationHelpers({ canonicalStoredRef });',
          '    globalThis.__BLB_STUDY_NORMALIZATION_LAZY_LOAD_MS__ = performance.now() - startedAt;',
          '  }',
          '  return __BLB_STUDY_NORMALIZATION_HELPERS;',
          '}',
          'function normalizeStudyNoteKey(...args) { return __BLB_GET_STUDY_NORMALIZATION_HELPERS().normalizeStudyNoteKey(...args); }',
          'function titleCaseStudyNote(...args) { return __BLB_GET_STUDY_NORMALIZATION_HELPERS().titleCaseStudyNote(...args); }',
          'function canonicalStoredStrong(...args) { return __BLB_GET_STUDY_NORMALIZATION_HELPERS().canonicalStoredStrong(...args); }',
          'function studyTopicStorageKey(...args) { return __BLB_GET_STUDY_NORMALIZATION_HELPERS().studyTopicStorageKey(...args); }',
          'function sanitizeStudySessions(...args) { return __BLB_GET_STUDY_NORMALIZATION_HELPERS().sanitizeStudySessions(...args); }'
        ].join('\n');
        source = source.replace(eager, lazy);
      }
      source = 'globalThis.__BLB_STUDY_PROFILE_STARTED__ = performance.now();\n' + source +
        '\nglobalThis.__BLB_STUDY_PROFILE_FINISHED__ = performance.now();\n';
      fs.writeFileSync(file, source);
      execFileSync(process.execPath, ['--check', file], {stdio:'pipe'});
      dirs[variant] = dir;
    }
    fs.mkdirSync(path.dirname(output), {recursive:true});
    fs.writeFileSync(output, '');
    const samples = [];
    async function measure(variant, repetition) {
      const context = await chromium.launchPersistentContext('', {channel:'chromium',headless:true,args:[
        '--headless=new','--disable-extensions-except='+dirs[variant],
        '--load-extension='+dirs[variant],'--no-first-run','--no-default-browser-check'
      ]});
      try {
        let [worker] = context.serviceWorkers();
        if (!worker) worker = await context.waitForEvent('serviceworker',{timeout:20000});
        return await worker.evaluate(async ({variant,repetition,fixture}) => {
          const deadline = performance.now()+10000;
          while (!Number.isFinite(globalThis.__BLB_STUDY_PROFILE_FINISHED__) && performance.now()<deadline)
            await new Promise(resolve=>setTimeout(resolve,5));
          const start=globalThis.__BLB_STUDY_PROFILE_STARTED__, end=globalThis.__BLB_STUDY_PROFILE_FINISHED__;
          if (![start,end].every(Number.isFinite)) throw new Error('Startup markers missing');
          const loadedAtStartup = typeof globalThis.BLBStudySessionNormalization !== 'undefined';
          await chrome.storage.local.set({studySessions:fixture,currentStudySessionId:'study-one'});
          const firstStart=performance.now();
          const result=await getStudySessions();
          const firstUse=performance.now()-firstStart;
          if (typeof globalThis.BLBStudySessionNormalization === 'undefined')
            throw new Error('Normalization module did not load on first Study use');
          return {variant,repetition,startupMs:end-start,loadedAtStartup,firstUseMs:firstUse,
            moduleLoadMs:globalThis.__BLB_STUDY_NORMALIZATION_LAZY_LOAD_MS__??0,
            changed:result.changed,currentId:result.currentId,sessions:result.sessions};
        },{variant,repetition,fixture});
      } finally { await context.close(); }
    }
    for(let repetition=1;repetition<=count;repetition++){
      const order=repetition%2?['eager','lazy']:['lazy','eager'], pair={};
      for(const variant of order) pair[variant]=await measure(variant,repetition);
      expect(pair.eager.loadedAtStartup).toBe(true);
      expect(pair.lazy.loadedAtStartup).toBe(false);
      expect(pair.eager.sessions).toEqual(pair.lazy.sessions);
      expect(pair.eager.currentId).toBe(pair.lazy.currentId);
      expect(pair.eager.changed).toBe(pair.lazy.changed);
      const row={repetition,startupDeltaMs:pair.lazy.startupMs-pair.eager.startupMs,
        firstUseDeltaMs:pair.lazy.firstUseMs-pair.eager.firstUseMs,eager:pair.eager,lazy:pair.lazy};
      samples.push(row);
      fs.appendFileSync(output,JSON.stringify(row)+'\n');
      console.log('BLB_STUDY_NORMALIZATION_LAZY_AB_SAMPLE '+JSON.stringify(row));
    }
    const report={samples:samples.length,
      eagerStartupMedianMs:median(samples.map(x=>x.eager.startupMs)),
      lazyStartupMedianMs:median(samples.map(x=>x.lazy.startupMs)),
      pairedStartupDeltaMedianMs:median(samples.map(x=>x.startupDeltaMs)),
      eagerFirstUseMedianMs:median(samples.map(x=>x.eager.firstUseMs)),
      lazyFirstUseMedianMs:median(samples.map(x=>x.lazy.firstUseMs)),
      pairedFirstUseDeltaMedianMs:median(samples.map(x=>x.firstUseDeltaMs)),
      lazyModuleLoadMedianMs:median(samples.map(x=>x.lazy.moduleLoadMs)),
      startupImprovedPairs:samples.filter(x=>x.startupDeltaMs<0).length,
      firstUseSlowerPairs:samples.filter(x=>x.firstUseDeltaMs>0).length};
    console.log('BLB_STUDY_NORMALIZATION_LAZY_AB_SUMMARY '+JSON.stringify(report));
    expect(samples).toHaveLength(count);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
