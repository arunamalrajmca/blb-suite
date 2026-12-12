const { test, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const sampleCount = Number(process.env.BLB_CONTENT_STARTUP_FEATURE_PROFILE_SAMPLES || 31);
const outputPath = path.resolve(process.env.BLB_CONTENT_STARTUP_FEATURE_PROFILE_OUTPUT || path.join(__dirname, '../../test-results/content-script-startup-feature-profile.jsonl'));

function summarizeProfile(profile, extensionId) {
  const nodes = new Map(profile.nodes.map(node => [node.id, node]));
  const cpuByFile = new Map();
  const cpuByFunction = new Map();
  let extensionSampleCount = 0;
  for (let index = 0; index < (profile.samples || []).length; index++) {
    const node = nodes.get(profile.samples[index]);
    const frame = node?.callFrame || {};
    const url = frame.url || '';
    if (!url.startsWith('chrome-extension://' + extensionId + '/')) continue;
    extensionSampleCount++;
    const file = url.slice(('chrome-extension://' + extensionId + '/').length).split(/[?#]/)[0];
    const microseconds = Number((profile.timeDeltas || [])[index] || 0);
    cpuByFile.set(file, (cpuByFile.get(file) || 0) + microseconds);
    const fn = String(frame.functionName || '(anonymous)');
    const line = Number.isInteger(frame.lineNumber) ? frame.lineNumber + 1 : 0;
    const column = Number.isInteger(frame.columnNumber) ? frame.columnNumber + 1 : 0;
    const key = file + ' :: ' + fn + ' @ ' + line + ':' + column;
    cpuByFunction.set(key, (cpuByFunction.get(key) || 0) + microseconds);
  }
  const files = [...cpuByFile.entries()].map(([file,us])=>({file,sampledCpuMs:Number((us/1000).toFixed(3))})).sort((a,b)=>b.sampledCpuMs-a.sampledCpuMs);
  const functions = [...cpuByFunction.entries()].map(([fn,us])=>({function:fn,sampledCpuMs:Number((us/1000).toFixed(3))})).sort((a,b)=>b.sampledCpuMs-a.sampledCpuMs);
  return {sampledExtensionCpuMs:Number(files.reduce((sum,item)=>sum+item.sampledCpuMs,0).toFixed(3)),extensionSampleCount,files,functions};
}
const median = values => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];

test('profile interleaved Show on BLB page-button enabled and disabled startup CPU', async ({context,extensionStorage,extensionId,extensionWorker}) => {
  test.setTimeout(15*60*1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) throw new Error('BLB_CONTENT_STARTUP_FEATURE_PROFILE_SAMPLES must be an integer of at least 11');
  fs.mkdirSync(path.dirname(outputPath),{recursive:true});
  fs.writeFileSync(outputPath,'');
  const measurements=[];
  for(let sample=1;sample<=sampleCount;sample++){
    const variants=sample%2===1?['enabled','disabled']:['disabled','enabled'];
    for(const variant of variants){
      await extensionStorage.set({
        masterEnabled:true,
        pageSelectionButtonSites:variant==='enabled'?{'example.com':true}:{},
        // Keep content.js registered in both variants; only the page-button preference changes.
        doubleClickBlbSites:{'example.com':true},
        redirectEnabled:false
      });
      const page=await context.newPage();
      const cdp=await context.newCDPSession(page);
      try{
        await page.route('https://example.com/**',route=>route.fulfill({
          status:200,contentType:'text/html',
          body:'<!doctype html><html><head><title>BLB feature startup profile</title></head><body><main>Feature profile fixture</main></body></html>'
        }));
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval',{interval:1000});
        await cdp.send('Profiler.start');
        const startedAt=Date.now();
        await page.goto('https://example.com/',{waitUntil:'domcontentloaded'});
        const contentScriptReady=()=>extensionWorker.evaluate(async()=>{
          const [tab]=await chrome.tabs.query({url:'https://example.com/'});
          if(!Number.isInteger(tab?.id)) return false;
          const [injected]=await chrome.scripting.executeScript({target:{tabId:tab.id},world:'ISOLATED',func:()=>window.__blbSuiteContentScriptLoadedV2===true});
          return injected?.result===true;
        });
        await expect.poll(contentScriptReady,{timeout:15000}).toBe(true);
        await page.waitForTimeout(250);
        const stopped=await cdp.send('Profiler.stop');
        const profile=summarizeProfile(stopped.profile,extensionId);
        const record={sample,variant,elapsedMs:Date.now()-startedAt,sampledExtensionCpuMs:profile.sampledExtensionCpuMs,extensionSampleCount:profile.extensionSampleCount,files:profile.files,functions:profile.functions};
        measurements.push(record);
        fs.appendFileSync(outputPath,JSON.stringify(record)+'\n');
        console.log('BLB_CONTENT_STARTUP_FEATURE_CPU '+JSON.stringify(record));
        // A 1 ms statistical sampler can legitimately miss a short activation.
        // Preserve zero-sample records and validate coverage across each full variant.
      }finally{
        await cdp.detach().catch(()=>{});
        await page.close();
      }
    }
  }
  const summaries={};
  for(const variant of ['enabled','disabled']){
    const records=measurements.filter(item=>item.variant===variant);
    expect(records.length).toBe(sampleCount);
    const sampledActivations = records.filter(item => item.extensionSampleCount > 0).length;
    // Require broad coverage without rejecting an occasional valid zero-tick sample.
    expect(sampledActivations).toBeGreaterThanOrEqual(Math.ceil(sampleCount * 0.9));
    const medianSampledExtensionCpuMs = median(records.map(item=>item.sampledExtensionCpuMs));
    expect(medianSampledExtensionCpuMs).toBeGreaterThan(0);
    const aggregateFiles=new Map(),aggregateFunctions=new Map();
    for(const record of records){
      for(const item of record.files) aggregateFiles.set(item.file,(aggregateFiles.get(item.file)||0)+item.sampledCpuMs);
      for(const item of record.functions) aggregateFunctions.set(item.function,(aggregateFunctions.get(item.function)||0)+item.sampledCpuMs);
    }
    summaries[variant]={
      samples:records.length,
      sampledActivations,
      medianSampledExtensionCpuMs:Number(medianSampledExtensionCpuMs.toFixed(3)),
      medianElapsedActivationMs:median(records.map(item=>item.elapsedMs)),
      aggregateSampledCpuByFile:[...aggregateFiles.entries()].map(([file,sampledCpuMs])=>({file,sampledCpuMs:Number(sampledCpuMs.toFixed(3))})).sort((a,b)=>b.sampledCpuMs-a.sampledCpuMs),
      aggregateSampledCpuByFunction:[...aggregateFunctions.entries()].map(([fn,sampledCpuMs])=>({function:fn,sampledCpuMs:Number(sampledCpuMs.toFixed(3))})).sort((a,b)=>b.sampledCpuMs-a.sampledCpuMs).slice(0,20)
    };
  }
  const enabled=summaries.enabled.medianSampledExtensionCpuMs,disabled=summaries.disabled.medianSampledExtensionCpuMs;
  const report={scenario:'same-build ordinary-site activation; Show on BLB page-button preference enabled versus disabled',order:'31 interleaved pairs; alternating enabled-first and disabled-first',summaries,enabledVsDisabledCpuChangePct:disabled===0?null:Number(((enabled-disabled)/disabled*100).toFixed(1))};
  console.log('BLB_CONTENT_STARTUP_FEATURE_CPU_SUMMARY '+JSON.stringify(report));
});
