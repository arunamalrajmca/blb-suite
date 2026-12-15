const { test, expect } = require('./fixtures');


test('Study service module loads and exposes its service-worker API', async ({ extensionWorker }) => {
  const result = await extensionWorker.evaluate(() => ({
    moduleFactory: typeof BLBStudySessionServiceModule?.createStudySessionService === 'function',
    methods: [
      'runStudyMutation',
      'startStudyTopicFromPopup',
      'stopStudyRecording',
      'recordStudyRefs',
      'recordStudyStrong',
      'recordStudySearchTerm',
      'getStudyTopicHistory',
      'exportStudySessions',
      'seedStudyTestData',
      'scheduleStudyAutoStopAlarmEnsure',
      'checkStudyAutoStop'
    ].every(name => typeof globalThis[name] === 'function'),
    mutationQueueAvailable: pendingStudyMutation instanceof Promise,
    alarmName: STUDY_AUTOSTOP_ALARM
  }));
  expect(result).toEqual({
    moduleFactory:true,
    methods:true,
    mutationQueueAvailable:true,
    alarmName:'blb-study-auto-stop'
  });
});



test('Study history waits for captures that were already queued before the read', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Queued Study history ' + Date.now();
  const result = await extensionWorker.evaluate(async value => {
    const started = await startStudyTopicFromPopup(value);
    if (!started.ok) throw new Error('Could not start Study topic');

    let releaseBlocker;
    let signalBlocker;
    const blockerGate = new Promise(resolve => { releaseBlocker = resolve; });
    const blockerStarted = new Promise(resolve => { signalBlocker = resolve; });
    const blocker = runStudyMutation(async () => {
      signalBlocker();
      await blockerGate;
    });
    await blockerStarted;

    const capture = recordStudyStrong('G26');
    const history = getStudyTopicHistory(value);
    releaseBlocker();
    await blocker;
    const [captured, snapshot] = await Promise.all([capture, history]);
    return {captured, snapshot};
  }, topic);

  expect(result.captured).toBe(true);
  expect(result.snapshot).toMatchObject({ok:true, strongs:['G26']});
});

test('deactivates a legacy Uncategorized session instead of treating it as recording', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    studySessions:[{
      id:'legacy-uncategorized-current-session',
      title:'Uncategorized',
      date:'2026-12-15',
      refs:[],
      strongs:[],
      searchTerms:[],
      notes:[]
    }],
    studyTopics:[],
    currentStudySessionId:'legacy-uncategorized-current-session',
    studyLastActivityAt:12345
  });
  const result = await extensionWorker.evaluate(async () => {
    const data = await getStudySessions();
    await pendingStudyMutation;
    const stored = await chrome.storage.local.get({
      studySessions:[],
      currentStudySessionId:null,
      studyLastActivityAt:0
    });
    return {currentId:data.currentId,stored};
  });
  expect(result.currentId).toBeNull();
  expect(result.stored.currentStudySessionId).toBeNull();
  expect(result.stored.studyLastActivityAt).toBe(0);
  expect(result.stored.studySessions).toHaveLength(1);
  expect(result.stored.studySessions[0].title).toBe('Uncategorized');
});

test('legacy topic titles with repeated spaces share one Study identity', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  await extensionStorage.set({
    studySessions:[
      {id:'topic-space-one',title:'Whitespace Topic',date:'2026-12-15',refs:[{book:'John',chapter:3,from:16,to:16,version:'kjv'}],strongs:[],searchTerms:[],notes:[]},
      {id:'topic-space-two',title:'Whitespace   Topic',date:'2026-12-15',refs:[{book:'Psalms',chapter:23,from:1,to:1,version:'kjv'}],strongs:[],searchTerms:[],notes:[]}
    ],
    studyTopics:['Whitespace Topic'],
    currentStudySessionId:null
  });
  const result = await extensionWorker.evaluate(async () => {
    const ui = await getStudyUiState();
    const history = await getStudyTopicHistory('Whitespace Topic');
    const saved = await saveStudyTopicFromPopup('Whitespace Topic');
    const stored = await chrome.storage.local.get({studySessions:[],studyTopics:[]});
    return {ui,history,saved,stored};
  });
  expect(result.ui.topics).toEqual(['Whitespace Topic']);
  expect(result.ui.topicStats['Whitespace Topic'].refs).toBe(2);
  expect(result.history.ok).toBe(true);
  expect(result.history.refs).toHaveLength(2);
  expect(result.saved).toEqual({ok:true,topic:'Whitespace Topic'});
  expect(result.stored.studySessions).toHaveLength(2);
  expect(result.stored.studyTopics).toEqual(['Whitespace Topic']);
});

test('reserved Uncategorized label cannot start a Study recording', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const started = await startStudyTopicFromPopup('Uncategorized');
    const state = await chrome.storage.local.get({
      studySessions:[],
      studyTopics:[],
      currentStudySessionId:null
    });
    return {started,state};
  });

  expect(result.started).toEqual({ok:false,reason:'empty-or-uncategorized'});
  expect(result.state.studySessions).toEqual([]);
  expect(result.state.studyTopics).toEqual([]);
  expect(result.state.currentStudySessionId).toBeNull();
});

test('concurrent Study captures preserve every reference, Strong\'s entry, and search term', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Concurrent Study captures ' + Date.now();
  const result = await extensionWorker.evaluate(async value => {
    const started = await startStudyTopicFromPopup(value);
    if (!started.ok) throw new Error('Could not start Study topic: ' + JSON.stringify(started));

    const outcomes = await Promise.all([
      recordStudyStrong('H430'),
      recordStudyStrong('G26'),
      recordStudySearchTerm('Grace'),
      recordStudySearchTerm('Mercy'),
      recordStudyRefs([{urlKey:'jhn', chapter:3, from:16, to:16, version:'kjv'}]),
      recordStudyRefs([{urlKey:'rom', chapter:8, from:28, to:28, version:'kjv'}])
    ]);
    const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
    const session = state.studySessions.find(item => item.id === state.currentStudySessionId);
    return {outcomes, session};
  }, topic);

  expect(result.outcomes).toEqual([true, true, true, true, 1, 1]);
  expect(result.session.strongs).toEqual(['G26', 'H430']);
  expect(result.session.searchTerms).toEqual(['Grace', 'Mercy']);
  expect(result.session.refs.map(ref => ref.text).sort()).toEqual(['john 3:16', 'romans 8:28']);
});

test('concurrent Study notes and capture operations do not overwrite one another', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Concurrent Study notes ' + Date.now();
  const result = await extensionWorker.evaluate(async value => {
    const started = await startStudyTopicFromPopup(value);
    if (!started.ok) throw new Error('Could not start Study topic: ' + JSON.stringify(started));

    const outcomes = await Promise.all([
      addStudyNoteToTopic(value, 'First concurrent note'),
      recordStudyStrong('H3068'),
      addStudyNoteToTopic(value, 'Second concurrent note'),
      recordStudySearchTerm('Faith')
    ]);
    const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
    const session = state.studySessions.find(item => item.id === state.currentStudySessionId);
    return {outcomes, session};
  }, topic);

  expect(result.outcomes.map(item => item === true || item?.ok === true)).toEqual([true, true, true, true]);
  expect(result.session.notes).toEqual(['First Concurrent Note', 'Second Concurrent Note']);
  expect(result.session.strongs).toEqual(['H3068']);
  expect(result.session.searchTerms).toEqual(['Faith']);
});

test('clearing a Study topic cannot be undone by an overlapping capture', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Concurrent Study clear ' + Date.now();
  const result = await extensionWorker.evaluate(async value => {
    const started = await startStudyTopicFromPopup(value);
    if (!started.ok) throw new Error('Could not start Study topic: ' + JSON.stringify(started));

    const outcomes = await Promise.all([
      clearStudyTopic(value),
      recordStudyStrong('H3068')
    ]);
    const state = await chrome.storage.local.get(['studySessions','studyTopics','currentStudySessionId']);
    return {outcomes, state};
  }, topic);

  expect(result.outcomes[0]).toMatchObject({ok:true});
  expect(result.outcomes[1]).toBe(false);
  expect(result.state.studySessions).toEqual([]);
  expect(result.state.studyTopics).toEqual([]);
  expect(result.state.currentStudySessionId).toBeNull();
});

test('opening Study MultiVerse history cannot restore activity after an overlapping clear', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'MultiVerse clear race ' + Date.now();
  const result = await extensionWorker.evaluate(async value => {
    const started = await startStudyTopicFromPopup(value);
    if (!started.ok) throw new Error('Could not start Study topic: ' + JSON.stringify(started));

    const storage = chrome.storage.local;
    const originalGet = storage.get.bind(storage);
    let releaseRead;
    let signalRead;
    let signalReleaseReady;
    let intercepted = false;
    const staleReadStarted = new Promise(resolve => { signalRead = resolve; });
    const releaseReady = new Promise(resolve => { signalReleaseReady = resolve; });
    storage.get = function(keys, ...rest) {
      if (!intercepted && keys && typeof keys === 'object' &&
          Object.prototype.hasOwnProperty.call(keys, 'studySessions') &&
          Object.prototype.hasOwnProperty.call(keys, 'currentStudySessionId')) {
        intercepted = true;
        const snapshot = originalGet(keys, ...rest);
        signalRead();
        return snapshot.then(value => new Promise(resolve => {
          releaseRead = () => resolve(value);
          signalReleaseReady();
        }));
      }
      return originalGet(keys, ...rest);
    };

    try {
      const opening = openStudyTopicMultiVerse(value);
      await staleReadStarted;
      await releaseReady;
      // The history snapshot now participates in the Study queue. Queue the
      // clear behind that read, release the deliberately delayed storage
      // response, then verify the clear remains the final committed state.
      const clearing = clearStudySessions();
      releaseRead();
      await clearing;
      const afterClear = await originalGet(['studySessions','currentStudySessionId','studyLastActivityAt']);
      const opened = await opening;
      const finalState = await originalGet(['studySessions','currentStudySessionId','studyLastActivityAt']);
      return {afterClear, opened, finalState};
    } finally {
      storage.get = originalGet;
    }
  }, topic);

  expect(result.afterClear.studySessions).toBeUndefined();
  expect(result.afterClear.currentStudySessionId).toBeUndefined();
  expect(result.afterClear.studyLastActivityAt).toBeUndefined();
  expect(result.finalState).toEqual({});
});

test('a queued Study capture refreshes activity before an overdue auto-stop decision', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Concurrent Study auto-stop ' + Date.now();
  const result = await extensionWorker.evaluate(async value => {
    const started = await startStudyTopicFromPopup(value);
    if (!started.ok) throw new Error('Could not start Study topic: ' + JSON.stringify(started));
    await chrome.storage.local.set({
      studyAutoStopMinutes:5,
      studyLastActivityAt:Date.now() - 10 * 60 * 1000
    });

    const outcomes = await Promise.all([
      recordStudyStrong('H1234'),
      checkStudyAutoStop()
    ]);
    const state = await chrome.storage.local.get(['studySessions','currentStudySessionId','studyLastActivityAt']);
    const session = state.studySessions.find(item => item.id === state.currentStudySessionId);
    return {outcomes, state, session};
  }, topic);

  expect(result.outcomes[0]).toBe(true);
  expect(result.state.currentStudySessionId).toBeTruthy();
  expect(result.state.studyLastActivityAt).toBeGreaterThan(Date.now() - 60 * 1000);
  expect(result.session.strongs).toContain('H1234');
});

test('Study read-side normalization waits for queued mutations and rechecks the latest snapshot', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const original = {
      id:'legacy-study-session',
      title:'Legacy Study',
      strongs:['H0001'],
      refs:[],
      searchTerms:[],
      notes:[]
    };
    await chrome.storage.local.set({
      studySessions:[original],
      currentStudySessionId:original.id
    });

    let releaseMutation;
    let signalMutationStarted;
    const mutationGate = new Promise(resolve => { releaseMutation = resolve; });
    const mutationStarted = new Promise(resolve => { signalMutationStarted = resolve; });
    const blocker = runStudyMutation(async () => {
      signalMutationStarted();
      await mutationGate;
      await chrome.storage.local.set({
        studySessions:[{
          id:'newer-study-session',
          title:'Newer Study',
          strongs:['H2'],
          refs:[],
          searchTerms:[],
          notes:[]
        }],
        currentStudySessionId:'newer-study-session'
      });
    });
    await mutationStarted;

    const read = await getStudySessions();
    const persistedWhileBlocked = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
    releaseMutation();
    await blocker;
    await pendingStudyMutation;
    const finalState = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
    return {read, persistedWhileBlocked, finalState};
  });

  expect(result.read.sessions[0].strongs).toEqual(['H1']);
  expect(result.persistedWhileBlocked.studySessions[0].strongs).toEqual(['H0001']);
  expect(result.finalState.studySessions).toEqual([expect.objectContaining({
    id:'newer-study-session',
    strongs:['H2']
  })]);
  expect(result.finalState.currentStudySessionId).toBe('newer-study-session');
});

test('a stale Study auto-stop refresh cannot recreate an alarm after recording stops', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const storage = chrome.storage.local;
    const originalGet = storage.get.bind(storage);
    const originalSet = storage.set.bind(storage);
    await originalSet({
      masterEnabled:true,
      studyAutoStopMinutes:15,
      currentStudySessionId:'stale-alarm-refresh-session',
      studyLastActivityAt:Date.now(),
      studySessions:[{
        id:'stale-alarm-refresh-session',
        title:'Stale Alarm Refresh',
        refs:[],strongs:[],searchTerms:[],notes:[]
      }]
    });
    await studyAutoStopAlarmRefreshPromise;
    await chrome.alarms.clear('blb-study-auto-stop');

    let releaseStaleRead;
    let signalStaleRead;
    let intercepted = false;
    const staleReadStarted = new Promise(resolve => { signalStaleRead = resolve; });
    const staleRead = new Promise(resolve => { releaseStaleRead = resolve; });
    storage.get = function(keys, ...rest) {
      if (!intercepted && keys && typeof keys === 'object' &&
          Object.prototype.hasOwnProperty.call(keys, 'currentStudySessionId')) {
        intercepted = true;
        signalStaleRead();
        return staleRead;
      }
      return originalGet(keys, ...rest);
    };

    try {
      const staleRefresh = scheduleStudyAutoStopAlarmRefresh();
      await staleReadStarted;

      // The newer state has no active recording. Its refresh must win over
      // the older refresh whose storage read is deliberately held open.
      await originalSet({currentStudySessionId:null, studyLastActivityAt:0});
      const currentRefresh = scheduleStudyAutoStopAlarmRefresh();
      await currentRefresh;

      releaseStaleRead({currentStudySessionId:'stale-alarm-refresh-session'});
      await staleRefresh;
      await studyAutoStopAlarmRefreshPromise;
      return {
        generation:studyAutoStopAlarmRefreshGeneration,
        alarm:await chrome.alarms.get('blb-study-auto-stop')
      };
    } finally {
      storage.get = originalGet;
      await chrome.alarms.clear('blb-study-auto-stop');
    }
  });

  expect(result.generation).toBeGreaterThan(0);
  expect(result.alarm).toBeUndefined();
});


test('a Study Stop clears an alarm after an already-started alarm creation finishes', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const storage = chrome.storage.local;
    const alarms = chrome.alarms;
    const originalSet = storage.set.bind(storage);
    const originalCreate = alarms.create.bind(alarms);
    await originalSet({
      masterEnabled:true,
      studyAutoStopMinutes:15,
      currentStudySessionId:'alarm-create-stop-race',
      studyLastActivityAt:Date.now(),
      studySessions:[{
        id:'alarm-create-stop-race',
        title:'Alarm Create Stop Race',
        refs:[],strongs:[],searchTerms:[],notes:[]
      }]
    });
    await studyAutoStopAlarmRefreshPromise;
    await clearStudyAutoStopAlarm();

    let releaseCreate;
    let signalCreate;
    let signalStopWrite;
    let intercepted = false;
    const createGate = new Promise(resolve => { releaseCreate = resolve; });
    const createStarted = new Promise(resolve => { signalCreate = resolve; });
    const stopWriteFinished = new Promise(resolve => { signalStopWrite = resolve; });
    alarms.create = async function(name, info) {
      if (name === STUDY_AUTOSTOP_ALARM && !intercepted) {
        intercepted = true;
        signalCreate();
        await createGate;
      }
      return originalCreate(name, info);
    };
    storage.set = async function(items, ...rest) {
      const saved = await originalSet(items, ...rest);
      if (items && items.currentStudySessionId === null) signalStopWrite();
      return saved;
    };

    try {
      const generation = invalidateStudyAutoStopAlarmRefresh();
      const refresh = refreshStudyAutoStopAlarm(alarms, generation);
      await createStarted;

      const stopping = stopStudyRecording('manual');
      await stopWriteFinished;
      // Let Stop reach its alarm cleanup while the stale create remains held.
      await new Promise(resolve => setTimeout(resolve, 0));
      releaseCreate();
      await Promise.all([refresh, stopping]);
      return {
        current:(await storage.get({currentStudySessionId:null})).currentStudySessionId,
        alarm:await alarms.get(STUDY_AUTOSTOP_ALARM)
      };
    } finally {
      alarms.create = originalCreate;
      storage.set = originalSet;
      await clearStudyAutoStopAlarm();
    }
  });

  expect(result.current).toBeNull();
  expect(result.alarm).toBeUndefined();
});

async function runStaleStudyAlarmRace(extensionWorker, transition) {
  return extensionWorker.evaluate(async action => {
    await chrome.storage.local.set({masterEnabled:true, studyAutoStopMinutes:15});
    const topic = 'Stale alarm lifecycle ' + action;
    const started = await startStudyTopicFromPopup(topic);
    if (!started.ok) throw new Error('Could not start fixture Study recording');

    const storage = chrome.storage.local;
    const originalGet = storage.get.bind(storage);
    const originalSchedule = scheduleStudyAutoStopAlarmRefresh;
    let releaseStaleRead;
    let signalStaleRead;
    let intercepted = false;
    const staleRead = new Promise(resolve => { releaseStaleRead = resolve; });
    const staleReadStarted = new Promise(resolve => { signalStaleRead = resolve; });
    storage.get = function(keys, ...rest) {
      if (!intercepted && keys && typeof keys === 'object' &&
          Object.prototype.hasOwnProperty.call(keys, 'currentStudySessionId')) {
        intercepted = true;
        signalStaleRead();
        return staleRead;
      }
      return originalGet(keys, ...rest);
    };
    // Keep the storage listener from masking a missing lifecycle invalidation.
    scheduleStudyAutoStopAlarmRefresh = () => Promise.resolve();
    try {
      const staleGeneration = invalidateStudyAutoStopAlarmRefresh();
      const staleRefresh = refreshStudyAutoStopAlarm(chrome.alarms, staleGeneration);
      await staleReadStarted;
      let transitionResult;
      if (action === 'stop') transitionResult = await stopStudyRecording('manual');
      else if (action === 'delete-topic') transitionResult = await clearStudyTopic(topic);
      else if (action === 'clear-all') transitionResult = await clearStudySessions();
      else throw new Error('Unknown Study transition: ' + action);
      releaseStaleRead({currentStudySessionId:'stale-session'});
      await staleRefresh;
      return {
        transitionResult,
        current:await storage.get({currentStudySessionId:null}),
        alarm:await chrome.alarms.get(STUDY_AUTOSTOP_ALARM),
        generation:studyAutoStopAlarmRefreshGeneration,
        staleGeneration
      };
    } finally {
      storage.get = originalGet;
      scheduleStudyAutoStopAlarmRefresh = originalSchedule;
      await chrome.alarms.clear(STUDY_AUTOSTOP_ALARM);
    }
  }, transition);
}

for (const transition of ['stop', 'delete-topic', 'clear-all']) {
  test(`Study ${transition} invalidates an in-flight auto-stop alarm refresh`, async ({
    extensionStorage, extensionWorker
  }) => {
    await extensionStorage.clear();
    const result = await runStaleStudyAlarmRace(extensionWorker, transition);
    expect(result.transitionResult).toMatchObject({ok:true});
    expect(result.current.currentStudySessionId).toBeNull();
    expect(result.generation).toBeGreaterThan(result.staleGeneration);
    expect(result.alarm).toBeUndefined();
  });
}

test('Study start refuses to switch away from a different active topic', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const first = await startStudyTopicFromPopup('Already Recording');
    if (!first.ok) throw new Error('Could not start the first Study topic');
    const originalSessionId = (await chrome.storage.local.get({
      currentStudySessionId:null
    })).currentStudySessionId;

    const selection = await beginStudyTopicSelection('popup-selection-request');
    if (!selection.ok) throw new Error('Could not register the popup selection request');
    const second = await startStudyTopicFromPopup(
      'Different Selected Topic', '', undefined, 'popup-selection-request'
    );
    const state = await chrome.storage.local.get({
      studySessions:[],
      currentStudySessionId:null
    });
    return {first, second, originalSessionId, state};
  });

  expect(result.first).toMatchObject({ok:true, topic:'Already Recording'});
  expect(result.second).toEqual({
    ok:false,
    reason:'recording-active',
    recordingTopic:'Already Recording'
  });
  expect(result.state.currentStudySessionId).toBe(result.originalSessionId);
  expect(result.state.studySessions.map(session => session.title)).toEqual(['Already Recording']);
});


test('Study test-data import waits for queued mutations before replacing its storage snapshot', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Study import serialization ' + Date.now();
  const result = await extensionWorker.evaluate(async value => {
    const started = await startStudyTopicFromPopup(value);
    if (!started.ok) throw new Error('Could not start Study topic: ' + JSON.stringify(started));

    let releaseMutation;
    let signalMutationStarted;
    const mutationGate = new Promise(resolve => { releaseMutation = resolve; });
    const mutationStarted = new Promise(resolve => { signalMutationStarted = resolve; });
    const blocker = runStudyMutation(async () => {
      signalMutationStarted();
      await mutationGate;
    });
    await mutationStarted;

    const importPromise = seedStudyTestData();
    // Give an unqueued implementation time to complete its read/modify/write.
    await new Promise(resolve => setTimeout(resolve, 50));
    const stateWhileBlocked = await chrome.storage.local.get([
      'studySessions','currentStudySessionId'
    ]);
    releaseMutation();
    await Promise.all([blocker, importPromise]);
    await pendingStudyMutation;
    const finalState = await chrome.storage.local.get([
      'studySessions','currentStudySessionId'
    ]);
    return {stateWhileBlocked, finalState};
  }, topic);

  expect(result.stateWhileBlocked.studySessions.some(session => session.isTest === true)).toBe(false);
  expect(result.stateWhileBlocked.currentStudySessionId).toBeTruthy();
  expect(result.finalState.studySessions.some(session => session.isTest === true)).toBe(true);
  expect(result.finalState.currentStudySessionId).toBeNull();
  expect(result.finalState.studySessions.some(session =>
    String(session.title || '').toLowerCase() === topic.toLowerCase() && session.isTest !== true
  )).toBe(true);
});

test('master disable serializes with Study start', async ({extensionStorage, extensionWorker}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({masterEnabled:true});
    const initial = await startStudyTopicFromPopup('Master toggle baseline');
    if (!initial.ok) throw new Error('Could not start baseline Study topic');

    const disabledPromise = runMasterToggle(async () => {
      const stopped = await stopStudyRecordingUnlocked();
      if (!stopped?.ok) return {ok:false};
      await chrome.storage.local.set({masterEnabled:false});
      return {ok:true};
    });
    const lateStartPromise = startStudyTopicFromPopup('Study start after disable');
    const [disabled, lateStart] = await Promise.all([disabledPromise, lateStartPromise]);
    const state = await chrome.storage.local.get(['masterEnabled','currentStudySessionId']);
    return {disabled, lateStart, state};
  });
  expect(result.disabled.ok).toBe(true);
  expect(result.lateStart).toMatchObject({ok:false,reason:'master-disabled'});
  expect(result.state.masterEnabled).toBe(false);
  expect(result.state.currentStudySessionId).toBeNull();
});


test('Study mutation and capture messages reject non-popup extension pages', async ({
  context, extensionId, extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const topic = 'Study Message Boundary ' + Date.now();
  const started = await extensionWorker.evaluate(async value => startStudyTopicFromPopup(value), topic);
  expect(started).toMatchObject({ok:true});

  const tutorial = await context.newPage();
  await tutorial.goto('chrome-extension://' + extensionId + '/Tutorial.html');
  const responses = await tutorial.evaluate(async () => {
    const messages = [
      {type:'blbSuiteStopStudyRecording'},
      {type:'blbSuiteClearStudy'},
      {type:'blbSuiteCaptureStudyStrong', value:'H430'},
      {type:'blbSuiteCaptureStudyRefs', refs:[{urlKey:'jhn', chapter:3, from:16, to:16}]}
    ];
    const results = [];
    for (const message of messages) results.push(await chrome.runtime.sendMessage(message));
    return results;
  });
  await tutorial.close();

  expect(responses).toHaveLength(4);
  for (const response of responses) {
    expect(response).toMatchObject({ok:false, error:'Unauthorized sender'});
  }

  const state = await extensionWorker.evaluate(async () => {
    const data = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
    return {
      currentStudySessionId:data.currentStudySessionId,
      session:data.studySessions.find(item => item.id === data.currentStudySessionId)
    };
  });
  expect(state.currentStudySessionId).toBeTruthy();
  expect(state.session.title).toBe(topic);
  expect(state.session.strongs || []).toEqual([]);
  expect(state.session.refs || []).toEqual([]);
});


test('every asynchronous extension message has exactly one explicit source classification', async ({
  extensionWorker
}) => {
  const routing = await extensionWorker.evaluate(() => ({
    asyncTypes:Array.from(ASYNC_MESSAGE_TYPES),
    extensionPageTypes:Array.from(EXTENSION_PAGE_MESSAGE_SOURCES.entries()),
    contentScriptTypes:Array.from(CONTENT_SCRIPT_MESSAGE_TYPES)
  }));

  const extensionPageTypes = new Map(routing.extensionPageTypes);
  const contentScriptTypes = new Set(routing.contentScriptTypes);
  expect(new Set(routing.asyncTypes).size).toBe(routing.asyncTypes.length);

  for (const type of routing.asyncTypes) {
    const classifiedAsExtensionPage = extensionPageTypes.has(type);
    const classifiedAsContentScript = contentScriptTypes.has(type);
    expect(Number(classifiedAsExtensionPage) + Number(classifiedAsContentScript)).toBe(1);
  }

  for (const [type, page] of extensionPageTypes) {
    if (routing.asyncTypes.includes(type)) {
      expect(['popup.html', 'Tutorial.html']).toContain(page);
    }
  }

  expect(extensionPageTypes.get('blbSuiteStopStudyRecording')).toBe('popup.html');
  expect(extensionPageTypes.get('blbSuiteClearStudy')).toBe('popup.html');
  expect(contentScriptTypes.has('blbSuiteCaptureStudyRefs')).toBe(true);
  expect(contentScriptTypes.has('blbSuiteCaptureStudySearchTerm')).toBe(true);
  expect(contentScriptTypes.has('blbSuiteCaptureStudyStrong')).toBe(true);
});


test('restored Study sessions with duplicate identifiers keep captures attached to the selected topic', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const duplicateId = 'imported-duplicate-study-id';
    const restored = await restoreStudyBackupFromPopup({
      studySessions:[
        {id:duplicateId,title:'Imported Topic One',date:'2026-12-15',refs:[],strongs:[],searchTerms:[],notes:[]},
        {id:duplicateId,title:'Imported Topic Two',date:'2026-12-15',refs:[],strongs:[],searchTerms:[],notes:[]}
      ]
    });
    if (!restored.ok) throw new Error('Could not restore duplicate-id fixture');

    const started = await startStudyTopicFromPopup('Imported Topic Two');
    if (!started.ok) throw new Error('Could not start restored topic');
    const captured = await recordStudyStrong('H430');
    const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
    const current = state.studySessions.find(session => session.id === state.currentStudySessionId);
    return {restored, started, captured, sessions:state.studySessions, current};
  });

  expect(result.restored).toMatchObject({ok:true});
  expect(result.started).toMatchObject({ok:true, topic:'Imported Topic Two'});
  expect(result.captured).toBe(true);
  expect(result.sessions.map(session => session.id).filter(Boolean)).toHaveLength(2);
  expect(new Set(result.sessions.map(session => session.id)).size).toBe(2);
  expect(result.current.title).toBe('Imported Topic Two');
  expect(result.current.strongs).toContain('H430');
  expect(result.sessions.find(session => session.title === 'Imported Topic One').strongs).toEqual([]);
});


test('delayed Study captures cannot be attached to a different recording session', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const first = await startStudyTopicFromPopup('Capture Session One');
    if (!first.ok) throw new Error('Could not start first Study topic');
    const firstState = await getStudySessions();
    const staleSessionId = firstState.currentId;

    const stopped = await stopStudyRecording();
    if (!stopped.ok) throw new Error('Could not stop first Study topic');
    const second = await startStudyTopicFromPopup('Capture Session Two');
    if (!second.ok) throw new Error('Could not start second Study topic');

    const outcomes = await Promise.all([
      recordStudyRefs([{urlKey:'jhn',chapter:3,from:16,to:16,version:'kjv'}], staleSessionId),
      recordStudyStrong('H430', staleSessionId),
      recordStudySearchTerm('Grace', staleSessionId)
    ]);
    const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
    const firstSession = state.studySessions.find(session => session.id === staleSessionId);
    const currentSession = state.studySessions.find(session => session.id === state.currentStudySessionId);
    return {outcomes, firstSession, currentSession};
  });

  expect(result.outcomes).toEqual([null,null,null]);
  expect(result.firstSession.refs || []).toEqual([]);
  expect(result.firstSession.strongs || []).toEqual([]);
  expect(result.firstSession.searchTerms || []).toEqual([]);
  expect(result.currentSession.title).toBe('Capture Session Two');
  expect(result.currentSession.refs || []).toEqual([]);
  expect(result.currentSession.strongs || []).toEqual([]);
  expect(result.currentSession.searchTerms || []).toEqual([]);
});


test('a stale popup Stop request cannot stop a replacement Study recording', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const first = await startStudyTopicFromPopup('Stop Guard Topic A');
    if (!first.ok) throw new Error('Could not start Topic A');
    const firstId = (await chrome.storage.local.get('currentStudySessionId')).currentStudySessionId;

    const stopped = await stopStudyRecording();
    if (!stopped.ok) throw new Error('Could not stop Topic A');
    const second = await startStudyTopicFromPopup('Stop Guard Topic B');
    if (!second.ok) throw new Error('Could not start Topic B');

    const staleStop = await stopStudyRecording('manual', undefined, firstId);
    const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
    const current = state.studySessions.find(session => session.id === state.currentStudySessionId);
    return {staleStop, firstId, currentId:state.currentStudySessionId, current};
  });

  expect(result.staleStop).toMatchObject({
    ok:false,
    reason:'stale-session',
    recording:true,
    recordingTopic:'Stop Guard Topic B'
  });
  expect(result.currentId).not.toBe(result.firstId);
  expect(result.current.title).toBe('Stop Guard Topic B');
});


test('deleting a topic aborts if another popup restarts it after Stop', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const topic = 'Delete Guard Topic';
    const started = await startStudyTopicFromPopup(topic);
    if (!started.ok) throw new Error('Could not start the topic');
    const stopped = await stopStudyRecording();
    if (!stopped.ok) throw new Error('Could not stop the topic');
    const restarted = await startStudyTopicFromPopup(topic);
    if (!restarted.ok) throw new Error('Could not restart the topic');

    const deleted = await clearStudyTopic(topic, undefined, '');
    const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
    const current = state.studySessions.find(session => session.id === state.currentStudySessionId);
    return {deleted,currentId:state.currentStudySessionId,current,sessions:state.studySessions};
  });

  expect(result.deleted).toMatchObject({
    ok:false,
    reason:'stale-session',
    recording:true,
    recordingTopic:'Delete Guard Topic'
  });
  expect(result.currentId).toBeTruthy();
  expect(result.current.title).toBe('Delete Guard Topic');
  expect(result.sessions.some(session => session.title === 'Delete Guard Topic')).toBe(true);
});


test('B commands cannot attach delayed Study captures to a replacement recording', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const commands = ['g430', 'John 3:16', '"grace and peace"'];
  const result = await extensionWorker.evaluate(async commandList => {
    const originalEnabled = isSuiteEnabled;
    const originalEntriesLoader = ensureKjvVerseEntriesLoaded;
    const originalPhraseMatch = findSingleKjvPhraseMatch;
    const originalStorageGet = chrome.storage.local.get.bind(chrome.storage.local);
    const outcomes = [];
    try {
      ensureKjvVerseEntriesLoaded = async () => {};
      findSingleKjvPhraseMatch = () => null;
      for (let index = 0; index < commandList.length; index++) {
        const first = await startStudyTopicFromPopup('B command source ' + index);
        if (!first.ok) throw new Error('Could not start source recording');
        let releaseEnabled;
        let signalEnabled;
        let signalSnapshot;
        let snapshotSignaled = false;
        const gate = new Promise(resolve => { releaseEnabled = resolve; });
        const entered = new Promise(resolve => { signalEnabled = resolve; });
        const snapshotRead = new Promise(resolve => { signalSnapshot = resolve; });
        chrome.storage.local.get = function(keys, ...args) {
          const result = originalStorageGet(keys, ...args);
          if (!snapshotSignaled && keys && typeof keys === 'object' &&
              Object.prototype.hasOwnProperty.call(keys, 'currentStudySessionId')) {
            snapshotSignaled = true;
            return result.then(value => { signalSnapshot(); return value; });
          }
          return result;
        };
        isSuiteEnabled = async () => { signalEnabled(); await gate; return true; };
        const pendingCommand = handleBCommand(commandList[index]);
        await entered;
        await snapshotRead;
        chrome.storage.local.get = originalStorageGet;
        isSuiteEnabled = originalEnabled;
        const stopped = await stopStudyRecording();
        if (!stopped.ok) throw new Error('Could not stop source recording');
        const replacement = await startStudyTopicFromPopup('B Command Replacement ' + index);
        if (!replacement.ok) throw new Error('Could not start replacement recording');
        releaseEnabled();
        await pendingCommand;
        const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
        const current = state.studySessions.find(session => session.id === state.currentStudySessionId);
        outcomes.push({
          title:current?.title || '',
          refs:current?.refs || [],
          strongs:current?.strongs || [],
          searchTerms:current?.searchTerms || []
        });
        await stopStudyRecording();
      }
      return outcomes;
    } finally {
      isSuiteEnabled = originalEnabled;
      chrome.storage.local.get = originalStorageGet;
      ensureKjvVerseEntriesLoaded = originalEntriesLoader;
      findSingleKjvPhraseMatch = originalPhraseMatch;
    }
  }, commands);

  expect(result).toHaveLength(3);
  for (let index = 0; index < result.length; index++) {
    expect(result[index].title).toBe('B Command Replacement ' + index);
    expect(result[index].refs).toEqual([]);
    expect(result[index].strongs).toEqual([]);
    expect(result[index].searchTerms).toEqual([]);
  }
});


test('case-sensitive omnibox captures cannot attach to a replacement Study recording', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const originalEnabled = isSuiteEnabled;
    const originalCaseSearch = handleCaseSensitiveBCommand;
    const originalGet = chrome.storage.local.get.bind(chrome.storage.local);
    const started = await startStudyTopicFromPopup('Case-sensitive source');
    if (!started.ok) throw new Error('Could not start source recording');
    let releaseEnabled;
    let signalEnabled;
    let signalSnapshot;
    let snapshotSignaled = false;
    const gate = new Promise(resolve => { releaseEnabled = resolve; });
    const entered = new Promise(resolve => { signalEnabled = resolve; });
    const snapshotRead = new Promise(resolve => { signalSnapshot = resolve; });
    try {
      chrome.storage.local.get = function(keys, ...args) {
        const pending = originalGet(keys, ...args);
        if (!snapshotSignaled && keys && typeof keys === 'object' &&
            Object.prototype.hasOwnProperty.call(keys, 'currentStudySessionId')) {
          snapshotSignaled = true;
          return pending.then(value => { signalSnapshot(); return value; });
        }
        return pending;
      };
      isSuiteEnabled = async () => { signalEnabled(); await gate; return true; };
      handleCaseSensitiveBCommand = async () => {};
      const command = handleOmniboxCommand('cs grace');
      await entered;
      await snapshotRead;
      chrome.storage.local.get = originalGet;
      isSuiteEnabled = originalEnabled;
      const stopped = await stopStudyRecording();
      if (!stopped.ok) throw new Error('Could not stop source recording');
      const replacement = await startStudyTopicFromPopup('Case-sensitive replacement');
      if (!replacement.ok) throw new Error('Could not start replacement recording');
      releaseEnabled();
      await command;
      const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
      const current = state.studySessions.find(session => session.id === state.currentStudySessionId);
      return {title:current?.title || '',searchTerms:current?.searchTerms || []};
    } finally {
      chrome.storage.local.get = originalGet;
      isSuiteEnabled = originalEnabled;
      handleCaseSensitiveBCommand = originalCaseSearch;
    }
  });

  expect(result.title).toBe('Case-sensitive Replacement');
  expect(result.searchTerms).toEqual([]);
});


test('B commands started without a recording cannot capture a later Study session', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const originalEnabled = isSuiteEnabled;
    const originalGet = chrome.storage.local.get.bind(chrome.storage.local);
    let releaseEnabled;
    let signalEnabled;
    let signalSnapshot;
    let snapshotSignaled = false;
    const gate = new Promise(resolve => { releaseEnabled = resolve; });
    const entered = new Promise(resolve => { signalEnabled = resolve; });
    const snapshotRead = new Promise(resolve => { signalSnapshot = resolve; });
    try {
      chrome.storage.local.get = function(keys, ...args) {
        const pending = originalGet(keys, ...args);
        if (!snapshotSignaled && keys && typeof keys === 'object' &&
            Object.prototype.hasOwnProperty.call(keys, 'currentStudySessionId')) {
          snapshotSignaled = true;
          return pending.then(value => { signalSnapshot(); return value; });
        }
        return pending;
      };
      isSuiteEnabled = async () => { signalEnabled(); await gate; return true; };
      const command = handleBCommand('g430');
      await entered;
      await snapshotRead;
      chrome.storage.local.get = originalGet;
      isSuiteEnabled = originalEnabled;
      const started = await startStudyTopicFromPopup('Started after B command');
      if (!started.ok) throw new Error('Could not start later recording');
      releaseEnabled();
      await command;
      const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
      const current = state.studySessions.find(session => session.id === state.currentStudySessionId);
      return {title:current?.title || '',strongs:current?.strongs || []};
    } finally {
      chrome.storage.local.get = originalGet;
      isSuiteEnabled = originalEnabled;
    }
  });

  expect(result.title).toBe('Started After B Command');
  expect(result.strongs).toEqual([]);
});


test('selection captures stay with the Study session active when the selection action began', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const originalOpen = openBlbDestination;
    const source = await startStudyTopicFromPopup('Selection source');
    if (!source.ok) throw new Error('Could not start source recording');
    const snapshot = await chrome.storage.local.get({currentStudySessionId:null});
    const expectedSessionId = String(snapshot.currentStudySessionId || '');
    const stopped = await stopStudyRecording();
    if (!stopped.ok) throw new Error('Could not stop source recording');
    const replacement = await startStudyTopicFromPopup('Selection replacement');
    if (!replacement.ok) throw new Error('Could not start replacement recording');
    try {
      // Simulate the selection handler's asynchronous DOM/context resolution:
      // the originating session ID is retained while the user switches topics.
      openBlbDestination = async () => ({id:12345});
      await openSharedSelectionAction({
        tabId:1,
        tabUrl:'https://example.com/article',
        text:'John 3:16',
        behavior:{activeIfNew:true,activateExisting:true},
        expectedStudySessionId:expectedSessionId
      });
      const state = await chrome.storage.local.get(['studySessions','currentStudySessionId']);
      const current = state.studySessions.find(session => session.id === state.currentStudySessionId);
      const original = state.studySessions.find(session => session.id === expectedSessionId);
      return {
        currentTitle:current?.title || '',
        currentRefs:current?.refs || [],
        originalTitle:original?.title || '',
        originalRefs:original?.refs || []
      };
    } finally {
      openBlbDestination = originalOpen;
      await stopStudyRecording();
    }
  });

  expect(result.currentTitle).toBe('Selection Replacement');
  expect(result.currentRefs).toEqual([]);
  expect(result.originalTitle).toBe('Selection Source');
  expect(result.originalRefs).toEqual([]);
});


test('Study popup state reads cannot mix recording and pause snapshots', async ({
  extensionStorage, extensionWorker
}) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const started = await startStudyTopicFromPopup('Consistent UI Snapshot');
    if (!started.ok) throw new Error('Could not start the Study fixture');

    const storage = chrome.storage.local;
    const originalGet = storage.get.bind(storage);
    const originalSet = storage.set.bind(storage);
    let releasePauseRead;
    let signalPauseRead;
    let signalStopCommitted;
    let pauseReadBlocked = false;
    const pauseReadStarted = new Promise(resolve => { signalPauseRead = resolve; });
    const stopCommitted = new Promise(resolve => { signalStopCommitted = resolve; });

    storage.get = function(keys, ...args) {
      if (!pauseReadBlocked && keys && typeof keys === 'object' &&
          Object.prototype.hasOwnProperty.call(keys, 'studyPausedTopic')) {
        pauseReadBlocked = true;
        signalPauseRead();
        return new Promise(resolve => {
          releasePauseRead = () => originalGet(keys, ...args).then(resolve);
        });
      }
      return originalGet(keys, ...args);
    };
    storage.set = async function(items, ...args) {
      const result = await originalSet(items, ...args);
      if (items && Object.prototype.hasOwnProperty.call(items, 'currentStudySessionId') &&
          items.currentStudySessionId === null) signalStopCommitted();
      return result;
    };

    try {
      const uiRead = getStudyUiState();
      await pauseReadStarted;
      const stop = stopStudyRecording('inactivity');

      // With an unqueued UI read, inactivity Stop can commit while its second
      // read is held, exposing a mixed response. With the fix, Stop waits in
      // the shared queue until this snapshot has completed.
      await Promise.race([
        stopCommitted,
        new Promise(resolve => setTimeout(resolve, 20))
      ]);
      releasePauseRead();
      const state = await uiRead;
      const stopped = await stop;
      const finalState = await originalGet({
        currentStudySessionId:null,
        studyPausedTopic:'',
        studyPauseReason:''
      });
      return {state, stopped, finalState};
    } finally {
      storage.get = originalGet;
      storage.set = originalSet;
      await chrome.alarms.clear(STUDY_AUTOSTOP_ALARM);
    }
  });

  expect(result.state).toMatchObject({
    currentTopic:'Consistent Ui Snapshot',
    recording:true,
    recordingTopic:'Consistent Ui Snapshot',
    pausedTopic:'',
    pausedReason:''
  });
  expect(result.stopped).toMatchObject({
    ok:true,
    recording:false,
    pausedTopic:'Consistent Ui Snapshot',
    pausedReason:'inactivity'
  });
  expect(result.finalState.currentStudySessionId).toBeNull();
  expect(result.finalState.studyPausedTopic).toBe('Consistent Ui Snapshot');
  expect(result.finalState.studyPauseReason).toBe('inactivity');
});


test('Study UI state preserves topic statistics across saved sessions', async ({ extensionStorage, extensionWorker }) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    const john = bookData.find(book => String(book.name || '').toLowerCase() === 'john');
    const reference = canonicalStudyRef(john, {chapter:3, fromVerse:16, toVerse:16}, 'kjv');
    const sessions = [
      {
        id:'ui-stats-grace-one',
        title:'Grace',
        date:'2026-12-15',
        refs:[reference, reference],
        strongs:['G26', 'g26', 'H430', 'invalid'],
        searchTerms:['Grace', ' grace ', 'Word of God'],
        notes:['first note', 'second note']
      },
      {
        id:'ui-stats-grace-two',
        title:'grace',
        date:'2026-12-15',
        refs:[reference],
        strongs:['H430', 'G3056'],
        searchTerms:['WORD OF GOD', 'Faith'],
        notes:['FIRST NOTE', 'third note']
      },
      {
        id:'ui-stats-faith',
        title:'Faith',
        date:'2026-12-15',
        refs:[],
        strongs:['G4102'],
        searchTerms:['Faith'],
        notes:[]
      }
    ];
    await chrome.storage.local.set({
      studySessions:sessions,
      studyTopics:['Grace', 'Saved Empty'],
      currentStudySessionId:null
    });
    const state = await getStudyUiState();
    const graceTopic = state.topics.find(topic => String(topic).toLowerCase() === 'grace');
    const faithTopic = state.topics.find(topic => String(topic).toLowerCase() === 'faith');
    return {
      grace:state.topicStats[graceTopic],
      savedEmpty:state.topicStats['Saved Empty'],
      faith:state.topicStats[faithTopic]
    };
  });

  expect(result.grace).toEqual({refs:1, strongs:3, searchTerms:3, notes:3});
  expect(result.savedEmpty).toEqual({refs:0, strongs:0, searchTerms:0, notes:0});
  expect(result.faith).toEqual({refs:0, strongs:1, searchTerms:1, notes:0});
});



test('Study topic statistics preserve prototype-named topic keys', async ({ extensionStorage, extensionWorker }) => {
  await extensionStorage.clear();
  const result = await extensionWorker.evaluate(async () => {
    await chrome.storage.local.set({
      studyTopics:['__proto__'],
      studySessions:[{
        id:'study-prototype-topic',
        title:'__proto__',
        date:'2026-12-15',
        refs:[],
        strongs:['G5485'],
        searchTerms:['grace'],
        notes:['Saved note']
      }],
      currentStudySessionId:null
    });
    const state = await getStudyUiState();
    const serialized = JSON.parse(JSON.stringify(state));
    return {
      topicPresent:state.topics.includes('__proto__'),
      hasOwnStats:Object.prototype.hasOwnProperty.call(state.topicStats, '__proto__'),
      directStats:state.topicStats['__proto__'],
      serializedStats:serialized.topicStats['__proto__']
    };
  });

  expect(result.topicPresent).toBe(true);
  expect(result.hasOwnStats).toBe(true);
  expect(result.directStats).toEqual({refs:0, strongs:1, searchTerms:1, notes:1});
  expect(result.serializedStats).toEqual({refs:0, strongs:1, searchTerms:1, notes:1});
});
