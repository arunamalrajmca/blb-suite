const { test: base, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const test = base.extend({
  extensionPath: [async ({extensionPath}, use) => {
    const servicePath = path.join(extensionPath, 'study-session-service.js');
    let service = fs.readFileSync(servicePath, 'utf8');
    const replaceService = (before, after, label) => {
      if (service.split(before).length !== 2) throw new Error('Unable to instrument Study service phase: ' + label);
      service = service.replace(before, after);
    };
    service = "globalThis.__BLB_STUDY_HISTORY_PROFILE__ = {getStudySessions:[], uiState:[]};\n" + service;
    replaceService(
      "async function getStudyAutoStopMinutes() {\n  const data = await chrome.storage.local.get({studyAutoStopMinutes:STUDY_AUTOSTOP_DEFAULT_MINUTES});",
      "async function getStudyAutoStopMinutes() {\n  const __blbAutoStopStartedAt = performance.now();\n  const __blbAutoStopStorageStartedAt = performance.now();\n  const data = await chrome.storage.local.get({studyAutoStopMinutes:STUDY_AUTOSTOP_DEFAULT_MINUTES});\n  if (globalThis.__BLB_STUDY_HISTORY_PROFILE__) (globalThis.__BLB_STUDY_HISTORY_PROFILE__.autoStopCalls ||= []).push({storageReadMs:performance.now()-__blbAutoStopStorageStartedAt, totalMs:performance.now()-__blbAutoStopStartedAt});",
      'Study auto-stop storage read'
    );
    replaceService(
      "async function getStudySessions({includeAutoStopMinutes = false} = {}) {\n  const defaults = {studySessions:[], studyTopics:[], currentStudySessionId:null};\n  if (includeAutoStopMinutes) defaults.studyAutoStopMinutes = STUDY_AUTOSTOP_DEFAULT_MINUTES;\n  const data = await chrome.storage.local.get(defaults);\n  const cleaned = sanitizeStudySessions(data.studySessions);\n  const cleanedTopics = sanitizeStudyTopics(data.studyTopics);",
      "async function getStudySessions({includeAutoStopMinutes = false} = {}) {\n  const __blbProfile = globalThis.__BLB_STUDY_HISTORY_PROFILE__;\n  const __blbStartedAt = performance.now();\n  const __blbStorageStartedAt = performance.now();\n  const defaults = {studySessions:[], studyTopics:[], currentStudySessionId:null};\n  if (includeAutoStopMinutes) defaults.studyAutoStopMinutes = STUDY_AUTOSTOP_DEFAULT_MINUTES;\n  const data = await chrome.storage.local.get(defaults);\n  const __blbStorageReadMs = performance.now() - __blbStorageStartedAt;\n  const __blbSanitizeStartedAt = performance.now();\n  const cleaned = sanitizeStudySessions(data.studySessions);\n  const cleanedTopics = sanitizeStudyTopics(data.studyTopics);\n  const __blbSanitizeMs = performance.now() - __blbSanitizeStartedAt;",
      'Study storage read and normalization'
    );
    replaceService(
      "  return {\n    sessions:cleaned.sessions,",
      "  if (__blbProfile) (__blbProfile.getStudySessions ||= []).push({storageReadMs:__blbStorageReadMs, sanitizeMs:__blbSanitizeMs, totalMs:performance.now()-__blbStartedAt, sessionCount:cleaned.sessions.length, topicCount:cleanedTopics.topics.length});\n  return {\n    sessions:cleaned.sessions,",
      'Study session result'
    );
    replaceService(
      "async function getStudyUiStateUnlocked({includeAutoStopMinutes = false} = {}) {\n  const data = await getStudySessions({includeAutoStopMinutes});",
      "async function getStudyUiStateUnlocked({includeAutoStopMinutes = false} = {}) {\n  const __blbUiStartedAt = performance.now();\n  const data = await getStudySessions({includeAutoStopMinutes});\n  const __blbGetSessionsMs = performance.now() - __blbUiStartedAt;\n  const __blbAggregateStartedAt = performance.now();",
      'Study UI state start'
    );
    replaceService(
      "  const pauseData = await chrome.storage.local.get({studyPausedTopic:'', studyPauseReason:''});\n  return {",
      "  const __blbPauseReadStartedAt = performance.now();\n  const pauseData = await chrome.storage.local.get({studyPausedTopic:'', studyPauseReason:''});\n  const __blbPauseReadMs = performance.now() - __blbPauseReadStartedAt;\n  if (globalThis.__BLB_STUDY_HISTORY_PROFILE__) globalThis.__BLB_STUDY_HISTORY_PROFILE__.uiState.push({getStudySessionsMs:__blbGetSessionsMs, aggregateMs:performance.now()-__blbAggregateStartedAt-__blbPauseReadMs, pauseStorageReadMs:__blbPauseReadMs, totalMs:performance.now()-__blbUiStartedAt, topicCount:topics.length, sessionCount:data.sessions.length});\n  return {",
      'Study UI aggregation result'
    );
    fs.writeFileSync(servicePath, service);
    execFileSync(process.execPath, ['--check', servicePath], {stdio:'pipe'});

    const popupPath = path.join(extensionPath, 'popup.js');
    let popup = fs.readFileSync(popupPath, 'utf8');
    const replacePopup = (before, after, label) => {
      if (popup.split(before).length !== 2) throw new Error('Unable to instrument popup Study phase: ' + label);
      popup = popup.replace(before, after);
    };
    popup = "globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__ = {getStateCalls:[]};\n" + popup;
    replacePopup(
      "async function getState() {\n  const [tabs, data] = await Promise.all([\n    chrome.tabs.query({active:true, currentWindow:true}),\n    chrome.storage.local.get({masterEnabled:true, pageSelectionButtonSites:{}, doubleClickBlbSites:{}, redirectEnabled:false})\n  ]);",
      "async function getState() {\n  const __blbGetStateStartedAt = performance.now();\n  const __blbTabsStartedAt = performance.now();\n  const __blbTabsPromise = chrome.tabs.query({active:true, currentWindow:true}).then(value => { globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.tabsQueryMs = performance.now() - __blbTabsStartedAt; return value; });\n  const __blbSettingsStartedAt = performance.now();\n  const __blbSettingsPromise = chrome.storage.local.get({masterEnabled:true, pageSelectionButtonSites:{}, doubleClickBlbSites:{}, redirectEnabled:false}).then(value => { globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.initialSettingsStorageMs = performance.now() - __blbSettingsStartedAt; return value; });\n  const [tabs, data] = await Promise.all([__blbTabsPromise, __blbSettingsPromise]);\n  globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.getStateCalls.push({totalMs:performance.now()-__blbGetStateStartedAt, settingsStorageMs:globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.initialSettingsStorageMs, tabsQueryMs:globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.tabsQueryMs});",
      'initial popup settings and tab reads'
    );
    replacePopup(
      "async function loadSelectedTopic() {\n  const generation = ++selectedTopicLoadGeneration;\n  const data = await chrome.storage.local.get({[SELECTED_TOPIC_STORAGE_KEY]: ''});",
      "async function loadSelectedTopic() {\n  const __blbLoadSelectedStartedAt = performance.now();\n  const generation = ++selectedTopicLoadGeneration;\n  const __blbLoadSelectedStorageStartedAt = performance.now();\n  const data = await chrome.storage.local.get({[SELECTED_TOPIC_STORAGE_KEY]: ''});\n  globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.loadSelectedTopicStorageMs = performance.now() - __blbLoadSelectedStorageStartedAt;\n  globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.loadSelectedTopicTotalMs = performance.now() - __blbLoadSelectedStartedAt;",
      'selected Study topic storage read'
    );
    replacePopup(
      "async function refreshStudyAutoStop() {\n  const generation = ++studyAutoStopRefreshGeneration;\n  try {\n    const response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyAutoStopMinutes'});",
      "async function refreshStudyAutoStop() {\n  const __blbAutoStopStartedAt = performance.now();\n  const generation = ++studyAutoStopRefreshGeneration;\n  try {\n    const __blbAutoStopMessageStartedAt = performance.now();\n    const response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyAutoStopMinutes'});\n    globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyAutoStopMessageMs = performance.now() - __blbAutoStopMessageStartedAt;",
      'Study auto-stop message'
    );
    replacePopup(
      "    studyAutoStop.value = String(response.minutes);\n    return true;",
      "    studyAutoStop.value = String(response.minutes);\n    globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyAutoStopTotalMs = performance.now() - __blbAutoStopStartedAt;\n    return true;",
      'Study auto-stop completion'
    );
    replacePopup(
      "(async () => {\n  // Sensitive pages get a minimal explanation instead of any extension controls.",
      "(async () => {\n  const __blbStartupIifeStartedAt = performance.now();\n  // Sensitive pages get a minimal explanation instead of any extension controls.",
      'popup startup IIFE start'
    );
    replacePopup(
      "  await refreshStudyState({includeAutoStopMinutes:true});\n})();",
      "  const __blbStartupRefreshResult = await refreshStudyState({includeAutoStopMinutes:true});\n  globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.startupRefreshResult = __blbStartupRefreshResult;\n  if (!Number.isFinite(globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyStateMs)) globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyStateMs = performance.now() - __blbStartupIifeStartedAt;\n  globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.startupIifeTotalMs = performance.now() - __blbStartupIifeStartedAt;\n})();",
      'popup startup IIFE completion'
    );
    replacePopup(
      "async function refreshStudyState({includeAutoStopMinutes = false} = {}) {\n  const serial = ++studyRefreshSerial;",
      "async function refreshStudyState({includeAutoStopMinutes = false} = {}) {\n  const __blbRefreshStartedAt = performance.now();\n  globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyStateStartedAt = __blbRefreshStartedAt;\n  const serial = ++studyRefreshSerial;",
      'popup refresh start'
    );
    replacePopup(
      "    response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyUiState', includeAutoStopMinutes});",
      "    const __blbMessageStartedAt = performance.now();\n    globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.messageSendStartedAt = __blbMessageStartedAt;\n    response = await Promise.race([chrome.runtime.sendMessage({type:'blbSuiteGetStudyUiState', includeAutoStopMinutes}).then(value => ({__blbMessageResponse:value})).catch(error => ({__blbMessageError:String(error?.stack || error)})), new Promise(resolve => setTimeout(() => resolve({__blbMessageTimeout:true}), 5000))]);\n    globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.messageRoundTripMs = performance.now() - __blbMessageStartedAt;\n    if (response?.__blbMessageError) throw new Error(response.__blbMessageError);\n    if (response?.__blbMessageTimeout) throw new Error('Study UI message timed out after 5000ms');\n    response = response?.__blbMessageResponse;",
      'popup message round trip'
    );
    replacePopup(
      "  } catch (_) {\n    // The popup can outlive a service-worker restart. A failed refresh must",
      "  } catch (__blbRefreshError) {\n    globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyStateOutcome = 'exception';\n    globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyStateError = String(__blbRefreshError?.stack || __blbRefreshError);\n    // The popup can outlive a service-worker restart. A failed refresh must",
      'Study refresh exception details'
    );
    replacePopup(
      "  if (serial !== studyRefreshSerial) return false;\n  if (!response?.ok) return false;",
      "  if (serial !== studyRefreshSerial) { globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyStateOutcome = 'stale-after-storage'; return false; }\n  if (!response?.ok) { globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyStateOutcome = 'response-not-ok'; globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyStateResponse = response ?? null; return false; }",
      'Study refresh unsuccessful response'
    );
    replacePopup(
      "  populateTopics();\n  // Never auto-select a topic from the stored recording/current-topic state.\n  // Topic selection must always come from an explicit user action.\n  updateStudyButtons();\n  return true;",
      "  const __blbPopulateStartedAt = performance.now();\n  populateTopics();\n  globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.populateTopicsMs = performance.now() - __blbPopulateStartedAt;\n  // Never auto-select a topic from the stored recording/current-topic state.\n  // Topic selection must always come from an explicit user action.\n  updateStudyButtons();\n  globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyStateMs = performance.now() - __blbRefreshStartedAt;\n  globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.refreshStudyStateResult = true;\n  return true;",
      'popup Study render'
    );
    fs.writeFileSync(popupPath, popup);
    execFileSync(process.execPath, ['--check', popupPath], {stdio:'pipe'});

    // The live worker gets a separate observer below; avoid patching the
    // production listener itself so this test cannot change its dispatch path.
    const backgroundPath = path.join(extensionPath, 'background.js');
    let background = fs.readFileSync(backgroundPath, 'utf8');
    background = "globalThis.__BLB_STUDY_HISTORY_PROFILE__ = {getStudySessions:[], uiState:[], workerBootAt:performance.now()};\n" +
      "self.addEventListener('error', event => { (globalThis.__BLB_STUDY_HISTORY_PROFILE__.workerErrors ||= []).push({message:event.message || '', filename:event.filename || '', lineno:event.lineno || 0, colno:event.colno || 0, error:String(event.error?.stack || event.error || '')}); });\n" +
      "self.addEventListener('unhandledrejection', event => { (globalThis.__BLB_STUDY_HISTORY_PROFILE__.workerRejections ||= []).push({reason:String(event.reason?.stack || event.reason || '')}); });\n" +
      background;
    const mainListenerStart = "chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {\n  if (!message || !ASYNC_MESSAGE_TYPES.has(message.type)) return false;";
    if (background.split(mainListenerStart).length !== 2) throw new Error('Unable to mark Study message listener registration');
    background = background.replace(mainListenerStart,
      "chrome.runtime.onMessage.addListener((message, sender) => {\n" +
      "  if (message?.type === 'blbSuiteGetStudyUiState') (globalThis.__BLB_STUDY_HISTORY_PROFILE__.messages ||= []).push({phase:'pre-handler', senderUrl:sender?.url || ''});\n" +
      "  return false;\n" +
      "});\n" +
      "globalThis.__BLB_STUDY_HISTORY_PROFILE__.listenerRegistrationReached = true;\n" +
      "globalThis.__BLB_STUDY_LISTENER_REGISTERED__ = true;\n" +
      mainListenerStart);
    fs.writeFileSync(backgroundPath, background);
    execFileSync(process.execPath, ['--check', backgroundPath], {stdio:'pipe'});

    await use(extensionPath);
  }, {scope:'worker'}]
});

test('attribute popup startup cost for empty versus populated Study history', async ({
  context, extensionId, extensionWorker
}) => {
  const serviceWorkerLifecycle = [];
  const observeServiceWorker = worker => serviceWorkerLifecycle.push({url:worker.url(), observedAt:Date.now()});
  for (const worker of context.serviceWorkers()) observeServiceWorker(worker);
  const installWorkerMessageObserver = worker => worker.evaluate(() => {
    globalThis.__BLB_STUDY_HISTORY_PROFILE__ ||= {getStudySessions:[],uiState:[]};
    globalThis.__BLB_STUDY_HISTORY_PROFILE__.runtimeObserverInstalled = true;
    chrome.runtime.onMessage.addListener((message, sender) => {
      if (message?.type === 'blbSuiteGetStudyUiState') {
        (globalThis.__BLB_STUDY_HISTORY_PROFILE__.messages ||= []).push({
          type:message.type, senderUrl:sender?.url || '', phase:'runtime-observer'
        });
      }
      return false;
    });
  }).catch(() => {});
  for (const worker of context.serviceWorkers()) await installWorkerMessageObserver(worker);
  context.on('serviceworker', worker => {
    observeServiceWorker(worker);
    void installWorkerMessageObserver(worker);
  });
  const sampleCount = Number(process.env.BLB_STUDY_HISTORY_PHASE_SAMPLES || 31);
  const outputPath = path.resolve(
    process.env.BLB_STUDY_HISTORY_PHASE_OUTPUT ||
    path.join(__dirname, '../../test-results/study-history-startup-phases.jsonl')
  );
  const median = values => { const sorted=[...values].sort((a,b)=>a-b); return sorted[Math.floor(sorted.length/2)]; };
  test.setTimeout(10 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) throw new Error('BLB_STUDY_HISTORY_PHASE_SAMPLES must be an integer of at least 11');

  const topics = Array.from({length:20},(_,i)=>'Profile Topic '+String(i+1).padStart(2,'0'));
  const sessions = topics.flatMap((topic,ti)=>Array.from({length:5},(_,si)=>({
    id:'phase-profile-'+ti+'-'+si,title:topic,date:'2026-12-01',dateLabel:'12/01/2026',
    refs:Array.from({length:5},(_,ri)=>{const verse=si*5+ri+1;return {book:'Genesis',bookNumber:1,chapter:1,from:verse,to:verse,text:'Genesis 1:'+verse,version:'kjv'};}),
    strongs:Array.from({length:5},(_,i)=>'G'+(100+si*5+i)),
    searchTerms:Array.from({length:5},(_,i)=>'study term '+ti+' '+si+' '+i),
    notes:Array.from({length:3},(_,i)=>'Study Note '+ti+' '+si+' '+i)
  })));
  const common={masterEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{},redirectEnabled:false,popupTheme:'dark',currentStudySessionId:null,studyAutoStopMinutes:15,studyPausedTopic:'',studyPauseReason:''};
  const datasets={
    empty:{...common,studyTopics:[],studySessions:[],studySelectedTopic:''},
    populated:{...common,studyTopics:topics,studySessions:sessions,studySelectedTopic:topics[0]}
  };
  fs.mkdirSync(path.dirname(outputPath),{recursive:true}); fs.writeFileSync(outputPath,'');
  const rows=[]; const url='chrome-extension://'+extensionId+'/popup.html';
  for(let sample=1;sample<=sampleCount;sample++){
    const order=sample%2===0?['populated','empty']:['empty','populated'];
    for(const scenario of order){
      await extensionWorker.evaluate(async dataset=>{
        await chrome.storage.local.set(dataset);
        globalThis.__BLB_STUDY_HISTORY_PROFILE__={...(globalThis.__BLB_STUDY_HISTORY_PROFILE__||{}),getStudySessions:[],uiState:[],profileResetAt:performance.now()};
      },datasets[scenario]);
      const page=await context.newPage();
      try{
        const pageErrors=[]; const consoleErrors=[];
        page.on('pageerror',error=>pageErrors.push(String(error?.stack || error)));
        page.on('console',message=>{if(message.type()==='error') consoleErrors.push(message.text());});
        await page.goto(url,{waitUntil:'domcontentloaded'});
        await expect(page.locator('body')).not.toHaveClass(/popup-loading/,{timeout:15000});
        await expect(page.locator('#studyTopic')).toBeVisible({timeout:15000});
        await expect(page.locator('#studyTopic')).toBeEnabled({timeout:15000});
        await page.waitForFunction(()=>Number.isFinite(globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__?.startupIifeTotalMs),null,{timeout:15000}).catch(async error=>{const popupDiagnostics=await page.evaluate(()=>({profile:globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__||null,bodyClass:document.body.className,topicVisible:!!document.querySelector('#studyTopic')?.getClientRects().length,topicDisabled:document.querySelector('#studyTopic')?.disabled??null})).catch(e=>({evaluationError:String(e)}));const workerDiagnostics=await extensionWorker.evaluate(()=>({profile:globalThis.__BLB_STUDY_HISTORY_PROFILE__||null,hasMessageListeners:chrome.runtime.onMessage.hasListeners(),listenerRegistrationReached:globalThis.__BLB_STUDY_LISTENER_REGISTERED__===true,runtimeId:chrome.runtime.id})).catch(e=>({evaluationError:String(e)}));const currentServiceWorkers=await Promise.all(context.serviceWorkers().map(async worker=>({url:worker.url(),profile:await worker.evaluate(()=>({profile:globalThis.__BLB_STUDY_HISTORY_PROFILE__||null,hasMessageListeners:chrome.runtime.onMessage.hasListeners(),listenerRegistrationReached:globalThis.__BLB_STUDY_LISTENER_REGISTERED__===true,runtimeId:chrome.runtime.id})).catch(e=>({evaluationError:String(e)}))})));throw new Error('Study popup startup IIFE did not complete; diagnostics='+JSON.stringify({popupDiagnostics,workerDiagnostics,currentServiceWorkers,serviceWorkerLifecycle,pageErrors,consoleErrors})+'; wait error='+String(error));});
        const popupMetrics=await page.evaluate(()=>({...globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__, initialGetState:globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__?.getStateCalls?.[0] || null}));
        const workerMetrics=await extensionWorker.evaluate(()=>globalThis.__BLB_STUDY_HISTORY_PROFILE__);
        const state=workerMetrics?.uiState?.at(-1);
        const read=workerMetrics?.getStudySessions?.at(-1);
        const autoStop=workerMetrics?.autoStopCalls?.at(-1);
        const popupRuntime=await page.evaluate(()=>({runtimeId:chrome.runtime.id,url:location.href,sendMessageType:typeof chrome.runtime.sendMessage})); const workerAtAssertion=await extensionWorker.evaluate(()=>({profile:globalThis.__BLB_STUDY_HISTORY_PROFILE__||null,hasMessageListeners:chrome.runtime.onMessage.hasListeners(),listenerRegistrationReached:globalThis.__BLB_STUDY_LISTENER_REGISTERED__===true,runtimeId:chrome.runtime.id})); const activeWorkerDiagnostics=await Promise.all(context.serviceWorkers().map(async worker=>({url:worker.url(),profile:await worker.evaluate(()=>({profile:globalThis.__BLB_STUDY_HISTORY_PROFILE__||null,hasMessageListeners:chrome.runtime.onMessage.hasListeners(),listenerRegistrationReached:globalThis.__BLB_STUDY_LISTENER_REGISTERED__===true,runtimeId:chrome.runtime.id})).catch(error=>({error:String(error)}))}))); expect(popupMetrics.startupRefreshResult, 'popup Study startup refresh must complete successfully; popup metrics='+JSON.stringify(popupMetrics)+'; popupRuntime='+JSON.stringify(popupRuntime)+'; worker='+JSON.stringify(workerAtAssertion)+'; activeWorkers='+JSON.stringify(activeWorkerDiagnostics)+'; serviceWorkers='+JSON.stringify(serviceWorkerLifecycle)+'; pageErrors='+JSON.stringify(pageErrors)+'; consoleErrors='+JSON.stringify(consoleErrors)).toBe(true);
        expect(Number.isFinite(popupMetrics.messageRoundTripMs)).toBe(true);
        expect(Number.isFinite(state?.aggregateMs)).toBe(true);
        expect(Number.isFinite(read?.sanitizeMs)).toBe(true);
        const row={sample,scenario,sessionCount:datasets[scenario].studySessions.length,topicCount:datasets[scenario].studyTopics.length,
          initialSettingsStorageMs:popupMetrics.initialGetState?.settingsStorageMs,initialTabsQueryMs:popupMetrics.initialGetState?.tabsQueryMs,initialGetStateTotalMs:popupMetrics.initialGetState?.totalMs,
          loadSelectedTopicStorageMs:popupMetrics.loadSelectedTopicStorageMs,loadSelectedTopicTotalMs:popupMetrics.loadSelectedTopicTotalMs,
          refreshStudyAutoStopMessageMs:popupMetrics.refreshStudyAutoStopMessageMs,refreshStudyAutoStopTotalMs:popupMetrics.refreshStudyAutoStopTotalMs,startupIifeTotalMs:popupMetrics.startupIifeTotalMs,
          autoStopStorageReadMs:autoStop?.storageReadMs,autoStopServiceTotalMs:autoStop?.totalMs,
          storageReadMs:read.storageReadMs,sanitizeMs:read.sanitizeMs,getStudySessionsTotalMs:read.totalMs,
          uiAggregationMs:state.aggregateMs,uiStateTotalMs:state.totalMs,messageRoundTripMs:popupMetrics.messageRoundTripMs,
          populateTopicsMs:popupMetrics.populateTopicsMs,popupRefreshTotalMs:popupMetrics.refreshStudyStateMs,
          startupRefreshResult:popupMetrics.startupRefreshResult};
        rows.push(row); fs.appendFileSync(outputPath,JSON.stringify(row)+'\n'); console.log('BLB_STUDY_HISTORY_PHASE_SAMPLE '+JSON.stringify(row));
      }finally{await page.close();}
    }
  }
  const summaries={};
  const keys=['initialSettingsStorageMs','initialTabsQueryMs','initialGetStateTotalMs','loadSelectedTopicStorageMs','loadSelectedTopicTotalMs','startupIifeTotalMs','autoStopStorageReadMs','autoStopServiceTotalMs','storageReadMs','sanitizeMs','getStudySessionsTotalMs','uiAggregationMs','uiStateTotalMs','messageRoundTripMs','populateTopicsMs','popupRefreshTotalMs'];
  for(const scenario of ['empty','populated']){
    const selected=rows.filter(x=>x.scenario===scenario);
    summaries[scenario]={samples:selected.length,sessionCount:selected[0].sessionCount,topicCount:selected[0].topicCount};
    for(const key of keys) { expect(selected.every(row=>Number.isFinite(row[key])), 'missing profiler metric '+key+' for '+scenario).toBe(true); summaries[scenario]['median'+key[0].toUpperCase()+key.slice(1)]=Number(median(selected.map(x=>x[key])).toFixed(3)); }
  }
  const pairedMedianDeltas={};
  for(const key of keys){
    const diffs=[];
    for(let sample=1;sample<=sampleCount;sample++){
      const a=rows.find(x=>x.sample===sample&&x.scenario==='empty');
      const b=rows.find(x=>x.sample===sample&&x.scenario==='populated');
      diffs.push(b[key]-a[key]);
    }
    pairedMedianDeltas[key]=Number(median(diffs).toFixed(3));
  }
  const summary={scenario:'31 paired popup starts; empty versus 100 Study sessions; test-only phase instrumentation',
    samplesPerVariant:sampleCount,datasetShape:{topics:20,sessions:100,refs:500,strongs:500,searchTerms:500,notes:300},summaries,pairedMedianDeltas};
  console.log('BLB_STUDY_HISTORY_PHASE_SUMMARY '+JSON.stringify(summary));
  fs.appendFileSync(outputPath,JSON.stringify({summary})+'\n');
  expect(rows).toHaveLength(sampleCount*2);
});
