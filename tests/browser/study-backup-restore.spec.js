const { test, expect } = require('./fixtures');

const BACKUP_KEYS = ['studySessions', 'studyTopics', 'studySelectedTopic', 'studyAutoStopMinutes'];

async function openPopup(context, extensionId) {
  const page = await context.newPage();
  await page.goto('chrome-extension://' + extensionId + '/popup.html');
  return page;
}

async function send(page, message) {
  return page.evaluate(value => chrome.runtime.sendMessage(value), message);
}

async function readStudyBackupData(extensionWorker) {
  return extensionWorker.evaluate(keys => chrome.storage.local.get(keys), BACKUP_KEYS);
}

function backupFile(study, overrides = {}) {
  return {
    name: 'study-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      format: 'blb-suite-study-backup',
      schemaVersion: 1,
      extensionVersion: '5.2.51.103',
      exportedAt: '2026-10-25T00:00:00.000Z',
      study,
      ...overrides
    }))
  };
}

test.describe('Study Sessions backup and restore', () => {
  test('rejects malformed JSON and invalid backup schemas without changing saved data', async ({ context, extensionId, extensionWorker, extensionStorage }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const topic = 'Backup safety ' + Date.now();
    await send(page, { type: 'blbSuiteStartStudyTopic', title: topic, note: 'Preserve this note' });
    const before = await readStudyBackupData(extensionWorker);
    const settingsBefore = await extensionWorker.evaluate(() => chrome.storage.local.get(['masterEnabled', 'redirectEnabled']));

    await page.locator('#studyBackupFile').setInputFiles({
      name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{not valid json')
    });
    await expect(page.locator('#studyStatus')).toContainText('Unable to read or restore');
    expect(await readStudyBackupData(extensionWorker)).toEqual(before);

    await page.locator('#studyBackupFile').setInputFiles(backupFile({ studyTopics: 'not-an-array' }));
    await expect(page.locator('#studyStatus')).toContainText('not a valid');
    expect(await readStudyBackupData(extensionWorker)).toEqual(before);
    expect(await extensionWorker.evaluate(() => chrome.storage.local.get(['masterEnabled', 'redirectEnabled']))).toEqual(settingsBefore);
    await page.close();
  });

  test('rejects non-string Study topics but defaults invalid auto-stop values during import', async ({ context, extensionId, extensionWorker, extensionStorage }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const topic = 'Backup topic type safety ' + Date.now();
    await send(page, { type: 'blbSuiteStartStudyTopic', title: topic, note: 'Preserve this note' });
    const before = await readStudyBackupData(extensionWorker);
    const malformedTopics = [{ toString: null, valueOf: null }];

    await page.locator('#studyBackupFile').setInputFiles(backupFile({ studyTopics: malformedTopics }));
    await expect(page.locator('#studyStatus')).toContainText('not a valid');
    expect(await readStudyBackupData(extensionWorker)).toEqual(before);

    const directRestore = await send(page, {
      type: 'blbSuiteRestoreStudyBackup',
      study: { studyTopics: malformedTopics }
    });
    expect(directRestore).toEqual({ ok: false, reason: 'invalid-backup' });
    expect(await readStudyBackupData(extensionWorker)).toEqual(before);

    await page.evaluate(() => { window.confirm = () => true; });
    await page.locator('#studyBackupFile').setInputFiles(backupFile({ studyAutoStopMinutes: 12 }));
    await expect(page.locator('#studyStatus')).toContainText('Study backup restored');
    expect((await readStudyBackupData(extensionWorker)).studyAutoStopMinutes).toBe(15);

    const unsupportedAutoStop = await send(page, {
      type: 'blbSuiteRestoreStudyBackup',
      study: { studyAutoStopMinutes: 12 }
    });
    expect(unsupportedAutoStop).toEqual({ ok: true });
    expect((await readStudyBackupData(extensionWorker)).studyAutoStopMinutes).toBe(15);
    await page.close();
  });

  test('discards imported references with an end verse but no start verse', async ({ context, extensionId, extensionWorker, extensionStorage }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const restored = await send(page, {
      type: 'blbSuiteRestoreStudyBackup',
      study: {
        studyTopics: ['Partial range import'],
        studySessions: [{
          id: 'partial-range-session',
          title: 'Partial range import',
          date: '2026-12-15',
          refs: [
            { book: 'John', chapter: 3, from: null, to: 16, version: 'kjv' },
            { book: 'John', chapter: 3, from: 16, to: 16, version: 'kjv' }
          ],
          strongs: [],
          searchTerms: [],
          notes: []
        }]
      }
    });
    expect(restored).toEqual({ ok: true });
    const stored = await extensionWorker.evaluate(async () => {
      const data = await chrome.storage.local.get('studySessions');
      return data.studySessions;
    });
    expect(stored).toHaveLength(1);
    expect(stored[0].refs).toEqual([
      expect.objectContaining({
        book: 'john',
        chapter: 3,
        from: 16,
        to: 16,
        version: 'kjv'
      })
    ]);
    await page.close();
  });

  test('cancelling a valid restore leaves existing Study data and extension settings untouched', async ({ context, extensionId, extensionWorker, extensionStorage }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const topic = 'Existing backup topic ' + Date.now();
    await send(page, { type: 'blbSuiteStartStudyTopic', title: topic, note: 'Existing note' });
    const existing = await readStudyBackupData(extensionWorker);
    await extensionWorker.evaluate(() => chrome.storage.local.set({ masterEnabled: false, redirectEnabled: true }));

    const replacement = {
      ...existing,
      studySelectedTopic: 'Different topic',
      studyAutoStopMinutes: 15
    };
    await page.evaluate(() => { window.confirm = () => false; });
    await page.locator('#studyBackupFile').setInputFiles(backupFile(replacement));
    await expect(page.locator('#studyStatus')).not.toContainText('Study backup restored');
    expect(await readStudyBackupData(extensionWorker)).toEqual(existing);
    expect(await extensionWorker.evaluate(() => chrome.storage.local.get(['masterEnabled', 'redirectEnabled'])))
      .toEqual({ masterEnabled: false, redirectEnabled: true });
    await page.close();
  });

  test('restores only the backup Study keys and preserves extension settings', async ({ context, extensionId, extensionWorker, extensionStorage }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const originalTopic = 'Backup original ' + Date.now();
    await send(page, { type: 'blbSuiteStartStudyTopic', title: originalTopic, note: 'Original saved note' });
    const original = await readStudyBackupData(extensionWorker);
    const activeBeforeStop = await send(page, { type:'blbSuiteGetStudyUiState' });

    await send(page, {
      type:'blbSuiteStopStudyRecording',
      sessionId:activeBeforeStop.currentSession.id
    });
    await send(page, { type: 'blbSuiteStartStudyTopic', title: 'Temporary replacement ' + Date.now(), note: 'Temporary note' });
    await extensionWorker.evaluate(() => chrome.storage.local.set({
      masterEnabled: false,
      redirectEnabled: true,
      pageSelectionButtonSites: { 'example.com': true }
    }));

    await page.evaluate(() => { window.confirm = () => true; });
    await page.locator('#studyBackupFile').setInputFiles(backupFile(original));
    await expect(page.locator('#studyStatus')).toContainText('Study backup restored');
    const restored = await readStudyBackupData(extensionWorker);
    const defaults = {
      studySessions:[],
      studyTopics:[],
      studySelectedTopic:'',
      studyAutoStopMinutes:15
    };
    for (const key of BACKUP_KEYS) {
      expect(restored[key]).toEqual(
        Object.prototype.hasOwnProperty.call(original, key) ? original[key] : defaults[key]
      );
    }
    expect(await extensionWorker.evaluate(() => chrome.storage.local.get([
      'masterEnabled', 'redirectEnabled', 'pageSelectionButtonSites'
    ]))).toEqual({
      masterEnabled: false,
      redirectEnabled: true,
      pageSelectionButtonSites: { 'example.com': true }
    });
    expect(await extensionWorker.evaluate(() => chrome.storage.local.get([
      'currentStudySessionId', 'studyLastActivityAt', 'studyPausedTopic', 'studyPauseReason'
    ]))).toEqual({
      currentStudySessionId: null,
      studyLastActivityAt: 0,
      studyPausedTopic: '',
      studyPauseReason: ''
    });
    expect(await extensionWorker.evaluate(() => chrome.alarms.get('blb-study-auto-stop'))).toBeUndefined();
    const state = await send(page, { type: 'blbSuiteGetStudyUiState' });
    expect(state.topics).toContain(originalTopic.split(' ').map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' '));
    expect(state.topics.some(value => value.startsWith('Temporary Replacement'))).toBe(false);
    await page.close();
  });

  test('exports a valid Study-only backup without leaking extension settings', async ({ context, extensionId, extensionWorker, extensionStorage }) => {
    await extensionStorage.clear();
    // Establish the enabled popup state before it initializes. This test checks
    // backup contents, not a live master-toggle transition while the popup is open.
    await extensionStorage.set({
      masterEnabled: true,
      redirectEnabled: true,
      pageSelectionButtonSites: { 'example.com': true },
      doubleClickSites: { 'example.org': true }
    });
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__capturedStudyBackup = null;
      const originalCreateObjectURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => {
        if (blob instanceof Blob && blob.type === 'application/json') {
          blob.text().then(text => { window.__capturedStudyBackup = text; });
        }
        return originalCreateObjectURL(blob);
      };
    });
    await page.goto('chrome-extension://' + extensionId + '/popup.html');
    const topic = 'Export backup topic ' + Date.now();
    await send(page, { type: 'blbSuiteStartStudyTopic', title: topic, note: 'Exported note' });

    await page.locator('#studyBackupMenuButton').click();
    await expect(page.locator('#exportStudyBackup')).toBeEnabled();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#exportStudyBackup').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^KJV-Scripture-Tools-Study-Backup-\d{4}-\d{2}-\d{2}\.json$/);
    await expect(page.locator('#studyStatus')).toContainText('Study backup exported');
    await expect.poll(() => page.evaluate(() => window.__capturedStudyBackup)).not.toBeNull();

    const backup = JSON.parse(await page.evaluate(() => window.__capturedStudyBackup));
    expect(backup).toMatchObject({
      format: 'blb-suite-study-backup',
      schemaVersion: 1,
      study: {
        studyTopics: expect.arrayContaining([topic.split(' ').map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ')])
      }
    });
    expect(backup.exportedAt).toEqual(expect.any(String));
    expect(backup.study.studySessions).toEqual(expect.any(Array));
    if (Object.prototype.hasOwnProperty.call(backup.study, 'studySelectedTopic')) {
      expect(backup.study.studySelectedTopic).toEqual(expect.any(String));
    }
    expect(backup).not.toHaveProperty('masterEnabled');
    expect(backup).not.toHaveProperty('redirectEnabled');
    expect(backup.study).not.toHaveProperty('masterEnabled');
    expect(backup.study).not.toHaveProperty('redirectEnabled');
    expect(backup.study).not.toHaveProperty('pageSelectionButtonSites');
    expect(backup.study).not.toHaveProperty('doubleClickSites');
    await page.close();
  });



  test('reports a Study backup restore storage failure without changing saved data', async ({ context, extensionId, extensionWorker, extensionStorage }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const existingTopic = 'Storage failure existing topic ' + Date.now();
    await send(page, { type: 'blbSuiteStartStudyTopic', title: existingTopic, note: 'Keep existing Study data' });
    const before = await readStudyBackupData(extensionWorker);
    const replacement = {
      studyTopics: ['Replacement topic'],
      studySelectedTopic: 'Replacement topic',
      studySessions: [],
      studyAutoStopMinutes: 30
    };

    await page.evaluate(() => { window.confirm = () => true; });
    await extensionWorker.evaluate(() => {
      const storage = chrome.storage.local;
      const originalSet = storage.set;
      storage.set = () => Promise.reject(new Error('simulated Study backup storage write failure'));
      globalThis.__restoreStudyBackupStorageSet = () => { storage.set = originalSet; };
    });

    try {
      await page.locator('#studyBackupFile').setInputFiles(backupFile(replacement));
      await expect(page.locator('#studyStatus')).toContainText('Unable to restore this Study backup.');
      expect(await readStudyBackupData(extensionWorker)).toEqual(before);
      await expect(page.locator('#importStudyBackup')).toBeEnabled();
      expect(await page.locator('#studyBackupFile').inputValue()).toBe('');
    } finally {
      await extensionWorker.evaluate(() => globalThis.__restoreStudyBackupStorageSet?.());
      await page.close();
    }
  });

  test('preserves saved Study topics, sessions, and notes when the popup is reopened', async ({ context, extensionId, extensionWorker, extensionStorage }) => {
    await extensionStorage.clear();
    let page = await openPopup(context, extensionId);
    const topic = 'Study persistence ' + Date.now();
    await send(page, { type: 'blbSuiteStartStudyTopic', title: topic, note: 'Keep this note after reopening' });
    const activeBeforeStop = await send(page, { type:'blbSuiteGetStudyUiState' });
    await send(page, {
      type:'blbSuiteStopStudyRecording',
      sessionId:activeBeforeStop.currentSession.id
    });
    await extensionWorker.evaluate(() => chrome.storage.local.set({
      masterEnabled: false,
      redirectEnabled: true,
      pageSelectionButtonSites: { 'example.com': true }
    }));

    const before = await readStudyBackupData(extensionWorker);
    const normalizedTopic = topic.split(' ').map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ');
    expect(before.studyTopics).toContain(normalizedTopic);
    expect(before.studySessions.length).toBeGreaterThan(0);
    await page.close();

    page = await openPopup(context, extensionId);
    const after = await readStudyBackupData(extensionWorker);
    expect(after).toEqual(before);
    expect(await extensionWorker.evaluate(() => chrome.storage.local.get([
      'masterEnabled', 'redirectEnabled', 'pageSelectionButtonSites'
    ]))).toEqual({
      masterEnabled: false,
      redirectEnabled: true,
      pageSelectionButtonSites: { 'example.com': true }
    });
    const state = await send(page, { type: 'blbSuiteGetStudyUiState' });
    expect(state.topics).toContain(normalizedTopic);
    await page.close();
  });



  test('partial legacy backup replaces the Study collection and clears recording and pause state', async ({
    context, extensionId, extensionWorker, extensionStorage
  }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const started = await send(page, {
      type:'blbSuiteStartStudyTopic',
      title:'Current recording before partial restore',
      note:'This session must be replaced'
    });
    expect(started).toMatchObject({ok:true});
    await extensionWorker.evaluate(() => chrome.storage.local.set({
      studyPausedTopic:'Stale paused topic',
      studyPauseReason:'inactivity'
    }));

    const restored = await send(page, {
      type:'blbSuiteRestoreStudyBackup',
      study:{studyTopics:['Legacy imported topic']}
    });
    expect(restored).toEqual({ok:true});
    const state = await extensionWorker.evaluate(() => chrome.storage.local.get([
      'studySessions','studyTopics','studySelectedTopic','studyAutoStopMinutes',
      'currentStudySessionId','studyLastActivityAt','studyPausedTopic','studyPauseReason'
    ]));
    expect(state).toEqual({
      studySessions:[],
      studyTopics:['Legacy imported topic'],
      studySelectedTopic:'',
      studyAutoStopMinutes:15,
      currentStudySessionId:null,
      studyLastActivityAt:0,
      studyPausedTopic:'',
      studyPauseReason:''
    });
    expect(await extensionWorker.evaluate(() => chrome.alarms.get('blb-study-auto-stop'))).toBeUndefined();
    await page.close();
  });

  test('backup restore is serialized with subsequent Study mutations', async ({
    context, extensionId, extensionWorker, extensionStorage
  }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const study = await extensionWorker.evaluate(() => ({
      studySessions:[createStudySession('Restored Topic')],
      studyTopics:['Restored Topic'],
      studySelectedTopic:'Restored Topic',
      studyAutoStopMinutes:15
    }));

    // Hold the shared Study mutation queue so restore and the following save
    // are forced to line up behind one another.
    await extensionWorker.evaluate(() => {
      globalThis.__studyQueueGateRelease = null;
      globalThis.__studyQueueGateTail = null;
      globalThis.__studyQueueGatePromise = runStudyMutation(() => new Promise(resolve => {
        globalThis.__studyQueueGateRelease = resolve;
      }));
      globalThis.__studyQueueGateTail = pendingStudyMutation;
    });
    await expect.poll(() => extensionWorker.evaluate(() =>
      typeof globalThis.__studyQueueGateRelease === 'function'
    )).toBe(true);

    await page.evaluate(value => {
      window.__restoreStudyBackupPromise = chrome.runtime.sendMessage({
        type:'blbSuiteRestoreStudyBackup',
        study:value
      });
    }, study);
    await expect.poll(() => extensionWorker.evaluate(() =>
      pendingStudyMutation !== globalThis.__studyQueueGateTail
    )).toBe(true);

    await extensionWorker.evaluate(() => {
      globalThis.__studySaveAfterRestorePromise = saveStudyTopicFromPopup('Concurrent After Restore');
    });
    await extensionWorker.evaluate(() => globalThis.__studyQueueGateRelease());

    const restore = await page.evaluate(() => window.__restoreStudyBackupPromise);
    expect(restore).toEqual({ok:true});
    const saved = await extensionWorker.evaluate(() => globalThis.__studySaveAfterRestorePromise);
    expect(saved.ok).toBe(true);

    const stored = await readStudyBackupData(extensionWorker);
    expect(stored.studyTopics).toContain('Restored Topic');
    expect(stored.studyTopics).toContain('Concurrent After Restore');
    expect(stored.studySessions).toEqual(expect.arrayContaining([
      expect.objectContaining({title:'Concurrent After Restore'})
    ]));
    await page.close();
  });


  test('keeps separate untitled legacy sessions isolated during backup normalization', async ({
    context, extensionId, extensionWorker, extensionStorage
  }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const sharedPayload = {
      date:'2026-12-15',
      refs:[{book:'John',chapter:3,from:16,to:16,version:'kjv'}],
      strongs:['G26'],
      searchTerms:['grace'],
      notes:['Prayer']
    };
    const restored = await send(page, {
      type:'blbSuiteRestoreStudyBackup',
      study:{
        studySessions:[
          {id:'legacy-untitled-one',title:'',...sharedPayload},
          {id:'legacy-untitled-two',title:'   ',...sharedPayload}
        ],
        studyTopics:[]
      }
    });
    expect(restored).toEqual({ok:true});
    const sessions = await extensionWorker.evaluate(async () =>
      (await chrome.storage.local.get('studySessions')).studySessions
    );
    expect(sessions).toHaveLength(2);
    for (const session of sessions) {
      expect(session.refs).toHaveLength(1);
      expect(session.refs[0]).toMatchObject({book:'john',chapter:3,from:16,to:16,version:'kjv'});
      expect(session.strongs).toEqual(['G26']);
      expect(session.searchTerms).toEqual(['grace']);
      expect(session.notes).toEqual(['Prayer']);
    }
    await page.close();
  });

  test('keeps separate malformed-title legacy sessions isolated during backup normalization', async ({
    context, extensionId, extensionWorker, extensionStorage
  }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const sharedPayload = {
      date:'2026-12-15',
      refs:[{book:'John',chapter:3,from:16,to:16,version:'kjv'}],
      strongs:['G26'],
      searchTerms:['grace',42,{term:'mercy'}],
      notes:['Prayer',false,{text:'Worship'}]
    };
    const restored = await send(page, {
      type:'blbSuiteRestoreStudyBackup',
      study:{
        studySessions:[
          {id:'legacy-number-title',title:42,...sharedPayload},
          {id:'legacy-object-title',title:{legacy:true},...sharedPayload}
        ],
        studyTopics:[]
      }
    });
    expect(restored).toEqual({ok:true});
    const sessions = await extensionWorker.evaluate(async () =>
      (await chrome.storage.local.get('studySessions')).studySessions
    );
    expect(sessions).toHaveLength(2);
    expect(sessions.map(session => session.title)).toEqual(['','']);
    for (const session of sessions) {
      expect(session.refs).toHaveLength(1);
      expect(session.refs[0]).toMatchObject({book:'john',chapter:3,from:16,to:16,version:'kjv'});
      expect(session.strongs).toEqual(['G26']);
      expect(session.searchTerms).toEqual(['grace']);
      expect(session.notes).toEqual(['Prayer']);
    }
    await page.close();
  });

  test('backup export waits for a queued Study capture before taking its snapshot', async ({
    context, extensionId, extensionWorker, extensionStorage
  }) => {
    await extensionStorage.clear();
    const topic = 'Queued backup export ' + Date.now();
    const sessionId = 'queued-backup-export-session';
    const normalizedTopic = topic.split(' ').map(word =>
      word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
    ).join(' ');
    await extensionStorage.set({
      masterEnabled:true,
      studyTopics:[normalizedTopic],
      studySelectedTopic:normalizedTopic,
      studySessions:[{
        id:sessionId,
        title:normalizedTopic,
        date:'2026-12-15',
        dateLabel:'15 December 2026',
        refs:[],
        strongs:[],
        searchTerms:[],
        notes:[]
      }]
    });

    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__capturedStudyBackup = null;
      const originalCreateObjectURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => {
        if (blob instanceof Blob && blob.type === 'application/json') {
          blob.text().then(text => { window.__capturedStudyBackup = text; });
        }
        return originalCreateObjectURL(blob);
      };
    });
    await page.goto('chrome-extension://' + extensionId + '/popup.html');
    await expect(page.locator('#studyBackupMenuButton')).toBeVisible();

    await extensionWorker.evaluate(async () => {
      let releaseMutation;
      let signalMutationStarted;
      const gate = new Promise(resolve => { releaseMutation = resolve; });
      const started = new Promise(resolve => { signalMutationStarted = resolve; });
      globalThis.__releaseQueuedBackupMutation = releaseMutation;
      globalThis.__queuedBackupMutation = runStudyMutation(async () => {
        signalMutationStarted();
        await gate;
        const data = await chrome.storage.local.get({studySessions:[]});
        const sessions = data.studySessions.map(session => session.id === 'queued-backup-export-session'
          ? {...session, notes:['Capture committed before export']}
          : session);
        await chrome.storage.local.set({studySessions:sessions});
      });
      await started;
    });

    await page.evaluate(() => {
      const original = chrome.runtime.sendMessage.bind(chrome.runtime);
      let signalRequest;
      window.__backupRequestSeen = new Promise(resolve => { signalRequest = resolve; });
      Object.defineProperty(chrome.runtime, 'sendMessage', {
        configurable:true,
        value:message => {
          if (message?.type === 'blbSuiteGetStudyBackup') signalRequest();
          return original(message);
        }
      });
    });

    await page.locator('#studyBackupMenuButton').click();
    await expect(page.locator('#exportStudyBackup')).toBeEnabled();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#exportStudyBackup').click();
    await page.evaluate(() => window.__backupRequestSeen);
    await extensionWorker.evaluate(async () => {
      globalThis.__releaseQueuedBackupMutation();
      await globalThis.__queuedBackupMutation;
    });

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^KJV-Scripture-Tools-Study-Backup-/);
    await expect.poll(() => page.evaluate(() => window.__capturedStudyBackup)).not.toBeNull();
    const backup = JSON.parse(await page.evaluate(() => window.__capturedStudyBackup));
    expect(backup.study.studySessions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id:sessionId,
        notes:['Capture committed before export']
      })
    ]));
    await page.close();
  });


  test('drops blank, reserved, and duplicate saved topic entries during backup restore', async ({
    context, extensionId, extensionWorker, extensionStorage
  }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const restored = await send(page, {
      type:'blbSuiteRestoreStudyBackup',
      study:{
        studyTopics:['', '   ', 'Grace', ' grace  ', 'Faith', 'Uncategorized'],
        studySessions:[]
      }
    });
    expect(restored).toEqual({ok:true});
    const stored = await extensionWorker.evaluate(() =>
      chrome.storage.local.get({studyTopics:[]})
    );
    expect(stored.studyTopics).toEqual(['Grace','Faith']);
    const state = await send(page, {type:'blbSuiteGetStudyUiState'});
    expect(state.topics).toEqual(['Grace','Faith']);
    await page.close();
  });

  test('repairs blank and malformed legacy saved topic entries on read', async ({
    context, extensionId, extensionWorker, extensionStorage
  }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    await extensionStorage.set({
      studyTopics:['', '  ', 42, 'Grace', ' grace ', 'Uncategorized'],
      studySessions:[]
    });
    const state = await send(page, {type:'blbSuiteGetStudyUiState'});
    expect(state.topics).toEqual(['Grace']);
    await extensionWorker.evaluate(async () => {
      await pendingStudyMutation;
    });
    const stored = await extensionWorker.evaluate(() =>
      chrome.storage.local.get({studyTopics:[]})
    );
    expect(stored.studyTopics).toEqual(['Grace']);
    await page.close();
  });

  test('clears a reserved Uncategorized selected topic during backup restore', async ({
    context, extensionId, extensionWorker, extensionStorage
  }) => {
    await extensionStorage.clear();
    const page = await openPopup(context, extensionId);
    const restored = await send(page, {
      type:'blbSuiteRestoreStudyBackup',
      study:{
        studyTopics:['Grace'],
        studySelectedTopic:'Uncategorized',
        studySessions:[]
      }
    });
    expect(restored).toEqual({ok:true});
    const stored = await extensionWorker.evaluate(() =>
      chrome.storage.local.get({studySelectedTopic:'not-set'})
    );
    expect(stored.studySelectedTopic).toBe('');
    await expect(page.locator('#studyTopic')).toHaveValue('');
    await page.close();
  });

});
