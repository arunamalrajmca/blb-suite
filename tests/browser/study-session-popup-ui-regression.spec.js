const { test, expect } = require('./fixtures');

async function waitForStudyPopupReady(page) {
  await page.waitForFunction(
    () => !document.body.classList.contains('popup-loading') &&
      !document.body.classList.contains('sensitive-restricted'),
    null,
    { timeout: 10000 }
  );
  await expect(page.locator('#studyTopic')).toBeVisible();
  await expect(page.locator('#studyTopic')).toBeEnabled();
}

async function allDownloads(extensionWorker) {
  return extensionWorker.evaluate(() => new Promise(resolve => {
    chrome.downloads.search({}, items => resolve(items || []));
  }));
}

test('empty Study history UI state uses one storage read and preserves pause and auto-stop defaults', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({
      studySessions:[], studyTopics:[], currentStudySessionId:null,
      studyPausedTopic:'Faith', studyPauseReason:'manual', studyAutoStopMinutes:10
    });
    const storage = chrome.storage.local;
    const originalGet = storage.get.bind(storage);
    const calls = [];
    storage.get = function(keys, ...rest) {
      calls.push(keys);
      return originalGet(keys, ...rest);
    };
    try {
      const state = await getStudyUiState({includeAutoStopMinutes:true});
      return {state, calls};
    } finally {
      storage.get = originalGet;
    }
  });

  const studyStateReads = result.calls.filter(keys => {
    if (Array.isArray(keys)) return keys.some(key => [
      'studySessions', 'studyTopics', 'studyPausedTopic', 'studyPauseReason', 'studyAutoStopMinutes'
    ].includes(key));
    if (typeof keys === 'string') return [
      'studySessions', 'studyTopics', 'studyPausedTopic', 'studyPauseReason', 'studyAutoStopMinutes'
    ].includes(keys);
    return keys && typeof keys === 'object' && [
      'studySessions', 'studyTopics', 'studyPausedTopic', 'studyPauseReason', 'studyAutoStopMinutes'
    ].some(key => Object.prototype.hasOwnProperty.call(keys, key));
  });
  expect(studyStateReads).toHaveLength(1);
  expect(studyStateReads[0]).toMatchObject({
    studySessions:[], studyTopics:[], studyPausedTopic:'', studyPauseReason:'', studyAutoStopMinutes:15
  });
  expect(result.state).toMatchObject({
    ok:true, autoStopMinutes:10, pausedTopic:'Faith', pausedReason:'manual',
    topics:[], topicStats:{}, currentTopic:'', recording:false,
    recordingTopic:'', currentSession:null
  });
});

test('Study topic dropdown opens only after an explicit arrow-button action', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({
      masterEnabled: true,
      studyTopics: ['Grace', 'Faith'],
      studySelectedTopic: 'Grace',
      studySessions: [],
      currentStudySessionId: null
    });
  });
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);

  const topicInput = page.locator('#studyTopic');
  const topicMenu = page.locator('#topicMenu');
  await expect(topicMenu).toBeHidden();

  await topicInput.focus();
  await expect(topicMenu).toBeHidden();

  await page.locator('#topicArrow').click();
  await expect(topicMenu).toBeVisible();
  await expect(topicMenu.locator('.topic-option')).toHaveCount(2);

  await page.locator('#topicArrow').click();
  await expect(topicMenu).toBeHidden();
  await page.close();
});

test('Study Sessions auto-stop setting persists when changed in the popup', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Popup auto-stop setting ' + Date.now();
  const normalizedTopic = topic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');
  await extensionWorker.evaluate(async value => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    await chrome.storage.local.set({
      masterEnabled: true,
      studyTopics: [value],
      studySelectedTopic: value,
      currentStudySessionId: 'popup-auto-stop-regression',
      studySessions: [{
        id: 'popup-auto-stop-regression',
        title: value,
        date,
        dateLabel: date,
        refs: [],
        strongs: [],
        searchTerms: [],
        notes: []
      }]
    });
  }, normalizedTopic);
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await expect(page.locator('#studyTopic')).toHaveValue(normalizedTopic);

  const autoStop = page.locator('#studyAutoStop');
  await expect(autoStop).toBeVisible();
  await autoStop.selectOption('0');
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({ studyAutoStopMinutes: 15 })).studyAutoStopMinutes
  )).toBe(0);

  await autoStop.selectOption('10');
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({ studyAutoStopMinutes: 15 })).studyAutoStopMinutes
  )).toBe(10);
  await page.locator('#stopTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('Last Recording Stopped');
  await page.close();
});

test('Study auto-stop startup ensure preserves an existing deadline while explicit refresh re-arms it', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({
      masterEnabled:true,
      studyAutoStopMinutes:15,
      currentStudySessionId:'startup-alarm-deadline-preservation',
      studySessions:[]
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    await studyAutoStopAlarmRefreshPromise;
    await chrome.alarms.clear('blb-study-auto-stop');
    await chrome.alarms.create('blb-study-auto-stop', {
      when:Date.now() + 120000,
      periodInMinutes:1
    });
    const before = await chrome.alarms.get('blb-study-auto-stop');
    await scheduleStudyAutoStopAlarmEnsure();
    const afterEnsure = await chrome.alarms.get('blb-study-auto-stop');
    await refreshStudyAutoStopAlarm();
    const afterRefresh = await chrome.alarms.get('blb-study-auto-stop');
    await chrome.alarms.clear('blb-study-auto-stop');
    await scheduleStudyAutoStopAlarmEnsure();
    const recreated = await chrome.alarms.get('blb-study-auto-stop');
    return {
      beforeScheduledTime:before?.scheduledTime,
      afterEnsureScheduledTime:afterEnsure?.scheduledTime,
      afterRefreshScheduledTime:afterRefresh?.scheduledTime,
      recreated
    };
  });

  expect(result.beforeScheduledTime).toBeGreaterThan(Date.now());
  expect(result.afterEnsureScheduledTime).toBe(result.beforeScheduledTime);
  expect(result.afterRefreshScheduledTime).toBeLessThan(result.afterEnsureScheduledTime);
  expect(result.afterRefreshScheduledTime).toBeGreaterThan(Date.now());
  expect(result.recreated).toMatchObject({
    name:'blb-study-auto-stop',
    periodInMinutes:1
  });
});

test('Study Sessions popup starts recording, saves a note, and stops without losing history', async ({
  context,
  extensionId,
  extensionStorage,
  extensionWorker
}) => {
  await extensionStorage.clear();

  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);

  const topic = 'Popup UI regression ' + Date.now();
  const note = 'Note saved through the visible popup controls';
  const normalizedTopic = topic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');

  await page.locator('#studyTopic').fill(topic);
  await expect(page.locator('#startTopic')).toBeEnabled();
  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('Recording started');

  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get(['currentStudySessionId', 'studySelectedTopic']);
    return { recording: Boolean(state.currentStudySessionId), topic: state.studySelectedTopic };
  })).toEqual({ recording: true, topic: normalizedTopic });

  await page.locator('#studyNote').fill(note);
  await page.locator('#studyNote').press('Control+Enter');
  await expect(page.locator('#studyStatus')).toContainText('Note saved to');

  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get(['currentStudySessionId', 'studySessions']);
    const session = state.studySessions.find(item => item.id === state.currentStudySessionId);
    return session?.notes || [];
  })).toContain('Note Saved Through the Visible Popup Controls');

  await page.locator('#stopTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('Last Recording Stopped');

  const finalState = await extensionWorker.evaluate(() => chrome.storage.local.get([
    'currentStudySessionId', 'studySessions', 'studySelectedTopic'
  ]));
  expect(finalState.currentStudySessionId).toBeNull();
  expect(finalState.studySelectedTopic).toBe('');
  expect(finalState.studySessions.some(session =>
    session.title === normalizedTopic &&
    session.notes.includes('Note Saved Through the Visible Popup Controls')
  )).toBe(true);

  await page.close();
});

test('Study note save reports runtime messaging failure and preserves the draft', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Note message failure ' + Date.now();
  const note = 'Draft must remain available after a failed message';
  const normalizedTopic = topic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');
  await extensionWorker.evaluate(async value => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
    await chrome.storage.local.set({
      masterEnabled:true,
      studyTopics:[value],
      studySelectedTopic:value,
      currentStudySessionId:'note-message-failure-session',
      studySessions:[{
        id:'note-message-failure-session', title:value, date, dateLabel:date,
        refs:[], strongs:[], searchTerms:[], notes:[]
      }]
    });
  }, normalizedTopic);

  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await page.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => message?.type === 'blbSuiteAddStudyNoteToTopic'
        ? Promise.reject(new Error('simulated service worker unavailable'))
        : original(message)
    });
  });
  await page.locator('#studyNote').fill(note);
  await page.locator('#studyNote').press('Control+Enter');
  await expect(page.locator('#studyStatus')).toContainText(
    'Unable to communicate with Study Sessions. Your note was not saved'
  );
  await expect(page.locator('#studyNote')).toHaveValue(note);
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get({studySessions:[]});
    return state.studySessions.find(item => item.id === 'note-message-failure-session')?.notes || [];
  })).toEqual([]);
  await page.close();
});

test('Study PDF downloads distinguish runtime messaging failures from empty data', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Download message failure ' + Date.now();
  await extensionWorker.evaluate(async value => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
    await chrome.storage.local.set({
      masterEnabled:true,
      studyTopics:[value],
      studySelectedTopic:value,
      studySessions:[{
        id:'download-message-failure-session', title:value, date, dateLabel:date,
        refs:[{book:'John',bookNumber:43,chapter:3,from:16,to:16,version:'kjv',text:'3:16'}],
        strongs:[], searchTerms:[], notes:['Download failure fixture']
      }]
    });
  }, topic);

  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await page.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    const types = new Set([
      'blbSuiteDownloadStudyTopic',
      'blbSuiteDownloadStudyWhole',
      'blbSuiteDownloadStudyDate'
    ]);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => types.has(message?.type)
        ? Promise.reject(new Error('simulated service worker unavailable'))
        : original(message)
    });
  });

  await page.locator('#downloadMenuButton').click();
  await page.locator('#downloadTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('The topic PDF was not downloaded');
  await page.locator('#downloadMenuButton').click();
  await page.locator('#downloadWhole').click();
  await expect(page.locator('#studyStatus')).toContainText('The whole-study PDF was not downloaded');
  await page.locator('#downloadMenuButton').click();
  await page.locator('#downloadDate').click();
  await page.locator('#dateToday').click();
  await expect(page.locator('#studyStatus')).toContainText('The date PDF was not downloaded');
  await expect.poll(async () => extensionWorker.evaluate(() => new Promise(resolve =>
    chrome.downloads.search({}, items => resolve((items || []).filter(item =>
      item.state === 'in_progress' || item.state === 'complete'
    ).length))
  ))).toBe(0);
  await page.close();
});

test('Study clear actions report runtime messaging failures without deleting data', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Clear message failure ' + Date.now();
  const normalizedTopic = topic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');
  await extensionWorker.evaluate(async value => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
    await chrome.storage.local.set({
      masterEnabled:true,
      studyTopics:[value],
      studySelectedTopic:value,
      currentStudySessionId:null,
      studySessions:[{
        id:'clear-message-failure-session', title:value, date, dateLabel:date,
        refs:[], strongs:[], searchTerms:[], notes:['Preserve me']
      }]
    });
  }, normalizedTopic);

  const page = await context.newPage();
  page.on('dialog', dialog => dialog.accept());
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await page.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    const types = new Set(['blbSuiteClearStudyTopic','blbSuiteClearStudy']);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => types.has(message?.type)
        ? Promise.reject(new Error('simulated service worker unavailable'))
        : original(message)
    });
  });

  await page.locator('#clearStudy').click();
  await page.locator('#clearSelectedTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('The selected topic was not deleted');
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get({studyTopics:[], studySessions:[]});
    return {topics:state.studyTopics.length, sessions:state.studySessions.length};
  })).toEqual({topics:1,sessions:1});

  await page.locator('#clearStudy').click();
  await page.locator('#clearAllTopics').click();
  await expect(page.locator('#studyStatus')).toContainText('Study data was not cleared');
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get({studyTopics:[], studySessions:[]});
    return {topics:state.studyTopics.length, sessions:state.studySessions.length};
  })).toEqual({topics:1,sessions:1});
  await page.close();
});

test('Study recording does not start when selected-topic synchronization fails', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  const topic = 'Topic sync failure ' + Date.now();
  await page.locator('#studyTopic').fill(topic);

  await page.evaluate(() => {
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => message?.type === 'blbSuiteCommitStudyTopicSelection'
        ? Promise.resolve({ok:false, error:'simulated-topic-commit-failure'})
        : originalSendMessage(message)
    });
  });

  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText(
    'Unable to save the selected topic. Recording was not started'
  );
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({currentStudySessionId:null})).currentStudySessionId
  )).toBeNull();
  await page.close();
});

test('Study stop does not stop when its selection request cannot begin', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Stopped topic sync failure';
  await extensionWorker.evaluate(async value => {
    await chrome.storage.local.set({
      masterEnabled:true,
      studyAutoStopMinutes:0,
      studySelectedTopic:value
    });
    const result = await startStudyTopicFromPopup(value);
    if (!result?.ok) throw new Error('Could not start fixture Study recording');
  }, topic);

  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await expect(page.locator('#stopTopic')).toBeEnabled();

  await page.evaluate(() => {
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => message?.type === 'blbSuiteBeginStudyTopicSelection'
        ? Promise.resolve({ok:false, error:'simulated-topic-begin-failure'})
        : originalSendMessage(message)
    });
  });

  await page.locator('#stopTopic').click();
  await expect(page.locator('#studyStatus')).toContainText(
    'The recording was not stopped'
  );
  const state = await extensionWorker.evaluate(async () => chrome.storage.local.get({
    currentStudySessionId:null,
    studySelectedTopic:''
  }));
  expect(state.currentStudySessionId).toBeTruthy();
  expect(state.studySelectedTopic).toBe(topic);
  await page.close();
});

test('a superseded topic blur autosave does not replace successful Start feedback', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  const topic = 'Superseded topic autosave ' + Date.now();
  const normalizedTopic = topic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');

  await page.evaluate(() => {
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    const pending = [];
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => message?.type === 'blbSuiteSaveStudyTopic'
        ? new Promise(resolve => pending.push({message, resolve}))
        : originalSendMessage(message)
    });
    window.__pendingTopicSaves = pending;
    window.__releasePendingTopicSave = async () => {
      const item = pending.shift();
      if (!item) throw new Error('No delayed topic save was pending');
      const response = await originalSendMessage(item.message);
      window.__releasedTopicSaveResponse = response;
      item.resolve(response);
      return response;
    };
  });

  await page.locator('#studyTopic').fill(topic);
  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('Recording started');
  await expect.poll(() => page.evaluate(() => window.__pendingTopicSaves.length)).toBe(1);

  await page.evaluate(() => window.__releasePendingTopicSave());
  await expect.poll(() => page.evaluate(() => window.__releasedTopicSaveResponse?.reason))
    .toBe('stale-selection');
  await expect(page.locator('#studyStatus')).toContainText('Recording started');
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get({
      currentStudySessionId:null,
      studySelectedTopic:''
    });
    return {recording:Boolean(state.currentStudySessionId), topic:state.studySelectedTopic};
  })).toEqual({recording:true, topic:normalizedTopic});
  await page.close();
});

test('Study note autosaves from a cleared recording cannot write into a restarted topic', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const outcome = await extensionWorker.evaluate(async () => {
    const topic = 'Cross Popup Note Race';
    const oldSessionId = 'cleared-study-session-before-restart';
    await chrome.storage.local.set({
      masterEnabled:true,
      studyAutoStopMinutes:0,
      studyTopics:[topic],
      studySelectedTopic:topic,
      currentStudySessionId:oldSessionId,
      studyLastActivityAt:Date.now(),
      studySessions:[{
        id:oldSessionId,
        title:topic,
        date:'2026-11-16',
        dateLabel:'16 November 2026',
        refs:[],strongs:[],searchTerms:[],notes:['Original Note']
      }]
    });

    const cleared = await clearStudyTopic(topic);
    if (!cleared.ok) throw new Error('Could not clear the original Study topic');

    const restarted = await startStudyTopicFromPopup(topic);
    if (!restarted.ok) throw new Error('Could not restart the cleared Study topic');
    const afterRestart = await chrome.storage.local.get({
      currentStudySessionId:null,
      studySessions:[]
    });
    const newSessionId = afterRestart.currentStudySessionId;
    if (!newSessionId || newSessionId === oldSessionId) {
      throw new Error('Restart did not create a distinct Study session');
    }

    // Simulate delayed blur/autosave messages from another popup whose UI
    // still refers to the session that was deleted before this restart.
    const staleAdd = await addStudyNoteToTopic(topic, 'Stale note from old popup', oldSessionId);
    const staleUpdate = await updateStudyNoteToTopic(topic, 'Original Note', 'Stale edit from old popup', oldSessionId);
    const afterStaleWrites = await chrome.storage.local.get({studySessions:[]});
    const currentAfterStaleWrites = afterStaleWrites.studySessions.find(session => session.id === newSessionId);

    const validAdd = await addStudyNoteToTopic(topic, 'Current session note', newSessionId);
    const finalState = await chrome.storage.local.get({studySessions:[]});
    const currentFinal = finalState.studySessions.find(session => session.id === newSessionId);
    return {
      staleAdd,
      staleUpdate,
      currentAfterStaleWrites,
      validAdd,
      currentFinal
    };
  });

  expect(outcome.staleAdd).toMatchObject({ok:false, reason:'stale-session'});
  expect(outcome.staleUpdate).toMatchObject({ok:false, reason:'stale-session'});
  expect(outcome.currentAfterStaleWrites.notes).toEqual([]);
  expect(outcome.validAdd).toMatchObject({ok:true, topic:'Cross Popup Note Race'});
  expect(outcome.currentFinal.notes).toEqual(['Current Session Note']);
});

test('Study Sessions popup pauses and restarts the selected recording without creating duplicate history', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  const topic = 'Popup pause resume ' + Date.now();
  const normalizedTopic = topic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');

  await page.locator('#studyTopic').fill(topic);
  await expect(page.locator('#startTopic')).toBeEnabled();
  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('Recording started');

  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('Recording paused');
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get(['currentStudySessionId', 'studySelectedTopic', 'studySessions']);
    return {
      currentStudySessionId: state.currentStudySessionId ?? null,
      selectedTopic: state.studySelectedTopic,
      sessions: state.studySessions.length
    };
  })).toMatchObject({ currentStudySessionId: null, selectedTopic: normalizedTopic, sessions: 1 });

  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('Recording started');
  const resumed = await extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get(['currentStudySessionId', 'studySessions']);
    return { active: Boolean(state.currentStudySessionId), count: state.studySessions.length };
  });
  expect(resumed).toEqual({ active: true, count: 1 });

  await page.locator('#stopTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('Last Recording Stopped');
  await page.close();
});

test('Study Sessions popup rejects an empty topic without starting a recording', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);

  await expect(page.locator('#startTopic')).toBeDisabled();
  await expect(page.locator('#studyStatus')).not.toContainText('Recording started');
  const state = await extensionWorker.evaluate(() => chrome.storage.local.get([
    'currentStudySessionId', 'studySessions'
  ]));
  expect(state.currentStudySessionId ?? null).toBeNull();
  expect(state.studySessions ?? []).toHaveLength(0);
  await page.close();
});



test('Study Sessions History menu opens the saved Strong\'s entries and Criteria Search terms', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Popup history actions ' + Date.now();
  const normalizedTopic = topic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');
  await extensionWorker.evaluate(async value => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    await chrome.storage.local.set({
      masterEnabled: true,
      studyTopics: [value],
      studySelectedTopic: value,
      studySessions: [{
        id: 'popup-history-regression',
        title: value,
        date,
        dateLabel: date,
        refs: [
          {book:'John', bookNumber:43, chapter:3, from:16, to:16, version:'kjv', text:'3:16'},
          {book:'Romans', bookNumber:45, chapter:8, from:28, to:28, version:'kjv', text:'8:28'}
        ],
        strongs: ['H430'],
        searchTerms: ['Grace', 'Mercy'],
        notes: []
      }]
    });
  }, normalizedTopic);

  let submittedMultiVerseText = '';
  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>Study history fixture</title></head><body>Study history fixture</body></html>'
  }));
  await context.route('https://www.blueletterbible.org/tools/MultiVerse.cfm', route => {
    submittedMultiVerseText = new URLSearchParams(route.request().postData() || '').get('mvText') || '';
    return route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><title>MultiVerse fixture</title></head><body>MultiVerse fixture</body></html>'
    });
  });
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await expect.poll(() => page.locator('#studyTopic').inputValue()).toBe(normalizedTopic);

  await page.locator('#multiView').click();
  await expect(page.locator('#historyMenu')).toBeVisible();
  await expect(page.locator('#historyStrongs')).toBeEnabled();
  await page.locator('#historyStrongs').click();
  await expect(page.locator('#studyStatus')).toContainText("Opened 1 KJV Strong's entry");
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.tabs.query({})).some(tab =>
      [tab.url, tab.pendingUrl].some(url => /\/lexicon\/h430\/kjv\/wlc\/0-1\//i.test(url || ''))
    )
  )).toBe(true);

  await page.locator('#multiView').click();
  await expect(page.locator('#historySearchTerms')).toBeEnabled();
  await page.locator('#historySearchTerms').click();
  await expect(page.locator('#studyStatus')).toContainText('Opened 1 Criteria Search tab');
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs.some(tab => [tab.url, tab.pendingUrl].some(rawUrl => {
      const value = String(rawUrl || '');
      if (!value.includes('/search/search.cfm?')) return false;
      try {
        const criteria = new URL(value).searchParams.get('Criteria') || '';
        return criteria.toLowerCase() === 'grace or mercy';
      } catch (_) {
        return false;
      }
    }));
  })).toBe(true);

  await page.locator('#multiView').click();
  await expect(page.locator('#historyVerseRefs')).toBeEnabled();
  await page.locator('#historyVerseRefs').click();
  await expect(page.locator('#studyStatus')).toContainText('Opening 2 references in MultiVerse');
  await expect.poll(() => submittedMultiVerseText).toBe('john 3:16; romans 8:28');
  await page.close();
});

test('Study Sessions keeps the selected recording topic when clearing it cannot stop', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Popup stop failure preserves topic ' + Date.now();
  const normalizedTopic = topic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');
  await extensionWorker.evaluate(async value => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    await chrome.storage.local.set({
      masterEnabled: true,
      studyTopics: [value],
      studySelectedTopic: value,
      currentStudySessionId: 'popup-clear-stop-failure-regression',
      studySessions: [{
        id: 'popup-clear-stop-failure-regression',
        title: value,
        date,
        dateLabel: date,
        refs: [],
        strongs: [],
        searchTerms: [],
        notes: []
      }]
    });
  }, normalizedTopic);

  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await expect(page.locator('#studyTopic')).toHaveValue(normalizedTopic);
  await page.evaluate(() => {
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (message, ...args) => {
      if (message?.type === 'blbSuiteStopStudyRecording') {
        return Promise.resolve({ok:false, reason:'storage-write-failed'});
      }
      return originalSendMessage(message, ...args);
    };
  });

  await page.locator('#clearSelectedTopicInput').click();
  await expect(page.locator('#studyStatus')).toContainText('Unable to stop recording.');
  await expect(page.locator('#studyTopic')).toHaveValue(normalizedTopic);
  const state = await extensionWorker.evaluate(() => chrome.storage.local.get([
    'studySelectedTopic', 'currentStudySessionId'
  ]));
  expect(state.studySelectedTopic).toBe(normalizedTopic);
  expect(state.currentStudySessionId).toBe('popup-clear-stop-failure-regression');
  await page.close();
});

test("Study Sessions History reports partial Strong's destination failures", async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Popup partial Strong history ' + Date.now();
  const normalizedTopic = topic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');
  await extensionWorker.evaluate(async value => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    await chrome.storage.local.set({
      masterEnabled: true,
      studyTopics: [value],
      studySelectedTopic: value,
      studySessions: [{
        id: 'popup-partial-strong-history-regression',
        title: value,
        date,
        dateLabel: date,
        refs: [],
        strongs: ['H430', 'H3068'],
        searchTerms: [],
        notes: []
      }]
    });
  }, normalizedTopic);

  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await expect.poll(() => page.locator('#studyTopic').inputValue()).toBe(normalizedTopic);
  await page.evaluate(async () => {
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (message, ...args) => {
      if (message?.type === 'blbSuiteOpenStrongHistoryBatch') {
        return Promise.resolve({
          ok:false,
          opened:1,
          total:2,
          failures:[{value:'H430', reason:'tab-create-failed'}]
        });
      }
      return originalSendMessage(message, ...args);
    };
  });

  await page.locator('#multiView').click();
  await page.locator('#historyStrongs').click();
  await expect(page.locator('#studyStatus')).toContainText("Opened 1 of 2 KJV Strong's entries");
  await expect(page.locator('#studyStatus')).toContainText('Please retry the missing entries.');
  await page.close();
});

test("Study history tab batches finish after the popup closes and reopens", async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Popup history batch lifetime ' + Date.now();
  const normalizedTopic = topic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');
  await extensionWorker.evaluate(async value => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    await chrome.storage.local.set({
      masterEnabled:true,
      studyTopics:[value],
      studySelectedTopic:value,
      studySessions:[{
        id:'popup-history-batch-lifetime',
        title:value,
        date,
        dateLabel:date,
        refs:[],
        strongs:['H430','H3068'],
        searchTerms:[],
        notes:[]
      }]
    });
    const originalCreate = chrome.tabs.create.bind(chrome.tabs);
    let signalStarted;
    let releaseFirstCreate;
    globalThis.__studyHistoryBatchStarted = new Promise(resolve => { signalStarted = resolve; });
    globalThis.__releaseStudyHistoryBatchCreate = () => releaseFirstCreate?.();
    let first = true;
    chrome.tabs.create = async (...args) => {
      if (first) {
        first = false;
        signalStarted();
        await new Promise(resolve => { releaseFirstCreate = resolve; });
      }
      return originalCreate(...args);
    };
  }, normalizedTopic);

  const firstPopup = await context.newPage();
  await firstPopup.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(firstPopup);
  await firstPopup.locator('#multiView').click();
  await firstPopup.locator('#historyStrongs').click();

  await extensionWorker.evaluate(() => globalThis.__studyHistoryBatchStarted);
  await firstPopup.close();

  const reopenedPopup = await context.newPage();
  await reopenedPopup.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(reopenedPopup);
  await expect(reopenedPopup.locator('#studyTopic')).toHaveValue(normalizedTopic);

  await extensionWorker.evaluate(() => globalThis.__releaseStudyHistoryBatchCreate());
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const urls = tabs.flatMap(tab => [tab.url, tab.pendingUrl]).filter(Boolean);
    return {
      h430:urls.some(url => url.toLowerCase().includes('/lexicon/h430/kjv/wlc/0-1/')),
      h3068:urls.some(url => url.toLowerCase().includes('/lexicon/h3068/kjv/wlc/0-1/'))
    };
  }), {timeout:15000}).toEqual({h430:true,h3068:true});

  await expect(reopenedPopup.locator('#studyTopic')).toHaveValue(normalizedTopic);
  await reopenedPopup.close();
});

test('Study Sessions popup exposes whole-study and date-filtered PDF downloads', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Popup PDF actions ' + Date.now();
  await extensionWorker.evaluate(async value => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    await chrome.storage.local.set({
      masterEnabled: true,
      studyTopics: [value],
      studySelectedTopic: value,
      studySessions: [{
        id: 'popup-pdf-regression',
        title: value,
        date,
        dateLabel: date,
        refs: [{book:'John', bookNumber:43, chapter:3, from:16, to:16, version:'kjv', text:'3:16'}],
        strongs: [],
        searchTerms: ['Grace'],
        notes: ['PDF action regression note']
      }]
    });
  }, topic);

  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);

  await page.locator('#downloadMenuButton').click();
  await expect(page.locator('#downloadWhole')).toBeEnabled();
  await page.locator('#downloadWhole').click();
  await expect(page.locator('#studyStatus')).toContainText('Whole study PDF downloaded.');

  await page.locator('#downloadMenuButton').click();
  await expect(page.locator('#downloadDate')).toBeEnabled();
  await page.locator('#downloadDate').click();
  await expect(page.locator('#dateQuickMenu')).toBeVisible();
  await page.locator('#dateToday').click();
  await expect(page.locator('#studyStatus')).toContainText('Date PDF downloaded:');

  await expect.poll(async () => extensionWorker.evaluate(() => new Promise(resolve => {
    chrome.downloads.search({}, items => resolve((items || []).filter(item =>
      item.state === 'complete' && /^data:application\/pdf;base64,/.test(item.url || '')
    ).length));
  }))).toBeGreaterThanOrEqual(2);
  await page.close();
});




test('Study Sessions auto-stop validates intervals and independently controls its alarm lifecycle', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({
      masterEnabled: true,
      studyAutoStopMinutes: 15,
      currentStudySessionId: 'auto-stop-lifecycle-regression',
      studyLastActivityAt: Date.now(),
      studySessions: [{
        id: 'auto-stop-lifecycle-regression',
        title: 'Auto Stop Lifecycle',
        date: '2026-11-12',
        dateLabel: '2026-11-12',
        refs: [],
        strongs: [],
        searchTerms: [],
        notes: []
      }]
    });
  });

  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);

  const send = minutes => page.evaluate(value => new Promise(resolve => {
    chrome.runtime.sendMessage({ type: 'blbSuiteSetStudyAutoStopMinutes', minutes: value }, resolve);
  }), minutes);
  const readAlarm = () => extensionWorker.evaluate(() => new Promise(resolve => {
    chrome.alarms.get('blb-study-auto-stop', resolve);
  }));

  const invalid = await send(7);
  expect(invalid).toMatchObject({ ok: false, error: 'Invalid auto-stop interval' });
  expect((await extensionWorker.evaluate(() => chrome.storage.local.get('studyAutoStopMinutes'))).studyAutoStopMinutes).toBe(15);

  await expect.poll(readAlarm).toMatchObject({ name: 'blb-study-auto-stop', periodInMinutes: 1 });
  expect(await send(0)).toMatchObject({ ok: true, minutes: 0 });
  await expect.poll(readAlarm).toBeUndefined();

  expect(await send(10)).toMatchObject({ ok: true, minutes: 10 });
  await expect.poll(readAlarm).toMatchObject({ name: 'blb-study-auto-stop', periodInMinutes: 1 });

  await extensionWorker.evaluate(() => chrome.storage.local.set({ masterEnabled: false }));
  await expect.poll(readAlarm).toBeUndefined();

  await extensionWorker.evaluate(() => chrome.storage.local.set({ masterEnabled: true }));
  await expect.poll(readAlarm).toMatchObject({ name: 'blb-study-auto-stop', periodInMinutes: 1 });

  await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({ currentStudySessionId: null });
    await chrome.alarms.clear('blb-study-auto-stop');
  });
  await page.close();
});

// Keep export regressions in the established Study Sessions spec so the existing
// Study Sessions CI selector discovers and executes them with the rest of the suite.

// Export success and rejection paths share this established Study Sessions spec.
// Keep the focused browser run tied to the current spec inventory.
test('Study export topic filtering safely ignores sessions with missing or non-string titles', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const downloadsBefore = await allDownloads(extensionWorker);
  const lastDownloadId = Math.max(0, ...downloadsBefore.map(entry => Number(entry.id) || 0));
  const exported = await extensionWorker.evaluate(async () => {
    const empty = {refs:[],strongs:[],searchTerms:[],notes:[]};
    await chrome.storage.local.set({studySessions:[
      {id:'malformed-number-title',title:42,date:'2026-12-15',...empty},
      {id:'malformed-missing-title',date:'2026-12-15',...empty},
      {id:'valid-grace-topic',title:'Grace',date:'2026-12-15',...empty,notes:['Grace export remains available']}
    ]});
    return await exportStudySessions('topic: Grace');
  });
  expect(exported).toBe(true);

  await expect.poll(async () => {
    const downloads = await allDownloads(extensionWorker);
    return downloads.find(entry =>
      Number(entry.id) > lastDownloadId &&
      entry.state === 'complete' &&
      /^data:application\/pdf;base64,/.test(entry.url || '')
    );
  }).toBeDefined();
  const downloads = await allDownloads(extensionWorker);
  const item = downloads.find(entry =>
    Number(entry.id) > lastDownloadId &&
    entry.state === 'complete' &&
    /^data:application\/pdf;base64,/.test(entry.url || '')
  );
  expect(item).toBeDefined();
  const pdf = Buffer.from(item.url.split(',')[1], 'base64').toString('latin1');
  expect(pdf).toContain('Grace');
  expect(pdf).toContain('Grace Export Remains Available');
  expect(pdf).not.toContain('SESSION: 42');

  const suggestedFilename = await extensionWorker.evaluate(async () => {
    const originalDownload = chrome.downloads.download;
    let filename = '';
    chrome.downloads.download = (options, callback) => {
      filename = options.filename;
      callback(123);
    };
    try {
      await exportStudySessions('topic: Grace');
      return filename;
    } finally {
      chrome.downloads.download = originalDownload;
    }
  });
  expect(suggestedFilename).toBe('KJV_Scripture_Tools_Notes_Grace.pdf');
});

test('Study export: selected Study Topic exports a PDF containing its saved reference and note', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');

  const topic = 'Export Regression ' + Date.now();
  const note = 'Study Export Integration Note';
  await page.locator('#studyTopic').fill(topic);
  await expect(page.locator('#startTopic')).toBeEnabled();
  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('Recording started');

  await page.locator('#studyNote').fill(note);
  await page.locator('#studyNote').press('Control+Enter');
  await expect(page.locator('#studyStatus')).toContainText('Note saved to');

  await context.route('https://www.blueletterbible.org/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>Study export fixture</title></head><body><main>Study export fixture</main></body></html>'
  }));
  const blbPage = await context.newPage();
  await blbPage.goto('https://www.blueletterbible.org/kjv/jhn/3/16/', { waitUntil: 'domcontentloaded' });
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get(['studySessions', 'currentStudySessionId']);
    const session = state.studySessions.find(item => item.id === state.currentStudySessionId);
    return session?.refs || [];
  })).toContainEqual(expect.objectContaining({
    book: 'john', chapter: 3, from: 16, to: 16, version: 'kjv'
  }));

  await blbPage.goto('https://www.blueletterbible.org/search/search.cfm?Criteria=grace', { waitUntil: 'domcontentloaded' });
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get(['studySessions', 'currentStudySessionId']);
    const session = state.studySessions.find(item => item.id === state.currentStudySessionId);
    return session?.searchTerms || [];
  })).toContain('Grace');
  await blbPage.close();

  await page.locator('#downloadMenuButton').click();
  await page.locator('#downloadTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('PDF downloaded: ' + topic);

  await expect.poll(async () => {
    const downloads = await allDownloads(extensionWorker);
    return downloads.filter(item => item.state === 'complete' && /^data:application\/pdf;base64,/.test(item.url || '')).length;
  }).toBeGreaterThan(0);

  const downloads = await allDownloads(extensionWorker);
  const item = downloads.find(entry => entry.state === 'complete' && /^data:application\/pdf;base64,/.test(entry.url || ''));
  expect(item).toBeDefined();
  const pdf = Buffer.from(item.url.split(',')[1], 'base64').toString('latin1');
  expect(pdf.startsWith('%PDF-1.4')).toBe(true);
  expect(pdf).toContain(topic);
  expect(pdf).toContain('John');
  expect(pdf).toContain(note);
  expect(pdf).toContain('Grace');

  await page.close();
});

test('Study export: rejects empty data, malformed dates, and topics without content without downloading', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');

  const emptyWhole = await page.evaluate(() => chrome.runtime.sendMessage({
    type: 'blbSuiteDownloadStudyWhole'
  }));
  expect(emptyWhole).toEqual({ok:false});

  const invalidDate = await page.evaluate(() => chrome.runtime.sendMessage({
    type: 'blbSuiteDownloadStudyDate',
    date: '2026/02/31'
  }));
  expect(invalidDate).toEqual({ok:false});

  const emptyTopic = 'Empty export topic ' + Date.now();
  const normalizedEmptyTopic = emptyTopic.split(' ').map(word =>
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(' ');
  const saved = await page.evaluate(topic => chrome.runtime.sendMessage({
    type: 'blbSuiteSaveStudyTopic',
    title: topic
  }), emptyTopic);
  expect(saved).toMatchObject({ok:true, topic:normalizedEmptyTopic});

  const topicExport = await page.evaluate(topic => chrome.runtime.sendMessage({
    type: 'blbSuiteDownloadStudyTopic',
    topic
  }), saved.topic);
  expect(topicExport).toEqual({ok:false});
  expect(await allDownloads(extensionWorker)).toEqual([]);
  await page.close();
});


test('Study Sessions auto-stop reports a rejected save and restores the persisted value', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({
      masterEnabled:true,
      studyAutoStopMinutes:15,
      studyTopics:['Auto Stop Failure'],
      studySelectedTopic:'Auto Stop Failure',
      currentStudySessionId:'auto-stop-save-failure',
      studySessions:[{
        id:'auto-stop-save-failure',
        title:'Auto Stop Failure',
        date:'2026-11-13',
        dateLabel:'2026-11-13',
        refs:[],strongs:[],searchTerms:[],notes:[]
      }]
    });
  });
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await page.evaluate(() => {
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => message?.type === 'blbSuiteSetStudyAutoStopMinutes'
        ? Promise.resolve({ok:false,error:'simulated-save-failure'})
        : originalSendMessage(message)
    });
  });

  const autoStop = page.locator('#studyAutoStop');
  await expect(autoStop).toHaveValue('15');
  await autoStop.selectOption('10');
  await expect(autoStop).toHaveValue('15');
  await expect(page.locator('#studyStatus')).toContainText(
    'Unable to save the inactivity stop setting. The previous value was restored.'
  );
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({studyAutoStopMinutes:15})).studyAutoStopMinutes
  )).toBe(15);
  await page.close();
});

test('Study Sessions topic blur reports when the topic could not be saved', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await page.evaluate(() => {
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => message?.type === 'blbSuiteSaveStudyTopic'
        ? Promise.resolve({ok:false,error:'simulated-topic-save-failure'})
        : originalSendMessage(message)
    });
  });

  await page.locator('#studyTopic').fill('Unsaved Topic Failure');
  await page.locator('#studyTopic').press('Tab');
  await expect(page.locator('#studyStatus')).toContainText(
    'Unable to save this Study topic. Please try again.'
  );
  const stored = await extensionWorker.evaluate(() => chrome.storage.local.get({
    studyTopics:[],
    studySelectedTopic:''
  }));
  expect(stored.studyTopics).not.toContain('Unsaved Topic Failure');
  expect(stored.studySelectedTopic).not.toBe('Unsaved Topic Failure');
  await page.close();
});

test('Study Sessions retries clearing an orphaned auto-stop alarm after recording stops', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionWorker.evaluate(async () => {
    // This is the persisted state left behind when stopping a recording
    // succeeds but Chrome rejects the alarm-clear operation.
    const refreshGenerationBefore = studyAutoStopAlarmRefreshGeneration;
    await chrome.storage.local.set({
      masterEnabled:true,
      studyAutoStopMinutes:15,
      currentStudySessionId:null,
      studyLastActivityAt:0
    });
    // Wait for the actual storage-change refresh, rather than guessing how
    // long its asynchronous alarm cleanup will take.
    for (let attempt = 0; attempt < 100 && studyAutoStopAlarmRefreshGeneration === refreshGenerationBefore; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    if (studyAutoStopAlarmRefreshGeneration === refreshGenerationBefore) {
      throw new Error('Study auto-stop alarm refresh did not observe the stopped recording state');
    }
    await studyAutoStopAlarmRefreshPromise;
    await chrome.alarms.create('blb-study-auto-stop', {delayInMinutes:1, periodInMinutes:1});
  });

  const orphanBeforeRetry = await extensionWorker.evaluate(async () => ({
    state:await chrome.storage.local.get({
      currentStudySessionId:'unexpected-recording',
      studyLastActivityAt:-1
    }),
    alarm:await chrome.alarms.get('blb-study-auto-stop')
  }));
  expect(orphanBeforeRetry.state).toMatchObject({
    currentStudySessionId:null,
    studyLastActivityAt:0
  });
  expect(orphanBeforeRetry.alarm).toMatchObject({
    name:'blb-study-auto-stop',
    periodInMinutes:1
  });

  // The next alarm wake must retry cleanup even though no recording remains.
  await extensionWorker.evaluate(() => checkStudyAutoStop());
  await expect.poll(() => extensionWorker.evaluate(() =>
    chrome.alarms.get('blb-study-auto-stop')
  )).toBeUndefined();
});

test('Study Sessions restores the previous recording when the new recording alarm fails', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({
      masterEnabled:true,
      studyAutoStopMinutes:15,
      studySelectedTopic:'Existing Topic',
      currentStudySessionId:'existing-recording-before-alarm-failure',
      studyLastActivityAt:1700000000000,
      studyPausedTopic:'Previously Paused Topic',
      studyPauseReason:'manual',
      studyTopics:['Existing Topic'],
      studySessions:[{
        id:'existing-recording-before-alarm-failure',
        title:'Existing Topic',
        date:'2026-11-15',
        dateLabel:'15 November 2026',
        refs:[],strongs:[],searchTerms:[],notes:[]
      }]
    });
    await refreshStudyAutoStopAlarm();
  });

  const outcome = await extensionWorker.evaluate(async () => {
    let failNextRefresh = true;
    const result = await startStudyTopicFromPopup('New Topic', 'A note on the new topic', async () => {
      if (failNextRefresh) {
        failNextRefresh = false;
        throw new Error('simulated-recording-alarm-create-failure');
      }
      return refreshStudyAutoStopAlarm();
    });
    const state = await chrome.storage.local.get({
      currentStudySessionId:null,
      studyLastActivityAt:0,
      studyPausedTopic:'',
      studyPauseReason:'',
      studySessions:[],
      studyTopics:[]
    });
    return {
      result,
      state,
      alarm:await chrome.alarms.get('blb-study-auto-stop')
    };
  });

  expect(outcome.result).toMatchObject({
    ok:false,
    restored:true,
    alarmRestored:true,
    recording:true
  });
  expect(outcome.result.error).toContain('simulated-recording-alarm-create-failure');
  expect(outcome.state).toMatchObject({
    currentStudySessionId:'existing-recording-before-alarm-failure',
    studyLastActivityAt:1700000000000,
    studyPausedTopic:'Previously Paused Topic',
    studyPauseReason:'manual'
  });
  expect(outcome.state.studyTopics).toContain('New Topic');
  expect(outcome.state.studySessions).toEqual(expect.arrayContaining([
    expect.objectContaining({
      title:'New Topic',
      notes:['A Note on the New Topic']
    })
  ]));
  expect(outcome.alarm).toMatchObject({
    name:'blb-study-auto-stop',
    periodInMinutes:1
  });
});

test('Study Sessions restores the saved auto-stop value when alarm refresh fails', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({
      masterEnabled:true,
      studyAutoStopMinutes:15,
      studySelectedTopic:'Auto Stop Alarm Rollback',
      currentStudySessionId:'auto-stop-alarm-refresh-rollback',
      studyLastActivityAt:Date.now(),
      studySessions:[{
        id:'auto-stop-alarm-refresh-rollback',
        title:'Auto Stop Alarm Rollback',
        date:'2026-11-13',
        dateLabel:'13 November 2026',
        refs:[],strongs:[],searchTerms:[],notes:[]
      }]
    });
    await refreshStudyAutoStopAlarm();
  });

  const rollback = await extensionWorker.evaluate(async () => {
    let failNextCreate = true;
    const realAlarms = chrome.alarms;
    const alarms = {
      clear:realAlarms.clear.bind(realAlarms),
      create:(...args) => {
        if (failNextCreate) {
          failNextCreate = false;
          return Promise.reject(new Error('simulated-alarm-create-failure'));
        }
        return realAlarms.create(...args);
      }
    };
    const result = await updateStudyAutoStopMinutes(10, () => refreshStudyAutoStopAlarm(alarms));
    return {
      result,
      settings:await chrome.storage.local.get({studyAutoStopMinutes:15}),
      alarm:await chrome.alarms.get('blb-study-auto-stop')
    };
  });
  expect(rollback.result).toMatchObject({ok:false, minutes:15, restored:true});
  expect(rollback.settings.studyAutoStopMinutes).toBe(15);
  expect(rollback.alarm).toMatchObject({name:'blb-study-auto-stop', periodInMinutes:1});

  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await page.evaluate(() => {
    const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => message?.type === 'blbSuiteSetStudyAutoStopMinutes'
        ? Promise.resolve({ok:false, error:'simulated-alarm-refresh-failure', minutes:15, restored:true})
        : originalSendMessage(message)
    });
  });
  const autoStop = page.locator('#studyAutoStop');
  await expect(autoStop).toHaveValue('15');
  await autoStop.selectOption('0');
  await expect(autoStop).toHaveValue('15');
  await expect(page.locator('#studyStatus')).toContainText(
    'Unable to save the inactivity stop setting. The previous value was restored.'
  );
  await page.close();
});

test('Study recording actions and state refresh handle service-worker messaging failures', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);

  await page.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    const failedTypes = new Set();
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => failedTypes.has(message?.type)
        ? Promise.reject(new Error('simulated service worker unavailable'))
        : original(message)
    });
    window.__studyFailedMessageTypes = failedTypes;
  });

  const topic = 'Recording message failure ' + Date.now();
  await page.locator('#studyTopic').fill(topic);
  await page.evaluate(() => window.__studyFailedMessageTypes.add('blbSuiteStartStudyTopic'));
  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText(
    'Unable to communicate with Study Sessions. Recording was not started'
  );
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({currentStudySessionId:null})).currentStudySessionId
  )).toBeNull();

  await page.evaluate(() => window.__studyFailedMessageTypes.delete('blbSuiteStartStudyTopic'));
  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('Recording started');
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    Boolean((await chrome.storage.local.get({currentStudySessionId:null})).currentStudySessionId)
  )).toBe(true);

  await page.evaluate(() => window.__studyFailedMessageTypes.add('blbSuiteStopStudyRecording'));
  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText(
    'Unable to communicate with Study Sessions. The recording was not paused'
  );
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    Boolean((await chrome.storage.local.get({currentStudySessionId:null})).currentStudySessionId)
  )).toBe(true);

  await page.locator('#stopTopic').click();
  await expect(page.locator('#studyStatus')).toContainText(
    'Unable to communicate with Study Sessions. The recording was not stopped'
  );
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    Boolean((await chrome.storage.local.get({currentStudySessionId:null})).currentStudySessionId)
  )).toBe(true);

  await page.evaluate(() => window.__studyFailedMessageTypes.add('blbSuiteGetStudyUiState'));
  const refreshResult = await page.evaluate(() => refreshStudyState());
  expect(refreshResult).toBe(false);
  await page.close();
});

test('popup rejects the reserved Uncategorized topic without creating a session', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  await page.locator('#studyTopic').fill('Uncategorized');
  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('“Uncategorized” is reserved');
  const state = await extensionWorker.evaluate(() => chrome.storage.local.get({
    studySessions:[],
    studyTopics:[],
    currentStudySessionId:null,
    studySelectedTopic:''
  }));
  expect(state.studySessions).toEqual([]);
  expect(state.studyTopics).toEqual([]);
  expect(state.currentStudySessionId).toBeNull();
  expect(state.studySelectedTopic).toBe('');
  await page.close();
});



test('Ctrl+Enter followed by blur saves a Study note only once', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  const topic = 'Single note save ' + Date.now();
  const note = 'One note despite two save triggers';
  await page.locator('#studyTopic').fill(topic);
  await page.locator('#startTopic').click();
  await expect(page.locator('#studyStatus')).toContainText('Recording started');

  await page.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    let releaseResponse;
    let signalResponse;
    const gate = new Promise(resolve => { releaseResponse = resolve; });
    window.__releaseStudyNoteResponse = releaseResponse;
    window.__studyNoteRequestCount = 0;
    window.__studyFirstNoteResponseReady = new Promise(resolve => { signalResponse = resolve; });
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:async message => {
        if (message?.type === 'blbSuiteAddStudyNoteToTopic') {
          window.__studyNoteRequestCount++;
          const response = await original(message);
          if (window.__studyNoteRequestCount === 1) {
            signalResponse();
            await gate;
          }
          return response;
        }
        return original(message);
      }
    });
  });

  await page.locator('#studyNote').fill(note);
  await page.locator('#studyNote').press('Control+Enter');
  await page.evaluate(() => window.__studyFirstNoteResponseReady);
  await page.locator('#studyTopic').click();
  await expect.poll(() => page.evaluate(() => window.__studyNoteRequestCount)).toBe(1);
  await page.evaluate(() => window.__releaseStudyNoteResponse());
  await expect(page.locator('#studyStatus')).toContainText('Note saved to');

  const state = await extensionWorker.evaluate(async () => {
    const data = await chrome.storage.local.get({studySessions:[], currentStudySessionId:null});
    return data.studySessions.find(session => session.id === data.currentStudySessionId);
  });
  expect(state.notes).toEqual(['One Note Despite Two Save Triggers']);
  await page.close();
});


test('deleting a selected topic cannot overwrite a newer selection from another popup', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const target = 'Delete Race Target';
  const other = 'Preserved Other Topic';
  await extensionWorker.evaluate(async ({target, other}) => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
    await chrome.storage.local.set({
      masterEnabled:true,
      studyTopics:[target, other],
      studySelectedTopic:target,
      studySessions:[target, other].map((title, index) => ({
        id:'delete-race-session-' + index,
        title,
        date,
        dateLabel:date,
        refs:[],
        strongs:[],
        searchTerms:[],
        notes:[]
      }))
    });
  }, {target, other});

  const deletingPage = await context.newPage();
  const selectingPage = await context.newPage();
  deletingPage.on('dialog', dialog => dialog.accept());
  await deletingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await selectingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(deletingPage);
  await waitForStudyPopupReady(selectingPage);
  const pendingSelectionId = 'pending-before-topic-delete-' + Date.now();
  const pendingBegin = await selectingPage.evaluate(async requestId =>
    chrome.runtime.sendMessage({type:'blbSuiteBeginStudyTopicSelection', requestId}),
    pendingSelectionId
  );
  expect(pendingBegin?.ok).toBe(true);

  await deletingPage.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    let release;
    let signal;
    const gate = new Promise(resolve => { release = resolve; });
    window.__releaseStudyDeleteResponse = release;
    window.__studyDeleteFinished = new Promise(resolve => { signal = resolve; });
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:async message => {
        if (message?.type === 'blbSuiteClearStudyTopic') {
          const response = await original(message);
          signal();
          await gate;
          return response;
        }
        return original(message);
      }
    });
  });

  await deletingPage.locator('#clearStudy').click();
  await deletingPage.locator('#clearSelectedTopic').click();
  await deletingPage.evaluate(() => window.__studyDeleteFinished);
  expect(await extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({studySelectedTopic:''})).studySelectedTopic
  )).toBe('');
  const staleSelection = await selectingPage.evaluate(requestId =>
    chrome.runtime.sendMessage({
      type:'blbSuiteCommitStudyTopicSelection',
      requestId,
      topic:'Deleted Topic Must Not Return'
    }),
    pendingSelectionId
  );
  expect(staleSelection?.stale).toBe(true);

  await selectingPage.locator('#topicArrow').click();
  await selectingPage.locator('#topicMenu .topic-option').filter({hasText:other}).click();
  await expect(selectingPage.locator('#studyTopic')).toHaveValue(other);

  await deletingPage.evaluate(() => window.__releaseStudyDeleteResponse());
  await expect(deletingPage.locator('#studyStatus')).toContainText('Cleared:');
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({studySelectedTopic:''})).studySelectedTopic
  )).toBe(other);
  await deletingPage.close();
  await selectingPage.close();
});

test('clear all cannot overwrite a newer topic selection from another popup', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionWorker.evaluate(async () => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
    await chrome.storage.local.set({
      masterEnabled:true,
      studyTopics:['Clear All Race Topic'],
      studySelectedTopic:'Clear All Race Topic',
      studySessions:[{
        id:'clear-all-race-session',
        title:'Clear All Race Topic',
        date,
        dateLabel:date,
        refs:[],
        strongs:[],
        searchTerms:[],
        notes:[]
      }]
    });
  });

  const clearingPage = await context.newPage();
  const selectingPage = await context.newPage();
  clearingPage.on('dialog', dialog => dialog.accept());
  await clearingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await selectingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(clearingPage);
  await waitForStudyPopupReady(selectingPage);
  const pendingSelectionId = 'pending-before-clear-all-' + Date.now();
  const pendingBegin = await selectingPage.evaluate(async requestId =>
    chrome.runtime.sendMessage({type:'blbSuiteBeginStudyTopicSelection', requestId}),
    pendingSelectionId
  );
  expect(pendingBegin?.ok).toBe(true);

  await clearingPage.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    let release;
    let signal;
    const gate = new Promise(resolve => { release = resolve; });
    window.__releaseStudyClearAllResponse = release;
    window.__studyClearAllFinished = new Promise(resolve => { signal = resolve; });
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:async message => {
        if (message?.type === 'blbSuiteClearStudy') {
          const response = await original(message);
          signal();
          await gate;
          return response;
        }
        return original(message);
      }
    });
  });

  await clearingPage.locator('#clearStudy').click();
  await clearingPage.locator('#clearAllTopics').click();
  await clearingPage.evaluate(() => window.__studyClearAllFinished);
  expect(await extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({studySelectedTopic:''})).studySelectedTopic
  )).toBe('');
  const staleSelection = await selectingPage.evaluate(requestId =>
    chrome.runtime.sendMessage({
      type:'blbSuiteCommitStudyTopicSelection',
      requestId,
      topic:'Stale Topic Must Not Return'
    }),
    pendingSelectionId
  );
  expect(staleSelection?.stale).toBe(true);

  const selection = await selectingPage.evaluate(async () => {
    const requestId = 'selection-after-clear-all-' + Date.now();
    const begun = await chrome.runtime.sendMessage({type:'blbSuiteBeginStudyTopicSelection', requestId});
    if (!begun?.ok) return begun;
    return chrome.runtime.sendMessage({
      type:'blbSuiteCommitStudyTopicSelection',
      requestId,
      topic:'Fresh Topic After Clear'
    });
  });
  expect(selection?.ok).toBe(true);

  await clearingPage.evaluate(() => window.__releaseStudyClearAllResponse());
  await expect(clearingPage.locator('#studyStatus')).toContainText('All topics cleared');
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({studySelectedTopic:''})).studySelectedTopic
  )).toBe('Fresh Topic After Clear');
  await clearingPage.close();
  await selectingPage.close();
});


test('manual Stop preserves a newer topic selection made from another popup', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const target = 'Stop Race Target';
  const other = 'Stop Race Other';
  await extensionWorker.evaluate(async ({target, other}) => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
    await chrome.storage.local.set({
      masterEnabled:true,
      studyTopics:[target, other],
      studySelectedTopic:target,
      currentStudySessionId:'stop-race-current',
      studyLastActivityAt:Date.now(),
      studySessions:[target, other].map((title, index) => ({
        id:index === 0 ? 'stop-race-current' : 'stop-race-other',
        title,
        date,
        dateLabel:date,
        refs:[],
        strongs:[],
        searchTerms:[],
        notes:[]
      }))
    });
  }, {target, other});

  const stoppingPage = await context.newPage();
  const selectingPage = await context.newPage();
  await stoppingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await selectingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(stoppingPage);
  await waitForStudyPopupReady(selectingPage);

  await stoppingPage.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    let release;
    let signal;
    const gate = new Promise(resolve => { release = resolve; });
    window.__releaseStudyStopResponse = release;
    window.__studyStopFinished = new Promise(resolve => { signal = resolve; });
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:async message => {
        if (message?.type === 'blbSuiteStopStudyRecording') {
          const response = await original(message);
          signal();
          await gate;
          return response;
        }
        return original(message);
      }
    });
  });

  await stoppingPage.locator('#stopTopic').click();
  await stoppingPage.evaluate(() => window.__studyStopFinished);
  await selectingPage.locator('#topicArrow').click();
  await selectingPage.locator('#topicMenu .topic-option').filter({hasText:other}).click();
  await expect(selectingPage.locator('#studyTopic')).toHaveValue(other);

  await stoppingPage.evaluate(() => window.__releaseStudyStopResponse());
  await expect(stoppingPage.locator('#studyStatus')).toContainText('newer topic selection');
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({studySelectedTopic:''})).studySelectedTopic
  )).toBe(other);
  await stoppingPage.close();
  await selectingPage.close();
});

test('clearing the topic field preserves a newer topic selection from another popup', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const target = 'Field Clear Race Target';
  const other = 'Field Clear Race Other';
  await extensionWorker.evaluate(async ({target, other}) => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
    await chrome.storage.local.set({
      masterEnabled:true,
      studyTopics:[target, other],
      studySelectedTopic:target,
      currentStudySessionId:'field-clear-race-current',
      studyLastActivityAt:Date.now(),
      studySessions:[target, other].map((title, index) => ({
        id:index === 0 ? 'field-clear-race-current' : 'field-clear-race-other',
        title,
        date,
        dateLabel:date,
        refs:[],
        strongs:[],
        searchTerms:[],
        notes:[]
      }))
    });
  }, {target, other});

  const clearingPage = await context.newPage();
  const selectingPage = await context.newPage();
  await clearingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await selectingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(clearingPage);
  await waitForStudyPopupReady(selectingPage);

  await clearingPage.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    let release;
    let signal;
    const gate = new Promise(resolve => { release = resolve; });
    window.__releaseStudyFieldClearResponse = release;
    window.__studyFieldClearFinished = new Promise(resolve => { signal = resolve; });
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:async message => {
        if (message?.type === 'blbSuiteStopStudyRecording') {
          const response = await original(message);
          signal();
          await gate;
          return response;
        }
        return original(message);
      }
    });
  });

  await clearingPage.locator('#clearSelectedTopicInput').click();
  await clearingPage.evaluate(() => window.__studyFieldClearFinished);
  await selectingPage.locator('#topicArrow').click();
  await selectingPage.locator('#topicMenu .topic-option').filter({hasText:other}).click();
  await expect(selectingPage.locator('#studyTopic')).toHaveValue(other);

  await clearingPage.evaluate(() => window.__releaseStudyFieldClearResponse());
  await expect(clearingPage.locator('#studyStatus')).toContainText('newer topic selection');
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({studySelectedTopic:''})).studySelectedTopic
  )).toBe(other);
  await clearingPage.close();
  await selectingPage.close();
});


test('Start does not begin an outdated topic after another popup selects a newer topic', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const target = 'Start Race Target';
  const other = 'Start Race Other';
  await extensionWorker.evaluate(async ({target, other}) => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
    await chrome.storage.local.set({
      masterEnabled:true,
      studyTopics:[target, other],
      studySelectedTopic:target,
      currentStudySessionId:null,
      studySessions:[target, other].map((title, index) => ({
        id:'start-race-session-' + index,
        title,
        date,
        dateLabel:date,
        refs:[],
        strongs:[],
        searchTerms:[],
        notes:[]
      }))
    });
  }, {target, other});

  const startingPage = await context.newPage();
  const selectingPage = await context.newPage();
  await startingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await selectingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(startingPage);
  await waitForStudyPopupReady(selectingPage);

  await startingPage.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    let release;
    let signal;
    const gate = new Promise(resolve => { release = resolve; });
    window.__releaseStudyStartRequest = release;
    window.__studyStartRequestReady = new Promise(resolve => { signal = resolve; });
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:async message => {
        if (message?.type === 'blbSuiteStartStudyTopic') {
          signal();
          await gate;
        }
        return original(message);
      }
    });
  });

  await startingPage.locator('#startTopic').click();
  await startingPage.evaluate(() => window.__studyStartRequestReady);
  await selectingPage.locator('#topicArrow').click();
  await selectingPage.locator('#topicMenu .topic-option').filter({hasText:other}).click();
  await expect(selectingPage.locator('#studyTopic')).toHaveValue(other);

  await startingPage.evaluate(() => window.__releaseStudyStartRequest());
  await expect(startingPage.locator('#studyStatus')).toContainText('Another popup changed the selected topic');
  const state = await extensionWorker.evaluate(async () => chrome.storage.local.get({
    studySelectedTopic:'',
    currentStudySessionId:null
  }));
  expect(state.studySelectedTopic).toBe(other);
  expect(state.currentStudySessionId).toBeNull();
  await startingPage.close();
  await selectingPage.close();
});


test('a stale second popup cannot switch an active Study recording to another topic', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const firstTopic = 'First Popup Recording';
  const secondTopic = 'Stale Popup Selection';
  await extensionStorage.set({
    masterEnabled:true,
    studyTopics:[firstTopic, secondTopic],
    studySelectedTopic:firstTopic,
    studySessions:[]
  });

  const startingPage = await context.newPage();
  const stalePage = await context.newPage();
  await startingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await stalePage.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(startingPage);
  await waitForStudyPopupReady(stalePage);
  await stalePage.locator('#studyTopic').fill(secondTopic);

  // Keep the second popup's original "not recording" snapshot while the first
  // popup starts. This reproduces a slow/stale popup refresh rather than
  // relying on timing between two clicks.
  await stalePage.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.__holdStudyStateRefresh = true;
    window.__releaseStudyStateRefresh = null;
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:message => {
        if (window.__holdStudyStateRefresh && message?.type === 'blbSuiteGetStudyUiState') {
          return new Promise(resolve => {
            window.__releaseStudyStateRefresh = () => original(message).then(resolve);
          });
        }
        return original(message);
      }
    });
  });

  await startingPage.locator('#startTopic').click();
  await expect(startingPage.locator('#studyStatus')).toContainText('Recording started');
  await expect.poll(async () => extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get({studySessions:[],currentStudySessionId:null});
    return state.studySessions.find(session => session.id === state.currentStudySessionId)?.title || '';
  })).toBe(firstTopic);

  await stalePage.locator('#startTopic').click();
  await expect(stalePage.locator('#studyStatus')).toContainText(
    `Stop the current recording (“${firstTopic}”) before starting “${secondTopic}”.`
  );
  const state = await extensionWorker.evaluate(async () => {
    const stored = await chrome.storage.local.get({studySessions:[],currentStudySessionId:null});
    return {
      current:stored.studySessions.find(session => session.id === stored.currentStudySessionId) || null,
      titles:stored.studySessions.map(session => session.title)
    };
  });
  expect(state.current?.title).toBe(firstTopic);
  expect(state.titles).toEqual([firstTopic]);

  await stalePage.evaluate(() => {
    window.__holdStudyStateRefresh = false;
    window.__releaseStudyStateRefresh?.();
  });
  await startingPage.close();
  await stalePage.close();
});


test('clearing an idle topic field reloads a newer selection from another popup', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const target = 'Idle Field Clear Target';
  const other = 'Idle Field Clear Other';
  await extensionWorker.evaluate(async ({target, other}) => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
    await chrome.storage.local.set({
      masterEnabled:true,
      studyTopics:[target, other],
      studySelectedTopic:target,
      currentStudySessionId:null,
      studySessions:[target, other].map((title, index) => ({
        id:'idle-field-clear-session-' + index,
        title,
        date,
        dateLabel:date,
        refs:[],
        strongs:[],
        searchTerms:[],
        notes:[]
      }))
    });
  }, {target, other});

  const clearingPage = await context.newPage();
  const selectingPage = await context.newPage();
  await clearingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await selectingPage.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(clearingPage);
  await waitForStudyPopupReady(selectingPage);

  await clearingPage.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    let release;
    let signal;
    const gate = new Promise(resolve => { release = resolve; });
    window.__releaseIdleFieldClearBegin = release;
    window.__idleFieldClearBeginReady = new Promise(resolve => { signal = resolve; });
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:async message => {
        if (message?.type === 'blbSuiteBeginStudyTopicSelection') {
          const response = await original(message);
          signal();
          await gate;
          return response;
        }
        return original(message);
      }
    });
  });

  await clearingPage.locator('#clearSelectedTopicInput').click();
  await clearingPage.evaluate(() => window.__idleFieldClearBeginReady);
  await selectingPage.locator('#topicArrow').click();
  await selectingPage.locator('#topicMenu .topic-option').filter({hasText:other}).click();
  await expect(selectingPage.locator('#studyTopic')).toHaveValue(other);

  await clearingPage.evaluate(() => window.__releaseIdleFieldClearBegin());
  await expect(clearingPage.locator('#studyTopic')).toHaveValue(other);
  await expect.poll(async () => extensionWorker.evaluate(async () =>
    (await chrome.storage.local.get({studySelectedTopic:''})).studySelectedTopic
  )).toBe(other);
  await clearingPage.close();
  await selectingPage.close();
});


test('a stale popup Stop button cannot stop a recording started in another popup', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({masterEnabled:true});
    const started = await startStudyTopicFromPopup('Popup Stop Topic A');
    if (!started.ok) throw new Error('Could not start Topic A');
  });

  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);
  const staleSessionId = await page.evaluate(async () => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    const staleState = await original({type:'blbSuiteGetStudyUiState'});
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:(message, ...args) => message?.type === 'blbSuiteGetStudyUiState'
        ? Promise.resolve(staleState)
        : original(message, ...args)
    });
    return staleState.currentSession.id;
  });

  const switched = await extensionWorker.evaluate(async () => {
    const stopped = await stopStudyRecording();
    if (!stopped.ok) throw new Error('Could not stop Topic A');
    const started = await startStudyTopicFromPopup('Popup Stop Topic B');
    if (!started.ok) throw new Error('Could not start Topic B');
    return chrome.storage.local.get('currentStudySessionId');
  });
  expect(switched.currentStudySessionId).not.toBe(staleSessionId);

  await expect(page.locator('#stopTopic')).toBeEnabled();
  await page.locator('#stopTopic').click();
  await expect(page.locator('#studyStatus')).toContainText(
    'The recording changed in another popup. Refresh and try again.'
  );

  const finalState = await extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
    return {
      currentStudySessionId:state.currentStudySessionId,
      current:state.studySessions.find(session => session.id === state.currentStudySessionId)
    };
  });
  expect(finalState.current.title).toBe('Popup Stop Topic B');
  expect(finalState.currentStudySessionId).not.toBe(staleSessionId);
  await page.close();
});


test('deleting a recording topic does not remove a replacement recording started during the Stop-to-delete gap', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({masterEnabled:true,studySelectedTopic:'Popup Delete Topic'});
    const started = await startStudyTopicFromPopup('Popup Delete Topic');
    if (!started.ok) throw new Error('Could not start the topic');
  });

  const page = await context.newPage();
  page.on('dialog', dialog => dialog.accept());
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  await waitForStudyPopupReady(page);

  await page.evaluate(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.defineProperty(chrome.runtime, 'sendMessage', {
      configurable:true,
      value:async (message, ...args) => {
        const response = await original(message, ...args);
        if (message?.type === 'blbSuiteStopStudyRecording' && response?.ok) {
          const restarted = await original({
            type:'blbSuiteStartStudyTopic',
            title:'Popup Delete Topic',
            note:''
          });
          globalThis.__replacementStartResult = restarted;
        }
        return response;
      }
    });
  });

  await page.locator('#clearStudy').click();
  await page.locator('#clearSelectedTopic').click();
  await expect(page.locator('#studyStatus')).toContainText(
    'Study recording changed in another popup. The topic was not deleted.'
  );

  const finalState = await extensionWorker.evaluate(async () => {
    const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
    return {
      currentStudySessionId:state.currentStudySessionId,
      current:state.studySessions.find(session => session.id === state.currentStudySessionId),
      topicSessions:state.studySessions.filter(session => session.title === 'Popup Delete Topic')
    };
  });
  expect(finalState.current).toBeTruthy();
  expect(finalState.current.title).toBe('Popup Delete Topic');
  expect(finalState.topicSessions.length).toBeGreaterThan(0);
  await page.close();
});
