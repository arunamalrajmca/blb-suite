const { test: base, expect } = require('./fixtures');
const fs = require('node:fs');
const path = require('node:path');

const test = base.extend({
  extensionPath: [async ({extensionPath}, use) => {
    const popupPath = path.join(extensionPath, 'popup.js');
    let popup = fs.readFileSync(popupPath, 'utf8');
    popup = "globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__ = {studyUiStateMessageCount:0};\n" + popup;
    const messageCall = "    response = await chrome.runtime.sendMessage({type:'blbSuiteGetStudyUiState', includeAutoStopMinutes});";
    if (popup.split(messageCall).length !== 2) throw new Error('Unable to instrument Study UI message count for hidden-panel profile');
    popup = popup.replace(messageCall, "    globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.studyUiStateMessageCount++;\n" + messageCall);
    fs.writeFileSync(popupPath, popup);
    await use(extensionPath);
  }, {scope:'worker'}]
});

test('profile popup startup with empty versus populated Study history', async ({context, extensionId, extensionWorker}) => {
  const sampleCount = Number(process.env.BLB_POPUP_STUDY_HISTORY_SAMPLES || 31);
  const outputPath = path.resolve(process.env.BLB_POPUP_STUDY_HISTORY_OUTPUT || path.join(__dirname, '../../test-results/popup-study-history-profile.jsonl'));
  const median = values => { const sorted=[...values].sort((a,b)=>a-b); return sorted[Math.floor(sorted.length/2)]; };
  test.setTimeout(10 * 60 * 1000);
  if (!Number.isInteger(sampleCount) || sampleCount < 11) throw new Error('BLB_POPUP_STUDY_HISTORY_SAMPLES must be an integer of at least 11');

  const topics = Array.from({length:20},(_,i)=>'Profile Topic '+String(i+1).padStart(2,'0'));
  const sessions = topics.flatMap((topic,ti)=>Array.from({length:5},(_,si)=>({
    id:'popup-profile-'+ti+'-'+si,title:topic,date:'2026-12-01',dateLabel:'12/01/2026',
    refs:Array.from({length:5},(_,ri)=>{const verse=si*5+ri+1;return {book:'Genesis',bookNumber:1,chapter:1,from:verse,to:verse,text:'Genesis 1:'+verse,version:'kjv'};}),
    strongs:Array.from({length:5},(_,i)=>'G'+(100+si*5+i)),
    searchTerms:Array.from({length:5},(_,i)=>'study term '+ti+' '+si+' '+i),
    notes:Array.from({length:3},(_,i)=>'Study Note '+ti+' '+si+' '+i)
  })));
  const common={masterEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{},redirectEnabled:false,popupTheme:'dark',currentStudySessionId:null,studyAutoStopMinutes:15,studyPausedTopic:'',studyPauseReason:''};
  const datasets={
    closed:{...common,masterEnabled:false,studyTopics:[],studySessions:[],studySelectedTopic:''},
    closedPopulated:{...common,masterEnabled:false,studyTopics:topics,studySessions:sessions,studySelectedTopic:topics[0]},
    empty:{...common,studyTopics:[],studySessions:[],studySelectedTopic:''},
    populated:{...common,studyTopics:topics,studySessions:sessions,studySelectedTopic:topics[0]}
  };
  fs.mkdirSync(path.dirname(outputPath),{recursive:true}); fs.writeFileSync(outputPath,'');
  const measurements=[]; const url='chrome-extension://'+extensionId+'/popup.html';

  const measure=async(sample,scenario)=>{
    await extensionWorker.evaluate(async dataset=>chrome.storage.local.set(dataset),datasets[scenario]);
    const page=await context.newPage(); const started=Date.now();
    try{
      await page.goto(url,{waitUntil:'domcontentloaded'});
      await expect(page.locator('body')).not.toHaveClass(/popup-loading/,{timeout:15000});
      if(scenario.startsWith('closed')){
        await expect(page.locator('#master')).not.toBeChecked();
        await expect(page.locator('#studyPanel')).not.toBeVisible({timeout:15000});
      }else{
        await expect(page.locator('#master')).toBeChecked();
        await expect(page.locator('#studyTopic')).toBeVisible({timeout:15000});
        await expect(page.locator('#studyTopic')).toBeEnabled({timeout:15000});
        await expect(page.locator('#studyTopic')).toHaveValue(datasets[scenario].studySelectedTopic);
      }
      const timing=await page.evaluate(()=>{
        const nav=performance.getEntriesByType('navigation')[0];
        return {domContentLoadedMs:nav?Number(nav.domContentLoadedEventEnd.toFixed(3)):null,
          loadEventMs:nav?Number(nav.loadEventEnd.toFixed(3)):null,
          studyControlsReadyMs:Number(performance.now().toFixed(3)),
          studyPanelVisible:Boolean(document.querySelector('#studyPanel')?.getClientRects().length),
          studyUiStateMessageCount:globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__?.studyUiStateMessageCount ?? null,
          primaryControlsPresent:Boolean(document.querySelector('#master')&&document.querySelector('#pageButton')&&document.querySelector('#doubleClick')&&document.querySelector('#redirectEnabled')),
          loadingClassRemoved:!document.body.classList.contains('popup-loading')};
      });
      expect(timing.primaryControlsPresent).toBe(true); expect(timing.loadingClassRemoved).toBe(true);
      expect(timing.studyPanelVisible).toBe(!scenario.startsWith('closed'));
      if(scenario.startsWith('closed')) expect(timing.studyUiStateMessageCount).toBe(0);
      else expect(timing.studyUiStateMessageCount).toBeGreaterThan(0);
      const row={sample,scenario,storedSessionCount:datasets[scenario].studySessions.length,storedTopicCount:datasets[scenario].studyTopics.length,wallClockToStudyControlsReadyMs:Date.now()-started,...timing};
      measurements.push(row); fs.appendFileSync(outputPath,JSON.stringify(row)+'\n'); console.log('BLB_POPUP_STUDY_HISTORY_SAMPLE '+JSON.stringify(row));
    }finally{await page.close();}
  };
  for(let sample=1;sample<=sampleCount;sample++){
    const order=sample%4===0
      ? ['closed','populated','closedPopulated','empty']
      : sample%4===1
        ? ['empty','closed','populated','closedPopulated']
        : sample%4===2
          ? ['populated','closedPopulated','empty','closed']
          : ['closedPopulated','empty','closed','populated'];
    for(const scenario of order) await measure(sample,scenario);
  }
  const summaries={};
  for(const scenario of ['closed','closedPopulated','empty','populated']){
    const rows=measurements.filter(row=>row.scenario===scenario);
    summaries[scenario]={samples:rows.length,sessions:datasets[scenario].studySessions.length,topics:datasets[scenario].studyTopics.length,
      medianDomContentLoadedMs:Number(median(rows.map(r=>r.domContentLoadedMs)).toFixed(3)),
      medianStudyControlsReadyMs:Number(median(rows.map(r=>r.studyControlsReadyMs)).toFixed(3)),
      medianWallClockToStudyControlsReadyMs:Number(median(rows.map(r=>r.wallClockToStudyControlsReadyMs)).toFixed(3))};
  }
  const summary={scenario:'interleaved fresh popup documents; Study panel hidden (master OFF) with empty and populated histories versus visible empty and 100-session histories',
    order:'31 repetitions per variant with rotating four-scenario order',samplesPerVariant:sampleCount,
    datasetShape:{populatedTopics:topics.length,populatedSessions:sessions.length,hiddenPopulatedSessions:sessions.length,refsPerSession:5,strongsPerSession:5,searchTermsPerSession:5,notesPerSession:3},
    summaries,populatedMinusEmptyMedianDelta:{
      domContentLoadedMs:Number((summaries.populated.medianDomContentLoadedMs-summaries.empty.medianDomContentLoadedMs).toFixed(3)),
      studyControlsReadyMs:Number((summaries.populated.medianStudyControlsReadyMs-summaries.empty.medianStudyControlsReadyMs).toFixed(3)),
      wallClockToStudyControlsReadyMs:Number((summaries.populated.medianWallClockToStudyControlsReadyMs-summaries.empty.medianWallClockToStudyControlsReadyMs).toFixed(3))}};
  console.log('BLB_POPUP_STUDY_HISTORY_SUMMARY '+JSON.stringify(summary));
  fs.appendFileSync(outputPath,JSON.stringify({summary})+'\n');
  expect(measurements).toHaveLength(sampleCount*4);
});

test('load Study state when a second popup enables the master switch', async ({context,extensionId,extensionWorker}) => {
  const topic='Externally Enabled Study Topic';
  await extensionWorker.evaluate(async topic => {
    await chrome.storage.local.set({
      masterEnabled:true,
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{},
      redirectEnabled:false,
      popupTheme:'dark',
      studyTopics:[topic],
      studySessions:[],
      studySelectedTopic:topic,
      currentStudySessionId:null,
      studyAutoStopMinutes:15,
      studyPausedTopic:'',
      studyPauseReason:''
    });
  },topic);
  const observer=await context.newPage();
  const controller=await context.newPage();
  try{
    await observer.goto('chrome-extension://'+extensionId+'/popup.html',{waitUntil:'domcontentloaded'});
    await expect(observer.locator('body')).not.toHaveClass(/popup-loading/,{timeout:15000});
    await expect(observer.locator('#master')).toBeChecked();
    await expect(observer.locator('#studyTopic')).toHaveValue(topic,{timeout:15000});

    await observer.locator('#master').click();
    await expect(observer.locator('#master')).not.toBeChecked({timeout:15000});
    await expect(observer.locator('#studyPanel')).not.toBeVisible({timeout:15000});
    await observer.evaluate(()=>{globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__.studyUiStateMessageCount=0;});

    await controller.goto('chrome-extension://'+extensionId+'/popup.html',{waitUntil:'domcontentloaded'});
    await expect(controller.locator('body')).not.toHaveClass(/popup-loading/,{timeout:15000});
    await expect(controller.locator('#master')).not.toBeChecked();
    await expect(controller.locator('#studyPanel')).not.toBeVisible();

    await controller.locator('#master').click();
    await expect(controller.locator('#master')).toBeChecked({timeout:15000});
    await expect(controller.locator('#studyPanel')).toBeVisible({timeout:15000});
    await expect(controller.locator('#studyTopic')).toHaveValue(topic,{timeout:15000});

    await expect(observer.locator('#master')).toBeChecked({timeout:15000});
    await expect(observer.locator('#studyPanel')).toBeVisible({timeout:15000});
    await expect(observer.locator('#studyTopic')).toHaveValue(topic,{timeout:15000});
    await observer.waitForFunction(()=>globalThis.__BLB_POPUP_STUDY_HISTORY_PROFILE__?.studyUiStateMessageCount>0,null,{timeout:15000});
  }finally{
    await observer.close();
    await controller.close();
  }
});
