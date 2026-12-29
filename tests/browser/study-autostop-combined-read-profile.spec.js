const { test: base, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const test = base.extend({
  extensionPath: [async ({extensionPath}, use) => {
    const servicePath = path.join(extensionPath, 'study-session-service.js');
    let service = fs.readFileSync(servicePath, 'utf8');
    const replaceService = (before, after, label) => {
      if (service.split(before).length !== 2) throw new Error('Unable to instrument combined auto-stop candidate: ' + label);
      service = service.replace(before, after);
    };
    service = "globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__ = {getStudySessions:[],autoStopCalls:[]};\n" + service;
    replaceService(
      "async function getStudySessions({includeAutoStopMinutes = false, includePauseMetadata = false} = {}) {\n  const defaults = {studySessions:[], studyTopics:[], currentStudySessionId:null};\n  if (includeAutoStopMinutes) defaults.studyAutoStopMinutes = STUDY_AUTOSTOP_DEFAULT_MINUTES;\n  if (includePauseMetadata) Object.assign(defaults, {studyPausedTopic:'', studyPauseReason:''});\n  const data = await chrome.storage.local.get(defaults);\n  const cleaned = sanitizeStudySessions(data.studySessions);\n  const cleanedTopics = sanitizeStudyTopics(data.studyTopics);",
      "async function getStudySessions() {\n  const __blbStartedAt = performance.now();\n  const __blbStorageStartedAt = performance.now();\n  const __blbDefaults = {studySessions:[], studyTopics:[], currentStudySessionId:null, studyPausedTopic:'', studyPauseReason:''};\n  if (globalThis.__BLB_STUDY_AUTOSTOP_COMBINED_CANDIDATE__) __blbDefaults.studyAutoStopMinutes = STUDY_AUTOSTOP_DEFAULT_MINUTES;\n  const data = await chrome.storage.local.get(__blbDefaults);\n  const __blbStorageReadMs = performance.now() - __blbStorageStartedAt;\n  const __blbSanitizeStartedAt = performance.now();\n  const cleaned = sanitizeStudySessions(data.studySessions);\n  const cleanedTopics = sanitizeStudyTopics(data.studyTopics);\n  const __blbSanitizeMs = performance.now() - __blbSanitizeStartedAt;",
      'Study history read'
    );
    replaceService(
      "  return {\n    sessions:cleaned.sessions,\n    currentId: currentIdIsInvalid ? null : storedCurrentId,\n    savedTopics: cleanedTopics.topics,\n    ...(includeAutoStopMinutes ? {autoStopMinutes:normalizeStudyAutoStopMinutes(data.studyAutoStopMinutes)} : {}),\n    ...(includePauseMetadata ? {pausedTopic:String(data.studyPausedTopic || ''), pausedReason:String(data.studyPauseReason || '')} : {})\n  };\n}",
      "  (globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__?.getStudySessions || (globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__.getStudySessions=[])).push({storageReadMs:__blbStorageReadMs,sanitizeMs:__blbSanitizeMs,totalMs:performance.now()-__blbStartedAt});\n  return {\n    sessions:cleaned.sessions,\n    currentId: currentIdIsInvalid ? null : storedCurrentId,\n    savedTopics: cleanedTopics.topics,\n    autoStopMinutes:globalThis.__BLB_STUDY_AUTOSTOP_COMBINED_CANDIDATE__ ? data.studyAutoStopMinutes : undefined,\n    pausedTopic:String(data.studyPausedTopic || ''),\n    pausedReason:String(data.studyPauseReason || '')\n  };\n}",
      'Study history result'
    );
    replaceService(
      "async function getStudyUiStateUnlocked({includeAutoStopMinutes = false} = {}) {\n  const data = await getStudySessions({includeAutoStopMinutes, includePauseMetadata:true});",
      "async function getStudyUiStateUnlocked() {\n  const data = await getStudySessions();",
      'Study UI state builder'
    );
    const autoStopReturnAnchor = "...(includeAutoStopMinutes ? {autoStopMinutes:data.autoStopMinutes} : {}),";
    if (service.split(autoStopReturnAnchor).length !== 3) throw new Error('Unable to instrument both Study UI state return paths');
    service = service.replaceAll(autoStopReturnAnchor, "autoStopMinutes:data.autoStopMinutes,");
    replaceService(
      "async function getStudyAutoStopMinutes() {\n  const data = await chrome.storage.local.get({studyAutoStopMinutes:STUDY_AUTOSTOP_DEFAULT_MINUTES});",
      "async function getStudyAutoStopMinutes() {\n  const __blbAutoStopStartedAt = performance.now();\n  const __blbAutoStopStorageStartedAt = performance.now();\n  const data = await chrome.storage.local.get({studyAutoStopMinutes:STUDY_AUTOSTOP_DEFAULT_MINUTES});\n  (globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__?.autoStopCalls || (globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__.autoStopCalls=[])).push({storageReadMs:performance.now()-__blbAutoStopStorageStartedAt,totalMs:performance.now()-__blbAutoStopStartedAt});",
      'separate auto-stop storage read'
    );
    fs.writeFileSync(servicePath, service);

    const popupPath = path.join(extensionPath, 'popup.js');
    let popup = fs.readFileSync(popupPath, 'utf8');
    const replacePopup = (before, after, label) => {
      if (popup.split(before).length !== 2) throw new Error('Unable to instrument combined auto-stop popup: ' + label);
      popup = popup.replace(before, after);
    };
    popup = "globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__ = {};\n" + popup;
    replacePopup(
      "  studyState = response;",
      "  studyState = response;\n  if (Number.isFinite(Number(response.autoStopMinutes))) { studyAutoStop.value = String(response.autoStopMinutes); globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__.combinedAutoStopLoaded = true; }",
      'combined auto-stop response'
    );
    replacePopup(
      "async function refreshStudyAutoStop() {\n  const generation = ++studyAutoStopRefreshGeneration;\n  try {\n    const response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyAutoStopMinutes'});",
      "async function refreshStudyAutoStop() {\n  const __blbAutoStopStartedAt = performance.now();\n  const generation = ++studyAutoStopRefreshGeneration;\n  try {\n    const __blbAutoStopMessageStartedAt = performance.now();\n    const response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyAutoStopMinutes'});\n    globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__.refreshStudyAutoStopMessageMs = performance.now() - __blbAutoStopMessageStartedAt;",
      'separate auto-stop message'
    );
    replacePopup(
      "    studyAutoStop.value = String(response.minutes);\n    return true;",
      "    studyAutoStop.value = String(response.minutes);\n    globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__.refreshStudyAutoStopTotalMs = performance.now() - __blbAutoStopStartedAt;\n    return true;",
      'separate auto-stop completion'
    );
    replacePopup(
      "(async () => {\n  // Sensitive pages get a minimal explanation instead of any extension controls.",
      "(async () => {\n  const __blbStartupIifeStartedAt = performance.now();\n  // Sensitive pages get a minimal explanation instead of any extension controls.",
      'popup startup IIFE start'
    );
    replacePopup(
      "    await refreshStudyState({\n      includeAutoStopMinutes:true,\n      ...(hasInitialSelectedTopicSnapshot ? {\n        selectedTopicSnapshot:initialSelectedTopic,\n        selectedTopicGeneration:initialSelectedTopicGeneration\n      } : {})\n    });\n  }\n})();",
      "    await refreshStudyState({\n      includeAutoStopMinutes:globalThis.__BLB_STUDY_AUTOSTOP_COMBINED_CANDIDATE__ === true,\n      ...(hasInitialSelectedTopicSnapshot ? {\n        selectedTopicSnapshot:initialSelectedTopic,\n        selectedTopicGeneration:initialSelectedTopicGeneration\n      } : {})\n    });\n    if (!globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__.combinedAutoStopLoaded) await refreshStudyAutoStop();\n    globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__.startupIifeTotalMs = performance.now() - __blbStartupIifeStartedAt;\n  }\n})();",
      'popup startup IIFE completion'
    );
    fs.writeFileSync(popupPath, popup);
    await use(extensionPath);
  }, {scope:'worker'}]
});

test('compare separate versus combined Study auto-stop startup read', async ({context,extensionId,extensionWorker}) => {
  const sampleCount=Number(process.env.BLB_STUDY_AUTOSTOP_AB_SAMPLES||31);
  const outputPath=path.resolve(process.env.BLB_STUDY_AUTOSTOP_AB_OUTPUT||path.join(__dirname,'../../test-results/study-autostop-combined-read-ab.jsonl'));
  const median=values=>{const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.floor(sorted.length/2)];};
  test.setTimeout(10*60*1000);
  if(!Number.isInteger(sampleCount)||sampleCount<11) throw new Error('BLB_STUDY_AUTOSTOP_AB_SAMPLES must be an integer of at least 11');

  const topics=Array.from({length:20},(_,i)=>'Profile Topic '+String(i+1).padStart(2,'0'));
  const sessions=topics.flatMap((topic,ti)=>Array.from({length:5},(_,si)=>({
    id:'autostop-ab-'+ti+'-'+si,title:topic,date:'2026-12-01',dateLabel:'12/01/2026',
    refs:Array.from({length:5},(_,ri)=>{const verse=si*5+ri+1;return {book:'Genesis',bookNumber:1,chapter:1,from:verse,to:verse,text:'Genesis 1:'+verse,version:'kjv'};}),
    strongs:Array.from({length:5},(_,i)=>'G'+(100+si*5+i)),
    searchTerms:Array.from({length:5},(_,i)=>'study term '+ti+' '+si+' '+i),
    notes:Array.from({length:3},(_,i)=>'Study Note '+ti+' '+si+' '+i)
  })));
  const data={masterEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{},redirectEnabled:false,popupTheme:'dark',
    studyTopics:topics,studySessions:sessions,currentStudySessionId:null,studySelectedTopic:topics[0],
    studyAutoStopMinutes:15,studyPausedTopic:'',studyPauseReason:''};
  fs.mkdirSync(path.dirname(outputPath),{recursive:true});fs.writeFileSync(outputPath,'');
  const rows=[];const url='chrome-extension://'+extensionId+'/popup.html';
  for(let sample=1;sample<=sampleCount;sample++){
    const order=sample%2===0?['combined','baseline']:['baseline','combined'];
    for(const scenario of order){
      await extensionWorker.evaluate(async ({dataset,candidate})=>{
        await chrome.storage.local.set(dataset);
        globalThis.__BLB_STUDY_AUTOSTOP_COMBINED_CANDIDATE__=candidate;
        globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__={getStudySessions:[],autoStopCalls:[]};
      },{dataset:data,candidate:scenario==='combined'});
      const page=await context.newPage();
      try{
        await page.goto(url,{waitUntil:'domcontentloaded'});
        await page.waitForFunction(()=>Number.isFinite(globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__?.startupIifeTotalMs),null,{timeout:20000});
        await expect(page.locator('#studyTopic')).toBeVisible();
        const popup=await page.evaluate(()=>({...globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__,autoStopValue:document.getElementById('studyAutoStop')?.value||''}));
        const worker=await extensionWorker.evaluate(()=>globalThis.__BLB_STUDY_AUTOSTOP_AB_PROFILE__);
        const history=worker?.getStudySessions?.at(-1);
        const autoStop=worker?.autoStopCalls?.at(-1);
        expect(popup.autoStopValue).toBe('15');
        if(scenario==='baseline') expect(Number.isFinite(popup.refreshStudyAutoStopMessageMs)).toBe(true);
        else expect(popup.combinedAutoStopLoaded).toBe(true);
        const row={sample,scenario,sessionCount:sessions.length,topicCount:topics.length,
          startupIifeTotalMs:popup.startupIifeTotalMs,
          refreshStudyAutoStopMessageMs:popup.refreshStudyAutoStopMessageMs??null,
          refreshStudyAutoStopTotalMs:popup.refreshStudyAutoStopTotalMs??null,
          autoStopStorageReadMs:autoStop?.storageReadMs??null,
          getStudySessionsStorageReadMs:history?.storageReadMs??null,
          getStudySessionsSanitizeMs:history?.sanitizeMs??null,
          getStudySessionsTotalMs:history?.totalMs??null,
          uiMessageRoundTripMs:popup.messageRoundTripMs??null,
          autoStopValue:popup.autoStopValue,
          combinedAutoStopLoaded:popup.combinedAutoStopLoaded===true};
        rows.push(row);fs.appendFileSync(outputPath,JSON.stringify(row)+'\n');console.log('BLB_STUDY_AUTOSTOP_AB_SAMPLE '+JSON.stringify(row));
      }finally{await page.close();}
    }
  }
  const keys=['startupIifeTotalMs','refreshStudyAutoStopMessageMs','refreshStudyAutoStopTotalMs','autoStopStorageReadMs','getStudySessionsStorageReadMs','getStudySessionsSanitizeMs','getStudySessionsTotalMs','uiMessageRoundTripMs'];
  const summaries={};
  for(const scenario of ['baseline','combined']){
    const selected=rows.filter(x=>x.scenario===scenario);
    summaries[scenario]={samples:selected.length,sessionCount:sessions.length,topics:topics.length};
    for(const key of keys){const vals=selected.map(x=>x[key]).filter(Number.isFinite);summaries[scenario]['median'+key[0].toUpperCase()+key.slice(1)]=vals.length?Number(median(vals).toFixed(3)):null;}
  }
  const pairedMedianDeltas={};
  for(const key of keys){
    const diffs=[];
    for(let sample=1;sample<=sampleCount;sample++){
      const a=rows.find(x=>x.sample===sample&&x.scenario==='baseline');
      const b=rows.find(x=>x.sample===sample&&x.scenario==='combined');
      if(Number.isFinite(a[key])&&Number.isFinite(b[key])) diffs.push(b[key]-a[key]);
    }
    pairedMedianDeltas[key]=diffs.length?Number(median(diffs).toFixed(3)):null;
  }
  const summary={scenario:'31 paired starts; identical 100-session Study history; baseline separate auto-stop request versus candidate combined Study UI-state read',
    datasetShape:{topics:20,sessions:100,refs:500,strongs:500,searchTerms:500,notes:300},summaries,pairedMedianDeltas};
  console.log('BLB_STUDY_AUTOSTOP_AB_SUMMARY '+JSON.stringify(summary));
  fs.appendFileSync(outputPath,JSON.stringify({summary})+'\n');
  expect(rows).toHaveLength(sampleCount*2);
});
