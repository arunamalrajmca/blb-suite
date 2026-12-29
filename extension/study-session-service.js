// Service-worker Study Sessions implementation. Dependencies are injected so the
// feature can be isolated from unrelated background responsibilities without
// changing Chrome listener registration or the shared reference helpers.
(function (global) {
  function createStudySessionService(dependencies) {
    const {
      chrome,
      bookData,
      BLB_HOSTNAME,
      resolveBibleReference,
      resolveStudyBookIdentity,
      canonicalStoredRef,
      ensureKjvCorpusWordIndexLoaded,
      getKjvCorpusWordIndex,
      isSuiteEnabled,
      openBlbMultiVerseRefs,
      BLBStudySessionNormalization,
      BLBStudySessionExport
    } = dependencies;

function studyDateInfo(date = new Date()) {
  const pad = n => String(n).padStart(2, "0");
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  return {
    iso: `${y}-${m}-${d}`,
    label: date.toLocaleDateString("en-GB", {day:"numeric", month:"long", year:"numeric"})
  };
}

function createStudySession(title, date = new Date()) {
  const info = studyDateInfo(date);
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: String(title || "Uncategorized").trim() || "Uncategorized",
    date: info.iso,
    dateLabel: info.label,
    refs: [],
    strongs: [],
    searchTerms: [],
    notes: []
  };
}

const { normalizeStudyNoteKey, normalizeStudyTopicKey, titleCaseStudyNote, canonicalStoredStrong, studyTopicStorageKey, sanitizeStudySessions } = BLBStudySessionNormalization.createStudySessionNormalizationHelpers({ canonicalStoredRef });

async function notifyStudyUiChanged() {
  try { await chrome.runtime.sendMessage({type:'blbSuiteStudyUiChanged'}); } catch (_) {}
}

function sanitizeStudyTopics(value) {
  const source = Array.isArray(value) ? value : [];
  const topics = [];
  const seen = new Set();
  for (const raw of source) {
    if (typeof raw !== 'string') continue;
    const topic = raw.trim().replace(/\s+/g, ' ');
    const key = normalizeStudyTopicKey(topic);
    if (!key || key === 'uncategorized' || seen.has(key)) continue;
    seen.add(key);
    topics.push(topic);
  }
  return {
    topics,
    changed:!Array.isArray(value) || JSON.stringify(topics) !== JSON.stringify(value)
  };
}

async function saveStudySessions(sessions, extra = {}) {
  const cleaned = sanitizeStudySessions(sessions);
  const updates = {...extra};
  if (Object.prototype.hasOwnProperty.call(updates, 'studyTopics')) {
    updates.studyTopics = sanitizeStudyTopics(updates.studyTopics).topics;
  }
  await chrome.storage.local.set({studySessions:cleaned.sessions, ...updates});
  void notifyStudyUiChanged();
  return cleaned.sessions;
}

async function getStudySessions({includeAutoStopMinutes = false, includePauseMetadata = false} = {}) {
  const defaults = {studySessions:[], studyTopics:[], currentStudySessionId:null};
  if (includeAutoStopMinutes) defaults.studyAutoStopMinutes = STUDY_AUTOSTOP_DEFAULT_MINUTES;
  if (includePauseMetadata) Object.assign(defaults, {studyPausedTopic:'', studyPauseReason:''});
  const data = await chrome.storage.local.get(defaults);
  const cleaned = sanitizeStudySessions(data.studySessions);
  const cleanedTopics = sanitizeStudyTopics(data.studyTopics);
  const storedCurrentId = data.currentStudySessionId || null;
  const currentIdIsInvalid = !!storedCurrentId &&
    !cleaned.sessions.some(session =>
      session.id === storedCurrentId &&
      normalizeStudyTopicKey(session.title) !== 'uncategorized'
    );
  if (cleaned.changed || cleanedTopics.changed || currentIdIsInvalid) {
    // A read may discover legacy data while a Study mutation is already
    // queued. Never persist this read's snapshot: it can become stale before
    // the write and overwrite a newer capture. Queue the repair and re-read
    // the latest committed state inside the same mutation queue.
    void runStudyMutation(async () => {
      const latest = await chrome.storage.local.get({
        studySessions:[],
        studyTopics:[],
        currentStudySessionId:null
      });
      const latestCleaned = sanitizeStudySessions(latest.studySessions);
      const latestTopics = sanitizeStudyTopics(latest.studyTopics);
      const latestCurrentId = latest.currentStudySessionId || null;
      const latestCurrentIdIsInvalid = !!latestCurrentId &&
        !latestCleaned.sessions.some(session =>
          session.id === latestCurrentId &&
          normalizeStudyTopicKey(session.title) !== 'uncategorized'
        );
      if (!latestCleaned.changed && !latestTopics.changed && !latestCurrentIdIsInvalid) return;
      await chrome.storage.local.set({
        studySessions:latestCleaned.sessions,
        studyTopics:latestTopics.topics,
        ...(latestCurrentIdIsInvalid ? {currentStudySessionId:null, studyLastActivityAt:0} : {})
      });
    }).catch(error => {
      // A failed best-effort repair must not make otherwise readable Study
      // history unavailable. The next read can retry the cleanup.
      console.warn('KJV Scripture Tools could not persist normalized Study history:', String(error));
    });
  }
  return {
    sessions:cleaned.sessions,
    currentId: currentIdIsInvalid ? null : storedCurrentId,
    savedTopics: cleanedTopics.topics,
    ...(includeAutoStopMinutes ? {autoStopMinutes:normalizeStudyAutoStopMinutes(data.studyAutoStopMinutes)} : {}),
    ...(includePauseMetadata ? {pausedTopic:String(data.studyPausedTopic || ''), pausedReason:String(data.studyPauseReason || '')} : {})
  };
}

const STUDY_AUTOSTOP_ALARM = 'blb-study-auto-stop';
const STUDY_AUTOSTOP_DEFAULT_MINUTES = 15;
const STUDY_AUTOSTOP_OPTIONS = [5, 10, 15, 20, 30, 45, 60, 90, 120];
function normalizeStudyAutoStopMinutes(value) {
  const minutes = Number(value);
  if (minutes === 0) return 0;
  return STUDY_AUTOSTOP_OPTIONS.includes(minutes) ? minutes : STUDY_AUTOSTOP_DEFAULT_MINUTES;
}
async function getStudyAutoStopMinutes() {
  const data = await chrome.storage.local.get({studyAutoStopMinutes:STUDY_AUTOSTOP_DEFAULT_MINUTES});
  return normalizeStudyAutoStopMinutes(data.studyAutoStopMinutes);
}
let studyAutoStopAlarmRefreshGeneration = 0;
let studyAutoStopAlarmRefreshPromise = Promise.resolve();

// Serialize Chrome alarm API mutations as well as Study storage mutations.
// A generation check cannot cancel an alarms.create() call that has already
// started; without this queue, Stop can clear first and a stale create can
// finish afterward, leaving an orphan periodic wakeup.
let pendingStudyAutoStopAlarmMutation = Promise.resolve();
function runStudyAutoStopAlarmMutation(operation) {
  const result = pendingStudyAutoStopAlarmMutation.then(operation, operation);
  pendingStudyAutoStopAlarmMutation = result.then(() => undefined, () => undefined);
  return result;
}
function clearStudyAutoStopAlarm(alarms = chrome.alarms) {
  return runStudyAutoStopAlarmMutation(() => alarms.clear(STUDY_AUTOSTOP_ALARM));
}
function invalidateStudyAutoStopAlarmRefresh() {
  studyAutoStopAlarmRefreshGeneration++;
  return studyAutoStopAlarmRefreshGeneration;
}
function scheduleStudyAutoStopAlarmRefresh() {
  const generation = invalidateStudyAutoStopAlarmRefresh();
  studyAutoStopAlarmRefreshPromise = refreshStudyAutoStopAlarm(chrome.alarms, generation).catch(() => {});
  return studyAutoStopAlarmRefreshPromise;
}
function scheduleStudyAutoStopAlarmEnsure() {
  const generation = invalidateStudyAutoStopAlarmRefresh();
  studyAutoStopAlarmRefreshPromise = ensureStudyAutoStopAlarm(chrome.alarms, generation).catch(() => {});
  return studyAutoStopAlarmRefreshPromise;
}
async function refreshStudyAutoStopAlarmUnlocked(alarms = chrome.alarms, expectedGeneration = null) {
  const isCurrentRefresh = () =>
    expectedGeneration === null || expectedGeneration === studyAutoStopAlarmRefreshGeneration;
  const master = await isSuiteEnabled();
  if (!isCurrentRefresh()) return;
  await clearStudyAutoStopAlarm(alarms);
  if (!isCurrentRefresh() || !master) return;
  const minutes = await getStudyAutoStopMinutes();
  if (!isCurrentRefresh()) return;
  const data = await chrome.storage.local.get({currentStudySessionId:null});
  if (!isCurrentRefresh() || !data.currentStudySessionId || minutes <= 0) return;
  // Serialize only the Chrome alarm mutation, not storage reads. Keeping reads
  // outside the queue lets a newer refresh supersede an older refresh whose
  // storage lookup is delayed.
  await runStudyAutoStopAlarmMutation(() => {
    if (!isCurrentRefresh()) return;
    return alarms.create(STUDY_AUTOSTOP_ALARM, {delayInMinutes:1, periodInMinutes:1});
  });
}
function refreshStudyAutoStopAlarm(alarms = chrome.alarms, expectedGeneration = null) {
  return refreshStudyAutoStopAlarmUnlocked(alarms, expectedGeneration);
}
async function ensureStudyAutoStopAlarmUnlocked(alarms = chrome.alarms, expectedGeneration = null) {
  const isCurrentRefresh = () =>
    expectedGeneration === null || expectedGeneration === studyAutoStopAlarmRefreshGeneration;
  const master = await isSuiteEnabled();
  if (!isCurrentRefresh()) return;
  if (!master) {
    await clearStudyAutoStopAlarm(alarms);
    return;
  }
  const minutes = await getStudyAutoStopMinutes();
  if (!isCurrentRefresh()) return;
  const data = await chrome.storage.local.get({currentStudySessionId:null});
  if (!isCurrentRefresh()) return;
  if (!data.currentStudySessionId || minutes <= 0) {
    await clearStudyAutoStopAlarm(alarms);
    return;
  }
  // The top-level service-worker startup check runs on every worker activation,
  // not only browser startup. Preserve a healthy one-minute alarm deadline so
  // unrelated worker wakeups cannot postpone the inactivity check.
  const existing = await alarms.get(STUDY_AUTOSTOP_ALARM);
  if (!isCurrentRefresh()) return;
  if (existing && Number(existing.periodInMinutes) === 1) return;
  await runStudyAutoStopAlarmMutation(() => {
    if (!isCurrentRefresh()) return;
    return alarms.create(STUDY_AUTOSTOP_ALARM, {delayInMinutes:1, periodInMinutes:1});
  });
}

function ensureStudyAutoStopAlarm(alarms = chrome.alarms, expectedGeneration = null) {
  return ensureStudyAutoStopAlarmUnlocked(alarms, expectedGeneration);
}
async function updateStudyAutoStopMinutesUnlocked(value, refreshAlarm = refreshStudyAutoStopAlarm) {
  const previousValue = await getStudyAutoStopMinutes();
  await chrome.storage.local.set({studyAutoStopMinutes:value});
  try {
    await refreshAlarm();
  } catch (error) {
    // Keep the persisted preference and its alarm lifecycle atomic from
    // the popup's point of view. A failed alarm refresh must not leave a
    // new value saved while the UI reports that the old value was restored.
    let restored = false;
    try {
      await chrome.storage.local.set({studyAutoStopMinutes:previousValue});
      await refreshAlarm();
      restored = true;
    } catch (rollbackError) {
      console.error('KJV Scripture Tools could not roll back the Study auto-stop setting:', String(rollbackError));
    }
    return {
      ok:false,
      error:String(error),
      minutes:restored ? previousValue : await getStudyAutoStopMinutes(),
      restored
    };
  }
  return {ok:true, minutes:value};
}
async function checkStudyAutoStopUnlocked() {
  if (!(await isSuiteEnabled())) {
    await clearStudyAutoStopAlarm();
    return;
  }
  const minutes = await getStudyAutoStopMinutes();
  if (minutes <= 0) {
    // A failed earlier clear must be retried even while auto-stop is disabled;
    // otherwise the orphaned periodic alarm wakes the worker forever.
    await clearStudyAutoStopAlarm();
    return;
  }
  const data = await chrome.storage.local.get({currentStudySessionId:null, studyLastActivityAt:0});
  if (!data.currentStudySessionId) { await clearStudyAutoStopAlarm(); return; }
  const lastActivity = Number(data.studyLastActivityAt) || 0;
  if (!lastActivity) { await chrome.storage.local.set({studyLastActivityAt:Date.now()}); return; }
  if (Date.now() - lastActivity >= minutes * 60 * 1000) await stopStudyRecordingUnlocked('inactivity');
}

function titleCaseStudyTopic(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function normalizeStudyTopic(value) {
  return titleCaseStudyTopic(value);
}

function getStudyUiState({includeAutoStopMinutes = false} = {}) {
  // Popup state spans sessions and pause metadata. Read it within the same
  // queue as writes so one response cannot mix snapshots from different moments.
  return runStudyMutation(() => getStudyUiStateUnlocked({includeAutoStopMinutes}));
}

async function getStudyUiStateUnlocked({includeAutoStopMinutes = false} = {}) {
  const data = await getStudySessions({includeAutoStopMinutes, includePauseMetadata:true});
  // Empty history with no saved topics is the common first-use state. Return
  // it directly instead of allocating topic maps/sets and running aggregation.
  if (data.sessions.length === 0 && data.savedTopics.length === 0) {
    return {
      ok:true,
      ...(includeAutoStopMinutes ? {autoStopMinutes:data.autoStopMinutes} : {}),
      pausedTopic:data.pausedTopic,
      pausedReason:data.pausedReason,
      topics:[],
      topicStats:{},
      currentTopic:'',
      recording:false,
      recordingTopic:'',
      currentSession:null
    };
  }
  const sessionTopics = studySessionTopics(data.sessions);
  const topics = [...data.savedTopics];
  const topicKeys = new Set(topics.map(topic => normalizeStudyTopicKey(topic)));
  for (const topic of sessionTopics) {
    const key = normalizeStudyTopicKey(topic);
    if (!topicKeys.has(key)) {
      topicKeys.add(key);
      topics.push(topic);
    }
  }

  // Group sessions once instead of rescanning the full history for every
  // topic. This keeps popup-state aggregation linear while the shared Study
  // mutation queue is held, even when a user has many saved topics.
  const sessionsByTopic = new Map();
  for (const session of data.sessions) {
    const key = normalizeStudyTopicKey(session.title);
    if (!key) continue;
    let matchingSessions = sessionsByTopic.get(key);
    if (!matchingSessions) {
      matchingSessions = [];
      sessionsByTopic.set(key, matchingSessions);
    }
    matchingSessions.push(session);
  }

  const current = data.sessions.find(s => s.id === data.currentId) || null;
  const topicStats = {};
  for (const topic of topics) {
    const refs = [];
    const seen = new Set();
    const strongs = new Set();
    const searchTerms = new Set();
    let notes = 0;
    const matchingSessions = sessionsByTopic.get(normalizeStudyTopicKey(topic)) || [];
    for (const session of matchingSessions) {
      notes += Array.isArray(session.notes) ? session.notes.length : 0;
      for (const strong of session.strongs || []) {
        const value = String(strong || '').trim().toUpperCase();
        if (/^[GH]\d+$/.test(value)) strongs.add(value);
      }
      for (const rawTerm of Array.isArray(session.searchTerms) ? session.searchTerms : []) {
        const term = String(rawTerm || '').trim().replace(/\s+/g, ' ');
        const key = normalizeStudyNoteKey(term);
        if (key) searchTerms.add(key);
      }
      for (const ref of session.refs || []) {
        const key = `${String(ref.book).toLowerCase()}|${ref.chapter}|${ref.from ?? ''}|${ref.to ?? ''}|${String(ref.version || 'kjv').toLowerCase()}`;
        if (!seen.has(key)) { seen.add(key); refs.push(ref); }
      }
    }
    Object.defineProperty(topicStats, topic, {
      value:{refs:refs.length, strongs:strongs.size, searchTerms:searchTerms.size, notes},
      enumerable:true,
      configurable:true,
      writable:true
    });
  }
  return {
    ok:true,
    ...(includeAutoStopMinutes ? {autoStopMinutes:data.autoStopMinutes} : {}),
    pausedTopic:data.pausedTopic,
    pausedReason:data.pausedReason,
    topics,
    topicStats,
    currentTopic: current && normalizeStudyTopicKey(current.title) !== 'uncategorized' ? current.title : '',
    recording: !!current && normalizeStudyTopicKey(current.title) !== 'uncategorized',
    recordingTopic: current && normalizeStudyTopicKey(current.title) !== 'uncategorized' ? current.title : '',
    currentSession: current ? {id:current.id, topic:current.title, date:current.dateLabel || current.date || '', refs:(current.refs || []).length, strongs:(current.strongs || []).length, notes:(current.notes || []).length} : null
  };
}


function saveStudyTopicFromPopup(title, requestId = '') {
  return runStudyMutation(async () => {
    if (requestId) {
      const current = await chrome.storage.local.get({studySelectedTopicRequestId:''});
      if (current.studySelectedTopicRequestId !== requestId) return {ok:false, reason:'stale-selection'};
    }
    return saveStudyTopicFromPopupUnlocked(title);
  });
}

function beginStudyTopicSelection(requestId) {
  return runStudyMutation(async () => {
    const token = String(requestId || '').trim();
    if (!token || token.length > 200) return {ok:false, reason:'invalid-request'};
    await chrome.storage.local.set({studySelectedTopicRequestId:token});
    return {ok:true};
  });
}

function commitStudyTopicSelection(requestId, topic) {
  return runStudyMutation(async () => {
    const token = String(requestId || '').trim();
    const value = String(topic || '').trim();
    if (!token || token.length > 200 || value.length > 200) return {ok:false, reason:'invalid-request'};
    const current = await chrome.storage.local.get({studySelectedTopicRequestId:''});
    if (current.studySelectedTopicRequestId !== token) return {ok:false, stale:true};
    await chrome.storage.local.set({studySelectedTopic:value});
    return {ok:true, topic:value};
  });
}
function updateStudyAutoStopMinutes(value, refreshAlarm) {
  return runStudyMutation(() => updateStudyAutoStopMinutesUnlocked(value, refreshAlarm));
}
function startStudyTopicFromPopup(title, note = "", refreshAlarm, requestId = '') {
  return runStudyMutation(async () => {
    const token = String(requestId || '').trim();
    if (token) {
      const current = await chrome.storage.local.get({studySelectedTopicRequestId:''});
      if (current.studySelectedTopicRequestId !== token) return {ok:false, reason:'stale-selection'};
    }
    return startStudyTopicFromPopupUnlocked(title, note, refreshAlarm, !!token);
  });
}
function stopStudyRecording(reason = 'manual', clearAlarm, expectedSessionId = '') {
  return runStudyMutation(() => stopStudyRecordingUnlocked(reason, clearAlarm, expectedSessionId));
}
function addStudyNoteToTopic(topic, note, expectedSessionId = "") {
  return runStudyMutation(() => addStudyNoteToTopicUnlocked(topic, note, expectedSessionId));
}
function updateStudyNoteToTopic(topic, originalNote, note, expectedSessionId = "") {
  return runStudyMutation(() => updateStudyNoteToTopicUnlocked(topic, originalNote, note, expectedSessionId));
}
async function getStudyCaptureSessionIdAtRequestStart() {
  const state = await chrome.storage.local.get({currentStudySessionId:null});
  return String(state.currentStudySessionId || '');
}

function recordStudyRefs(refs, expectedSessionId = undefined) {
  return runStudyMutation(() => recordStudyRefsUnlocked(refs, expectedSessionId));
}
function recordStudyStrong(entry, expectedSessionId = undefined) {
  return runStudyMutation(() => recordStudyStrongUnlocked(entry, expectedSessionId));
}
function recordStudySearchTerm(text, expectedSessionId = undefined) {
  return runStudyMutation(() => recordStudySearchTermUnlocked(text, expectedSessionId));
}
function recordStudyEntry(text, book, parsed, version = "kjv", expectedSessionId = undefined) {
  return runStudyMutation(() => recordStudyEntryUnlocked(text, book, parsed, version, expectedSessionId));
}
function clearStudyTopic(topic, clearAlarm, expectedCurrentSessionId = null) {
  return runStudyMutation(() => clearStudyTopicUnlocked(topic, clearAlarm, expectedCurrentSessionId));
}
function clearStudySessions(clearAlarm) {
  return runStudyMutation(() => clearStudySessionsUnlocked(clearAlarm));
}
function checkStudyAutoStop() {
  return runStudyMutation(() => checkStudyAutoStopUnlocked());
}
function restoreStudyBackupFromPopup(study) {
  return runStudyMutation(() => restoreStudyBackupFromPopupUnlocked(study));
}

// Study mutations share one service-worker queue. Every read/modify/write
// operation must read the latest committed snapshot; otherwise concurrent
// captures (for example a verse and a Strong's entry arriving together) can
// each save a stale copy and silently erase the other's update.
let pendingStudyMutation = Promise.resolve();
function runStudyMutation(operation) {
  const result = pendingStudyMutation.then(operation, operation);
  pendingStudyMutation = result.then(() => undefined, () => undefined);
  return result;
}

// Master-toggle changes share the Study mutation queue so a concurrent Start
// cannot slip between stopping a recording and persisting masterEnabled=false.
function runMasterToggle(operation) {
  return runStudyMutation(operation);
}

// Return a consistent backup snapshot after all previously queued Study
// mutations have committed. Reading storage directly in the popup can race a
// capture that has already entered the service-worker mutation queue.
function getStudyBackupFromPopup() {
  return runStudyMutation(async () => {
    const keys = ['studySessions', 'studyTopics', 'studySelectedTopic', 'studyAutoStopMinutes'];
    const stored = await chrome.storage.local.get(keys);
    return Object.fromEntries(keys
      .filter(key => Object.prototype.hasOwnProperty.call(stored, key))
      .map(key => [key, stored[key]]));
  });
}

async function restoreStudyBackupFromPopupUnlocked(study) {
  if (!study || typeof study !== 'object' || Array.isArray(study)) return {ok:false, reason:'invalid-backup'};
  const has = key => Object.prototype.hasOwnProperty.call(study, key);
  if (has('studySessions') && !Array.isArray(study.studySessions)) return {ok:false, reason:'invalid-backup'};
  if (has('studyTopics') &&
      (!Array.isArray(study.studyTopics) || study.studyTopics.some(topic => typeof topic !== 'string'))) {
    return {ok:false, reason:'invalid-backup'};
  }
  if (has('studySelectedTopic') && typeof study.studySelectedTopic !== 'string') {
    return {ok:false, reason:'invalid-backup'};
  }
  if (!['studySessions','studyTopics','studySelectedTopic','studyAutoStopMinutes'].some(has)) {
    return {ok:false, reason:'empty-backup'};
  }

  // Backups replace the Study collection. A valid older/partial backup may
  // omit keys that did not exist when it was exported; default those keys
  // rather than silently retaining unrelated data from the current install.
  const autoStop = study.studyAutoStopMinutes;
  const selectedTopic = has('studySelectedTopic') ? normalizeStudyTopic(study.studySelectedTopic) : '';
  const restored = {
    studySessions:has('studySessions') ? sanitizeStudySessions(study.studySessions).sessions : [],
    studyTopics:has('studyTopics') ? sanitizeStudyTopics(study.studyTopics).topics : [],
    studySelectedTopic:selectedTopic.toLowerCase() === 'uncategorized' ? '' : selectedTopic,
    studyAutoStopMinutes:has('studyAutoStopMinutes') && [0, ...STUDY_AUTOSTOP_OPTIONS].includes(autoStop)
      ? autoStop
      : STUDY_AUTOSTOP_DEFAULT_MINUTES,
    studySelectedTopicRequestId:`study-backup-${Date.now()}-${Math.random().toString(36).slice(2)}`
  };

  // Invalidate any refresh that started before this replacement. Clear runtime
  // recording/pause state for every restore, including partial legacy backups.
  const alarmGeneration = invalidateStudyAutoStopAlarmRefresh();
  try {
    await chrome.storage.local.set({
      ...restored,
      currentStudySessionId:null,
      studyLastActivityAt:0,
      studyPausedTopic:'',
      studyPauseReason:''
    });
  } catch (error) {
    // The storage write did not commit; re-check the still-current recording
    // state so invalidating the older refresh cannot strand its alarm.
    scheduleStudyAutoStopAlarmEnsure();
    throw error;
  }
  try { await refreshStudyAutoStopAlarm(chrome.alarms, alarmGeneration); }
  catch (error) {
    console.warn('KJV Scripture Tools restored Study data but could not refresh its auto-stop alarm:', String(error));
  }
  void notifyStudyUiChanged();
  return {ok:true};
}

async function saveStudyTopicFromPopupUnlocked(title) {
  const topic = normalizeStudyTopic(title);
  if (!topic || normalizeStudyTopicKey(topic) === "uncategorized") return {ok:false, reason:"empty-or-uncategorized"};

  const data = await getStudySessions();
  const topicKey = normalizeStudyTopicKey(topic);
  let session = data.sessions.find(s => normalizeStudyTopicKey(s.title) === topicKey);
  if (!session) {
    // Every saved topic is represented by a Study Session immediately. This
    // makes typed-topic persistence durable and gives Delete one authoritative
    // storage model. An empty session is displayed under "Not Started".
    session = createStudySession(topic);
    data.sessions.push(session);
  }

  const savedTopics = [...data.savedTopics];
  if (!savedTopics.some(t => normalizeStudyTopicKey(t) === topicKey)) savedTopics.push(topic);

  // Keep selection and the session-backed topic list in one durable write.
  await saveStudySessions(data.sessions, {
    studyTopics:savedTopics,
    studySelectedTopic:topic
  });

  return {ok:true, topic};
}

async function startStudyTopicFromPopupUnlocked(title, note = "", refreshAlarm = refreshStudyAutoStopAlarm, enforcePopupRecordingGuard = false) {
  const topic = normalizeStudyTopic(title);
  if (!topic) return {ok:false, reason:"empty"};
  if (normalizeStudyTopicKey(topic) === "uncategorized") {
    return {ok:false, reason:"empty-or-uncategorized"};
  }
  const settings = await chrome.storage.local.get({masterEnabled:true});
  if (settings.masterEnabled === false) return {ok:false, reason:"master-disabled"};

  const data = await getStudySessions();
  const previousRecordingState = await chrome.storage.local.get({
    currentStudySessionId:null,
    studyLastActivityAt:0,
    studyPausedTopic:'',
    studyPauseReason:''
  });
  const activeSession = data.sessions.find(session => session.id === data.currentId);
  if (enforcePopupRecordingGuard && activeSession &&
      normalizeStudyTopicKey(activeSession.title) !== normalizeStudyTopicKey(topic)) {
    // The popup checks its last refreshed state before Start, but another
    // popup may have started recording since that snapshot. Enforce the
    // single-active-topic rule here as well so stale popup state cannot switch
    // the recording behind the user's back. Non-popup commands retain their
    // established ability to switch topics.
    return {
      ok:false,
      reason:'recording-active',
      recordingTopic:String(activeSession.title || '')
    };
  }
  const matches = data.sessions.filter(s =>
    normalizeStudyTopicKey(s.title) === normalizeStudyTopicKey(topic)
  );

  // Start recording into the most recent existing session for this topic.
  // A different topic cannot replace an active recording; stop the current
  // recording first so stale popup state cannot silently switch topics.
  let session;
  if (matches.length) {
    session = matches[matches.length - 1];
  } else {
    session = createStudySession(topic);
    data.sessions.push(session);
  }

  const noteText = String(note || "").trim();
  if (noteText && !session.notes.includes(noteText)) session.notes.push(noteText);

  const savedTopics = [...data.savedTopics];
  if (!savedTopics.some(t => normalizeStudyTopicKey(t) === normalizeStudyTopicKey(topic)) &&
      normalizeStudyTopicKey(topic) !== "uncategorized") savedTopics.push(topic);

  await saveStudySessions(data.sessions, {
    currentStudySessionId:session.id,
    studyTopics:savedTopics,
    studyLastActivityAt:Date.now(),
    studyPausedTopic:'',
    studyPauseReason:''
  });
  try {
    await refreshAlarm();
  } catch (error) {
    // Do not report a failed start while leaving the session recording without
    // its configured inactivity alarm. Restore the prior recording state and
    // refresh its alarm before returning a failure to the popup.
    let restored = false;
    let alarmRestored = false;
    try {
      await chrome.storage.local.set({
        currentStudySessionId:previousRecordingState.currentStudySessionId,
        studyLastActivityAt:previousRecordingState.studyLastActivityAt,
        studyPausedTopic:previousRecordingState.studyPausedTopic,
        studyPauseReason:previousRecordingState.studyPauseReason
      });
      restored = true;
      try {
        await refreshAlarm();
        alarmRestored = true;
      } catch (rollbackError) {
        console.error('KJV Scripture Tools could not restore the Study auto-stop alarm after a failed recording start:', String(rollbackError));
      }
    } catch (rollbackError) {
      console.error('KJV Scripture Tools could not roll back a failed Study recording start:', String(rollbackError));
    }
    void notifyStudyUiChanged();
    const actualState = await chrome.storage.local.get({currentStudySessionId:null});
    return {
      ok:false,
      error:String(error),
      restored,
      alarmRestored,
      recording:!!actualState.currentStudySessionId
    };
  }
  return {ok:true, topic:session.title, recording:true};
}

async function stopStudyRecordingUnlocked(reason = 'manual', clearAlarm = () => clearStudyAutoStopAlarm(), expectedSessionId = '') {
  let current = null;
  if (reason === 'inactivity' || expectedSessionId) {
    const data = await getStudySessions();
    current = data.sessions.find(s => s.id === data.currentId) || null;
  }
  // Popup Stop is bound to the recording shown in that popup. A stale popup
  // must not stop a different topic that another popup started in the meantime.
  if (expectedSessionId && current?.id !== String(expectedSessionId)) {
    return {ok:false, reason:'stale-session', recording:!!current, recordingTopic:current?.title || ''};
  }
  invalidateStudyAutoStopAlarmRefresh();
  let pausedTopic = '';
  if (reason === 'inactivity' && current &&
      String(current.title || '').trim() &&
      normalizeStudyTopicKey(current.title) !== 'uncategorized') {
    pausedTopic = current.title;
  }
  await chrome.storage.local.set({
    currentStudySessionId:null,
    studyLastActivityAt:0,
    studyPausedTopic: reason === 'inactivity' ? pausedTopic : '',
    studyPauseReason: reason === 'inactivity' && pausedTopic ? 'inactivity' : ''
  });
  void notifyStudyUiChanged();
  let alarmCleanupPending = false;
  try {
    await clearAlarm();
  } catch (error) {
    alarmCleanupPending = true;
    console.error('KJV Scripture Tools could not clear the Study auto-stop alarm after recording stopped:', String(error));
  }
  return {ok:true, recording:false, alarmCleanupPending, pausedReason:reason === 'inactivity' && pausedTopic ? 'inactivity' : '', pausedTopic};
}

async function addStudyNoteToTopicUnlocked(topic, note, expectedSessionId = '') {
  const value = normalizeStudyTopic(topic);
  const text = String(note || '').trim();
  if (!value || !text) return {ok:false, reason:'empty'};
  const data = await getStudySessions();
  const current = data.sessions.find(s => s.id === data.currentId);
  if (!current || normalizeStudyTopicKey(current.title) !== normalizeStudyTopicKey(value)) {
    return {ok:false, reason:'not-recording'};
  }
  if (expectedSessionId && current.id !== String(expectedSessionId)) return {ok:false, reason:'stale-session'};
  await chrome.storage.local.set({studyLastActivityAt:Date.now()});
  if (!Array.isArray(current.notes)) current.notes = [];
  current.notes.push(text);
  await saveStudySessions(data.sessions, {currentStudySessionId:current.id});
  return {ok:true, topic:current.title};
}

async function updateStudyNoteToTopicUnlocked(topic, originalNote, note, expectedSessionId = '') {
  const value = normalizeStudyTopic(topic);
  const oldText = String(originalNote || '').trim();
  const newText = String(note || '').trim();
  if (!value || !oldText || !newText) return {ok:false, reason:'empty'};
  const data = await getStudySessions();
  const current = data.sessions.find(s => s.id === data.currentId);
  if (!current || normalizeStudyTopicKey(current.title) !== normalizeStudyTopicKey(value)) return {ok:false, reason:'not-recording'};
  if (expectedSessionId && current.id !== String(expectedSessionId)) return {ok:false, reason:'stale-session'};
  let found = false;
  const oldKey = normalizeStudyNoteKey(oldText);
  for (const session of data.sessions) {
    if (normalizeStudyTopicKey(session.title) !== normalizeStudyTopicKey(value)) continue;
    if (!Array.isArray(session.notes)) continue;
    session.notes = session.notes.map(existing => {
      if (!found && normalizeStudyNoteKey(existing) === oldKey) { found = true; return newText; }
      return existing;
    });
  }
  if (!found) return {ok:false, reason:'note-not-found'};
  await chrome.storage.local.set({studyLastActivityAt:Date.now()});
  await saveStudySessions(data.sessions, {currentStudySessionId:current.id});
  return {ok:true, topic:current.title};
}

async function downloadStudyTopicFromPopup(topic) {
  const value = normalizeStudyTopic(topic);
  if (!value) return false;
  const history = await getStudyTopicHistory(value);
  if (!history?.ok) return false;
  const hasStudyData = history.refs.length > 0 || history.strongs.length > 0 ||
    history.searchTerms.length > 0 || history.notes.length > 0;
  if (!hasStudyData) return false;
  return exportStudySessions(`topic: ${value}`);
}

async function downloadStudyWholeFromPopup() {
  return exportStudySessions();
}

async function downloadStudyDateFromPopup(date) {
  const value = String(date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return exportStudySessions(`date: ${value}`);
}

async function getStudyTopicHistory(topic) {
  const value = String(topic || '').trim();
  if (!value) return {ok:false, reason:'empty', topic:'', refs:[], strongs:[], searchTerms:[], notes:[]};
  // History is a read-only snapshot, but it must wait for Study mutations
  // already accepted by the service worker. Otherwise a capture can be queued
  // and committed while this direct storage read returns the older session.
  const data = await runStudyMutation(() => getStudySessions());
  const matching = data.sessions.filter(s => normalizeStudyTopicKey(s.title) === normalizeStudyTopicKey(value));
  if (!matching.length) return {ok:false, reason:'not-found', topic:value, refs:[], strongs:[], searchTerms:[], notes:[]};

  const refs = [];
  const refSeen = new Set();
  const strongs = [];
  const strongSeen = new Set();
  const searchTerms = [];
  const searchSeen = new Set();
  const notes = [];
  const noteSeen = new Set();

  for (const session of matching) {
    for (const raw of Array.isArray(session.refs) ? session.refs : []) {
      const ref = canonicalStoredRef(raw);
      if (!ref) continue;
      const key = `${ref.bookNumber}|${ref.chapter}|${ref.from ?? ''}|${ref.to ?? ''}|${ref.version}`;
      if (refSeen.has(key)) continue;
      refSeen.add(key);
      refs.push(ref);
    }
    for (const raw of Array.isArray(session.strongs) ? session.strongs : []) {
      const value = canonicalStoredStrong(raw);
      if (!value || strongSeen.has(value)) continue;
      strongSeen.add(value);
      strongs.push(value);
    }
    for (const raw of Array.isArray(session.searchTerms) ? session.searchTerms : []) {
      const cleaned = String(raw || '').trim().replace(/\s+/g, ' ');
      const key = normalizeStudyNoteKey(cleaned);
      if (!key || searchSeen.has(key)) continue;
      searchSeen.add(key);
      searchTerms.push(cleaned);
    }
    for (const raw of Array.isArray(session.notes) ? session.notes : []) {
      const cleaned = String(raw || '').trim().replace(/\s+/g, ' ');
      const key = normalizeStudyNoteKey(cleaned);
      if (!key || noteSeen.has(key)) continue;
      noteSeen.add(key);
      notes.push(cleaned);
    }
  }
  strongs.sort((a,b) => a[0].localeCompare(b[0]) || Number(a.slice(1)) - Number(b.slice(1)));
  return {ok:true, topic:value, refs:sortStudyRefs(refs), strongs, searchTerms, notes};
}

async function openStudyTopicMultiVerse(topic) {
  const value = String(topic || "").trim();
  if (!value) return {ok:false, reason:"empty"};
  // Take the history snapshot and refresh activity in one queue turn. This
  // includes every earlier accepted capture and prevents a clear/restore that
  // was queued first from being bypassed by a stale direct storage read.
  const data = await runStudyMutation(async () => {
    const snapshot = await getStudySessions();
    const current = snapshot.sessions.find(session => session.id === snapshot.currentId);
    if (current && normalizeStudyTopicKey(current.title) === normalizeStudyTopicKey(value)) {
      await chrome.storage.local.set({studyLastActivityAt:Date.now()});
    }
    return snapshot;
  });
  const matching = data.sessions.filter(s => normalizeStudyTopicKey(s.title) === normalizeStudyTopicKey(value));
  const refs = [];
  const seen = new Set();
  for (const session of matching) {
    for (const ref of sortStudyRefs(session.refs || [])) {
      const key = `${ref.book}|${ref.chapter}|${ref.from}|${ref.to}|${String(ref.version || "kjv").toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push(ref);
    }
  }
  if (refs.length < 2) return {ok:false, reason:"not-enough-references", count:refs.length};
  return await openBlbMultiVerseRefs(refs, true);
}

function canonicalStudyRef(book, parsed, version="kjv") {
  if (!book || !parsed || parsed.chapter == null) return null;
  const resolved = resolveBibleReference(book.name, parsed.chapter, parsed.fromVerse, parsed.toVerse);
  if (!resolved) return null;
  let label = resolved.from == null ? String(resolved.chapter) : `${resolved.chapter}:${resolved.from}`;
  if (resolved.to != null && resolved.to !== resolved.from) label += `-${resolved.to}`;
  if (version && version.toLowerCase() !== "kjv") label += ` ${version.toUpperCase()}`;
  return {book: resolved.book.name, bookNumber:Number(resolved.book.bookNumber), chapter:resolved.chapter, from:resolved.from, to:resolved.to, text:label};
}

async function recordStudyRefsUnlocked(refs, expectedSessionId = undefined) {
  const list = Array.isArray(refs) ? refs : [];
  if (!list.length) return 0;
  const data = await getStudySessions();
  const current = data.sessions.find(s => s.id === data.currentId);
  if (expectedSessionId !== undefined && current?.id !== String(expectedSessionId || '')) return null;
  if (!current || normalizeStudyTopicKey(current.title) === 'uncategorized') return 0;
  await chrome.storage.local.set({studyLastActivityAt:Date.now()});
  if (!Array.isArray(current.refs)) current.refs = [];
  const unique = new Map();
  for (const existing of current.refs) {
    const existingVersion = String(existing.version || 'kjv').toLowerCase();
    const key = `${String(existing.book).toLowerCase()}|${existing.chapter}|${existing.from ?? ""}|${existing.to ?? ""}|${existingVersion}`;
    if (!unique.has(key)) unique.set(key, {...existing, version:existingVersion});
  }
  let added = 0;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const book = bookData.find(b => String(b.urlKey || '').toLowerCase() === String(item.urlKey || '').toLowerCase());
    if (!book) continue;
    const resolved = resolveBibleReference(book.name, item.chapter, item.from, item.to);
    if (!resolved) continue;
    const version = String(item.version || 'kjv').toLowerCase();
    const candidate = {
      book: resolved.book.name,
      bookNumber: Number(resolved.book.bookNumber),
      chapter: resolved.chapter,
      from: resolved.from,
      to: resolved.to,
      text: `${resolved.book.name} ${resolved.chapter}${resolved.from != null ? `:${resolved.from}${resolved.to != null && resolved.to !== resolved.from ? `-${resolved.to}` : ''}` : ''}`,
      version
    };
    const key = `${String(candidate.book).toLowerCase()}|${candidate.chapter}|${candidate.from ?? ""}|${candidate.to ?? ""}|${version}`;
    if (!unique.has(key)) { unique.set(key, candidate); added++; }
  }
  if (added) {
    current.refs = [...unique.values()];
    await saveStudySessions(data.sessions, {currentStudySessionId:current.id});
  }
  return added;
}


async function recordStudyStrongUnlocked(entry, expectedSessionId = undefined) {
  const value = canonicalStoredStrong(entry);
  if (!value) return false;
  const data = await getStudySessions();
  const current = data.sessions.find(s => s.id === data.currentId);
  if (expectedSessionId !== undefined && current?.id !== String(expectedSessionId || '')) return null;
  if (!current || normalizeStudyTopicKey(current.title) === 'uncategorized') return false;
  await chrome.storage.local.set({studyLastActivityAt:Date.now()});
  if (!Array.isArray(current.strongs)) current.strongs = [];
  if (!current.strongs.includes(value)) {
    current.strongs.push(value);
    current.strongs.sort((a,b) => a[0].localeCompare(b[0]) || Number(a.slice(1)) - Number(b.slice(1)));
    await saveStudySessions(data.sessions, {currentStudySessionId:current.id});
  }
  return true;
}

function parseBlbKjvUrlToStudyRef(url) {
  try {
    const u = new URL(String(url || ''));
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== BLB_HOSTNAME) return null;
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length < 3 || parts[0].toLowerCase() !== 'kjv') return null;
    const urlKey = parts[1].toLowerCase();
    const chapter = Number(parts[2]);
    if (!/^(?:\d+)$/.test(parts[2])) return null;
    let from = null, to = null;
    if (parts[3]) {
      const m = parts[3].match(/^(\d+)(?:-(\d+))?$/);
      if (!m) return null;
      from = Number(m[1]);
      to = m[2] ? Number(m[2]) : from;
    }
    return {urlKey, chapter, from, to, version:'kjv'};
  } catch (_) { return null; }
}

async function recordStudySearchTermUnlocked(text, expectedSessionId = undefined) {
  const rawTerm = String(text || '').trim().replace(/\s+/g, ' ');
  if (!rawTerm) return false;
  // Apply the same capitalization principle used by Study Notes to a single
  // KJV vocabulary word captured as a search term. This is especially
  // important for Double-Click BLB: the BLB search URL normally preserves
  // the selected word in lowercase, so without this normalization History
  // would show e.g. "grace" instead of "Grace".
  const isSingleWord = /^[A-Za-z]+$/.test(rawTerm);
  if (isSingleWord) await ensureKjvCorpusWordIndexLoaded();
  const term = (isSingleWord && getKjvCorpusWordIndex().has(rawTerm.toLowerCase()))
    ? titleCaseStudyNote(rawTerm)
    : rawTerm;
  const data = await getStudySessions();
  const current = data.sessions.find(s => s.id === data.currentId);
  if (expectedSessionId !== undefined && current?.id !== String(expectedSessionId || '')) return null;
  if (!current || normalizeStudyTopicKey(current.title) === 'uncategorized') return false;
  await chrome.storage.local.set({studyLastActivityAt:Date.now()});
  if (!Array.isArray(current.searchTerms)) current.searchTerms = [];
  const key = normalizeStudyNoteKey(term);
  const seen = new Set(current.searchTerms.map(v => normalizeStudyNoteKey(v)));
  if (!seen.has(key)) {
    current.searchTerms.push(term);
    await saveStudySessions(data.sessions, {currentStudySessionId:current.id});
  }
  return true;
}

async function recordStudyEntryUnlocked(text, book, parsed, version="kjv", expectedSessionId = undefined) {
  const data = await getStudySessions();
  const current = data.sessions.find(s => s.id === data.currentId);
  if (expectedSessionId !== undefined && current?.id !== String(expectedSessionId || '')) return null;
  if (!current || normalizeStudyTopicKey(current.title) === 'uncategorized') return false;
  const activityAt = Date.now();
  const sessions = data.sessions;
  const ref = canonicalStudyRef(book, parsed, version);
  if (ref) {
    const wantedVersion = String(version || "kjv").toLowerCase();
    const candidate = {...ref, version:wantedVersion};
    const unique = new Map();
    for (const existing of Array.isArray(current.refs) ? current.refs : []) {
      const existingVersion = String(existing.version || "kjv").toLowerCase();
      const key = `${String(existing.book).toLowerCase()}|${existing.chapter}|${existing.from ?? ""}|${existing.to ?? ""}|${existingVersion}`;
      if (!unique.has(key)) unique.set(key, {...existing, version:existingVersion});
    }
    const key = `${String(candidate.book).toLowerCase()}|${candidate.chapter}|${candidate.from ?? ""}|${candidate.to ?? ""}|${wantedVersion}`;
    if (!unique.has(key)) unique.set(key, candidate);
    current.refs = [...unique.values()];
  } else {
    const term = String(text || "").trim();
    if (term) {
      if (!Array.isArray(current.searchTerms)) current.searchTerms = [];
      const key = normalizeStudyNoteKey(term);
      const seen = new Set(current.searchTerms.map(v => normalizeStudyNoteKey(v)));
      if (!seen.has(key)) current.searchTerms.push(term);
    }
  }
  await saveStudySessions(sessions, {currentStudySessionId:current.id, studyLastActivityAt:activityAt});
}

function sortStudyRefs(refs) {
  return [...refs].sort((a,b) =>
    (a.bookNumber-b.bookNumber) || (a.chapter-b.chapter) ||
    ((a.from == null ? 0 : a.from) - (b.from == null ? 0 : b.from)) ||
    ((a.to == null ? 0 : a.to) - (b.to == null ? 0 : b.to)) ||
    String(a.version || "kjv").localeCompare(String(b.version || "kjv"))
  );
}

function studyBookDisplayName(value) {
  const raw = String(value || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const found = resolveStudyBookIdentity(raw);
  const name = found ? found.name : raw;
  return name.split(' ').map(word => {
    if (!word) return word;
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }).join(' ');
}

function studyBookCanonicalKey(value) {
  const raw = String(value || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  const found = resolveStudyBookIdentity(raw);
  return found ? String(found.urlKey || found.bookNumber || found.name).toLowerCase() : lower;
}

const { displayStudyDate, studySessionText, studySessionTopics, buildStudySessionsPdf, parseStudyFilter, filterStudySessions } = BLBStudySessionExport.createStudySessionExportHelpers({ studyBookCanonicalKey, studyBookDisplayName, sortStudyRefs, normalizeStudyTopicKey });

async function exportStudySessions(filterText='') {
  // Export from a committed Study snapshot without holding the mutation queue
  // during PDF generation or the browser download operation.
  const data = await runStudyMutation(() => getStudySessions());
  const sessions = filterStudySessions(data.sessions, filterText);
  if (!sessions.length) return false;
  const topicFilter = parseStudyFilter(filterText, 'topic');
  const dateFilter = parseStudyFilter(filterText, 'date');
  const safeFilenamePart = value => String(value || '').trim().replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').replace(/\.+$/g, '').trim();
  const displayDate = displayStudyDate;
  const compactDate = iso => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${m[2]}${m[3]}${m[1]}` : safeFilenamePart(iso); };
  let filename, content;
  if (topicFilter) {
      filename = `KJV_Scripture_Tools_Notes_${safeFilenamePart(topicFilter)}.pdf`;
    content = [`TITLE: ${topicFilter}`, '', ...sessions.map(studySessionText)].join('\n');
  } else if (dateFilter) {
    filename = `KJV_Scripture_Tools_Notes_${compactDate(dateFilter)}.pdf`;
    const blocks = [];
    const byDate = new Map();
    for (const session of sessions) {
      const date = session.date || session.dateLabel || dateFilter;
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date).push(session);
    }
    for (const [date, dateSessions] of byDate) {
      blocks.push(`DATE GROUP: ${displayDate(date)}`, ...dateSessions.map(studySessionText), '');
    }
    content = [`TITLE: Bible Study - ${displayDate(dateFilter)}`, '', ...blocks].join('\n');
  } else {
    const topics = studySessionTopics(sessions);
    const intro = ['TITLE: KJV Scripture Tools - Bible Study Sessions', '', 'TOPICS', ...topics.map(t=>`- ${t}`), ''];
    content = intro.concat(sessions.map(studySessionText)).join('\n');
    filename = 'KJV Scripture Tools All Notes.pdf';
  }
  const url = `data:application/pdf;base64,${buildStudySessionsPdf(content)}`;
  return new Promise(resolve => {
    chrome.downloads.download({url, filename, saveAs:false}, downloadId => {
      if (chrome.runtime.lastError || downloadId == null) { console.error('KJV Scripture Tools: study-session export failed', chrome.runtime.lastError?.message || 'unknown error'); resolve(false); return; }
      resolve(true);
    });
  });
}


async function clearStudyTopicUnlocked(topic, clearAlarm = () => clearStudyAutoStopAlarm(), expectedCurrentSessionId = null) {
  const target = normalizeStudyTopicKey(topic);
  if (!target) return {ok:false, reason:'no-topic'};
  const data = await getStudySessions();
  if (expectedCurrentSessionId !== null && String(data.currentId || '') !== String(expectedCurrentSessionId || '')) {
    const current = data.sessions.find(session => session.id === data.currentId) || null;
    return {ok:false, reason:'stale-session', recording:!!current, recordingTopic:current?.title || ''};
  }
  const kept = data.sessions.filter(session => normalizeStudyTopicKey(session?.title) !== target);
  if (kept.length === data.sessions.length) return {ok:false, reason:'topic-not-found'};
  const remainingTopics = studySessionTopics(kept);
  const savedTopics = data.savedTopics.filter(t => normalizeStudyTopicKey(t) !== target);
  for (const t of remainingTopics) {
    if (!savedTopics.some(x => normalizeStudyTopicKey(x) === normalizeStudyTopicKey(t))) savedTopics.push(t);
  }
  const currentStillExists = kept.some(s => s.id === data.currentId);
  const pauseState = await chrome.storage.local.get({
    studyPausedTopic:'',
    studyPauseReason:'',
    studySelectedTopic:''
  });
  const pauseBelongsToDeleted = normalizeStudyTopicKey(pauseState.studyPausedTopic) === target;
  const selectionBelongsToDeleted = normalizeStudyTopicKey(pauseState.studySelectedTopic) === target;
  const currentId = currentStillExists ? data.currentId : null;
  if (!currentStillExists) invalidateStudyAutoStopAlarmRefresh();
  await saveStudySessions(kept, {
    studyTopics:savedTopics,
    currentStudySessionId:currentId,
    ...(pauseBelongsToDeleted ? {studyPausedTopic:'', studyPauseReason:''} : {}),
    // Any selection request already in flight predates this deletion. Invalidate
    // it even when the currently stored selection is a different topic.
    studySelectedTopicRequestId:`study-topic-delete-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    ...(selectionBelongsToDeleted ? {studySelectedTopic:''} : {}),
    ...(currentStillExists ? {} : {studyLastActivityAt:0})
  });
  let alarmCleanupPending = false;
  if (!currentStillExists) {
    try {
      await clearAlarm();
    } catch (error) {
      alarmCleanupPending = true;
      console.error('KJV Scripture Tools could not clear the Study auto-stop alarm after deleting a topic:', String(error));
    }
  }
  return {ok:true, topic, alarmCleanupPending};
}

async function clearStudySessionsUnlocked(clearAlarm = () => clearStudyAutoStopAlarm()) {
  invalidateStudyAutoStopAlarmRefresh();
  // Invalidate earlier selection requests first. If the subsequent clear fails,
  // Study data remains intact; later selection requests queue behind this one.
  await chrome.storage.local.set({
    studySelectedTopicRequestId:`study-clear-all-${Date.now()}-${Math.random().toString(36).slice(2)}`
  });
  await chrome.storage.local.remove(["studySessions", "currentStudySessionId", "studyTopics", "studySelectedTopic", "history", "studyLastActivityAt", "studyPausedTopic", "studyPauseReason"]);
  let alarmCleanupPending = false;
  try {
    await clearAlarm();
  } catch (error) {
    alarmCleanupPending = true;
    console.error('KJV Scripture Tools could not clear the Study auto-stop alarm after clearing Study data:', String(error));
  }
  void notifyStudyUiChanged();
  return {ok:true, alarmCleanupPending};
}

// Single Unicode robustness policy for externally supplied Bible/reference input.
// Remove only invisible formatting characters known to be presentation-only,
// normalize common non-breaking/figure/narrow spaces, then collapse ordinary
// whitespace. Do not blanket-strip Unicode Cf: some format characters can carry
// meaning in other contexts. User-authored Study Session notes/titles are not
// passed through this helper.

function seedStudyTestData() {
  return runStudyMutation(() => seedStudyTestDataUnlocked());
}

async function seedStudyTestDataUnlocked() {
  const data = await getStudySessions();
  // Replace only prior generated test sessions; never touch real study sessions.
  data.sessions = data.sessions.filter(s => s && s.isTest !== true);
  const testData = [
    ['The Word of God','2026-09-16',[['John',1,1,5],['2 Timothy',3,14,17],['Hebrews',4,12,12],['Psalm',119,9,16],['Psalm',119,89,105],['Isaiah',40,8,8],['Matthew',4,4,4],['Deuteronomy',8,3,3],['1 Peter',1,23,25],['James',1,21,22],['Colossians',3,16,17],['Romans',10,17,17],['1 Thessalonians',2,13,13],['Acts',17,10,12],['John',17,17,17],['Psalm',19,7,11],['Psalm',12,6,7],['Proverbs',30,5,6],['Isaiah',55,10,11],['Luke',8,11,15]]],
    ['The Body of Christ','2026-09-16',[['1 Corinthians',12,12,14],['1 Corinthians',12,18,27],['Ephesians',1,22,23],['Ephesians',2,13,22],['Ephesians',4,1,16],['Ephesians',4,25,32],['Ephesians',5,23,30],['Colossians',1,18,24],['Colossians',2,9,12],['Colossians',3,12,15],['Romans',12,3,8],['Romans',12,9,13],['Romans',12,14,18],['1 Corinthians',10,16,17],['1 Corinthians',12,4,11],['1 Corinthians',12,27,27],['Galatians',3,26,29],['Philippians',2,1,4],['Philippians',4,2,3],['Ephesians',3,1,10]]],
    ['Grace and Faith','2026-09-17',[['Ephesians',2,1,10],['Romans',3,21,28],['Romans',4,1,8],['Romans',4,16,25],['Romans',5,1,11],['Romans',5,15,21],['Romans',6,1,4],['Galatians',2,15,21],['Galatians',3,6,14],['Galatians',3,22,29],['Titus',2,11,14],['Titus',3,3,7],['2 Corinthians',5,17,21],['Philippians',1,6,7],['Philippians',3,7,11],['Colossians',2,6,7],['Acts',16,30,31],['Romans',10,8,13],['Hebrews',11,1,6],['James',2,14,18]]],
    ['Rightly Dividing the Word','2026-09-17',[['2 Timothy',2,14,16],['2 Timothy',2,19,26],['Ephesians',3,1,9],['Ephesians',3,10,12],['Romans',15,8,12],['Romans',15,15,19],['1 Corinthians',9,16,17],['Galatians',1,11,17],['Galatians',2,7,9],['Colossians',1,24,29],['Colossians',2,1,7],['Acts',9,1,9],['Acts',9,15,20],['Acts',13,46,48],['Acts',18,5,11],['Romans',11,25,29],['1 Timothy',1,11,16],['2 Timothy',1,8,12],['2 Timothy',4,1,5],['Titus',1,1,4]]],
    ['The Gospel of Paul','2026-09-18',[['Romans',2,16,16],['Romans',16,25,27],['1 Corinthians',1,17,18],['1 Corinthians',15,1,4],['1 Corinthians',15,20,23],['Galatians',1,6,12],['Galatians',2,1,9],['Galatians',2,16,21],['Galatians',3,1,5],['Galatians',6,14,18],['Ephesians',3,1,8],['Philippians',1,12,18],['Colossians',1,24,29],['1 Thessalonians',1,4,10],['1 Thessalonians',2,1,12],['1 Timothy',1,11,16],['2 Timothy',2,8,10],['2 Timothy',4,6,8],['Titus',1,1,5],['Philemon',1,8,16]]],
    ['The Coming of the Lord','2026-09-18',[['1 Thessalonians',4,13,18],['1 Thessalonians',5,1,11],['1 Corinthians',15,35,44],['1 Corinthians',15,50,58],['Philippians',3,20,21],['Titus',2,11,14],['2 Thessalonians',1,6,10],['2 Thessalonians',2,1,12],['2 Thessalonians',2,13,17],['1 Corinthians',1,7,9],['Matthew',24,29,31],['Matthew',24,36,44],['Matthew',25,1,13],['Acts',1,9,11],['Revelation',1,7,8],['Revelation',19,11,16],['Revelation',20,1,6],['2 Peter',3,8,13],['James',5,7,9],['1 John',3,2,3]]],
    ['Israel and the Nations','2026-09-19',[['Genesis',12,1,3],['Genesis',22,15,18],['Exodus',19,3,6],['Deuteronomy',7,6,9],['Isaiah',2,1,4],['Isaiah',9,6,7],['Isaiah',60,1,6],['Jeremiah',31,31,37],['Ezekiel',36,22,28],['Ezekiel',37,21,28],['Matthew',19,28,30],['Matthew',24,14,22],['Acts',3,19,21],['Romans',9,1,5],['Romans',9,24,29],['Romans',11,1,12],['Romans',11,25,29],['Galatians',3,7,9],['Ephesians',2,11,13],['Colossians',3,10,11]]],
    ['The Hope of Glory','2026-09-19',[['Colossians',1,24,29],['Colossians',3,1,4],['Romans',5,1,5],['Romans',8,18,25],['Romans',8,28,30],['Romans',8,31,39],['2 Corinthians',3,17,18],['2 Corinthians',4,16,18],['2 Corinthians',5,1,5],['Philippians',1,20,23],['Philippians',3,20,21],['Titus',2,11,14],['1 Peter',1,3,9],['1 Peter',5,10,11],['1 John',3,1,3],['Hebrews',6,17,20],['Hebrews',10,19,25],['Hebrews',11,13,16],['2 Timothy',1,8,12],['2 Timothy',4,7,8]]],
    ['Prayer and Thanksgiving','2026-09-20',[['Philippians',4,4,9],['1 Thessalonians',5,16,18],['Colossians',4,2,4],['Ephesians',6,18,20],['1 Timothy',2,1,8],['Romans',12,12,12],['Romans',15,30,33],['2 Corinthians',1,8,11],['2 Corinthians',9,10,15],['1 Thessalonians',1,2,3],['1 Thessalonians',3,9,13],['2 Thessalonians',1,11,12],['2 Thessalonians',3,1,5],['Philemon',1,4,7],['James',5,13,18],['Hebrews',13,15,18],['Psalm',34,1,10],['Psalm',100,1,5],['Daniel',6,10,23],['Luke',11,1,13]]],
    ['The New Creature','2026-09-20',[['2 Corinthians',5,14,21],['Galatians',6,14,16],['Ephesians',2,10,18],['Ephesians',4,20,24],['Colossians',3,1,11],['Colossians',3,12,17],['Romans',6,4,14],['Romans',7,4,6],['Romans',8,1,11],['Romans',12,1,2],['Philippians',2,12,16],['Philippians',3,7,14],['Philippians',4,8,9],['Titus',3,4,8],['1 Peter',2,9,12],['1 Peter',4,1,5],['1 John',2,3,6],['1 John',2,15,17],['Ephesians',5,1,8],['Ephesians',5,15,21]]],
    ['Christ Our Life','2026-09-21',[['Colossians',3,1,4],['Philippians',1,19,24],['Philippians',3,7,11],['Galatians',2,20,21],['Romans',8,31,39],['Romans',14,7,9],['1 Corinthians',6,17,20],['1 Corinthians',10,31,33],['2 Corinthians',4,7,15],['2 Corinthians',5,14,17],['Ephesians',5,1,2],['Ephesians',5,25,33],['Ephesians',6,10,18],['Hebrews',12,1,3],['1 Peter',2,21,25],['1 Peter',4,12,14],['1 John',4,7,12],['1 John',4,19,21],['John',15,1,11],['John',15,12,17]]],
    ['Walking in the Spirit','2026-09-21',[['Galatians',5,13,26],['Romans',8,1,14],['Romans',8,26,30],['Ephesians',4,1,7],['Ephesians',4,25,32],['Ephesians',5,8,21],['Colossians',3,12,17],['Philippians',2,1,5],['Philippians',4,4,9],['1 Thessalonians',5,12,22],['2 Timothy',1,6,7],['2 Timothy',2,20,22],['Titus',2,11,14],['Titus',3,1,8],['1 Peter',1,13,16],['1 Peter',2,1,5],['1 John',1,5,9],['1 John',2,1,6],['John',14,15,18],['John',16,12,15]]]
  ];
  let added = 0;
  const topicsAdded = [];
  for (const [title, date, refs] of testData) {
    const dateLabel = new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', {day:'numeric', month:'long', year:'numeric'});
    const session = {
      id:`test-${date}-${Math.random().toString(36).slice(2,9)}`,
      title, date, dateLabel, isTest:true,
      strongs: ['g03056','G4102','h0430','H03068','G03056'],
      searchTerms: ['Lord', 'Lord PEP', title.split(' ')[0], 'grace', 'faith', 'word of god'],
      refs: refs.map(([book,chapter,from,to]) => {
        const found = bookData.find(b => String(b.name).toLowerCase() === book.toLowerCase());
        return {book:found?.name || book, bookNumber:Number(found?.bookNumber || 0), chapter, from, to, text:`${found?.name || book} ${chapter}:${from}${to !== from ? `-${to}` : ''}`, version:'kjv'};
      }),
      notes:[
        `Test note for ${title}: this topic contains a deliberately larger set of references for PDF layout testing.`,
        'References are unique at storage time so PDF grouping can be checked without cleanup.',
        'MultiVerse should read these references without adding another audit entry.'
      ]
    };
    // De-duplicate seeded references by the same canonical key used for real sessions.
    const seen = new Set();
    session.refs = session.refs.filter(ref => {
      const key = `${String(ref.book).toLowerCase()}|${ref.chapter}|${ref.from}|${ref.to}|kjv`;
      if (seen.has(key)) return false; seen.add(key); return true;
    });
    data.sessions.push(session); added++; topicsAdded.push(title);
  }
  const savedTopics = [...data.savedTopics.filter(t => !topicsAdded.some(x => normalizeStudyTopicKey(x) === normalizeStudyTopicKey(t)))];
  for (const [title] of testData) savedTopics.push(title);
  await saveStudySessions(data.sessions, {studyTopics:savedTopics, currentStudySessionId:null});
  // Importing Study test data is a storage-only developer action. Do not
  // navigate the user away from the page they are currently testing.
  return added;
}

    return {
      studyDateInfo,
      createStudySession,
      notifyStudyUiChanged,
      sanitizeStudyTopics,
      saveStudySessions,
      getStudySessions,
      getStudyAutoStopMinutes,
      runStudyAutoStopAlarmMutation,
      clearStudyAutoStopAlarm,
      invalidateStudyAutoStopAlarmRefresh,
      scheduleStudyAutoStopAlarmRefresh,
      scheduleStudyAutoStopAlarmEnsure,
      refreshStudyAutoStopAlarmUnlocked,
      refreshStudyAutoStopAlarm,
      ensureStudyAutoStopAlarmUnlocked,
      ensureStudyAutoStopAlarm,
      updateStudyAutoStopMinutesUnlocked,
      checkStudyAutoStopUnlocked,
      titleCaseStudyTopic,
      normalizeStudyTopic,
      getStudyUiState,
      getStudyUiStateUnlocked,
      saveStudyTopicFromPopup,
      beginStudyTopicSelection,
      commitStudyTopicSelection,
      updateStudyAutoStopMinutes,
      startStudyTopicFromPopup,
      stopStudyRecording,
      addStudyNoteToTopic,
      updateStudyNoteToTopic,
      getStudyCaptureSessionIdAtRequestStart,
      recordStudyRefs,
      recordStudyStrong,
      recordStudySearchTerm,
      recordStudyEntry,
      clearStudyTopic,
      clearStudySessions,
      checkStudyAutoStop,
      runStudyMutation,
      getStudyBackupFromPopup,
      restoreStudyBackupFromPopupUnlocked,
      saveStudyTopicFromPopupUnlocked,
      startStudyTopicFromPopupUnlocked,
      stopStudyRecordingUnlocked,
      addStudyNoteToTopicUnlocked,
      updateStudyNoteToTopicUnlocked,
      downloadStudyTopicFromPopup,
      downloadStudyWholeFromPopup,
      downloadStudyDateFromPopup,
      getStudyTopicHistory,
      openStudyTopicMultiVerse,
      canonicalStudyRef,
      recordStudyRefsUnlocked,
      recordStudyStrongUnlocked,
      parseBlbKjvUrlToStudyRef,
      recordStudySearchTermUnlocked,
      recordStudyEntryUnlocked,
      sortStudyRefs,
      studyBookDisplayName,
      studyBookCanonicalKey,
      exportStudySessions,
      clearStudyTopicUnlocked,
      clearStudySessionsUnlocked,
      seedStudyTestData,
      seedStudyTestDataUnlocked,
      normalizeStudyNoteKey,
      titleCaseStudyNote,
      canonicalStoredStrong,
      studyTopicStorageKey,
      sanitizeStudySessions,
      displayStudyDate,
      studySessionText,
      studySessionTopics,
      buildStudySessionsPdf,
      parseStudyFilter,
      filterStudySessions,
      STUDY_AUTOSTOP_ALARM,
      STUDY_AUTOSTOP_DEFAULT_MINUTES,
      STUDY_AUTOSTOP_OPTIONS,
      get pendingStudyMutation() { return pendingStudyMutation; },
      get pendingStudyAutoStopAlarmMutation() { return pendingStudyAutoStopAlarmMutation; },
      get studyAutoStopAlarmRefreshGeneration() { return studyAutoStopAlarmRefreshGeneration; },
      get studyAutoStopAlarmRefreshPromise() { return studyAutoStopAlarmRefreshPromise; }
    };
  }

  global.BLBStudySessionServiceModule = Object.freeze({ createStudySessionService });
})(globalThis);
