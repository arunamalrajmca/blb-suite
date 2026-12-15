const BLB_BACKGROUND_STARTUP_IMPORTS = [
  "study-session-normalization.js",
  "multiverse-reference-helpers.js",
  "study-session-export.js",
  "selection-text-helpers.js",
  "omnibox-search-helpers.js",
  "regex-patterns.js",
  "case-sensitive-search-core.js",
  "case-sensitive-routing.js",
  "books.js",
  "book-aliases.js",
  "reference-core.js",
  "source-page-collector-sites.js"
];

// Import dependencies individually so a failed resource is identified by filename
// instead of Chromium's generic service-worker script-fetch startup error.
for (const scriptFile of BLB_BACKGROUND_STARTUP_IMPORTS) {
  try {
    importScripts(scriptFile);
  } catch (error) {
    console.error('KJV Scripture Tools background startup import failed: ' + JSON.stringify({
      file:scriptFile,
      errorName:error?.name || '',
      errorMessage:error?.message || String(error),
      errorStack:error?.stack || ''
    }));
    throw error;
  }
}
// The background worker loads the vocabulary as data only when a word lookup needs it.
// Content scripts keep their existing synchronous lazy Set implementation.
let KJV_CORPUS_WORD_INDEX = null;
let kjvCorpusWordIndexLoadPromise = null;
async function ensureKjvCorpusWordIndexLoaded() {
  if (KJV_CORPUS_WORD_INDEX instanceof Set) return;
  if (!kjvCorpusWordIndexLoadPromise) {
    kjvCorpusWordIndexLoadPromise = (async () => {
      const response = await fetch(chrome.runtime.getURL('kjv-corpus-word-index.js'));
      if (!response.ok) {
        throw new Error('Unable to fetch packaged KJV vocabulary: HTTP ' + response.status);
      }
      const source = await response.text();
      const match = source.match(/const serializedWords = ("(?:\\.|[^"\\])*");/);
      if (!match) throw new Error('Packaged KJV vocabulary has an unexpected format');
      const words = JSON.parse(match[1]).split('\n');
      if (words.length !== 12780 || words.some(word => !word)) {
        throw new Error('Packaged KJV vocabulary is empty or invalid');
      }
      KJV_CORPUS_WORD_INDEX = new Set(words);
    })().catch(error => {
      kjvCorpusWordIndexLoadPromise = null;
      throw error;
    });
  }
  await kjvCorpusWordIndexLoadPromise;
}

let KJV_CORPUS_PHRASE_INDEX = null;
// Shared reference core.
const SEARCH_RANGES = [{"keyword":"ot","csr":"1"},{"keyword":"torah","csr":"2"},{"keyword":"hb","csr":"3"},{"keyword":"pb","csr":"4"},{"keyword":"wl","csr":"5"},{"keyword":"pp","csr":"6"},{"keyword":"maj","csr":"7"},{"keyword":"min","csr":"8"},{"keyword":"nt","csr":"9"},{"keyword":"mmlj","csr":"10"},{"keyword":"lkep","csr":"11"},{"keyword":"pep","csr":"12"},{"keyword":"gep","csr":"13"},{"keyword":"lj","csr":"14"}];
const BLB_HOSTNAME = BLBShared.hostnames.blb;
const BLB_HOME_URL = BLBShared.urls.blbHome;
const BLB_SEARCH_URL = BLBShared.urls.blbSearch;
const bookData = BOOKS;
const DEFAULT_HOMEPAGE_URL = BLB_HOME_URL;

// Site-based features are OFF by default on every hostname.
// Only an explicit saved per-site preference enables them.

function normalizeSiteHostname(hostname) {
  let host = String(hostname || '').trim().toLowerCase();
  if (host.startsWith('www.')) host = host.slice(4);
  return host;
}

function redirectToHomepage() {
  chrome.tabs.update({url: DEFAULT_HOMEPAGE_URL});
}

bookData.forEach(book => { book.aliases = buildBookAliases(book); });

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

function resolveStudyBookIdentity(value) {
  const raw = String(value || '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const compact = lower.replace(/[^a-z0-9]/g, '');
  const direct = bookData.find(b => {
    const candidates = [b.name, b.urlKey, b.bookNumber, String(b.name || '').replace(/\s+/g, '')];
    return candidates.some(v => String(v || '').toLowerCase() === lower || String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '') === compact);
  });
  if (direct) return direct;
  const aliasTarget = BOOK_ALIASES[lower] || BOOK_ALIASES[compact];
  if (aliasTarget) {
    const aliased = bookData.find(b => String(b.name || '').toLowerCase() === aliasTarget);
    if (aliased) return aliased;
  }
  // Generic singular/plural fallback for book labels. This is intentionally
  // applied uniformly rather than special-casing any one Bible book.
  const pluralCandidate = lower.endsWith('s') ? lower.slice(0, -1) : `${lower}s`;
  const pluralMatch = bookData.find(b => String(b.name || '').toLowerCase() === pluralCandidate);
  if (pluralMatch) return pluralMatch;
  return null;
}

function canonicalStoredRef(item) {
  if (!item || typeof item !== 'object') return null;
  const rawBook = String(item.book || item.name || item.urlKey || '').trim();
  if (!rawBook) return null;
  const canonicalBook = resolveStudyBookIdentity(rawBook);
  if (!canonicalBook) return null;
  const chapter = Number(item.chapter);
  const from = item.from == null ? null : Number(item.from);
  const to = item.to == null ? null : Number(item.to);
  if (!Number.isInteger(chapter) || chapter < 1) return null;
  if (from != null && (!Number.isInteger(from) || from < 1)) return null;
  // A verse-range end without a start is malformed legacy/imported data.
  // Passing it to resolveBibleReference() would be interpreted as a whole chapter.
  if (from == null && to != null) return null;
  if (to != null && (!Number.isInteger(to) || to < from)) return null;
  const resolved = resolveBibleReference(canonicalBook.name, chapter, from, to);
  if (!resolved) return null;
  const version = String(item.version || 'kjv').trim().toLowerCase() || 'kjv';
  const wholeChapter = from == null && to == null;
  const text = wholeChapter
    ? `${resolved.book.name} ${resolved.chapter}`
    : `${resolved.book.name} ${resolved.chapter}${resolved.from != null ? `:${resolved.from}${resolved.to != null && resolved.to !== resolved.from ? `-${resolved.to}` : ''}` : ''}`;
  // Keep an omitted verse range as a chapter-level reference. The shared
  // resolver intentionally returns a chapter URL for this case, but its
  // null range must survive canonicalization so MultiVerse expands every
  // verse in that chapter rather than collapsing it to verse 1.
  return {
    book: resolved.book.name,
    bookNumber: Number(resolved.book.bookNumber),
    chapter: resolved.chapter,
    from: wholeChapter ? null : resolved.from,
    to: wholeChapter ? null : resolved.to,
    text,
    version
  };
}

const { normalizeStudyNoteKey, titleCaseStudyNote, canonicalStoredStrong, studyTopicStorageKey, sanitizeStudySessions } = BLBStudySessionNormalization.createStudySessionNormalizationHelpers({ canonicalStoredRef });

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
    const key = topic.toLowerCase();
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

async function getStudySessions() {
  const data = await chrome.storage.local.get({studySessions:[], studyTopics:[], currentStudySessionId:null});
  const cleaned = sanitizeStudySessions(data.studySessions);
  const cleanedTopics = sanitizeStudyTopics(data.studyTopics);
  const storedCurrentId = data.currentStudySessionId || null;
  const currentIdIsInvalid = !!storedCurrentId &&
    !cleaned.sessions.some(session =>
      session.id === storedCurrentId &&
      String(session.title || '').trim().toLowerCase() !== 'uncategorized'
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
          String(session.title || '').trim().toLowerCase() !== 'uncategorized'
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
    savedTopics: cleanedTopics.topics
  };
}

const STUDY_AUTOSTOP_ALARM = 'blb-study-auto-stop';
const STUDY_AUTOSTOP_DEFAULT_MINUTES = 15;
const STUDY_AUTOSTOP_OPTIONS = [5, 10, 15, 20, 30, 45, 60, 90, 120];
async function getStudyAutoStopMinutes() {
  const data = await chrome.storage.local.get({studyAutoStopMinutes:STUDY_AUTOSTOP_DEFAULT_MINUTES});
  const value = Number(data.studyAutoStopMinutes);
  if (value === 0) return 0;
  return STUDY_AUTOSTOP_OPTIONS.includes(value) ? value : STUDY_AUTOSTOP_DEFAULT_MINUTES;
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
    await alarms.clear(STUDY_AUTOSTOP_ALARM);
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

function getStudyUiState() {
  // Popup state spans sessions and pause metadata. Read it within the same
  // queue as writes so one response cannot mix snapshots from different moments.
  return runStudyMutation(() => getStudyUiStateUnlocked());
}

async function getStudyUiStateUnlocked() {
  const data = await getStudySessions();
  const sessionTopics = studySessionTopics(data.sessions);
  const topics = [...data.savedTopics];
  for (const topic of sessionTopics) {
    if (!topics.some(t => String(t).toLowerCase() === String(topic).toLowerCase())) topics.push(topic);
  }
  const current = data.sessions.find(s => s.id === data.currentId) || null;
  const topicStats = {};
  for (const topic of topics) {
    const refs = [];
    const seen = new Set();
    const strongs = new Set();
    const searchTerms = new Set();
    let notes = 0;
    for (const session of data.sessions) {
      if (String(session.title || '').trim().toLowerCase() !== String(topic).toLowerCase()) continue;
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
    topicStats[topic] = {refs:refs.length, strongs:strongs.size, searchTerms:searchTerms.size, notes};
  }
  const pauseData = await chrome.storage.local.get({studyPausedTopic:'', studyPauseReason:''});
  return {
    ok:true,
    pausedTopic: String(pauseData.studyPausedTopic || ''),
    pausedReason: String(pauseData.studyPauseReason || ''),
    topics,
    topicStats,
    currentTopic: current && String(current.title || '').toLowerCase() !== 'uncategorized' ? current.title : '',
    recording: !!current && String(current.title || '').toLowerCase() !== 'uncategorized',
    recordingTopic: current && String(current.title || '').toLowerCase() !== 'uncategorized' ? current.title : '',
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
  if (!topic || topic.toLowerCase() === "uncategorized") return {ok:false, reason:"empty-or-uncategorized"};

  const data = await getStudySessions();
  const topicKey = topic.toLowerCase();
  let session = data.sessions.find(s => String(s.title || "").trim().toLowerCase() === topicKey);
  if (!session) {
    // Every saved topic is represented by a Study Session immediately. This
    // makes typed-topic persistence durable and gives Delete one authoritative
    // storage model. An empty session is displayed under "Not Started".
    session = createStudySession(topic);
    data.sessions.push(session);
  }

  const savedTopics = [...data.savedTopics];
  if (!savedTopics.some(t => String(t).trim().toLowerCase() === topicKey)) savedTopics.push(topic);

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
  if (topic.toLowerCase() === "uncategorized") {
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
      String(activeSession.title || '').trim().toLowerCase() !== topic.toLowerCase()) {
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
    String(s.title || "").trim().toLowerCase() === topic.toLowerCase()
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
  if (!savedTopics.some(t => String(t).toLowerCase() === topic.toLowerCase()) &&
      topic.toLowerCase() !== "uncategorized") savedTopics.push(topic);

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
      String(current.title || '').trim().toLowerCase() !== 'uncategorized') {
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
  if (!current || String(current.title || '').trim().toLowerCase() !== value.toLowerCase()) {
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
  if (!current || String(current.title || '').trim().toLowerCase() !== value.toLowerCase()) return {ok:false, reason:'not-recording'};
  if (expectedSessionId && current.id !== String(expectedSessionId)) return {ok:false, reason:'stale-session'};
  let found = false;
  const oldKey = normalizeStudyNoteKey(oldText);
  for (const session of data.sessions) {
    if (String(session.title || '').trim().toLowerCase() !== value.toLowerCase()) continue;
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

const { canonicalMultiVerseSet, getContinuousSameChapterRange, expandMultiVerseRefsToVerses, compactMultiVerseVerses } = BLBMultiVerseReferenceHelpers.createMultiVerseReferenceHelpers({ canonicalStoredRef, bookData });

async function getTrackedMultiVerseTabs() {
  const data = await chrome.storage.local.get({blbSuiteMultiVerseTabSets:{}});
  return data.blbSuiteMultiVerseTabSets && typeof data.blbSuiteMultiVerseTabSets === 'object'
    ? {...data.blbSuiteMultiVerseTabSets} : {};
}

// Serialize read-modify-write operations for the shared tab tracking map.
// Navigation events can fire while a new batch is being reserved; without
// this queue, an older cleanup snapshot can overwrite a newer batch identity.
let pendingMultiVerseTrackingUpdate = Promise.resolve();

function updateTrackedMultiVerseTabs(mutator) {
  const run = pendingMultiVerseTrackingUpdate.then(async () => {
    const map = await getTrackedMultiVerseTabs();
    await mutator(map);
    await chrome.storage.local.set({blbSuiteMultiVerseTabSets:map});
    return map;
  });
  pendingMultiVerseTrackingUpdate = run.then(() => undefined, () => undefined);
  return run;
}

async function clearTrackedMultiVerseTab(tabId) {
  await updateTrackedMultiVerseTabs(map => {
    delete map[String(tabId)];
  });
}

// Serialize pending-reference read-modify-write operations just like the
// persisted MultiVerse reservation map. Multiple tabs can close in the same
// turn; independent snapshots would otherwise let the last cleanup restore
// another closed tab's stale references.
let pendingMultiVerseRefsUpdate = Promise.resolve();

function updatePendingMultiVerseRefsByTab(mutator) {
  const run = pendingMultiVerseRefsUpdate.then(async () => {
    const data = await chrome.storage.local.get({blbSuitePendingMultiVerseRefsByTab:{}});
    const map = data.blbSuitePendingMultiVerseRefsByTab &&
      typeof data.blbSuitePendingMultiVerseRefsByTab === 'object'
      ? {...data.blbSuitePendingMultiVerseRefsByTab} : {};
    await mutator(map);
    await chrome.storage.local.set({blbSuitePendingMultiVerseRefsByTab:map});
    return map;
  });
  pendingMultiVerseRefsUpdate = run.then(() => undefined, () => undefined);
  return run;
}

function isReservedMultiVerseTabCandidate(tab, handoffUrl) {
  const urls = [tab?.url, tab?.pendingUrl].map(value => String(value || '')).filter(Boolean);
  return urls.some(url =>
    /^about:blank(?:[#?].*)?$/i.test(url) || url.startsWith(handoffUrl)
  ) || tab?.status === 'loading';
}

async function findMatchingMultiVerseTab(setKey, tabs) {
  const tracked = await getTrackedMultiVerseTabs();
  const staleTabIds = [];
  let match = null;
  for (const tab of tabs) {
    const entry = tracked[String(tab.id)];
    if (!entry) continue;
    // During navigation, tab.url can still be about:blank while pendingUrl
    // already points at MultiVerse. Check both values so a concurrent opener
    // does not discard the tracking record and create a duplicate tab.
    const urls = [tab.url, tab.pendingUrl].map(value => String(value || '')).filter(Boolean);
    const isMultiVerse = urls.some(url =>
      /blueletterbible\.org/i.test(url) && (/\/MultiVerse\.cfm/i.test(url) || /blbSuiteMultiVerse=1/i.test(url))
    );
    // Keep the reservation valid while the extension-owned direct-POST page
    // is between the initial tab reservation and BLB's final MultiVerse URL.
    // This is a real navigation state, not a stale tab identity.
    const handoffUrl = chrome.runtime.getURL('multiverse-post.html');
    const isMultiVerseHandoff = urls.some(url => url.startsWith(handoffUrl));
    const isBlank = urls.length > 0 && urls.every(url => /^about:blank(?:[#?].*)?$/i.test(url));
    // A tracked tab can briefly report an intermediate URL while the POST
    // handoff navigates to BLB. Keep its reservation while Chrome reports the
    // tab as loading; the navigation listener clears it only after an unrelated
    // destination finishes loading. Otherwise a repeated request can race that
    // transient URL and create a duplicate batch tab.
    const transientNavigation = tab.status === 'loading';
    if (!isMultiVerse && !isBlank && !isMultiVerseHandoff && !transientNavigation) {
      staleTabIds.push(String(tab.id));
      continue;
    }
    // A tracked blank, handoff, or still-loading transition remains reserved
    // for this batch until the final destination is known.
    if (!match && entry.key === setKey &&
        (isMultiVerse || isBlank || isMultiVerseHandoff || transientNavigation)) match = tab;
  }
  if (staleTabIds.length) {
    await updateTrackedMultiVerseTabs(map => {
      for (const id of staleTabIds) delete map[id];
    });
  }
  return match;
}

const BLB_MULTIVERSE_MAX_VERSES = 200;

// Keep independent MultiVerse commands concurrent. Per-destination identity locks
// below prevent duplicate tabs for overlapping requests without making a new
// command wait for every batch of an unrelated request to finish opening.
async function openBlbMultiVerseRefs(refs, active = true, options = {}) {
  // Universal MultiVerse policy: BLB renders at most 200 verses per view.
  // Expand, canonicalize, and deduplicate once, then deliver every verse in
  // ordered batches. No caller may silently lose verses after the first 200.
  const allVerses = expandMultiVerseRefsToVerses(refs);
  if (!allVerses.length) return {ok:false, reason:"not-enough-references", count:0, batchCount:0};

  // A MultiVerse request that resolves to one uninterrupted range within
  // a single chapter belongs in BLB's normal chapter view, not the MultiVerse
  // tool. Work from the expanded, deduplicated verse list so adjacent or
  // overlapping input ranges are recognized even when supplied separately.
  if (allVerses.length > 1) {
    const continuousRange = getContinuousSameChapterRange(allVerses);
    if (continuousRange) {
      const book = bookData.find(item =>
        Number(item.bookNumber) === Number(continuousRange.bookNumber)
      );
      const range = book && resolveBibleReference(
        book.name,
        continuousRange.chapter,
        continuousRange.from,
        continuousRange.to
      );
      if (range?.url) {
        const tab = await openBlbDestination(range.url, !!active, !!active);
        return {
          ok:true,
          count:allVerses.length,
          batchCount:1,
          chapterRange:true,
          url:range.url,
          tabIds:[tab?.id ?? tab?.tab?.id].filter(id => id != null),
          results:[{ok:true, count:allVerses.length, chapterRange:true, url:range.url, tabId:tab?.id ?? tab?.tab?.id ?? null}]
        };
      }
    }
  }

  if (allVerses.length === 1) {
    const ref = allVerses[0];
    const book = bookData.find(item => Number(item.bookNumber) === Number(ref.bookNumber));
    if (!book?.urlKey) return {ok:false, reason:'book-not-found', count:1, batchCount:1};
    const url = `https://www.blueletterbible.org/${encodeURIComponent(ref.version || 'kjv')}/${book.urlKey}/${ref.chapter}/${ref.from}/`;
    const tab = await openBlbDestination(url, !!active, !!active);
    return {ok:true, count:1, singleVerse:true, tabId:tab?.id ?? tab?.tab?.id ?? null, batchCount:1};
  }

  // MultiVerse has a hard 200-verse limit. Batch the expanded, ordered verse
  // list by count rather than by chapter: a batch may end mid-chapter, and
  // the next tab must resume with the very next selected verse. This preserves
  // disjoint selections without filling gaps between them.
  const batches = [];
  for (let offset = 0; offset < allVerses.length; offset += BLB_MULTIVERSE_MAX_VERSES) {
    batches.push(allVerses.slice(offset, offset + BLB_MULTIVERSE_MAX_VERSES));
  }

  // Create all handoff tabs concurrently so every requested batch starts
  // loading immediately. Every ready handoff uses the same shared FIFO POST
  // queue and normal submission interval, regardless of where it originated.
  const batchResults = await Promise.all(batches.map(async (batchVerses, index) => {
    const compactRefs = compactMultiVerseVerses(batchVerses);
    const result = await openBlbMultiVerseRefsSingleBatch(
      compactRefs,
      index === 0 ? !!active : false,
      allVerses.length > 1 && batchVerses.length === 1,
      index === 0 ? options.preferredTabId : null,
      batchVerses,
    );
    return result?.ok
      ? {...result, count:batchVerses.length, batch:index + 1}
      : {ok:false, reason:result?.reason || 'batch-open-failed', batch:index + 1, result};
  }));
  const failed = batchResults.find(item => !item.ok);
  const results = batchResults.filter(item => item.ok);
  if (failed) {
    return {
      ok:false, reason:failed.reason,
      count:results.reduce((sum, item) => sum + Number(item.count || 0), 0),
      batchCount:results.length, failedBatch:failed.batch, results
    };
  }

  return {
    ok:true,
    count:allVerses.length,
    batchCount:batches.length,
    tabIds:results.map(item => item.tabId).filter(id => id != null),
    results,
    truncated:false
  };
}

// Shared destination identity/reuse/creation coordinator for BLB tabs.
// Feature-specific code supplies only its identity and any handoff-specific
// lookup/creation steps; locking and activation policy stay centralized.
const pendingBlbDestinationOperations = new Map();

async function activateTabWithTransientRetry(tabId, updateTab = (id, properties) => chrome.tabs.update(id, properties)) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await updateTab(tabId, {active:true});
    } catch (error) {
      const message = String(error?.message || error || '');
      const isTabDragRace = /tabs cannot be edited right now.*(?:dragging a tab|being dragged)/i.test(message);
      if (!isTabDragRace || attempt >= 3) throw error;
      // Chrome temporarily rejects tab edits while the user drags a tab.
      // Retry only this documented transient condition; never mask a real
      // permissions, tab-closed, or API failure.
      if (!(await getLiveTabById(tabId))) throw error;
      await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}

async function activateOrRecoverBlbDestination(result, create) {
  if (result?.tab?.id == null) return {tab:await create(), reused:false};
  const tabId = result.tab.id;
  try {
    await activateTabWithTransientRetry(tabId);
    const liveTab = await chrome.tabs.get(tabId);
    if (liveTab?.id == null) return {tab:await create(), reused:false};
    if (liveTab.windowId != null) {
      await chrome.windows.update(liveTab.windowId, {focused:true});
    }
    return {...result, tab:liveTab};
  } catch (error) {
    // A matching destination may disappear between lookup and activation.
    // Recover only when Chrome confirms that the tab is gone; preserve genuine
    // activation/focus errors for a still-live tab so callers do not report success.
    const liveTab = await getLiveTabById(tabId);
    if (!liveTab) return {tab:await create(), reused:false};
    throw error;
  }
}

async function openBlbDestinationByIdentity({key, active = false, findExisting, create}) {
  const identity = String(key || '');
  if (!identity) throw new Error('A BLB destination identity is required');
  const pending = pendingBlbDestinationOperations.get(identity);
  if (pending) {
    const result = await pending;
    return active ? activateOrRecoverBlbDestination(result, create) : result;
  }
  const operation = (async () => {
    const existing = await findExisting();
    const result = existing?.id != null
      ? {tab:existing, reused:true}
      : {tab:await create(), reused:false};
    return active && result.reused
      ? activateOrRecoverBlbDestination(result, create)
      : result;
  })();
  pendingBlbDestinationOperations.set(identity, operation);
  try { return await operation; }
  finally {
    if (pendingBlbDestinationOperations.get(identity) === operation) pendingBlbDestinationOperations.delete(identity);
  }
}

async function openBlbMultiVerseRefsSingleBatch(refs, active = true, allowSingleVerseBatch = false, preferredTabId = null, preparedVerses = null) {
  // Enforce the cap again at the final handoff boundary. This ensures the
  // references actually stored for the MultiVerse textbox cannot expand to
  // more than 200 individual verses after canonicalization.
  const finalVerses = (Array.isArray(preparedVerses)
    ? preparedVerses
    : expandMultiVerseRefsToVerses(refs)).slice(0, BLB_MULTIVERSE_MAX_VERSES);
  const finalRefs = compactMultiVerseVerses(finalVerses);
  const canonical = canonicalMultiVerseSet(finalRefs);
  if (!canonical.key || (finalVerses.length < 2 && !allowSingleVerseBatch) || !canonical.refs.length) {
    return {ok:false, reason:"not-enough-references", count:finalVerses.length};
  }

  // This function is used only for a batch belonging to a multi-verse
  // request. Keep even a single compacted range in MultiVerse: routing it to
  // the normal reader would split one logical request across destination types.
  // Restrict the lookup to BLB MultiVerse handoff tabs rather than every
  // browser tab. This keeps MultiVerse selection latency independent of the
  // user's total tab count.
  const verseSetKey = canonical.key;
  let navigationError = null;
  let result;
  try {
    result = await openBlbDestinationByIdentity({
      key:`multiverse|${verseSetKey}`, active:!!active,
      findExisting:async () => {
        // These independent lookups used to run serially before any handoff
        // tab could be created. Start both immediately to keep the first PDF
        // result off the storage/query critical path.
        const [multiVerseTabs, tracked] = await Promise.all([
          chrome.tabs.query({url:[
            'https://www.blueletterbible.org/tools/MultiVerse.cfm*',
            'https://www.blueletterbible.org/search/search.cfm?*blbSuiteMultiVerse=1*'
          ]}),
          getTrackedMultiVerseTabs()
        ]);
        // about:blank is not reliably matched by Chrome URL filters. Recover
        // only tracked reservations for this batch by tab ID instead of
        // querying every unrelated browser tab.
        const handoffUrl = chrome.runtime.getURL('multiverse-post.html');
        const reservedTabs = (await Promise.all(Object.entries(tracked)
          .filter(([, entry]) => entry?.key === verseSetKey)
          .map(async ([id]) => {
            try {
              const tab = await chrome.tabs.get(Number(id));
              // During redirect/navigation the tracked tab may expose an
              // intermediate URL that matches neither BLB nor the handoff page.
              // Keep loading reservations discoverable until the final URL is known.
              return isReservedMultiVerseTabCandidate(tab, handoffUrl) ? tab : null;
            } catch (_) { return null; }
          }))).filter(Boolean);
        return findMatchingMultiVerseTab(verseSetKey, [...multiVerseTabs, ...reservedTabs]);
      },
      create:async () => {
        // The first case-sensitive batch should consume the command's active
        // tab instead of creating an about:blank orphan. Additional batches
        // still reserve their own background tabs. Only use this preference
        // when no existing matching batch tab was found above.
        const mvText = canonical.refs.map(ref => ref.book + ' ' + ref.chapter + ':' + ref.from + (ref.to != null && ref.to !== ref.from ? '-' + ref.to : '')).join('; ');
        const handoffParams = new URLSearchParams({mvText});
        // Keep the handoff URL limited to the requested reference text.
        const handoffUrl = chrome.runtime.getURL('multiverse-post.html') + '?' + handoffParams.toString();

        const tabCreateStartedAt = Date.now();
        console.info('[BLB MV timing]', {stage:'tab-create-start', at:tabCreateStartedAt, active:!!active, preferredTabId:preferredTabId ?? null, refCount:canonical.refs.length, refChars:mvText.length});
        let tab = null;
        let reusedOriginTab = false;
        if (preferredTabId != null) {
          try {
            tab = await chrome.tabs.get(Number(preferredTabId));
            reusedOriginTab = tab?.id != null;
          } catch (_) {}
        }

        // New handoff tabs should start at the actual extension page rather
        // than opening about:blank and navigating a second time. The extra
        // blank-tab creation/update round trip was on the critical path for
        // every PDF batch and could leave the first invocation visibly idle.
        if (!reusedOriginTab) {
          tab = await chrome.tabs.create({url:handoffUrl, active:!!active});
        } else {
          try {
            await chrome.tabs.update(tab.id, {url:handoffUrl, active:!!active});
          } catch (error) {
            navigationError = error;
            await clearTrackedMultiVerseTab(tab.id).catch(()=>{});
            throw error;
          }
        }
        if (tab?.id == null) return null;
        console.info('[BLB MV timing]', {stage:'tab-created', at:Date.now(), tabId:tab.id, tabCreateDurationMs:Date.now()-tabCreateStartedAt, reusedOriginTab});
        await updateTrackedMultiVerseTabs(map => {
          map[String(tab.id)] = {key:verseSetKey, updatedAt:Date.now()};
        });
        console.info('[BLB MV timing]', {stage:'tab-tracking-finished', at:Date.now(), tabId:tab.id, totalTabSetupDurationMs:Date.now()-tabCreateStartedAt});
        return tab;
      }
    });
  } catch (error) {
    return {ok:false, reason:navigationError ? 'tab-navigation-failed' : 'tab-open-failed', error:String(error)};
  }
  if (result?.tab?.id == null) return {ok:false, reason:'tab-create-failed'};
  return {ok:true, count:canonical.refs.length, reused:!!result.reused, tabId:result.tab.id};
}

async function getStudyTopicHistory(topic) {
  const value = String(topic || '').trim();
  if (!value) return {ok:false, reason:'empty', topic:'', refs:[], strongs:[], searchTerms:[], notes:[]};
  // History is a read-only snapshot, but it must wait for Study mutations
  // already accepted by the service worker. Otherwise a capture can be queued
  // and committed while this direct storage read returns the older session.
  const data = await runStudyMutation(() => getStudySessions());
  const matching = data.sessions.filter(s => String(s.title || '').trim().toLowerCase() === value.toLowerCase());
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
    if (current && String(current.title || '').trim().toLowerCase() === value.toLowerCase()) {
      await chrome.storage.local.set({studyLastActivityAt:Date.now()});
    }
    return snapshot;
  });
  const matching = data.sessions.filter(s => String(s.title || "").trim().toLowerCase() === value.toLowerCase());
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
  if (!current || String(current.title || '').trim().toLowerCase() === 'uncategorized') return 0;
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
  if (!current || String(current.title || '').trim().toLowerCase() === 'uncategorized') return false;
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
  const term = (isSingleWord && KJV_CORPUS_WORD_INDEX.has(rawTerm.toLowerCase()))
    ? titleCaseStudyNote(rawTerm)
    : rawTerm;
  const data = await getStudySessions();
  const current = data.sessions.find(s => s.id === data.currentId);
  if (expectedSessionId !== undefined && current?.id !== String(expectedSessionId || '')) return null;
  if (!current || String(current.title || '').trim().toLowerCase() === 'uncategorized') return false;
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
  if (!current || String(current.title || '').trim().toLowerCase() === 'uncategorized') return false;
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

const { displayStudyDate, studySessionText, studySessionTopics, buildStudySessionsPdf, parseStudyFilter, filterStudySessions } = BLBStudySessionExport.createStudySessionExportHelpers({ studyBookCanonicalKey, studyBookDisplayName, sortStudyRefs });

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
      filename = `BLB_Suite_Notes_${safeFilenamePart(topicFilter)}.pdf`;
    content = [`TITLE: ${topicFilter}`, '', ...sessions.map(studySessionText)].join('\n');
  } else if (dateFilter) {
    filename = `BLB_Suite_Notes_${compactDate(dateFilter)}.pdf`;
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
  const target = String(topic || '').trim().toLowerCase();
  if (!target) return {ok:false, reason:'no-topic'};
  const data = await getStudySessions();
  if (expectedCurrentSessionId !== null && String(data.currentId || '') !== String(expectedCurrentSessionId || '')) {
    const current = data.sessions.find(session => session.id === data.currentId) || null;
    return {ok:false, reason:'stale-session', recording:!!current, recordingTopic:current?.title || ''};
  }
  const kept = data.sessions.filter(session => String(session?.title || '').trim().toLowerCase() !== target);
  if (kept.length === data.sessions.length) return {ok:false, reason:'topic-not-found'};
  const remainingTopics = studySessionTopics(kept);
  const savedTopics = data.savedTopics.filter(t => String(t || '').trim().toLowerCase() !== target);
  for (const t of remainingTopics) {
    if (!savedTopics.some(x => String(x).toLowerCase() === String(t).toLowerCase())) savedTopics.push(t);
  }
  const currentStillExists = kept.some(s => s.id === data.currentId);
  const pauseState = await chrome.storage.local.get({
    studyPausedTopic:'',
    studyPauseReason:'',
    studySelectedTopic:''
  });
  const pauseBelongsToDeleted = String(pauseState.studyPausedTopic || '').trim().toLowerCase() === target;
  const selectionBelongsToDeleted = String(pauseState.studySelectedTopic || '').trim().toLowerCase() === target;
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
function normalizeBibleInput(text) {
  return String(text || '')
    .replace(/[\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseInput(text) {
  const s = normalizeBibleInput(text).toLowerCase();
  const p = {bookPrefix:null,bookName:null,chapter:null,fromVerse:null,toVerse:null,restOfText:s};

  // Accept both the traditional numbered-book form ("1 John 1:2") and
  // compact Bible-study codes ("1jo 1 2", "1pe 2:3", etc.).
  // Every canonical BLB urlKey is also a valid book code.
  const prefix = s.match(/^([1-3])\s+(.+)/);
  if (prefix && !/^\d/.test(prefix[2])) {
    p.bookPrefix = Number(prefix[1]);
    p.restOfText = prefix[2].trim();
  }

  // Handle compact book+chapter forms before the normal parser so ranges
  // such as "ro3 12-14" are parsed correctly.
  const compactRef = p.restOfText.match(/^(.+?)(\d+)\s+(\d+)(?:\s*-\s*(\d+))?$/);
  if (compactRef) {
    const candidate = compactRef[1].trim();
    const candidateNorm = candidate.replace(/\s+/g, "");
    const known = bookData.some(b =>
      b.urlKey === candidateNorm ||
      b.name.replace(/\s+/g, "") === candidateNorm ||
      (b.aliases || []).some(a => a.replace(/\s+/g, "") === candidateNorm)
    );
    if (known) {
      p.bookName = candidate;
      p.chapter = Number(compactRef[2]);
      p.fromVerse = Number(compactRef[3]);
      p.toVerse = compactRef[4] ? Number(compactRef[4]) : null;
      p.restOfText = "";
      return p;
    }
  }

  // One-chapter books have no chapter number to consume. Therefore a
  // numeric suffix is the verse itself: "jde10" -> Jude 1:10,
  // "Jude 10" -> Jude 1:10, and "jde10-12" -> Jude 1:10-12.
  const oneChapterRange = p.restOfText.match(/^(.+?)(\d+)\s*-\s*(\d+)$/);
  if (oneChapterRange) {
    const candidate = oneChapterRange[1].trim();
    const candidateNorm = candidate.replace(/\s+/g, "");
    const oneChapterBook = bookData.find(b =>
      b.chapterCount === 1 && (
        b.urlKey === candidateNorm ||
        b.name.replace(/\s+/g, "") === candidateNorm ||
        (b.aliases || []).some(a => a.replace(/\s+/g, "") === candidateNorm)
      )
    );
    if (oneChapterBook) {
      p.bookName = candidate;
      p.chapter = 1;
      p.fromVerse = Number(oneChapterRange[2]);
      p.toVerse = Number(oneChapterRange[3]);
      p.restOfText = "";
      return p;
    }
  }

  // First try a normal separated form: "gen 2 4", "ro 3:12", "1jo 1 2".
  let match = p.restOfText.match(/^(.+?)(?:\s+(\d+)(?:\s*(?::|\s)\s*(\d+)(?:\s*-\s*(\d+))?)?)?$/);
  if (match) {
    p.bookName = match[1].trim();
    if (match[2]) p.chapter = Number(match[2]);
    if (match[3]) p.fromVerse = Number(match[3]);
    if (match[4]) p.toVerse = Number(match[4]);
    p.restOfText = "";
  }

  // Also accept a compact code immediately followed by the chapter/verse:
  // "ro3 12", "gen2 4", "1jo1 2", "1pe2:3".
  // Resolve against the known book codes/aliases so this remains generic.
  if (p.bookName) {
    const compact = p.bookName.match(/^(.+?)(\d+)$/);
    if (compact) {
      const candidate = compact[1].trim();
      const compactChapter = Number(compact[2]);
      const candidateNorm = candidate.replace(/\s+/g, "");
      const known = bookData.some(b =>
        b.urlKey === candidateNorm ||
        b.name.replace(/\s+/g, "") === candidateNorm ||
        (b.aliases || []).some(a => a.replace(/\s+/g, "") === candidateNorm)
      );
      const fullBookCode = bookData.some(b =>
        b.urlKey === p.bookName.replace(/\s+/g, "") ||
        b.name.replace(/\s+/g, "") === p.bookName.replace(/\s+/g, "") ||
        (b.aliases || []).some(a => a.replace(/\s+/g, "") === p.bookName.replace(/\s+/g, ""))
      );
      if (known && !fullBookCode) {
        // In a form such as "ro3 12", the 3 belongs to the chapter and
        // the separated 12 is the verse. If there is a colon/range after
        // the compact code, preserve the parsed verse information instead.
        p.bookName = candidate;
        if (p.chapter != null) {
          p.fromVerse = p.chapter;
        }
        p.chapter = compactChapter;
        p.toVerse = null;
      }
    }
  }

  // Normalize one-chapter references before returning so history and URL
  // generation see the same meaning: "Jude 10" / "jde10" means Jude 1:10.
  if (p.bookName && p.chapter != null && p.fromVerse == null) {
    const resolved = findBestBookMatch(p);
    if (resolved && resolved.chapterCount === 1) {
      p.fromVerse = p.chapter;
      p.chapter = 1;
    }
  }

  return p;
}

function findBestBookMatch(p) {
  if (!p.bookName) return null;
  const base = p.bookName.toLowerCase();
  const v = new Set([base, base.replace(/\s/g,"")]);

  // When the user explicitly supplies a numbered-book prefix (for example
  // "1 John 4:9"), prefer the numbered book before considering the
  // unnumbered book with the same trailing name (John).
  if (p.bookPrefix !== null) {
    const prefixed = new Set([
      `${p.bookPrefix} ${base}`,
      `${p.bookPrefix}${base.replace(/\s/g,"")}`
    ]);
    const numbered = bookData.find(b =>
      prefixed.has(b.name) || prefixed.has(b.urlKey) || prefixed.has(b.bookNumber) ||
      (b.aliases || []).some(a => prefixed.has(a))
    );
    if (numbered) return numbered;
  }

  // Explicit aliases must take precedence over auto-generated name prefixes.
  // Example: "jud" is an intentional alias for Jude, while Judges also
  // generates the prefix "jud" from its full name.
  const explicitAlias = BOOK_ALIASES[base] || BOOK_ALIASES[base.replace(/\s/g,"")];
  if (explicitAlias) {
    const aliased = bookData.find(b => b.name === explicitAlias);
    if (aliased) return aliased;
  }

  return bookData.find(b =>
    v.has(b.name) || v.has(b.urlKey) || v.has(b.bookNumber) ||
    (b.aliases || []).some(a => v.has(a))
  ) || null;
}

function isObviouslyGibberishQuery(text) {
  return BLBOmniboxSearchHelpers.isObviouslyGibberishQuery(text);
}

function parseSearchInputForFallback(text) {
  const lower = text.toLowerCase();
  let criteria = text, bookNumber = null, csr = null, matches = [];
  SEARCH_RANGES.forEach(r => {
    const re = new RegExp("\\b" + r.keyword + "\\b","g");
    let m; while ((m=re.exec(lower))) matches.push({type:"range",value:r.csr,start:m.index,end:m.index+m[0].length});
  });
  bookData.forEach(b => {
    [...new Set([b.name,b.urlKey,b.bookNumber,...(b.aliases||[])])].forEach(id => {
      const safe = id.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
      const re = new RegExp("\\b"+safe+"\\b","g");
      let m; while ((m=re.exec(lower))) matches.push({type:"book",value:b.bookNumber,start:m.index,end:m.index+m[0].length});
    });
  });
  matches.sort((a,b)=>(b.end-a.end)||((b.end-b.start)-(a.end-a.start)));
  if (matches.length) {
    const x=matches[0];
    if (x.type==="range") csr=x.value; else bookNumber=x.value;
    criteria=(text.slice(0,x.start)+text.slice(x.end)).trim();
  }
  criteria=normalizeBooleanOperatorsOutsideQuotes(criteria || text);
  return {searchCriteria:criteria,searchBookNumber:bookNumber,searchCsr:csr};
}

async function isSuiteEnabled() {
  const data = await chrome.storage.local.get({masterEnabled:true});
  return data.masterEnabled !== false;
}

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
  const savedTopics = [...data.savedTopics.filter(t => !topicsAdded.some(x => x.toLowerCase() === String(t).toLowerCase()))];
  for (const [title] of testData) savedTopics.push(title);
  await saveStudySessions(data.sessions, {studyTopics:savedTopics, currentStudySessionId:null});
  // Importing Study test data is a storage-only developer action. Do not
  // navigate the user away from the page they are currently testing.
  return added;
}

function normalizeBooleanOperatorsOutsideQuotes(value) {
  return BLBOmniboxSearchHelpers.normalizeBooleanOperatorsOutsideQuotes(value);
}

function hasUnquotedBooleanOperator(value) {
  return BLBOmniboxSearchHelpers.hasUnquotedBooleanOperator(value);
}

function normalizeOmniboxSearchPhrase(value) {
  return BLBOmniboxSearchHelpers.normalizeOmniboxSearchPhrase(value);
}

function findSingleKjvPhraseMatch(value) {
  const needle = normalizeOmniboxSearchPhrase(value);
  if (!needle || !Array.isArray(KJV_CORPUS_VERSES)) return null;

  // A single word can use the existing compact word→verse postings directly.
  // This avoids scanning and normalizing all 31,102 KJV verses for the
  // single-word direct-open optimization. Multi-word phrases retain the
  // established exact corpus scan below.
  if (!/\s/.test(needle) && KJV_CORPUS_WORD_VERSE_INDEX) {
    const key = needle.toLowerCase();
    const encoded = KJV_CORPUS_WORD_VERSE_INDEX[key];
    if (!encoded) return null;

    const bytes = atob(encoded);
    let count = 0;
    let value = 0;
    let shift = 0;
    let previous = 0;
    let soleVerseIndex = -1;

    for (let i = 0; i < bytes.length; i++) {
      const b = bytes.charCodeAt(i);
      value += (b & 127) << shift;
      if (b & 128) {
        shift += 7;
        continue;
      }
      previous += value;
      count++;
      if (count === 1) soleVerseIndex = previous;
      if (count > 1) return null;
      value = 0;
      shift = 0;
    }

    return count === 1 ? KJV_CORPUS_VERSES[soleVerseIndex] || null : null;
  }

  const needleWithBounds = ' ' + needle + ' ';
  let match = null;
  for (const entry of KJV_CORPUS_VERSES) {
    if (!entry) continue;
    const verseText = normalizeOmniboxSearchPhrase(entry[3]);
    if (!(' ' + verseText + ' ').includes(needleWithBounds)) continue;
    if (match) return null;
    match = entry;
  }
  return match;
}

function findSingleKjvWordIntersectionMatch(value) {
  const needle = normalizeOmniboxSearchPhrase(value);
  if (!needle || !Array.isArray(KJV_CORPUS_VERSES) || !KJV_CORPUS_WORD_VERSE_INDEX) return null;

  // A trailing Bible reference is routing context, not a Criteria-search word.
  // Tokenize it instead of building a dynamic regex from book aliases.
  const tokens = needle.split(/\s+/).filter(Boolean);
  let searchTokens = tokens;

  let bestBookTokenCount = 0;
  for (const book of bookData) {
    const forms = [
      String(book.name || ''),
      String(book.urlKey || ''),
      ...(book.aliases || []).map(a => String(a || ''))
    ];
    for (const form of forms) {
      const formTokens = normalizeOmniboxSearchPhrase(form).split(/\s+/).filter(Boolean);
      if (!formTokens.length || formTokens.length >= tokens.length) continue;
      const suffixStart = tokens.length - formTokens.length - 2;
      if (suffixStart < 0) continue;
      const suffixBook = tokens.slice(suffixStart, suffixStart + formTokens.length);
      if (suffixBook.join(' ') !== formTokens.join(' ')) continue;
      if (!/^\d+$/.test(tokens[suffixStart + formTokens.length]) ||
          !/^\d+$/.test(tokens[suffixStart + formTokens.length + 1])) continue;
      if (formTokens.length > bestBookTokenCount) {
        bestBookTokenCount = formTokens.length;
        searchTokens = tokens.slice(0, suffixStart);
      }
    }
  }

  const words = [...new Set(searchTokens)].filter(Boolean);
  if (!words.length) return null;

  // Start with the smallest posting list, then intersect the remaining lists.
  // This keeps the direct-verse check proportional to the candidate words,
  // rather than scanning all 31,102 verses.
  const postings = [];
  for (const word of words) {
    const encoded = KJV_CORPUS_WORD_VERSE_INDEX[word];
    if (!encoded) return null;
    const bytes = atob(encoded);
    const verses = [];
    let valuePart = 0;
    let shift = 0;
    let previous = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes.charCodeAt(i);
      valuePart += (b & 127) << shift;
      if (b & 128) {
        shift += 7;
        continue;
      }
      previous += valuePart;
      verses.push(previous);
      valuePart = 0;
      shift = 0;
    }
    postings.push(verses);
  }

  postings.sort((a, b) => a.length - b.length);
  let candidate = new Set(postings[0]);
  for (let i = 1; i < postings.length && candidate.size; i++) {
    const allowed = new Set(postings[i]);
    for (const index of candidate) {
      if (!allowed.has(index)) candidate.delete(index);
    }
  }

  if (candidate.size !== 1) return null;
  const index = candidate.values().next().value;
  return KJV_CORPUS_VERSES[index] || null;
}

async function openSingleKjvVerse(entry, disposition = 'currentTab') {
  if (!Array.isArray(entry) || entry.length < 3) return false;
  const book = bookData.find(b => Number(b.bookNumber) === Number(entry[0]));
  const chapter = Number(entry[1]);
  const verse = Number(entry[2]);
  if (!book || !Number.isInteger(chapter) || !Number.isInteger(verse)) return false;
  const url = 'https://www.blueletterbible.org/kjv/' + book.urlKey + '/' + chapter + '/' + verse + '/';
  if (disposition === 'newForegroundTab') {
    await openBlbDestination(url, true, true);
  } else if (disposition === 'newBackgroundTab') {
    await openBlbDestination(url, false, false);
  } else {
    await chrome.tabs.update({url});
  }
  return true;
}

async function handleBCommand(text, disposition = 'currentTab') {
  // Bind every delayed Study capture from this command to the recording that
  // was active when the command arrived. The one-key read runs alongside the
  // Suite-enabled check so it adds no serial storage wait to command handling.
  const [suiteEnabled, studyCaptureState] = await Promise.all([
    isSuiteEnabled(),
    chrome.storage.local.get({currentStudySessionId:null})
  ]);
  if (!suiteEnabled) return;
  const expectedStudySessionId = String(studyCaptureState.currentStudySessionId || '');
  const t=normalizeBibleInput(text), low=t.toLowerCase();
  if (!t) { redirectToHomepage(); return; }

  // `vN` and `v(n)` select the nth verse of every Bible chapter. Optional angle
  // brackets are accepted too, so `b v23`, `b v(23)`, and `b <v(23)>` work.
  const nthVerseMatch = low.match(/^<?v\s*(?:\(\s*(\d+)\s*\)|(\d+))>?$/i);
  if (nthVerseMatch) {
    const verseNumber = Number(nthVerseMatch[1] || nthVerseMatch[2]);
    if (!Number.isSafeInteger(verseNumber) || verseNumber < 1) return;

    const matches = [];
    for (const book of bookData) {
      for (let chapterIndex = 0; chapterIndex < book.verses.length; chapterIndex++) {
        if (Number(book.verses[chapterIndex]) < verseNumber) continue;
        matches.push({
          bookNumber:Number(book.bookNumber),
          chapter:chapterIndex + 1,
          verse:verseNumber,
          book:book.name,
          from:verseNumber,
          to:verseNumber,
          version:'kjv'
        });
      }
    }

    // Capture the omnibox's originating tab before opening any MultiVerse
    // batches. Reuse it for batch one when possible, so a new/blank command
    // tab is not stranded beside the results.
    let originatingTab = null;
    if (disposition === 'currentTab') {
      try {
        const activeTabs = await chrome.tabs.query({active:true, lastFocusedWindow:true});
        originatingTab = activeTabs[0] || null;
      } catch (_) {}
    }

    if (matches.length === 1) {
      await openSingleKjvVerse(
        [matches[0].bookNumber, matches[0].chapter, matches[0].verse],
        disposition
      );
    } else if (matches.length > 1) {
      // This is an ordinary Bible-reference MultiVerse request, not a
      // case-sensitive corpus search. Use the shared verse-aware opener so
      // every entry point observes the same 200-verse batching invariant.
      const result = await openBlbMultiVerseRefs(matches, disposition !== 'newBackgroundTab', {
        preferredTabId: originatingTab?.id
      });
      if (!result?.ok) {
        redirectToHomepage();
      } else if (
        originatingTab &&
        Number.isInteger(originatingTab.id) &&
        !((result.tabIds || []).includes(originatingTab.id)) &&
        /^(?:about:blank|chrome:\/\/newtab\/?|brave:\/\/newtab\/?)(?:[?#].*)?$/i.test(
          String(originatingTab.url || originatingTab.pendingUrl || '')
        )
      ) {
        // If an already-open matching MultiVerse batch was reused instead of
        // the origin tab, close only the otherwise-empty command-launcher tab.
        try { await chrome.tabs.remove(originatingTab.id); } catch (_) {}
      }
    } else {
      // Keep the omnibox contract consistent: a valid Suite command with no
      // matching result falls back to the Blue Letter Bible home page.
      redirectToHomepage();
    }
    await recordStudySearchTerm(t, expectedStudySessionId);
    return;
  }

  // Bare book commands are resolved directly by the Suite. This preserves
  // the intended `b 1`-`b 66` and `b <bookkey>` behavior instead of letting
  // the generic reference/search parser treat them as ordinary searches.
  // A bare book opens its first chapter in BLB KJV; chapter/verse commands
  // continue through the normal reference resolver below.
  const bareBook = bookData.find(b => {
    const keys = new Set([
      String(b.bookNumber || ''),
      String(b.name || '').toLowerCase(),
      String(b.urlKey || '').toLowerCase(),
      ...(b.aliases || []).map(a => String(a).toLowerCase())
    ]);
    return keys.has(low);
  });
  if (bareBook) {
    // Explicit `b <book>` commands intentionally open a fresh BLB book tab.
    // The tab in which the omnibox command was entered is only a command
    // launcher, so close it after the new book tab has been created. This is
    // deliberately separate from Double-Click / Alt+B, which reuse an
    // existing matching book tab.
    let commandTab = null;
    try {
      const activeTabs = await chrome.tabs.query({active:true, lastFocusedWindow:true});
      commandTab = activeTabs[0] || null;
    } catch (_) {}

    await openBlbBook(bareBook.bookNumber, {
      activeIfNew:true,
      activateExisting:false,
      forceNew:true
    });

    if (commandTab && Number.isInteger(commandTab.id)) {
      try { await chrome.tabs.remove(commandTab.id); } catch (_) {}
    }

    await recordStudySearchTerm(t, expectedStudySessionId);
    return;
  }

  const g=low.match(/^(g|h)\s*(\d+)(\.?)$/);
  if (g) {
    const n=Number(g[2]);
    if (g[3]===".") chrome.tabs.update({url:`${BLB_SEARCH_URL}?Criteria=${g[1]}${g[2]}`});
    else if ((g[1]==="g" && n<=5624) || (g[1]==="h" && n<=8674))
      chrome.tabs.update({url:`${BLB_HOME_URL}lexicon/${g[1]}${g[2]}/kjv/${g[1]==="g"?"tr":"wlc"}/0-1/`});
    else redirectToHomepage();
    await recordStudyStrong(`${g[1]}${g[2]}`, expectedStudySessionId);
    return;
  }

  // Quoted text is always a literal search phrase. Do not let any word
  // inside the quotes (for example "is" -> Isaiah) be interpreted as a
  // Bible-book command. This applies to both single and double quotes.
  const quotedMatch = t.match(/^[\s]*([\"\']).*\1[\s]*$/);
  if (quotedMatch) {
    const phrase = t.replace(/^[\s]*([\"\'])|([\"\'])[\s]*$/g, "").trim();
    if (phrase) {
      // Quoting means literal phrase semantics, but it must not bypass the
      // exact single-result optimization. A quoted phrase with exactly one
      // KJV verse match opens that verse directly; multiple/zero matches keep
      // the established native BLB quoted-search behavior.
      // Multi-word exact phrase matching scans only the normalized verse
      // entries. Defer the larger word→verse index unless this is a single word.
      if (/\s/.test(normalizeOmniboxSearchPhrase(phrase))) {
        await ensureKjvVerseEntriesLoaded();
      } else {
        await ensureKjvVerseCorpusLoaded();
      }
      const singleMatch = findSingleKjvPhraseMatch(phrase);
      if (singleMatch) {
        await openSingleKjvVerse(singleMatch, 'currentTab');
      } else {
        chrome.tabs.update({url:`${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(phrase).replace(/%20/g,"+")}`});
      }
      await recordStudySearchTerm(t, expectedStudySessionId);
      return;
    }
  }

  if (low.endsWith(".")) {
    const b=findBestBookMatch(parseInput(low.slice(0,-1)));
    if (b) {
      chrome.tabs.update({url:`${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(b.name).replace(/%20/g,"+")}`});
      await recordStudySearchTerm(t, expectedStudySessionId); return;
    }
  }

  // KJV is the default. If the user explicitly places a recognized BLB
  // version code at the very end of a Bible-reference command, use that
  // version instead. The version is deliberately parsed only at the end so
  // ordinary search words cannot accidentally become translation commands.
  const versionCodes = new Set([
    "kjv","nlt","niv","esv","nasb","nkjv","amp","csb","hcsb",
    "asv","ylt","darby","web","webus","gnt","gnb","msg","net",
    "nrsva","nrsv","rsv","rsvce","ceb","cev","ncv","nheb","hcsb",
    "isv","nasb95","nasb77","lsb","lamsa","brenton","jub","akjv",
    "kj2000","mev","tlb","voice","ampc","nltse","nivuk","nkjvuk"
  ]);
  let referenceText = t;
  let requestedVersion = "kjv";
  const trailingVersion = t.match(/\s+([a-z][a-z0-9-]*)\s*$/i);
  if (trailingVersion && versionCodes.has(trailingVersion[1].toLowerCase())) {
    requestedVersion = trailingVersion[1].toLowerCase();
    referenceText = t.slice(0, trailingVersion.index).trim();
  }

  const parsed=parseInput(referenceText), book=findBestBookMatch(parsed);
  await recordStudyEntry(t,book,parsed,requestedVersion,expectedStudySessionId);

  if (book) {
    let ch=parsed.chapter, from=parsed.fromVerse, to=parsed.toVerse;

    // Omnibox references share verse-boundary normalization with redirects,
    // but malformed chapters and descending ranges must not be silently
    // rewritten. Verse zero is the one intentional lower-bound normalization.
    if (ch != null) {
      const numericChapter = Number(ch);
      if (!Number.isInteger(numericChapter) || numericChapter < 1) return;
      if (from != null && (!Number.isInteger(Number(from)) || Number(from) < 0)) return;
      if (to != null && (!Number.isInteger(Number(to)) || Number(to) < Number(from))) return;
    }

    if (ch == null && [book.name,book.urlKey,book.bookNumber,...(book.aliases||[])].includes(low)) {
      // Bare book input is always a book navigation command. Vocabulary overlap
      // (for example Psalms) must never turn a complete book name into search.
      await openBlbBook(book.bookNumber, {activeIfNew:true, activateExisting:true});
      return;
    }

    const resolved = resolveBibleReference(book.name, ch, from, to);
    if (resolved) {
      // Omnibox reference commands navigate to the normal KJV passage only.
      // A trailing translation code is accepted for backwards-compatible
      // reference parsing, but must not activate BLB's Parallel Bible pane.
      chrome.tabs.update({url:resolved.url});
      return;
    }
  }

  const hasBooleanOperators = hasUnquotedBooleanOperator(t);
  const normalizedOmniboxPhrase = normalizeOmniboxSearchPhrase(t);
  if (!hasBooleanOperators) {
    // Multi-word exact phrase matching needs the verse corpus, not the
    // word→verse postings. Keep that additional index deferred on direct hits.
    if (/\s/.test(normalizedOmniboxPhrase)) {
      await ensureKjvVerseEntriesLoaded();
    } else {
      await ensureKjvVerseCorpusLoaded();
    }
  }
  const singleKjvMatch = hasBooleanOperators ? null : findSingleKjvPhraseMatch(t);
  if (singleKjvMatch) {
    if (await openSingleKjvVerse(singleKjvMatch)) {
      await recordStudySearchTerm(t, expectedStudySessionId);
      return;
    }
  }

  // Only the fallback word-intersection resolver needs the word→verse index.
  // Load it after the exact multi-word phrase fast path has had a chance to return.
  if (!hasBooleanOperators) await ensureKjvWordVerseIndexLoaded();
  const singleKjvWordMatch = hasBooleanOperators ? null : findSingleKjvWordIntersectionMatch(t);
  if (singleKjvWordMatch) {
    if (await openSingleKjvVerse(singleKjvWordMatch)) {
      await recordStudySearchTerm(t, expectedStudySessionId);
      return;
    }
  }

  if (/^\d/.test(t)) { redirectToHomepage(); return; }

  // If the input is not a Bible reference and is obviously scrambled/gibberish,
  // perform the requested safe fallback search instead of sending meaningless
  // text to BLB.
  if (isObviouslyGibberishQuery(t)) {
    chrome.tabs.update({url:`${BLB_SEARCH_URL}?Criteria=Lord+Jesus+Christ`});
    return;
  }

  const f=parseSearchInputForFallback(t);
  const encoded=f.searchCriteria ? encodeURIComponent(f.searchCriteria).replace(/%20/g,"+") : "";
  if (!encoded && f.searchBookNumber===null && f.searchCsr===null) { redirectToHomepage(); return; }
  let url=`${BLB_SEARCH_URL}?Criteria=${encoded}`;
  if (f.searchCsr!==null) url += `&csr=${f.searchCsr}#s=s_primary_0_1`;
  else if (f.searchBookNumber!==null) url += `#s=s_primary_${f.searchBookNumber}_1`;
  chrome.tabs.update({url});
}



function caseSensitiveNativeSearchUrl(query) {
  const q = String(query || '').trim();
  let url = `${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(q).replace(/%20/g,"+")}`;
  return url;
}

function openCaseSensitiveNativeSearch(query, disposition = 'currentTab') {
  const url = caseSensitiveNativeSearchUrl(query);
  if (disposition === 'newForegroundTab') return openBlbDestination(url, true, true);
  if (disposition === 'newBackgroundTab') return openBlbDestination(url, false, false);
  return chrome.tabs.update({url});
}

let kjvCaseSensitiveWordsLoadPromise = null;
let kjvOriginalCaseCorpusLoadPromise = null;
let kjvPhraseIndexLoadPromise = null;
let kjvVerseEntriesLoadPromise = null;
let kjvWordVerseIndexLoadPromise = null;

async function fetchPackagedJsonAssignment(filename, assignment, terminator, allowTrailingObjectComma = false) {
  const response = await fetch(chrome.runtime.getURL(filename));
  if (!response.ok) {
    throw new Error('Unable to fetch packaged KJV search data ' + filename + ': HTTP ' + response.status);
  }
  const source = await response.text();
  const start = source.indexOf(assignment);
  // Match the build-time generator: terminator text can legitimately occur
  // inside a quoted phrase in the generated JavaScript payload, so the final
  // terminator is the assignment boundary.
  const end = source.lastIndexOf(terminator || ';');
  if (start < 0 || end < start + assignment.length) {
    throw new Error('Packaged KJV search data has an unexpected format: ' + filename);
  }
  const json = source.slice(start + assignment.length, end).trim();
  // Generated object indexes may use a JavaScript trailing comma even though
  // the payload is parsed as JSON. Normalize only the final object-entry comma.
  return JSON.parse(allowTrailingObjectComma ? json.replace(/,(\s*})$/, '$1') : json);
}

async function fetchPackagedGzipJson(filename) {
  const fallbackAssignments = {
    'kjv-corpus-verses.json.gz': ['kjv-corpus-verses.js', 'const KJV_CORPUS_VERSES = ', ';'],
    'kjv-corpus-word-verse-index.json.gz': ['kjv-corpus-word-verse-index.js', 'const KJV_CORPUS_WORD_VERSE_INDEX = Object.fromEntries(', ');'],
    'kjv-corpus-phrase-index.json.gz': ['kjv-corpus-phrase-index.js', 'const KJV_CORPUS_PHRASE_INDEX = Object.freeze(', ');', true]
  };
  const fallback = fallbackAssignments[filename];
  const loadOriginalData = async cause => {
    if (!fallback) throw cause;
    try {
      return await fetchPackagedJsonAssignment(fallback[0], fallback[1], fallback[2], fallback[3]);
    } catch (fallbackError) {
      throw new Error(
        'Unable to load compressed packaged KJV data ' + filename
        + ' (' + String(cause) + '); original-data fallback also failed: '
        + String(fallbackError)
      );
    }
  };

  try {
    const response = await fetch(chrome.runtime.getURL(filename));
    if (!response.ok || !response.body) {
      throw new Error('Unable to fetch compressed packaged KJV data ' + filename + ': HTTP ' + response.status);
    }
    if (typeof DecompressionStream !== 'function') {
      return loadOriginalData(new Error('DecompressionStream is unavailable'));
    }
    const decompressed = response.body.pipeThrough(new DecompressionStream('gzip'));
    return await new Response(decompressed).json();
  } catch (error) {
    // Recover from every compressed-sidecar failure, not only a rejected fetch:
    // HTTP errors, missing bodies, unavailable decompression, corrupt gzip,
    // and invalid JSON can all prevent the generated asset from loading.
    return loadOriginalData(error);
  }
}

async function ensureKjvVerseEntriesLoaded() {
  // Short, exact whitelist phrases can be verified against the normalized
  // verse corpus alone. Keep the larger word→verse index out of that first use.
  if (Array.isArray(self.KJV_CORPUS_VERSES)) return;
  if (!kjvVerseEntriesLoadPromise) {
    kjvVerseEntriesLoadPromise = (async () => {
      const verseEntries = await fetchPackagedGzipJson('kjv-corpus-verses.json.gz');
      if (!Array.isArray(verseEntries) || verseEntries.length !== 31102) {
        throw new Error('The compressed normalized KJV verse corpus is empty or invalid');
      }
      self.KJV_CORPUS_VERSES = verseEntries;
    })().catch(error => {
      kjvVerseEntriesLoadPromise = null;
      throw error;
    });
  }
  await kjvVerseEntriesLoadPromise;
}

async function ensureKjvWordVerseIndexLoaded() {
  // The compact word→verse index is still loaded before every path that uses
  // indexed candidate resolution. Only the separately verified short-phrase
  // fast path is permitted to operate without it.
  if (self.KJV_CORPUS_WORD_VERSE_INDEX
      && typeof self.KJV_CORPUS_WORD_VERSE_INDEX === 'object') return;
  if (!kjvWordVerseIndexLoadPromise) {
    kjvWordVerseIndexLoadPromise = (async () => {
      const wordVerseEntries = await fetchPackagedGzipJson('kjv-corpus-word-verse-index.json.gz');
      if (!Array.isArray(wordVerseEntries) || !wordVerseEntries.length) {
        throw new Error('The compressed KJV word-to-verse index is empty or invalid');
      }
      const wordVerseIndex = Object.fromEntries(wordVerseEntries);
      if (!wordVerseIndex || typeof wordVerseIndex !== 'object'
          || !Object.keys(wordVerseIndex).length) {
        throw new Error('The compressed KJV word-to-verse index could not be constructed');
      }
      self.KJV_CORPUS_WORD_VERSE_INDEX = wordVerseIndex;
    })().catch(error => {
      kjvWordVerseIndexLoadPromise = null;
      throw error;
    });
  }
  await kjvWordVerseIndexLoadPromise;
}

async function ensureKjvVerseCorpusLoaded() {
  await Promise.all([
    ensureKjvVerseEntriesLoaded(),
    ensureKjvWordVerseIndexLoaded()
  ]);
}
async function ensureKjvPhraseIndexLoaded() {
  // The generated phrase candidate index is needed only for multi-word KJV
  // phrase classification. Keep it out of worker startup and direct-reference
  // / book-only / single-word selection paths.
  if (KJV_CORPUS_PHRASE_INDEX && typeof KJV_CORPUS_PHRASE_INDEX === 'object') return;
  if (!kjvPhraseIndexLoadPromise) {
    kjvPhraseIndexLoadPromise = (async () => {
      const index = await fetchPackagedGzipJson('kjv-corpus-phrase-index.json.gz');
      if (!index || typeof index !== 'object' || Array.isArray(index) || !Object.keys(index).length) {
        throw new Error('The packaged KJV phrase candidate index is empty or invalid');
      }
      KJV_CORPUS_PHRASE_INDEX = Object.freeze(index);
    })().catch(error => {
      kjvPhraseIndexLoadPromise = null;
      throw error;
    });
  }
  await kjvPhraseIndexLoadPromise;
}

async function ensureKjvCaseSensitiveWordsLoaded() {
  // This small routing set is consulted only by explicit `b cs` commands.
  // Keep it out of ordinary worker startup and load it before local routing.
  if (typeof KJV_CASE_SENSITIVE_WORDS !== 'undefined') return;
  if (!kjvCaseSensitiveWordsLoadPromise) {
    kjvCaseSensitiveWordsLoadPromise = (async () => {
      const words = await fetchPackagedJsonAssignment(
        'kjv-case-sensitive-words.js',
        'const KJV_CASE_SENSITIVE_WORDS = new Set(',
        ');\nif (typeof self'
      );
      if (!Array.isArray(words) || !words.length) {
        throw new Error('The packaged case-sensitive KJV word set is empty or invalid');
      }
      self.KJV_CASE_SENSITIVE_WORDS = new Set(words);
    })().catch(error => {
      kjvCaseSensitiveWordsLoadPromise = null;
      throw error;
    });
  }
  await kjvCaseSensitiveWordsLoadPromise;
}

async function ensureKjvOriginalCaseCorpusLoaded() {
  // The 4.5 MB original-case corpus and its compact verse index are needed
  // only by explicit `b cs` searches that pass the local-routing gate.
  // Fetch packaged classic-script resources as data; never evaluate JS.
  if (typeof KJV_CORPUS_ORIGINAL_CASE !== 'undefined'
      && typeof KJV_CORPUS_CASE_VERSE_INDEX !== 'undefined') return;
  if (!kjvOriginalCaseCorpusLoadPromise) {
    kjvOriginalCaseCorpusLoadPromise = (async () => {
      const [corpus, index] = await Promise.all([
        fetchPackagedJsonAssignment(
          'kjv-corpus-original-case.js',
          'const KJV_CORPUS_ORIGINAL_CASE = ',
          ';\nif (typeof self'
        ),
        fetchPackagedJsonAssignment(
          'kjv-corpus-case-verse-index.js',
          'const KJV_CORPUS_CASE_VERSE_INDEX = ',
          null
        )
      ]);
      if (!Array.isArray(corpus) || !corpus.length) {
        throw new Error('The packaged original-case KJV corpus is empty or invalid');
      }
      if (!index || typeof index !== 'object' || Array.isArray(index) || !Object.keys(index).length) {
        throw new Error('The packaged case-sensitive KJV verse index is empty or invalid');
      }
      self.KJV_CORPUS_ORIGINAL_CASE = corpus;
      self.KJV_CORPUS_CASE_VERSE_INDEX = index;
    })().catch(error => {
      kjvOriginalCaseCorpusLoadPromise = null;
      throw error;
    });
  }
  await kjvOriginalCaseCorpusLoadPromise;
}

async function handleCaseSensitiveBCommand(queryText, disposition = 'currentTab') {
  // Capture the tab in which the omnibox command was entered before async
  // search work begins. The shared batch manager uses it for batch one only.
  let originatingTabId = null;
  if (disposition === 'currentTab') {
    try {
      const activeTabs = await chrome.tabs.query({active:true, lastFocusedWindow:true});
      originatingTabId = activeTabs.find(tab => Number.isInteger(tab.id))?.id ?? null;
    } catch (_) {}
  }
  // Apply the same quote-aware Boolean normalization used by ordinary `b`
  // searches. Keep the raw quoted text intact so operators inside a quoted
  // phrase do not become Boolean syntax.
  const rawQuery = String(queryText || '').replace(/^cs\s+/i, '').trim();
  const normalizedRawQuery = normalizeBooleanOperatorsOutsideQuotes(rawQuery);
  const parsed = BLBCaseSensitiveCore.parseCaseSensitiveQuery('cs ' + normalizedRawQuery);
  if (!parsed || !parsed.words.length) return false;

  // Boolean expressions belong to BLB's native search engine, not the local
  // exact-case KJV corpus matcher. Send the normalized query to native BLB
  // before local case-sensitive routing can treat AND/OR/NOT as search words.
  if (hasUnquotedBooleanOperator(normalizedRawQuery)) {
    await openCaseSensitiveNativeSearch(normalizedRawQuery, disposition);
    return true;
  }

  // `b cs` is the only entry point into this routing layer. Ordinary `b ...`
  // never reaches it. `b cs` deliberately has no CSR/range/book-scope syntax;
  // the entire query after `cs` is treated as the search text.
  // Scrambled/mixed capitalization (for example LoRd or lOrD) is not a
  // meaningful KJV capitalization form. Normalize it to uppercase and use
  // native BLB rather than attempting an exact local search that can no-match.
  if (typeof hasScrambledCase === 'function' && hasScrambledCase(parsed.query)) {
    await openCaseSensitiveNativeSearch(parsed.rawQuery.toUpperCase(), disposition);
    return true;
  }

  // Apostrophe-bearing words are not guaranteed to appear in the lowercase
  // case-sensitive routing index as complete possessive tokens. Route them
  // through the exact-case corpus matcher anyway; it scans the original-case
  // corpus for apostrophe queries, preserving distinctions such as LORD's,
  // Lord's, and lord's. Scrambled capitalization is still rejected above.
  const hasApostrophe = /['’]/.test(parsed.query);
  if (!hasApostrophe) {
    await ensureKjvCaseSensitiveWordsLoaded();
    if (!shouldUseCaseSensitiveRouting(parsed.query)) {
      await openCaseSensitiveNativeSearch(parsed.rawQuery, disposition);
      return true;
    }
  }

  await ensureKjvOriginalCaseCorpusLoaded();
  const matches = BLBCaseSensitiveCore.searchCaseSensitiveCorpus(parsed.query, KJV_CORPUS_ORIGINAL_CASE, KJV_CORPUS_CASE_VERSE_INDEX);
  if (!matches.length) {
    // Zero exact-case corpus matches fall back to BLB's native search.
    // Never discard the user's query by redirecting to BLB home.
    await openCaseSensitiveNativeSearch(parsed.rawQuery, disposition);
    return true;
  }

  const refMap=new Map();
  for (const entry of matches) {
    const ref={bookNumber:Number(entry[0]), chapter:Number(entry[1]), verse:Number(entry[2])};
    const key=`${ref.bookNumber}:${ref.chapter}:${ref.verse}`;
    if (Number.isFinite(ref.bookNumber)&&Number.isFinite(ref.chapter)&&Number.isFinite(ref.verse)&&!refMap.has(key)) refMap.set(key,ref);
  }
  const refs=[...refMap.values()].sort((a,b)=>a.bookNumber-b.bookNumber||a.chapter-b.chapter||a.verse-b.verse);
  if (refs.length === 1) {
    await openSingleKjvVerse([refs[0].bookNumber, refs[0].chapter, refs[0].verse], disposition);
    return true;
  }
  // Route case-sensitive matches through the same canonical MultiVerse
  // batch manager used by other reference entry points. URL-only generic
  // matching collapses every MultiVerse.cfm URL to one tab identity, which
  // caused duplicate searches to reuse incorrectly and later batches to be
  // lost. The shared manager keys each batch by its canonical verse set.
  const multiVerseRefs = refs.map(ref => {
    const book = bookData.find(item => Number(item.bookNumber) === Number(ref.bookNumber));
    return {
      book:book?.name || '',
      bookNumber:ref.bookNumber,
      chapter:ref.chapter,
      from:ref.verse,
      to:ref.verse,
      version:'kjv'
    };
  });
  const opened = await openBlbMultiVerseRefs(multiVerseRefs, disposition !== 'newBackgroundTab', {preferredTabId:originatingTabId});
  if (!opened?.ok) {
    console.warn('KJV Scripture Tools: case-sensitive MultiVerse open failed:', { reason:opened?.reason || 'unknown', matchedVerseCount:multiVerseRefs.length, openedVerseCount:Number(opened?.count || 0), expectedBatchCount:Math.ceil(multiVerseRefs.length / BLB_MULTIVERSE_MAX_VERSES), openedBatchCount:Number(opened?.batchCount || 0), failedBatch:opened?.failedBatch ?? null, result:opened });
  } else if (originatingTabId != null && !(opened.tabIds || []).includes(originatingTabId)) {
    // If an existing batch was reused, discard only the otherwise-empty
    // omnibox launcher tab; keep any nonblank page the user had open.
    try {
      const origin = await chrome.tabs.get(originatingTabId);
      if (/^(?:about:blank|chrome:\/\/newtab\/?|brave:\/\/newtab\/?)(?:[?#].*)?$/i.test(String(origin.url || origin.pendingUrl || ''))) {
        await chrome.tabs.remove(originatingTabId);
      }
    } catch (_) {}
  }
  return true;
}

async function handleOmniboxCommand(text, disposition) {
  const normalized=normalizeBibleInput(text);

  // The Study popup shortcut is an omnibox command only. Tutorial Run-command
  // messages use handleBCommand directly and must retain ordinary Bible-search
  // behavior for the word "study".
  if (normalized.toLowerCase() === 'study') {
    if (!(await isSuiteEnabled())) return;
    try {
      await chrome.action.openPopup();
    } catch (error) {
      console.warn("KJV Scripture Tools: unable to open popup from omnibox:", error);
    }
    return;
  }

  // A dedicated prefix opens a single alphabetic-word lookup in Webster's 1828 Dictionary.
  // Bare, multiword, or invalid input safely opens the dictionary homepage.
  const dictMatch = normalized.match(/^dict(?:\s+(.*))?$/i);
  if (dictMatch) {
    const word = String(dictMatch[1] || '').trim();
    const url = /^[A-Za-z]+$/.test(word)
      ? 'https://webstersdictionary1828.com/Dictionary/' + encodeURIComponent(word)
      : 'https://webstersdictionary1828.com/';
    await chrome.tabs.update({url});
    return;
  }

  if (/^cs\s+/i.test(normalized)) {
    const [suiteEnabled, studyCaptureState] = await Promise.all([
      isSuiteEnabled(),
      chrome.storage.local.get({currentStudySessionId:null})
    ]);
    if (!suiteEnabled) return;
    const expectedStudySessionId = String(studyCaptureState.currentStudySessionId || '');
    await recordStudySearchTerm(normalized, expectedStudySessionId);
    await handleCaseSensitiveBCommand(normalized, disposition || 'currentTab');
    return;
  }
  // Existing `b ...` path is deliberately untouched.
  return handleBCommand(text, disposition || 'currentTab');
}
// Guard listener registration so an incomplete extension API surface cannot
// abort evaluation of the entire MV3 service worker.
if (chrome.omnibox && chrome.omnibox.onInputEntered &&
    typeof chrome.omnibox.onInputEntered.addListener === 'function') {
  chrome.omnibox.onInputEntered.addListener(handleOmniboxCommand);
} else {
  console.error('[KJV Scripture Tools] Omnibox API unavailable during service-worker startup; listener was not registered.', {
    hasChrome: typeof chrome !== 'undefined',
    hasOmnibox: Boolean(chrome && chrome.omnibox),
    hasInputEntered: Boolean(chrome && chrome.omnibox && chrome.omnibox.onInputEntered)
  });
}

// Canonicalize BLB destination URLs before checking open tabs. BLB may normalize
// trailing slashes, hashes, or query presentation after navigation, so comparing
// the raw tab.url string can miss an already-open destination and create duplicates.

function canonicalBlbTabKey(url) {
  try {
    const u = new URL(String(url || ''));
    if (!/^https?:$/i.test(u.protocol)) return String(url || '').trim();

    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    let path = u.pathname.replace(/\/+$/, '').toLowerCase() || '/';
    path = path.toLowerCase();

    // BLB Bible destinations are identified by their semantic KJV path.
    // Ignore query/hash additions that BLB may append after navigation.
    const kjv = path.match(/^\/kjv\/([^/]+)\/(\d+)(?:\/(\d+(?:-\d+)?))?(?:\/.*)?$/);
    if (host === BLB_HOSTNAME && kjv) {
      const rawBook = kjv[1].toLowerCase();
      const book = bookData.find(b => String(b.urlKey || '').toLowerCase() === rawBook || String(b.name || '').toLowerCase().replace(/\s+/g,'-') === rawBook);
      const bookKey = book ? String(book.bookNumber) : rawBook;
      const chapter = kjv[2];
      const versePart = kjv[3] || '';
      // Chapter-only and explicit verse-1 destinations for a book must be
      // treated as the same logical BLB destination. This is important for
      // Double-Click/Alt+B/Show on BLB because BLB may normalize /1/1/ to /1/.
      if (!versePart || versePart === '1' || versePart === '1-1') return `blb-kjv|${bookKey}|${chapter}`;
      return `blb-kjv|${bookKey}|${chapter}|${versePart}`;
    }

    // BLB home is one canonical destination regardless of trailing slash,
    // query string, or hash.
    if (host === BLB_HOSTNAME && (path === '/' || path === '')) {
      return 'blb-home';
    }

    // BLB search destinations: normalize the Criteria value while ignoring
    // presentation differences in the URL.
    if (host === BLB_HOSTNAME && path === '/search/search.cfm') {
      const criteria = (u.searchParams.get('Criteria') || '').trim().toLowerCase();
      return `blb-search|${criteria}`;
    }

    return `${host}${path}`;
  } catch (_) {
    return String(url || '').trim().replace(/\/+$/, '').toLowerCase();
  }
}

// Central BLB tab manager state. Every extension-created BLB tab goes through
// this layer so duplicate handling is generic rather than tied to a particular
// button, command, or event.
const pendingBlbDestinations = new Map();
// Stable logical registry for BLB tabs. This catches newly-created tabs while
// Chrome is still navigating and tab.url/pendingUrl has not settled.
const blbLogicalTabRegistry = new Map();

// Extension-created BLB tabs that are intentionally allowed to be new (for
// example an explicit bare-book `b 19` command). This is deliberately scoped
// to tab IDs so the generic deduplicator never interferes with tabs the user
// opened manually.
const intentionalNewBlbTabs = new Set();

// Keep source-tab removal cleanup from racing the serialized state migration
// started by tabs.onReplaced. The count handles duplicate overlapping events.
const pendingReplacementSourceTabCounts = new Map();

// Serialize complete replacement migrations, not just individual storage writes.
// Otherwise a later B→C replacement can overtake a transient A→B retry.
let pendingReplacementMigrationQueue = Promise.resolve();

// A destination needs at most one replacement-triggered activation per tab lifetime.
const replacementActivatedTabIds = new Set();

// Serialize the final BLB tab-creation operation. This is deliberately below
// the feature/event layer: even if two independent callers ask to open the
// same BLB destination at nearly the same time, only one caller is allowed to
// perform the query/create decision at a time. This prevents duplicate tabs
// without requiring button-, context-menu-, Alt+B-, or Double-Click-specific
// guards.
let blbTabCreationQueue = Promise.resolve();

// Last-line request deduplication for selection-open commands. This sits at
// the message boundary, below all UI/event sources, so if Chrome delivers the
// same Show on BLB request twice (for example from overlapping content-script
// instances), only the first request is allowed into the opening pipeline.
// Repeating the same action after a short pause is still allowed.
const recentSelectionOpenRequests = new Map();
const SELECTION_OPEN_DEDUP_MS = 1200;
const SELECTION_OPEN_DEDUP_RETENTION_MS = 5000;
const SELECTION_OPEN_DEDUP_MAX_ENTRIES = 256;
let lastSelectionOpenDedupPruneAt = 0;

function shouldAcceptSelectionOpenRequest(tabId, text, requestId = '', documentId = '') {
  const normalizedRequestId = String(requestId || '').trim();
  const normalizedDocumentId = String(documentId || '').trim();
  // Request IDs are generated independently inside each content-script
  // instance. Scope them to the originating tab and document so simultaneous
  // actions in different tabs (or after a same-tab navigation) cannot suppress
  // one another, while duplicate delivery from the same document is coalesced.
  const senderIdentity = `${Number.isInteger(tabId) ? tabId : 'no-tab'}|${normalizedDocumentId || 'no-document'}`;
  const key = normalizedRequestId
    ? `request|${senderIdentity}|${normalizedRequestId}`
    : `${senderIdentity}|${String(text || '').trim().replace(/\s+/g, ' ').toLowerCase()}`;
  const now = Date.now();
  const previous = recentSelectionOpenRequests.get(key) || 0;
  if (now - previous < SELECTION_OPEN_DEDUP_MS) return false;
  recentSelectionOpenRequests.set(key, now);

  // Keep the hot path constant-time. Pruning the whole map on every selection
  // added avoidable work to every Show on BLB request; prune periodically and
  // enforce a hard bound for bursts of unique selections.
  if (now - lastSelectionOpenDedupPruneAt >= SELECTION_OPEN_DEDUP_RETENTION_MS
      || recentSelectionOpenRequests.size > SELECTION_OPEN_DEDUP_MAX_ENTRIES) {
    lastSelectionOpenDedupPruneAt = now;
    for (const [entryKey, timestamp] of recentSelectionOpenRequests) {
      if (now - timestamp > SELECTION_OPEN_DEDUP_RETENTION_MS) {
        recentSelectionOpenRequests.delete(entryKey);
      }
    }
    while (recentSelectionOpenRequests.size > SELECTION_OPEN_DEDUP_MAX_ENTRIES) {
      const oldestKey = recentSelectionOpenRequests.keys().next().value;
      if (oldestKey === undefined) break;
      recentSelectionOpenRequests.delete(oldestKey);
    }
  }
  return true;
}

function enqueueBlbTabCreation(operation) {
  const run = blbTabCreationQueue.then(operation, operation);
  blbTabCreationQueue = run.catch(() => {});
  return run;
}

async function getLiveTabById(tabId) {
  if (!Number.isInteger(tabId)) return null;
  try { return await chrome.tabs.get(tabId); } catch (_) { return null; }
}

function rememberBlbTab(key, tabId) {
  if (key && Number.isInteger(tabId)) blbLogicalTabRegistry.set(key, tabId);
}

function forgetBlbTab(tabId) {
  for (const [key, id] of blbLogicalTabRegistry) {
    if (id === tabId) blbLogicalTabRegistry.delete(key);
  }
}

async function createBlbTabGeneric(url, active = true, {forceNew = false} = {}) {
  const target = String(url || '');
  const key = canonicalBlbTabKey(target);

  // Fast path for Show on BLB / Alt+B / context-menu opens. Identical
  // in-flight requests are already coalesced by pendingBlbDestinations, and
  // the registry remembers extension-created tabs. Avoid a global tabs.query()
  // and post-create duplicate scan on the latency-sensitive path.
  if (!forceNew) {
    const rememberedId = blbLogicalTabRegistry.get(key);
    const remembered = await getLiveTabById(rememberedId);
    const rememberedUrl = String(remembered?.pendingUrl || remembered?.url || '');
    let rememberedIsBlbTab = false;
    try {
      const rememberedOrigin = new URL(rememberedUrl);
      rememberedIsBlbTab = /^https?:$/i.test(rememberedOrigin.protocol) &&
        rememberedOrigin.hostname.toLowerCase().replace(/^www\./, '') === BLB_HOSTNAME;
    } catch (_) {}
    // BLB may redirect an extension-opened URL to a different BLB path (for
    // example preSearch.cfm to search.cfm). Keep reusing the remembered tab
    // across that same-site redirect, but reject a tab the user has navigated
    // away from BLB entirely.
    if (remembered?.id != null && rememberedIsBlbTab) {
      return {tab: remembered, reused: true};
    }
    if (rememberedId != null) blbLogicalTabRegistry.delete(key);

    // Service workers can be suspended between two user invocations, so the
    // in-memory registry is not sufficient for durable tab reuse. Recover the
    // matching extension destination from the live browser tab list before
    // creating another BLB tab. This is especially important for Criteria
    // searches, where the same query may be invoked minutes apart.
    try {
      // BLB destinations are the only URLs handled by this tab manager.
      // Query only BLB tabs instead of every browser tab; this keeps the
      // latency-sensitive Show on BLB/right-click/Alt+B path independent of
      // unrelated tabs the user has open.
      const liveTabs = await chrome.tabs.query({url:'https://www.blueletterbible.org/*'});
      const existing = liveTabs.find(t => canonicalBlbTabKey(t?.pendingUrl || t?.url || '') === key);
      if (existing?.id != null) {
        rememberBlbTab(key, existing.id);
        return {tab: existing, reused: true};
      }
    } catch (_) {}
  }

  // chrome.tabs.create returns as soon as the tab exists; it does not wait for
  // BLB to finish loading. Activate/create immediately so the user sees the
  // result tab with the least possible latency.
  const created = await chrome.tabs.create({url:target, active:!!active});
  if (created?.id != null) {
    if (forceNew) intentionalNewBlbTabs.add(created.id);
    else rememberBlbTab(key, created.id);
  }
  return {tab: created, reused: false};
}


async function runReplacementStateMigration(operation, stateLabel) {
  try {
    await operation();
  } catch (error) {
    console.warn(`KJV Scripture Tools replacement ${stateLabel} migration failed; retrying:`, String(error));
    await operation();
  }
}

async function performReplacementTabIdentityMigration(addedTabId, removedTabId) {
  if (!Number.isInteger(addedTabId) || !Number.isInteger(removedTabId) || addedTabId === removedTabId) return;
  pendingReplacementSourceTabCounts.set(removedTabId,
    (pendingReplacementSourceTabCounts.get(removedTabId) || 0) + 1);
  try {

  // Chrome can replace a prerendered tab without following the ordinary
  // onRemoved lifecycle. Preserve extension-owned destination identities under
  // the surviving tab ID so the next user action reuses the same destination.
  for (const [key, id] of blbLogicalTabRegistry) {
    if (id !== removedTabId) continue;
    blbLogicalTabRegistry.set(key, addedTabId);
  }
  if (intentionalNewBlbTabs.delete(removedTabId)) intentionalNewBlbTabs.add(addedTabId);
  for (const [key, id] of scriptTaggerDestinationTabs) {
    if (id === removedTabId) scriptTaggerDestinationTabs.set(key, addedTabId);
  }

  await runReplacementStateMigration(() => updateTrackedMultiVerseTabs(map => {
    const previous = map[String(removedTabId)];
    if (previous && !map[String(addedTabId)]) map[String(addedTabId)] = previous;
    delete map[String(removedTabId)];
  }), 'tracked MultiVerse state');
  await runReplacementStateMigration(() => updatePendingMultiVerseRefsByTab(map => {
    const previous = map[String(removedTabId)];
    if (Array.isArray(previous)) {
      const current = Array.isArray(map[String(addedTabId)]) ? map[String(addedTabId)] : [];
      // References are identified by their Bible coordinates, not object
      // property insertion order or incidental extra fields. Keep the
      // destination copy when both tabs already contain the same reference.
      const referenceKey = ref => {
        if (!ref || typeof ref !== 'object') return JSON.stringify(ref);
        return JSON.stringify([
          Number(ref.bookNumber),
          Number(ref.chapter),
          ref.from == null ? null : Number(ref.from),
          ref.to == null ? null : Number(ref.to),
          String(ref.version || 'kjv').trim().toLowerCase()
        ]);
      };
      const seen = new Set(current.map(referenceKey));
      map[String(addedTabId)] = [...current, ...previous.filter(ref => {
        const key = referenceKey(ref);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })];
    }
    delete map[String(removedTabId)];
  }), 'pending MultiVerse references');

  // The replacement can close while the two serialized storage migrations
  // are in flight. Its onRemoved cleanup may run between those queues, so
  // recheck liveness after both migrations and remove any state that landed
  // on an already-closed destination.
  const liveReplacement = await getLiveTabById(addedTabId);
  if (!liveReplacement) {
    // A closed intermediate destination may already be the source of a
    // queued replacement (A→B→C). Preserve its migrated state until that
    // downstream step consumes it; only terminal closed destinations are
    // eligible for cleanup here.
    if (!pendingReplacementSourceTabCounts.has(addedTabId)) {
      forgetBlbTab(addedTabId);
      intentionalNewBlbTabs.delete(addedTabId);
      for (const [key, id] of scriptTaggerDestinationTabs) {
        if (id === addedTabId) scriptTaggerDestinationTabs.delete(key);
      }
      await clearTrackedMultiVerseTab(addedTabId);
      await updatePendingMultiVerseRefsByTab(map => {
        delete map[String(addedTabId)];
      });
    }
    return;
  }

  // Multiple replacement events can converge on one destination. Only the
  // first migration performs recovery; later queued events must not repeat
  // the same content-script activation.
  if (!replacementActivatedTabIds.has(addedTabId)) {
    replacementActivatedTabIds.add(addedTabId);
    try {
      const tab = await chrome.tabs.get(addedTabId);
      if (!isHttpPageUrl(tab?.url)) {
        replacementActivatedTabIds.delete(addedTabId);
        return;
      }
      const data = await chrome.storage.local.get({
        masterEnabled:true,
        pageSelectionButtonSites:{},
        doubleClickBlbSites:{},
        redirectEnabled:false
      });
      if (data.masterEnabled === false ||
          !(await shouldInjectContentScriptForTab(tab, data))) {
        replacementActivatedTabIds.delete(addedTabId);
        return;
      }
      const activated = await ensureContentScriptInTabWithRetry(addedTabId);
      if (!activated) replacementActivatedTabIds.delete(addedTabId);
    } catch (error) {
      replacementActivatedTabIds.delete(addedTabId);
      if (!isTabUnavailableError(error)) {
        console.warn('KJV Scripture Tools replaced-tab content-script recovery failed:', String(error));
      }
    }
  }
  } finally {
    const remaining = (pendingReplacementSourceTabCounts.get(removedTabId) || 1) - 1;
    if (remaining > 0) pendingReplacementSourceTabCounts.set(removedTabId, remaining);
    else pendingReplacementSourceTabCounts.delete(removedTabId);
  }
}


// Count queued work immediately so onRemoved cannot erase an intermediate
// source while its replacement is waiting behind an earlier migration.
function handleReplacedTabIdentity(addedTabId, removedTabId) {
  if (!Number.isInteger(addedTabId) || !Number.isInteger(removedTabId) || addedTabId === removedTabId) {
    return Promise.resolve();
  }
  pendingReplacementSourceTabCounts.set(removedTabId,
    (pendingReplacementSourceTabCounts.get(removedTabId) || 0) + 1);
  const run = pendingReplacementMigrationQueue.then(
    () => performReplacementTabIdentityMigration(addedTabId, removedTabId),
    () => performReplacementTabIdentityMigration(addedTabId, removedTabId)
  );
  pendingReplacementMigrationQueue = run.catch(() => {});
  return run.finally(() => {
    const remaining = (pendingReplacementSourceTabCounts.get(removedTabId) || 1) - 1;
    if (remaining > 0) pendingReplacementSourceTabCounts.set(removedTabId, remaining);
    else pendingReplacementSourceTabCounts.delete(removedTabId);
  });
}

chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  handleReplacedTabIdentity(addedTabId, removedTabId).catch(error => {
    console.warn('KJV Scripture Tools replaced-tab identity migration failed:', String(error));
  });
});

chrome.tabs.onRemoved.addListener(tabId => {
  replacementActivatedTabIds.delete(tabId);
  // A source tab may emit onRemoved while its onReplaced state migration is
  // still queued. Preserve all extension-owned tab identity until that
  // migration has transferred it; otherwise forgetBlbTab and the in-memory
  // cleanup below can erase the source before the queued A→B→C step runs.
  if (!pendingReplacementSourceTabCounts.has(tabId)) {
    forgetBlbTab(tabId);
    intentionalNewBlbTabs.delete(tabId);
    for (const [key, id] of scriptTaggerDestinationTabs) {
      if (id === tabId) scriptTaggerDestinationTabs.delete(key);
    }
    clearTrackedMultiVerseTab(tabId).catch(()=>{});
    updatePendingMultiVerseRefsByTab(map => {
      delete map[String(tabId)];
    }).catch(error => {
      console.warn('KJV Scripture Tools pending MultiVerse reference cleanup failed:', String(error));
    });
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo.url && !tab?.pendingUrl && !tab?.url) return;

  // Prefer the URL from this update over tab.url, which can still reflect the
  // previous navigation during redirects. Otherwise a transient about:blank
  // value can erase the batch key before the MultiVerse destination commits.
  const url = String(changeInfo.url || tab?.pendingUrl || tab?.url || '');
  const isBlank = /^about:blank(?:[#?].*)?$/i.test(url);
  const isMultiVerse = /blueletterbible\.org/i.test(url) &&
    (/\/MultiVerse\.cfm/i.test(url) || /blbSuiteMultiVerse=1/i.test(url));
  // Keep the reservation while the tab is on our extension-owned POST
  // handoff page. Clearing it here loses the batch identity before the form
  // navigates to BLB, allowing a repeated request to create duplicate tabs.
  const isMultiVerseHandoff = url.startsWith(chrome.runtime.getURL('multiverse-post.html'));

  // URL-change events can expose an intermediate redirect URL while the
  // POST handoff is still navigating. Clear a reservation only when an
  // unrelated destination has actually finished loading.
  if (!isBlank && !isMultiVerse && !isMultiVerseHandoff && changeInfo.status === 'complete') {
    clearTrackedMultiVerseTab(tabId).catch(()=>{});
  }
});

// ScriptTagger has a stricter destination identity than the general BLB
// manager: verse links must never collapse onto another verse's tab. Keep its
// own key namespace, but serialize the complete lookup/create operation using
// the shared low-level creation queue so rapid clicks cannot race each other.
const pendingScriptTaggerDestinations = new Map();
const scriptTaggerDestinationTabs = new Map();

function canonicalScriptTaggerDestinationKey(url) {
  try {
    const u = new URL(String(url || ''));
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    let path = u.pathname.replace(/\/+$/, '').toLowerCase() || '/';
    const kjv = path.match(/^\/kjv\/([^/]+)\/(\d+)(?:\/(\d+(?:-\d+)?))?(?:\/.*)?$/);
    if (host === BLB_HOSTNAME && kjv) {
      const book = kjv[1];
      const chapter = kjv[2];
      const verse = kjv[3] || '';
      // BLB can normalize verse 1 to its chapter URL after loading.
      return !verse || verse === '1' || verse === '1-1'
        ? `script-tagger|kjv|${book}|${chapter}`
        : `script-tagger|kjv|${book}|${chapter}|${verse}`;
    }
    // For other supported BLB URL forms, preserve the complete normalized path
    // and query so separate destinations do not collide.
    const query = new URLSearchParams(u.search);
    query.sort();
    return `script-tagger|${host}${path}${query.toString() ? `?${query.toString()}` : ''}`;
  } catch (_) {
    return `script-tagger|${String(url || '').trim().replace(/\/+$/, '').toLowerCase()}`;
  }
}

async function openScriptTaggerDestination(url) {
  const target = String(url || '');
  const key = canonicalScriptTaggerDestinationKey(target);
  if (pendingScriptTaggerDestinations.has(key)) return pendingScriptTaggerDestinations.get(key);

  const operation = enqueueBlbTabCreation(async () => {
    const rememberedId = scriptTaggerDestinationTabs.get(key);
    const remembered = await getLiveTabById(rememberedId);
    if (remembered?.id != null) {
      const rememberedUrl = String(remembered.pendingUrl || remembered.url || '');
      if (canonicalScriptTaggerDestinationKey(rememberedUrl) === key) {
        await chrome.tabs.update(remembered.id, {active:true});
        if (remembered.windowId != null) {
          try { await chrome.windows.update(remembered.windowId, {focused:true}); } catch (_) {}
        }
        return remembered;
      }
    }
    if (rememberedId != null) scriptTaggerDestinationTabs.delete(key);

    // Recover matching tabs after a service-worker restart. Compare using the
    // ScriptTagger-specific key, not the general manager's broader key.
    try {
      const tabs = await chrome.tabs.query({url:'https://www.blueletterbible.org/*'});
      const existing = tabs.find(tab =>
        canonicalScriptTaggerDestinationKey(tab?.pendingUrl || tab?.url || '') === key
      );
      if (existing?.id != null) {
        scriptTaggerDestinationTabs.set(key, existing.id);
        await chrome.tabs.update(existing.id, {active:true});
        if (existing.windowId != null) {
          try { await chrome.windows.update(existing.windowId, {focused:true}); } catch (_) {}
        }
        return existing;
      }
    } catch (_) {}

    const created = await chrome.tabs.create({url:target, active:true});
    if (created?.id != null) scriptTaggerDestinationTabs.set(key, created.id);
    return created;
  });

  pendingScriptTaggerDestinations.set(key, operation);
  try {
    return await operation;
  } finally {
    if (pendingScriptTaggerDestinations.get(key) === operation) pendingScriptTaggerDestinations.delete(key);
  }
}

async function activateBlbDestinationTab(tab) {
  if (tab?.id == null) return;
  await activateTabWithTransientRetry(tab.id);
  if (tab.windowId != null) {
    try { await chrome.windows.update(tab.windowId, {focused:true}); } catch (_) {}
  }
}

async function openBlbDestination(url, activeIfNew = false, activateExisting = activeIfNew) {
  const target = String(url || '');
  const key = canonicalBlbTabKey(target);
  if (pendingBlbDestinations.has(key)) {
    const pendingTab = await pendingBlbDestinations.get(key);
    // A coalesced foreground request must still honor its activation intent,
    // even when the first request created the shared tab in the background.
    if (activateExisting) await activateBlbDestinationTab(pendingTab);
    return pendingTab;
  }

  const operation = (async () => {
    const result = await createBlbTabGeneric(target, !!activeIfNew);
    const tab = result.tab;
    if (result.reused && activateExisting) await activateBlbDestinationTab(tab);
    return tab;
  })();

  pendingBlbDestinations.set(key, operation);
  try {
    return await operation;
  } finally {
    pendingBlbDestinations.delete(key);
  }
}

async function openBlbHomeNoDuplicate(activeIfNew = true, activateExisting = activeIfNew) {
  const key = canonicalBlbTabKey(DEFAULT_HOMEPAGE_URL);
  if (pendingBlbDestinations.has(key)) {
    const pendingTab = await pendingBlbDestinations.get(key);
    if (activateExisting) await activateBlbDestinationTab(pendingTab);
    return pendingTab;
  }

  const operation = (async () => {
    const result = await createBlbTabGeneric(DEFAULT_HOMEPAGE_URL, !!activeIfNew);
    const tab = result.tab;
    if (result.reused && activateExisting) await activateBlbDestinationTab(tab);
    return tab;
  })();

  pendingBlbDestinations.set(key, operation);
  try {
    return await operation;
  } finally {
    pendingBlbDestinations.delete(key);
  }
}

// Reopen the action popup on the newly focused guide tab where supported.
const BLB_CONTENT_SCRIPT_FILES = [
  // Runtime-injected pages need the shared constants before content.js runs,
  // just like pages matched by manifest.content_scripts.
  'regex-patterns.js',
  'kjv-corpus-word-index.js',
  'books.js',
  'book-aliases.js',
  'reference-core.js',
  'source-page-collector-sites.js',
  'kings-bible-collector.js',
  'webster-collector.js',
  'source-page-collector.js',
  'source-bible-redirect.js',
  'multiverse-copy.js',
  'study-reference-capture.js',
  'criteria-search-navigation.js',
  'blb-auto-hyperlinker.js',
  'blb-passive-new-tab-targets.js',
  'blb-draggable-button.js',
  'blb-parse-popup.js',
  'blb-verse-link-navigation.js',
  'blb-page-selection-button.js',
  'multiverse-handoff.js',
  'multiverse-tool-view.js',
  'content.js'
];

// Global ScriptTagger handling is deliberately isolated from the full Suite
// bundle on ordinary sites. Known Bible translation hosts retain the full
// bundle because they also need supported non-KJV-to-KJV page redirects.
const SCRIPT_TAGGER_CONTENT_SCRIPT_FILES = ['redirect-scripttagger.js'];
const BIBLEREF_RANGE_CONTENT_SCRIPT_FILES = ['redirect-bibleref-ranges.js'];

// Hostnames are normalized by hostnameFromTabUrl() before this set is checked.
// Keep entries in normalized form (without "www.") to avoid unreachable duplicates.
const REDIRECT_HOSTNAMES = new Set([
  'bible.com', 'biblegateway.com', 'bibleref.com', 'bibleproject.com',
  'biblehub.com', 'bibleportal.com',
  'christianity.com', 'churchofjesuschrist.org', 'crosswalk.com', 'enduringword.com', 'esv.org', 'gotquestions.org', 'mercyhouseministry.com', 'openbible.info', 'crossway.org', 'sarata.com',
  'rediscover.bible', 'sagacityweb.com', 'thetreasuryofscriptureknowledge.com',
  'kingjamesbibleonline.org', 'kjbo.org',
  'kjv.site', 'm.kjv.site',
  'officialkingjamesbible.com', 'thekingsbible.com',
  'webstersdictionary1828.com', BLB_HOSTNAME
]);

function isRedirectHostname(hostname) {
  return REDIRECT_HOSTNAMES.has(normalizeSiteHostname(String(hostname || '')));
}

function isSensitiveSiteHostname(hostname) {
  return BLBShared.isSensitiveSiteHostname(hostname);
}

function isSensitiveSiteUrl(url) {
  return BLBShared.isSensitiveSiteUrl(url);
}

function contentScriptFilesForTab(tab, data) {
  // Sensitive destinations must never receive extension content scripts,
  // including the global redirect-only handlers. This is a hard boundary,
  // not merely a restriction on the per-site selection features.
  if (isSensitiveSiteUrl(tab?.url || '')) return [];
  const hostname = hostnameFromTabUrl(tab?.url);
  const key = normalizeSiteHostname(hostname);
  const pageSites = data.pageSelectionButtonSites && typeof data.pageSelectionButtonSites === 'object'
    ? data.pageSelectionButtonSites : {};
  const doubleSites = data.doubleClickBlbSites && typeof data.doubleClickBlbSites === 'object'
    ? data.doubleClickBlbSites : {};
  const sensitiveSite = isSensitiveSiteUrl(tab?.url || hostname);
  const blbSite = key === BLB_HOSTNAME;
  // Source-page collection buttons are a distinct feature from per-site
  // selection actions. Their supported hosts come from the shared registry.
  const hasPageCollectorButton = Object.prototype.hasOwnProperty.call(
    globalThis.BLBSourcePageCollectorSites || {}, key
  );
  const explicitSiteFeature = !sensitiveSite && (hasPageCollectorButton ||
    (blbSite ? pageSites[key] === true : (pageSites[key] === true || doubleSites[key] === true)));
  const redirectEnabled = data.redirectEnabled === true;
  const needsFullBundle = explicitSiteFeature || (redirectEnabled && isRedirectHostname(hostname));

  // Source-page collector hosts keep a stable registration across Redirect
  // ON/OFF changes. The redirect handlers are storage-gated and remain inert
  // while Redirect is OFF; keeping the same JS list avoids updating a live
  // collector registration and losing its isolated-world site registry.
  if (needsFullBundle && (redirectEnabled || hasPageCollectorButton)) {
    return [...BLB_CONTENT_SCRIPT_FILES, ...SCRIPT_TAGGER_CONTENT_SCRIPT_FILES, ...BIBLEREF_RANGE_CONTENT_SCRIPT_FILES];
  }
  if (needsFullBundle) return BLB_CONTENT_SCRIPT_FILES;
  if (redirectEnabled) return [...SCRIPT_TAGGER_CONTENT_SCRIPT_FILES, ...BIBLEREF_RANGE_CONTENT_SCRIPT_FILES];
  return [];
}

function isHttpPageUrl(url) {
  return /^https?:\/\//i.test(String(url || ''));
}

function originPatternForUrl(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return `${u.protocol}//${u.hostname}/*`;
  } catch (_) {
    return '';
  }
}

async function hasHostAccessForTab(tab) {
  const pattern = originPatternForUrl(tab?.url);
  if (!pattern || !chrome.permissions?.contains) return false;
  try { return await chrome.permissions.contains({origins:[pattern]}); }
  catch (_) { return false; }
}

// Local files and Chromium's built-in PDF viewer use browser-managed file
// access rather than optional HTTP(S) host permissions. Preserve their
// existing selection workflows; enforce optional grants on ordinary web tabs.
async function hasSelectionActionPermissionForTab(tab) {
  const url = String(tab?.url || '');
  if (/^file:\/\//i.test(url) || isPdfViewerTab(tab)) return true;
  return hasHostAccessForTab(tab);
}

function isTabUnavailableError(error) {
  const message = String(error?.message || error || '');
  return /no tab with id|tab .*not found|cannot access contents of the page|frame with id [0-9]+ was removed/i.test(message);
}

function describeScriptInjectionError(error) {
  const properties = {};
  if (error && (typeof error === 'object' || typeof error === 'function')) {
    for (const key of Object.getOwnPropertyNames(error)) {
      try {
        const value = error[key];
        properties[key] = value instanceof Error
          ? {name:value.name, message:value.message, stack:value.stack}
          : value;
      } catch (readError) {
        properties[key] = '[unreadable: ' + String(readError) + ']';
      }
    }
  }
  let serialized = '';
  try {
    serialized = JSON.stringify(error, Object.getOwnPropertyNames(error || {}));
  } catch (_) {
    serialized = '';
  }
  return {
    errorType: typeof error,
    errorName: error?.name || '',
    errorMessage: error?.message || '',
    errorStack: error?.stack || '',
    errorString: String(error),
    errorProperties: properties,
    errorJson: serialized
  };
}

async function inspectPackagedScriptFiles(files) {
  return Promise.all(files.map(async file => {
    const url = chrome.runtime.getURL(file);
    try {
      const response = await fetch(url, {cache:'no-store'});
      return {file, url, ok:response.ok, status:response.status, statusText:response.statusText};
    } catch (error) {
      return {file, url, ok:false, ...describeScriptInjectionError(error)};
    }
  }));
}

// Persisted dynamic registrations survive extension restarts. Audit their
// referenced package resources whenever the worker starts so a stale/missing
// script path is visible even when Brave fails before an injection handler
// can report the error. This is diagnostic only: never unregister or rewrite
// user-origin registrations automatically.
async function auditPersistedRuntimeContentScriptRegistrations(registrations = null) {
  let scripts = registrations;
  if (!Array.isArray(scripts)) {
    try {
      scripts = await chrome.scripting.getRegisteredContentScripts();
    } catch (error) {
      const details = describeScriptInjectionError(error);
      console.warn('KJV Scripture Tools persisted content-script audit unavailable: ' + JSON.stringify(details));
      return {registrationCount:0, checkedFileCount:0, invalidRegistrations:[], inspectionError:details};
    }
  }

  const files = [...new Set(scripts.flatMap(script =>
    Array.isArray(script?.js) ? script.js.filter(file => typeof file === 'string' && file) : []
  ))];
  const checks = await inspectPackagedScriptFiles(files);
  const failedFiles = new Set(checks.filter(check => !check.ok).map(check => check.file));
  const invalidRegistrations = scripts
    .filter(script => (script?.js || []).some(file => failedFiles.has(file)))
    .map(script => ({
      id:script.id || '',
      matches:Array.isArray(script.matches) ? script.matches : [],
      world:script.world || 'ISOLATED',
      missingFiles:(script.js || []).filter(file => failedFiles.has(file))
    }));

  const result = {
    registrationCount:scripts.length,
    checkedFileCount:files.length,
    invalidRegistrations,
    fileChecks:checks.filter(check => !check.ok)
  };
  if (invalidRegistrations.length) {
    console.error('KJV Scripture Tools persisted content-script references unavailable package files: ' + JSON.stringify(result));
  }
  return result;
}

let persistedRuntimeContentScriptAuditPromise = null;
function schedulePersistedRuntimeContentScriptAudit() {
  if (persistedRuntimeContentScriptAuditPromise) return persistedRuntimeContentScriptAuditPromise;
  const operation = auditPersistedRuntimeContentScriptRegistrations().catch(error => {
    console.warn('KJV Scripture Tools persisted content-script audit failed: ' + String(error));
  }).finally(() => {
    if (persistedRuntimeContentScriptAuditPromise === operation) {
      persistedRuntimeContentScriptAuditPromise = null;
    }
  });
  persistedRuntimeContentScriptAuditPromise = operation;
  return operation;
}

const contentScriptInjectionLocks = new Map();
// Different tabs on the same origin can request the same persistent script
// registration concurrently. Serialize by registration ID, not only by tab.
const runtimeContentScriptRegistrationLocks = new Map();

function runtimeContentScriptIdForPattern(pattern) {
  const raw = String(pattern || '');
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `blb-suite-runtime-${(hash >>> 0).toString(36)}`;
}

async function registerRuntimeContentScriptForPattern(tab, files = BLB_CONTENT_SCRIPT_FILES, permissionCheck = hasHostAccessForTab) {
  if (isSensitiveSiteUrl(tab?.url || '')) return false;
  const pattern = originPatternForUrl(tab?.url);
  if (!pattern || !Array.isArray(files) || !files.length || !chrome.scripting?.registerContentScripts) return false;
  const id = runtimeContentScriptIdForPattern(pattern);
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
    if (!existing.length) {
      await chrome.scripting.registerContentScripts([{
        id,
        matches:[pattern],
        js:files,
        runAt:'document_start',
        persistAcrossSessions:true
      }]);
    } else if (JSON.stringify(existing[0].js || []) !== JSON.stringify(files) ||
               existing[0].persistAcrossSessions !== true) {
      await chrome.scripting.updateContentScripts([{
        id,
        js:files,
        runAt:'document_start',
        persistAcrossSessions:true
      }]);
    }

    // Some source-page collectors need an early MAIN-world click guard.
    // Keep that capability in the shared site registry rather than a second
    // host allowlist in the injection code.
    let hostname = '';
    try { hostname = new URL(tab.url).hostname.toLowerCase().replace(/^www\./, ''); } catch (_) {}
    const collectorConfig = globalThis.BLBSourcePageCollectorSites?.[hostname];
    const mainWorldId = `${id}-main-world`;
    if (collectorConfig?.mainWorldClickGuard === true && files.includes('content.js')) {
      const mainWorldFiles = ['redirect-christianity-main-world.js'];
      const registeredMain = await chrome.scripting.getRegisteredContentScripts({ids:[mainWorldId]});
      if (!registeredMain.length) {
        await chrome.scripting.registerContentScripts([{
          id:mainWorldId,
          matches:[pattern],
          js:mainWorldFiles,
          runAt:'document_start',
          world:'MAIN',
          persistAcrossSessions:true
        }]);
      } else if (JSON.stringify(registeredMain[0].js || []) !== JSON.stringify(mainWorldFiles) ||
                 registeredMain[0].world !== 'MAIN' ||
                 registeredMain[0].persistAcrossSessions !== true) {
        await chrome.scripting.updateContentScripts([{
          id:mainWorldId,
          js:mainWorldFiles,
          runAt:'document_start',
          world:'MAIN',
          persistAcrossSessions:true
        }]);
      }
    } else {
      // Registrations persist across browser sessions. If a host no longer
      // requires the MAIN-world guard (or the isolated bundle is no longer
      // eligible), remove any stale guard left by an earlier extension build.
      const staleMainWorld = await chrome.scripting.getRegisteredContentScripts({ids:[mainWorldId]});
      if (staleMainWorld.length) {
        await chrome.scripting.unregisterContentScripts({ids:[mainWorldId]});
      }
    }
    // Permission revocation can race an in-flight register/update call. The
    // onRemoved reconciliation may run before this registration becomes
    // visible, so verify access again after all registrations complete and
    // remove both worlds if the grant disappeared during the operation.
    const latestSettings = await chrome.storage.local.get({
      masterEnabled:true,
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{},
      redirectEnabled:false
    });
    const stillEligible = latestSettings.masterEnabled !== false &&
      await permissionCheck(tab) &&
      await shouldInjectContentScriptForTab(tab, latestSettings);
    if (!stillEligible) {
      await unregisterRuntimeContentScriptForPattern(pattern);
      return false;
    }
    return true;
  } catch (error) {
    const errorDetails = describeScriptInjectionError(error);
    const patternFileChecks = await inspectPackagedScriptFiles(files);
    const mainWorldFileChecks = await inspectPackagedScriptFiles(['redirect-christianity-main-world.js']);
    let registeredScripts = [];
    try {
      registeredScripts = await chrome.scripting.getRegisteredContentScripts();
    } catch (inspectionError) {
      registeredScripts = [{inspectionError:describeScriptInjectionError(inspectionError)}];
    }
    console.error('KJV Scripture Tools runtime content-script registration failed: ' + JSON.stringify({
      tabId:tab?.id ?? null,
      tabUrl:tab?.url || '',
      originPattern:pattern,
      registrationId:id,
      files,
      ...errorDetails,
      packagedFileChecks:patternFileChecks,
      mainWorldFileChecks,
      registeredScriptIds:registeredScripts.map(script => ({
        id:script.id,
        matches:script.matches,
        js:script.js,
        world:script.world,
        runAt:script.runAt
      }))
    }));
    return false;
  }
}


async function ensureRuntimeContentScriptRegistered(tab, files = BLB_CONTENT_SCRIPT_FILES) {
  const pattern = originPatternForUrl(tab?.url);
  if (!pattern) return false;
  const id = runtimeContentScriptIdForPattern(pattern);

  // Chain every request for this registration ID. Waiting callers must also
  // take their turn through the queue; simply awaiting the current promise
  // and then registering directly would let multiple waiters race together.
  const previous = runtimeContentScriptRegistrationLocks.get(id) || Promise.resolve();
  const operation = previous
    .catch(() => {})
    .then(() => registerRuntimeContentScriptForPattern(tab, files));
  runtimeContentScriptRegistrationLocks.set(id, operation);
  try {
    return await operation;
  } finally {
    if (runtimeContentScriptRegistrationLocks.get(id) === operation) {
      runtimeContentScriptRegistrationLocks.delete(id);
    }
  }
}

async function unregisterRuntimeContentScriptForPattern(pattern) {
  const id = runtimeContentScriptIdForPattern(pattern);
  if (!chrome.scripting?.getRegisteredContentScripts || !chrome.scripting?.unregisterContentScripts) {
    return false;
  }

  // An in-flight registration can become visible after an opt-out pass has
  // inspected the registry. Re-read after removal and verify both worlds are
  // gone rather than silently treating a failed or late cleanup as success.
  for (let attempt = 0; attempt < 3; attempt++) {
    let registered;
    try {
      registered = await chrome.scripting.getRegisteredContentScripts({
        ids:[id, id + '-main-world']
      });
    } catch (error) {
      console.warn('KJV Scripture Tools could not inspect runtime registrations during opt-out cleanup:', JSON.stringify({
        originPattern:pattern,
        attempt:attempt + 1,
        ...describeScriptInjectionError(error)
      }));
      return false;
    }

    const registeredIds = registered.map(script => script.id).filter(Boolean);
    if (!registeredIds.length) return true;

    try {
      await chrome.scripting.unregisterContentScripts({ids:registeredIds});
    } catch (error) {
      if (attempt === 2) {
        console.warn('KJV Scripture Tools could not remove runtime registrations after opt-out:', JSON.stringify({
          originPattern:pattern,
          registrationIds:registeredIds,
          ...describeScriptInjectionError(error)
        }));
      }
    }
  }

  try {
    const remaining = await chrome.scripting.getRegisteredContentScripts({
      ids:[id, id + '-main-world']
    });
    if (!remaining.length) return true;
    console.error('KJV Scripture Tools runtime registrations remained after opt-out cleanup:', JSON.stringify({
      originPattern:pattern,
      registrationIds:remaining.map(script => script.id)
    }));
  } catch (error) {
    console.warn('KJV Scripture Tools could not verify runtime registration cleanup:', String(error));
  }
  return false;
}

async function reconcileRuntimeContentScriptRegistrationsNow() {
  const data = await chrome.storage.local.get({
    masterEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{},
    redirectEnabled:false
  });
  let registrations = [];
  try {
    registrations = await chrome.scripting.getRegisteredContentScripts();
  } catch (error) {
    console.warn('KJV Scripture Tools could not inspect runtime registrations during settings reconciliation:', String(error));
    return;
  }

  const patterns = new Set();
  for (const script of registrations) {
    const id = String(script?.id || '');
    if (!id.startsWith('blb-suite-runtime-')) continue;
    const pattern = (script.matches || []).find(match => /^https?:\/\/[^/]+\/\*$/.test(match));
    if (pattern) patterns.add(pattern);
  }

  // Persistent registrations can disappear independently of their saved site
  // preferences (for example, during a concurrent startup cleanup). Rebuild
  // the candidate set from explicitly enabled hosts as well as from existing
  // registrations, so reconciliation can restore a missing registration
  // instead of only pruning or refreshing registrations Chrome still has.
  const configuredHosts = new Set([
    ...Object.entries(data.pageSelectionButtonSites || {})
      .filter(([, enabled]) => enabled === true)
      .map(([hostname]) => hostname),
    ...Object.entries(data.doubleClickBlbSites || {})
      .filter(([, enabled]) => enabled === true)
      .map(([hostname]) => hostname)
  ]);
  for (const hostname of configuredHosts) {
    const normalized = normalizeSiteHostname(hostname);
    if (!normalized) continue;
    // Preferences use canonical hostnames without "www.", while Chrome host
    // grants are origin-specific. A user may have granted only the www origin,
    // so consider both forms and let the permission API select the authorized
    // candidate rather than silently losing that registration on restart.
    const hostCandidates = new Set([normalized, 'www.' + normalized]);
    for (const candidate of hostCandidates) {
      for (const protocol of ['https:', 'http:']) {
        try {
          const tab = {url:protocol + '//' + candidate + '/'};
          if (!(await hasHostAccessForTab(tab))) continue;
          if (!(await shouldInjectContentScriptForTab(tab, data))) continue;
          patterns.add(originPatternForUrl(tab.url));
        } catch (_) {
          // Invalid or unsupported saved host keys must not block other sites.
        }
      }
    }
  }

  await Promise.all([...patterns].map(async pattern => {
    const tab = {url:pattern.replace(/\*$/, '')};
    const eligible = data.masterEnabled !== false &&
      await hasHostAccessForTab(tab) &&
      await shouldInjectContentScriptForTab(tab, data);
    if (!eligible) {
      await unregisterRuntimeContentScriptForPattern(pattern);
      return;
    }

    const files = contentScriptFilesForTab(tab, data);
    if (!files.length) {
      await unregisterRuntimeContentScriptForPattern(pattern);
      return;
    }
    await ensureRuntimeContentScriptRegistered(tab, files);
  }));
}

// Serialize settings-driven reconciliation. Rapid ON/OFF changes can otherwise
// overlap: an older enabled snapshot may finish after the newer opt-out pass
// and recreate a persistent registration that should have been removed.
// Keep the queue worker-wide: the registered-script set is shared across tabs.
let runtimeContentScriptReconciliationQueue = Promise.resolve();
function reconcileRuntimeContentScriptRegistrations() {
  const operation = runtimeContentScriptReconciliationQueue
    .catch(() => {})
    .then(() => reconcileRuntimeContentScriptRegistrationsNow());
  runtimeContentScriptReconciliationQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

async function ensureContentScriptInTab(tabId) {
  if (!Number.isInteger(tabId) || tabId < 0) return false;
  const existing = contentScriptInjectionLocks.get(tabId);
  if (existing) {
    // A master OFF->ON transition can unregister a site's persistent scripts
    // while an earlier document activation is still waiting for its content
    // script handshake. The master-ON recovery path may then encounter this
    // in-flight promise and otherwise mistake its earlier registration for a
    // current one. Once the older activation settles, revalidate the live tab
    // and repair its persistent registration before reporting success.
    // The older activation may have failed because its registration attempt
    // raced a permission or setting transition. Revalidate current eligibility
    // below, but do not let that stale failure suppress a fresh current-tab
    // fallback when the live tab is eligible again.
    await existing.catch(() => false);
    // A real activation removes its own lock in finally before this promise
    // settles. Clear the same settled entry defensively as well, so an
    // externally failed/stale promise cannot cause recursive recovery to
    // observe itself forever.
    if (contentScriptInjectionLocks.get(tabId) === existing) {
      contentScriptInjectionLocks.delete(tabId);
    }
    let current;
    try { current = await chrome.tabs.get(tabId); } catch (_) { return false; }
    if (!isHttpPageUrl(current?.url) || isSensitiveSiteUrl(current.url)) return false;
    const expectedOriginPattern = originPatternForUrl(current.url);
    if (!expectedOriginPattern || (current.pendingUrl &&
        originPatternForUrl(current.pendingUrl) !== expectedOriginPattern)) return false;
    if (!(await hasHostAccessForTab(current))) return false;
    const latestSettings = await chrome.storage.local.get({
      masterEnabled:true,
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{},
      redirectEnabled:false
    });
    if (latestSettings.masterEnabled === false ||
        !(await shouldInjectContentScriptForTab(current, latestSettings))) return false;
    try { current = await chrome.tabs.get(tabId); } catch (_) { return false; }
    if (!isHttpPageUrl(current?.url) || isSensitiveSiteUrl(current.url) ||
        originPatternForUrl(current.url) !== expectedOriginPattern ||
        (current.pendingUrl && originPatternForUrl(current.pendingUrl) !== expectedOriginPattern)) return false;
    if (normalizeSiteHostname(hostnameFromTabUrl(current.url)) === BLB_HOSTNAME) return true;
    const currentFiles = contentScriptFilesForTab(current, latestSettings);
    if (!currentFiles.length) return false;
    const registrationReady = await ensureRuntimeContentScriptRegistered(current, currentFiles);
    if (registrationReady) return true;

    // The older activation may have failed while its persistent registration
    // was being updated. If that repair also fails, re-enter the normal
    // activation path after the old lock has been released. That path performs
    // a fresh eligibility check and still injects the current document when
    // Chrome rejects persistent registration.
    const newerActivation = contentScriptInjectionLocks.get(tabId);
    if (newerActivation && newerActivation !== existing) {
      await newerActivation.catch(() => false);
    }
    return ensureContentScriptInTab(tabId);
  }

  const operation = (async () => {
    try {
      let tab = await chrome.tabs.get(tabId);
      if (!isHttpPageUrl(tab?.url) || isSensitiveSiteUrl(tab.url)) return false;
      const expectedOriginPattern = originPatternForUrl(tab.url);
      if (!expectedOriginPattern || !(await hasHostAccessForTab(tab))) return false;

      const getCurrentEligibleTab = async () => {
        let current;
        try {
          current = await chrome.tabs.get(tabId);
        } catch (_) {
          return null;
        }
        if (!isHttpPageUrl(current?.url) || isSensitiveSiteUrl(current.url) ||
            originPatternForUrl(current.url) !== expectedOriginPattern) return null;
        // During cross-origin navigation Chrome may retain the committed URL
        // in url while exposing the destination in pendingUrl. Reject that
        // destination immediately to avoid refreshing or injecting the old
        // host bundle into a tab that is already navigating away.
        if (current.pendingUrl &&
            originPatternForUrl(current.pendingUrl) !== expectedOriginPattern) return null;
        if (!(await hasHostAccessForTab(current))) return null;
        const latestSettings = await chrome.storage.local.get({
          masterEnabled:true,
          pageSelectionButtonSites:{},
          doubleClickBlbSites:{},
          redirectEnabled:false
        });
        if (latestSettings.masterEnabled === false ||
            !(await shouldInjectContentScriptForTab(current, latestSettings))) return null;

        // Permission and feature eligibility checks above are asynchronous.
        // A cross-origin navigation can commit while either is pending, even
        // after the first URL/pendingUrl validation. Re-read the live tab after
        // those awaits and reject the stale activation before it can register,
        // refresh, or inject the previous host's bundle.
        let latestCurrent;
        try {
          latestCurrent = await chrome.tabs.get(tabId);
        } catch (_) {
          return null;
        }
        if (!isHttpPageUrl(latestCurrent?.url) || isSensitiveSiteUrl(latestCurrent.url) ||
            originPatternForUrl(latestCurrent.url) !== expectedOriginPattern ||
            (latestCurrent.pendingUrl &&
             originPatternForUrl(latestCurrent.pendingUrl) !== expectedOriginPattern)) return null;
        return latestCurrent;
      };

      // Read settings only after permission is confirmed. A toggle may be
      // written while Chrome's permission prompt is closing, so re-read the
      // feature gates immediately before deciding which scripts to activate.
      const settings = await chrome.storage.local.get({
        masterEnabled:true,
        pageSelectionButtonSites:{},
        doubleClickBlbSites:{},
        redirectEnabled:false
      });
      if (settings.masterEnabled === false) return false;
      if (!(await shouldInjectContentScriptForTab(tab, settings))) return false;
      // Eligibility checks may be asynchronous. A tab can navigate to a
      // different origin while they are pending, so never derive the bundle
      // or register it from the pre-check tab snapshot.
      tab = await getCurrentEligibleTab();
      if (!tab) return false;
      const isBlbDestination = normalizeSiteHostname(hostnameFromTabUrl(tab.url)) === BLB_HOSTNAME;
      const configuredFiles = contentScriptFilesForTab(tab, settings);
      // BLB destinations already receive this bundle from manifest
      // content_scripts. Reuse that static coverage instead of adding a
      // duplicate dynamic registration; if an existing document has a stale
      // extension context, inject the current static bundle into that tab.
      const files = configuredFiles.length ? configuredFiles : (isBlbDestination ? BLB_CONTENT_SCRIPT_FILES : []);
      if (!files.length) return false;
      // Optional redirect handlers must never make the core selection bundle
      // fail atomically. A transient/unavailable redirect resource otherwise
      // prevents Floating Button, Double-click, and all page listeners from
      // being installed on an otherwise eligible first-load document.
      const optionalRedirectFiles = files.filter(file =>
        SCRIPT_TAGGER_CONTENT_SCRIPT_FILES.includes(file) ||
        BIBLEREF_RANGE_CONTENT_SCRIPT_FILES.includes(file)
      );
      const primaryFiles = files.filter(file => !optionalRedirectFiles.includes(file));
      const injectOptionalRedirectFiles = async () => {
        if (!optionalRedirectFiles.length) return true;
        const current = await getCurrentEligibleTab();
        if (!current) return false;
        try {
          await chrome.scripting.executeScript({target:{tabId}, files:optionalRedirectFiles});
          return true;
        } catch (error) {
          if (!isTabUnavailableError(error)) {
            console.warn('KJV Scripture Tools optional redirect-script injection failed; core page features remain active:', JSON.stringify({
              tabId, tabUrl:current.url, files:optionalRedirectFiles, ...describeScriptInjectionError(error)
            }));
          }
          return false;
        }
      };

      const registrationReady = isBlbDestination
        ? true
        : await ensureRuntimeContentScriptRegistered(tab, files);
      tab = await getCurrentEligibleTab();
      if (!tab) return false;
      if (!registrationReady) {
        // Keep the current page usable even when Chrome rejects a persistent
        // registration update. The direct executeScript path below activates
        // this document; tabs.onUpdated retries activation on later navigations.
        console.warn('KJV Scripture Tools is using current-tab injection because persistent content-script registration failed:', {
          tabId, tabUrl:tab.url, files
        });
      }

      // A newly enabled site may already be open, so install the MAIN-world
      // guard in that current document too. The registration above covers
      // future navigations; the script's own marker makes this idempotent.
      const collectorConfig = globalThis.BLBSourcePageCollectorSites?.[
        normalizeSiteHostname(hostnameFromTabUrl(tab.url))
      ];
      if (collectorConfig?.mainWorldClickGuard === true && files.includes('content.js')) {
        try {
          tab = await getCurrentEligibleTab();
          if (!tab) return false;
          await chrome.scripting.executeScript({
            target:{tabId},
            files:['redirect-christianity-main-world.js'],
            world:'MAIN'
          });
        } catch (error) {
          if (isTabUnavailableError(error)) return false;
          console.error('KJV Scripture Tools MAIN-world script injection failed:', {
            tabId, tabUrl:tab.url, files:['redirect-christianity-main-world.js'], error:String(error)
          });
          return false;
        }
      }

      // First refresh an already-installed content script. If it responds,
      // its feature gates have been re-read from storage and no reinjection is
      // needed. If it does not respond (for example after an extension reload),
      // inject the current bundle and then refresh the newly installed gates.
      if (files.includes('content.js')) {
        try {
          tab = await getCurrentEligibleTab();
          if (!tab) return false;
          const response = await chrome.tabs.sendMessage(tabId, {type:'blbSuiteRefreshSiteFeatures'});
          if (response?.ok === true) {
            // The refresh message is asynchronous. Navigation can replace the
            // document while the old content script is replying, so verify
            // that this tab still belongs to the origin whose bundle we chose.
            tab = await getCurrentEligibleTab();
            if (!tab) return false;
            // Refresh is the core activation acknowledgement. Optional
            // redirect handlers are injected independently so their failure
            // cannot undo a working page-selection feature.
            await injectOptionalRedirectFiles();
            return true;
          }
        } catch (_) {}
      }

      try {
        tab = await getCurrentEligibleTab();
        if (!tab) return false;
        const injectionFiles = files.includes('content.js') ? primaryFiles : files;

        if (files.includes('content.js')) {
          // Runtime registrations and current-document fallback can converge
          // on the same document during first-load activation. The classic
          // scripts contain top-level lexical declarations, so evaluating the
          // bundle a second time in one isolated world throws "already been
          // declared". Probe after the failed refresh handshake. If the first
          // bundle has started, let its initializer finish and retry through
          // the shared activation path; never evaluate dependencies again.
          await new Promise(resolve => setTimeout(resolve, 75));
          const [bundleProbe] = await chrome.scripting.executeScript({
            target:{tabId},
            world:'ISOLATED',
            func:() => ({
              evaluationCount:Number(globalThis.__blbSuiteContentBundleEvaluationCountV1 || 0),
              fileExecuted:window.__blbSuiteContentScriptFileExecutedV3 === true
            })
          });
          if (Number(bundleProbe?.result?.evaluationCount || 0) > 0 ||
              bundleProbe?.result?.fileExecuted === true) {
            // The registered bundle may have executed its first dependency
            // before content.js installs the refresh listener. Wait for that
            // same document to finish initialization instead of returning to
            // the short outer activation retry loop (or reinjecting it).
            for (let attempt = 0; attempt < 36; attempt++) {
              if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 100));
              try {
                const response = await chrome.tabs.sendMessage(tabId, {
                  type:'blbSuiteRefreshSiteFeatures'
                });
                if (response?.ok === true) {
                  tab = await getCurrentEligibleTab();
                  if (!tab) return false;
                  await injectOptionalRedirectFiles();
                  return true;
                }
              } catch (_) {}
            }
            return false;
          }
          // Pin the core bundle to the inspected document. A same-origin
          // navigation must not redirect an outgoing activation into a new
          // document that may already have received registered scripts.
          const documentId = bundleProbe?.documentId;
          if (typeof documentId !== 'string' || !documentId) return false;
          await chrome.scripting.executeScript({
            target:{tabId,documentIds:[documentId]},
            files:injectionFiles
          });
        } else {
          // Redirect-only handlers are intentionally injected independently
          // from the core bundle and may be refreshed while a core bundle is
          // resident. Keep their established tab-targeted activation path.
          await chrome.scripting.executeScript({target:{tabId},files:injectionFiles});
        }
        // executeScript may complete as a navigation commits. Do not report
        // activation success for a document on a different origin.
        tab = await getCurrentEligibleTab();
        if (!tab) return false;
      } catch (error) {
        // Tabs can close or navigate away between tabs.get() and executeScript().
        // This is a normal lifecycle race, not a broken extension resource.
        if (isTabUnavailableError(error)) return false;
        const errorDetails = describeScriptInjectionError(error);
        const failedBundleFiles = files.includes('content.js') ? primaryFiles : files;
        const packagedFileChecks = await inspectPackagedScriptFiles(failedBundleFiles);
        console.error('KJV Scripture Tools content-script injection failed: ' + JSON.stringify({
          tabId,
          tabUrl:tab.url,
          files:failedBundleFiles,
          optionalRedirectFiles,
          ...errorDetails,
          packagedFileChecks
        }));
        return false;
      }

      if (files.includes('content.js')) {
        // A successful executeScript call can race the content script's
        // asynchronous storage initialization. Retry the refresh once after
        // the initial message, and don't mistake a missing response for a
        // verified activation.
        for (let attempt = 0; attempt < 9; attempt++) {
          // Initialization includes asynchronous storage and page-feature
          // setup. Keep retrying the document-scoped handshake for a bounded
          // 3.6 seconds so slower sites/devices do not require a manual reload.
          if (attempt > 0) {
            await new Promise(resolve => setTimeout(resolve, 100 * attempt));
          }
          try {
            const response = await chrome.tabs.sendMessage(tabId, {type:'blbSuiteRefreshSiteFeatures'});
            if (response?.ok === true) {
              tab = await getCurrentEligibleTab();
              if (!tab) return false;
              await injectOptionalRedirectFiles();
              return true;
            }
          } catch (_) {}
        }
        // Injection succeeded, but the content script didn't acknowledge its
        // feature refresh. Report failure so the caller can retry instead of
        // silently claiming the activation completed.
        return false;
      }

      return true;
    } catch (error) {
      if (isTabUnavailableError(error)) return false;
      console.error('KJV Scripture Tools content-script activation failed:', {
        tabId, error:String(error)
      });
      return false;
    }
  })();

  contentScriptInjectionLocks.set(tabId, operation);
  try {
    return await operation;
  } finally {
    if (contentScriptInjectionLocks.get(tabId) === operation) {
      contentScriptInjectionLocks.delete(tabId);
    }
  }
}
async function ensureContentScriptInTabWithRetry(tabId, expectedUrl = '') {
  if (!Number.isInteger(tabId) || tabId < 0) return false;
  // A tab can be eligible while its document is still committing, and the
  // content bundle may finish evaluating before its asynchronous initializer
  // installs the message listener. Retry the same shared activation path while
  // rechecking the live tab, permission, and current settings on every pass.
  for (let attempt = 0; attempt < 4; attempt++) {
    let tab;
    try { tab = await chrome.tabs.get(tabId); } catch (_) { return false; }
    if (!isHttpPageUrl(tab?.url) || isSensitiveSiteUrl(tab.url)) return false;
    if (expectedUrl && tab.url !== expectedUrl) return false;
    const settings = await chrome.storage.local.get({
      masterEnabled:true,
      pageSelectionButtonSites:{},
      doubleClickBlbSites:{},
      redirectEnabled:false
    });
    if (settings.masterEnabled === false ||
        !(await shouldInjectContentScriptForTab(tab, settings)) ||
        !(await hasHostAccessForTab(tab))) return false;
    if (await ensureContentScriptInTab(tabId)) return true;
    if (attempt < 3) {
      await new Promise(resolve => setTimeout(resolve, 150 * (attempt + 1)));
    }
  }
  return false;
}

function isTrustedExtensionPageSender(sender, expectedPagePath = '') {
  if (!sender || sender.id !== chrome.runtime.id || typeof sender.url !== 'string') return false;
  try {
    const senderUrl = new URL(sender.url);
    const extensionUrl = new URL(chrome.runtime.getURL(''));
    if (senderUrl.origin !== extensionUrl.origin) return false;
    if (!expectedPagePath) return true;
    const expectedUrl = new URL(chrome.runtime.getURL(expectedPagePath));
    return senderUrl.pathname === expectedUrl.pathname;
  } catch (_) {
    return false;
  }
}

const EXTENSION_PAGE_MESSAGE_SOURCES = new Map([
  ['blbSuiteStopStudyRecording', 'popup.html'],
  ['blbSuiteSetMasterEnabled', 'popup.html'],
  ['blbSuitePrepareSiteFeatureToggle', 'popup.html'],
  ['blbSuiteEnsureContentScript', 'popup.html'],
  ['blbSuiteRefreshRedirectRules', 'popup.html'],
  ['blbSuiteBeginRedirectToggle', 'popup.html'],
  ['blbSuiteCommitRedirectToggle', 'popup.html'],
  ['blbSuiteGetStudyAutoStopMinutes', 'popup.html'],
  ['blbSuiteSetStudyAutoStopMinutes', 'popup.html'],
  ['blbSuiteRestoreStudyBackup', 'popup.html'],
  ['blbSuiteSetSiteFeaturePreference', 'popup.html'],
  ['blbSuiteGetStudyUiState', 'popup.html'],
  ['blbSuiteGetStudyBackup', 'popup.html'],
  ['blbSuiteStartStudyTopic', 'popup.html'],
  ['blbSuiteDownloadStudyTopic', 'popup.html'],
  ['blbSuiteUpdateStudyNoteToTopic', 'popup.html'],
  ['blbSuiteAddStudyNoteToTopic', 'popup.html'],
  ['blbSuiteDownloadStudyWhole', 'popup.html'],
  ['blbSuiteDownloadStudyDate', 'popup.html'],
  ['blbSuiteClearStudyTopic', 'popup.html'],
  ['blbSuiteClearStudy', 'popup.html'],
  ['blbSuiteStudyTopicHistory', 'popup.html'],
  ['blbSuiteStudyTopicMultiVerse', 'popup.html'],
  ['blbSuiteOpenStrongHistoryBatch', 'popup.html'],
  ['blbSuiteOpenHistorySearchTermsBatch', 'popup.html'],
  ['blbSuiteBeginStudyTopicSelection', 'popup.html'],
  ['blbSuiteCommitStudyTopicSelection', 'popup.html'],
  ['blbSuiteSaveStudyTopic', 'popup.html'],
  ['blbSuiteImportStudyTestData', 'popup.html'],
  ['blbSuiteClassifySelection', 'popup.html'],
  ['blbSuiteCancelSiteFeatureToggle', 'popup.html'],
  ['blbSuiteRunBCommand', 'Tutorial.html'],
  ['blbSuiteMultiVerseHandoffTiming', 'multiverse-post.html'],
  ['blbSuiteAcquireMultiVersePostSlot', 'multiverse-post.html']
]);

// Every async message must have an explicit source classification. Popup and
// options-page requests are bound to their exact extension page; the remaining
// listed requests are content-script-only and receive tab/document validation
// in isAuthorizedContentScriptSender below.
const CONTENT_SCRIPT_MESSAGE_TYPES = new Set([
  'blbSuiteOpenMultiVerseVerse',
  'blbSuiteGetPendingMultiVerseRefs',
  'blbSuiteConsumePendingMultiVerseRefs',
  'blbSuiteOpenWebsterMultiVerse',
  'blbSuiteOpenCurrentSelection',
  'blbSuiteOpenSelectionText',
  'blbSuiteOpenDoubleClickSelectionText',
  'blbSuiteStudyCaptureActive',
  'blbSuiteCaptureStudyRefs',
  'blbSuiteCaptureStudySearchTerm',
  'blbSuiteCaptureStudyStrong',
  'blbSuiteSyncSelectionContextMenu',
  'blbSuiteOpenScriptTaggerUrl',
  'blbSuiteOpenBibleRefRange',
  'blbSuiteOpenBackgroundUrl'
]);

function isAuthorizedExtensionPageMessage(message, sender) {
  const type = message?.type;
  if (typeof type !== 'string') return false;
  const expectedPagePath = EXTENSION_PAGE_MESSAGE_SOURCES.get(type);
  if (expectedPagePath) return isTrustedExtensionPageSender(sender, expectedPagePath);
  return CONTENT_SCRIPT_MESSAGE_TYPES.has(type);
}

function sameSenderDocumentUrl(left, right) {
  try {
    const a = new URL(String(left || ''));
    const b = new URL(String(right || ''));
    // Fragments can change without replacing the document. Origin, path, and
    // query identify the top-level document for the fallback used by older
    // Chromium versions that do not expose MessageSender.documentId.
    return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search;
  } catch (_) {
    return false;
  }
}

async function isLiveContentScriptSenderDocument(sender) {
  if (!sender || !Number.isInteger(sender.tab?.id) ||
      (Number.isInteger(sender.frameId) && sender.frameId !== 0)) return false;
  // The manifest injects the content bundle into the top frame only. Reject
  // subframe messages rather than treating a frame's URL as the tab's origin.
  if (typeof sender.url !== 'string' || sender.url.startsWith(chrome.runtime.getURL(''))) return false;

  // Local files and Chromium's PDF viewer use browser-managed documents.
  // Their live identity is checked through the tab URL because executeScript
  // cannot reliably target browser-owned PDF viewer documents.
  const browserManagedDocument = /^file:\/\//i.test(sender.url) || isPdfViewerTab(sender.tab);
  try {
    const liveTab = await chrome.tabs.get(sender.tab.id);
    const liveUrl = liveTab?.pendingUrl || liveTab?.url;
    const requestUrl = browserManagedDocument
      ? (sender.tab?.url || sender.url)
      : sender.url;

    // For ordinary web pages, the browser's documentId is the authoritative
    // identity. URL snapshots can disagree transiently while Chrome updates
    // tabs/navigation state, so do not reject a sender solely on either URL
    // comparison when the browser supplies a document ID.
    if (!browserManagedDocument && typeof sender.documentId === 'string' && sender.documentId) {
      const results = await chrome.scripting.executeScript({
        target:{tabId:sender.tab.id, frameIds:[0]},
        func:() => true
      });
      return results?.length === 1 &&
        results[0]?.documentId === sender.documentId;
    }

    // Preserve URL-based validation for browser-managed documents and older
    // Chromium versions that do not provide MessageSender.documentId.
    return sameSenderDocumentUrl(requestUrl, liveUrl);
  } catch (_) {
    return false;
  }
}

function contentScriptSenderDocumentId(sender) {
  if (!sender || /^file:\/\//i.test(sender.url || '') || isPdfViewerTab(sender.tab)) return null;
  return typeof sender.documentId === 'string' && sender.documentId ? sender.documentId : null;
}

async function isAuthorizedContentScriptSender(sender, allowedHosts = null) {
  if (!sender || sender.id !== chrome.runtime.id ||
      !Number.isInteger(sender.tab?.id) || typeof sender.url !== 'string') return false;
  if (sender.url.startsWith(chrome.runtime.getURL(''))) return false;
  const permissionTab = {...sender.tab, url:sender.url || sender.tab.url};
  if (!(await hasSelectionActionPermissionForTab(permissionTab))) return false;
  if (allowedHosts) {
    const host = normalizeSiteHostname(hostnameFromTabUrl(sender.url || sender.tab.url));
    if (!allowedHosts.has(host)) return false;
  }
  return isLiveContentScriptSenderDocument(sender);
}

async function isActiveTabContentScriptSender(sender) {
  if (!(await isAuthorizedContentScriptSender(sender))) return false;
  try {
    const tabs = await chrome.tabs.query({active:true, lastFocusedWindow:true});
    return tabs[0]?.id === sender.tab.id;
  } catch (_) {
    return false;
  }
}

const BLB_CONTENT_SCRIPT_HOSTS = new Set([BLB_HOSTNAME]);
const BLB_AND_WEBSTER_CONTENT_SCRIPT_HOSTS = new Set([
  BLB_HOSTNAME,
  'webstersdictionary1828.com'
]);

function isSourceCollectorContentScriptSender(sender) {
  const host = normalizeSiteHostname(hostnameFromTabUrl(sender?.url || sender?.tab?.url));
  return host === BLB_HOSTNAME ||
    Object.prototype.hasOwnProperty.call(globalThis.BLBSourcePageCollectorSites || {}, host);
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'blbSuiteMultiVerseHandoffTiming' ||
      !isTrustedExtensionPageSender(sender, 'multiverse-post.html')) return false;
  const entry = message.entry && typeof message.entry === 'object' ? message.entry : {};
  console.info('[BLB MV timing]', 'handoff' +
    ' tabId=' + (sender?.tab?.id ?? 'null') +
    ' stage=' + String(entry.stage || 'unknown') +
    ' at=' + (entry.at ?? Date.now()) +
    ' handoffStartedAt=' + (entry.handoffStartedAt ?? '') +
    ' queueRequestedAt=' + (entry.queueRequestedAt ?? '') +
    ' sinceHandoffStartMs=' + (entry.sinceHandoffStartMs ?? '') +
    ' sinceQueueRequestMs=' + (entry.sinceQueueRequestMs ?? '') +
    ' refChars=' + (entry.refChars ?? '') +
    ' ok=' + (entry.ok ?? '')
  );
  return false;
});

function recordBlbBackgroundSelectionStage(stage, startedAt, details = {}) {
  try {
    if (globalThis.__blbSuiteEnableSelectionStageTiming !== true) return;
    const rows = Array.isArray(globalThis.__blbSuiteSelectionStageTimings) ? globalThis.__blbSuiteSelectionStageTimings : [];
    rows.push({action:String(globalThis.__blbSuiteSelectionTimingAction || 'unknown'),stage,durationMs:Number((performance.now()-startedAt).toFixed(3)),...details});
    globalThis.__blbSuiteSelectionStageTimings = rows;
  } catch (_) {}
}
const ASYNC_MESSAGE_TYPES = new Set(["blbSuiteBeginStudyTopicSelection","blbSuiteCommitStudyTopicSelection","blbSuiteBeginRedirectToggle","blbSuiteCommitRedirectToggle","blbSuiteSetMasterEnabled","blbSuitePrepareSiteFeatureToggle","blbSuiteCancelSiteFeatureToggle","blbSuiteSetSiteFeaturePreference","blbSuiteRestoreStudyBackup","blbSuiteOpenMultiVerseVerse","blbSuiteGetStudyUiState","blbSuiteGetStudyBackup","blbSuiteSaveStudyTopic","blbSuiteStartStudyTopic","blbSuiteDownloadStudyTopic","blbSuiteDownloadStudyWhole","blbSuiteDownloadStudyDate","blbSuiteClearStudy","blbSuiteClearStudyTopic","blbSuiteGetStudyAutoStopMinutes","blbSuiteSetStudyAutoStopMinutes","blbSuiteAddStudyNoteToTopic","blbSuiteUpdateStudyNoteToTopic","blbSuiteStudyTopicMultiVerse","blbSuiteGetPendingMultiVerseRefs","blbSuiteConsumePendingMultiVerseRefs","blbSuiteOpenWebsterMultiVerse","blbSuiteStudyTopicHistory","blbSuiteOpenStrongHistoryBatch","blbSuiteOpenHistorySearchTermsBatch","blbSuiteImportStudyTestData","blbSuiteClassifySelection","blbSuiteOpenCurrentSelection","blbSuiteOpenSelectionText","blbSuiteOpenDoubleClickSelectionText","blbSuiteStudyCaptureActive","blbSuiteStopStudyRecording","blbSuiteEnsureContentScript","blbSuiteCaptureStudyRefs","blbSuiteCaptureStudySearchTerm","blbSuiteCaptureStudyStrong","blbSuiteRefreshRedirectRules","blbSuiteSyncSelectionContextMenu","blbSuiteOpenBackgroundUrl","blbSuiteOpenBibleRefRange","blbSuiteOpenScriptTaggerUrl","blbSuiteRunBCommand"]);

// Serialize MultiVerse POST scheduling while creating all destination tabs immediately.
// Reserve submission timestamps in one shared FIFO queue, but never sleep inside the
// extension service worker: Chrome can delay worker timers dramatically under load.
// Each handoff page waits until its reserved timestamp before submitting its POST.
const MULTIVERSE_POST_MIN_INTERVAL_MS = 1500;
const MULTIVERSE_POST_LAST_SCHEDULED_KEY = 'blbSuiteLastMultiVersePostScheduledAt';
const MULTIVERSE_POST_RESERVATIONS_KEY = 'blbSuiteMultiVersePostReservations';
const MULTIVERSE_POST_RESERVATION_TTL_MS = 10 * 60 * 1000;
const MULTIVERSE_POST_MAX_RESERVATIONS = 500;
// Prefer session-scoped state, but retain a durable fallback for Chromium
// builds that expose storage.local without storage.session.
const MULTIVERSE_POST_SCHEDULE_STORAGE = chrome.storage.session || chrome.storage.local;
let lastMultiVersePostScheduledAt = 0;
let pendingMultiVersePostSlot = Promise.resolve();

// Keep queue admission in its own message listener. The general async router
// handles many unrelated operations; isolating this timing-sensitive response
// avoids coupling queue delivery to that router's async dispatch path.
// Persist only the most recent reservation outside worker memory so a restart
// cannot reset the global submission interval between handoff tabs. Prefer
// session storage; the local-storage fallback is safe because expired timestamps
// do not delay later submissions.
// All MultiVerse submissions use one shared FIFO schedule and one interval, regardless of source.
function grantMultiVersePostSlot(minimumIntervalMs, tabId = null, queuedAt = Date.now(), requestId = '') {
  const slot = pendingMultiVersePostSlot.then(async () => {
    const queueStartedAt = Date.now();
    const stored = await MULTIVERSE_POST_SCHEDULE_STORAGE.get({
      [MULTIVERSE_POST_LAST_SCHEDULED_KEY]:0,
      [MULTIVERSE_POST_RESERVATIONS_KEY]:{}
    });
    const persistedLastScheduledAt = Number(stored[MULTIVERSE_POST_LAST_SCHEDULED_KEY]) || 0;
    const reservations = stored[MULTIVERSE_POST_RESERVATIONS_KEY] &&
      typeof stored[MULTIVERSE_POST_RESERVATIONS_KEY] === 'object' &&
      !Array.isArray(stored[MULTIVERSE_POST_RESERVATIONS_KEY])
      ? stored[MULTIVERSE_POST_RESERVATIONS_KEY]
      : {};
    const existingReservation = requestId ? reservations[requestId] : null;
    const existingSubmitAt = Number(existingReservation?.submitAt);
    const existingCreatedAt = Number(existingReservation?.createdAt);
    if (Number.isFinite(existingSubmitAt) && existingSubmitAt > 0 &&
        Number.isFinite(existingCreatedAt) &&
        queueStartedAt - existingCreatedAt <= MULTIVERSE_POST_RESERVATION_TTL_MS) {
      console.info(
        '[BLB MV timing] stage=queue-slot-reused' +
        ' tabId=' + tabId +
        ' requestId=' + requestId +
        ' scheduledAt=' + existingSubmitAt
      );
      return {ok:true, submitAt:existingSubmitAt};
    }

    const previousScheduledAt = Math.max(lastMultiVersePostScheduledAt, persistedLastScheduledAt);
    const scheduledAt = Math.max(queueStartedAt, previousScheduledAt + minimumIntervalMs);
    const intervalWaitMs = scheduledAt - queueStartedAt;
    lastMultiVersePostScheduledAt = scheduledAt;

    // Keep a bounded, session-persisted idempotency ledger so a retry after a
    // lost response or MV3 worker restart reuses its original FIFO reservation.
    const retainedReservations = Object.entries(reservations)
      .filter(([, reservation]) => {
        const createdAt = Number(reservation?.createdAt);
        return Number.isFinite(createdAt) &&
          queueStartedAt - createdAt <= MULTIVERSE_POST_RESERVATION_TTL_MS;
      })
      .slice(-MULTIVERSE_POST_MAX_RESERVATIONS + 1);
    const nextReservations = Object.fromEntries(retainedReservations);
    if (requestId) nextReservations[requestId] = {submitAt:scheduledAt, createdAt:queueStartedAt};
    await MULTIVERSE_POST_SCHEDULE_STORAGE.set({
      [MULTIVERSE_POST_LAST_SCHEDULED_KEY]:scheduledAt,
      [MULTIVERSE_POST_RESERVATIONS_KEY]:nextReservations
    });
    console.info(
      '[BLB MV timing] stage=queue-slot-reserved' +
      ' tabId=' + tabId +
      ' requestId=' + requestId +
      ' queuedAt=' + queuedAt +
      ' queueStartedAt=' + queueStartedAt +
      ' scheduledAt=' + scheduledAt +
      ' totalQueueAdmissionMs=' + (queueStartedAt - queuedAt) +
      ' intervalWaitMs=' + intervalWaitMs
    );
    return {ok:true, submitAt:scheduledAt};
  });
  pendingMultiVersePostSlot = slot.then(() => undefined, () => undefined);
  return slot;
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'blbSuiteAcquireMultiVersePostSlot') return false;
  if (!isTrustedExtensionPageSender(sender, 'multiverse-post.html')) {
    sendResponse({ok:false, error:'Unauthorized sender'});
    return false;
  }
  const queuedAt = Date.now();
  const tabId = sender?.tab?.id ?? null;
  const requestId = typeof message.requestId === 'string' ? message.requestId.trim() : '';
  if (!requestId || requestId.length > 128) {
    sendResponse({ok:false, error:'Invalid Multi-Verse queue request ID'});
    return false;
  }
  console.info('[BLB MV timing]', {stage:'queue-request-received', tabId, requestId, queuedAt});
  const respondSafely = response => {
    try { sendResponse(response); } catch (_) {}
  };
  grantMultiVersePostSlot(MULTIVERSE_POST_MIN_INTERVAL_MS, tabId, queuedAt, requestId).then(
    respondSafely,
    error => respondSafely({ok:false, error:String(error)})
  );
  return true;
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !ASYNC_MESSAGE_TYPES.has(message.type)) return false;
  if (!isAuthorizedExtensionPageMessage(message, sender)) {
    sendResponse({ok:false, error:'Unauthorized sender'});
    return false;
  }
  (async () => {
  if (!message) return;

  if (message.type === 'blbSuiteOpenMultiVerseVerse') {
    if (!(await isSuiteEnabled()) ||
        !(await isAuthorizedContentScriptSender(sender, BLB_CONTENT_SCRIPT_HOSTS))) {
      sendResponse({ok:false, error:'Unauthorized sender'});
      return true;
    }
    const url = String(message.url || '').trim();
    if (!/^https:\/\/www\.blueletterbible\.org\/kjv\/[^/]+\/\d+\/\d+(?:\/s_\d+)?\/?(?:[?#].*)?$/i.test(url)) {
      sendResponse({ok:false, reason:'invalid-kjv-url'});
      return true;
    }
    try {
      const result = await openBlbDestination(url, true, true);
      sendResponse({ok:true, tabId:result?.id ?? result?.tab?.id ?? null});
    } catch (error) {
      sendResponse({ok:false, error:String(error)});
    }
    return true;
  }

  if (message.type === 'blbSuiteGetStudyUiState') {
    try { sendResponse({ok:true, ...(await getStudyUiState())}); } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteGetStudyBackup') {
    try { sendResponse({ok:true, study:await getStudyBackupFromPopup()}); }
    catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteRestoreStudyBackup') {
    try { sendResponse(await restoreStudyBackupFromPopup(message.study)); }
    catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteBeginStudyTopicSelection') {
    try { sendResponse(await beginStudyTopicSelection(message.requestId)); }
    catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteCommitStudyTopicSelection') {
    try { sendResponse(await commitStudyTopicSelection(message.requestId, message.topic)); }
    catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteSaveStudyTopic') {
    try { sendResponse(await saveStudyTopicFromPopup(message.title, message.requestId)); }
    catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteStartStudyTopic') {
    try { sendResponse(await startStudyTopicFromPopup(message.title, message.note, undefined, message.requestId)); } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteDownloadStudyTopic') {
    try { sendResponse({ok:await downloadStudyTopicFromPopup(message.topic)}); } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteDownloadStudyWhole') {
    try { sendResponse({ok:await downloadStudyWholeFromPopup()}); } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteDownloadStudyDate') {
    try { sendResponse({ok:await downloadStudyDateFromPopup(message.date)}); } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteClearStudy') {
    try { sendResponse(await clearStudySessions()); } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteClearStudyTopic') {
    if (!Object.prototype.hasOwnProperty.call(message, 'expectedCurrentSessionId')) {
      sendResponse({ok:false, reason:'stale-session'});
      return true;
    }
    const expectedCurrentSessionId = String(message.expectedCurrentSessionId || '');
    try { sendResponse(await clearStudyTopic(message.topic, undefined, expectedCurrentSessionId)); }
    catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteGetStudyAutoStopMinutes') {
    try { sendResponse({ok:true, minutes:await getStudyAutoStopMinutes(), options:STUDY_AUTOSTOP_OPTIONS}); } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }
  if (message.type === 'blbSuiteSetStudyAutoStopMinutes') {
    try {
      const value = Number(message.minutes);
      if (value !== 0 && !STUDY_AUTOSTOP_OPTIONS.includes(value)) { sendResponse({ok:false, error:'Invalid auto-stop interval'}); return true; }
      sendResponse(await updateStudyAutoStopMinutes(value));
    } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteAddStudyNoteToTopic') {
    try { sendResponse(await addStudyNoteToTopic(message.topic, message.note, message.sessionId)); }
    catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteUpdateStudyNoteToTopic') {
    try { sendResponse(await updateStudyNoteToTopic(message.topic, message.originalNote, message.note, message.sessionId)); }
    catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteStudyTopicMultiVerse') {
    try { sendResponse(await openStudyTopicMultiVerse(message.topic)); } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteGetPendingMultiVerseRefs') {
    if (!(await isSuiteEnabled()) ||
        !(await isAuthorizedContentScriptSender(sender, BLB_CONTENT_SCRIPT_HOSTS))) {
      sendResponse({ok:false, error:'Unauthorized sender'});
      return true;
    }
    try {
      const tabId = sender?.tab?.id;
      const data = await chrome.storage.local.get({blbSuitePendingMultiVerseRefsByTab:{}});
      const map = data.blbSuitePendingMultiVerseRefsByTab && typeof data.blbSuitePendingMultiVerseRefsByTab === 'object' ? data.blbSuitePendingMultiVerseRefsByTab : {};
      const refs = tabId != null ? map[String(tabId)] : null;
      sendResponse({ok:true, refs:Array.isArray(refs) ? refs : null});
    } catch (error) { sendResponse({ok:false, refs:null, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteConsumePendingMultiVerseRefs') {
    if (!(await isSuiteEnabled()) ||
        !(await isAuthorizedContentScriptSender(sender, BLB_CONTENT_SCRIPT_HOSTS))) {
      sendResponse({ok:false, error:'Unauthorized sender'});
      return true;
    }
    try {
      const tabId = sender?.tab?.id;
      if (tabId != null) {
        await updatePendingMultiVerseRefsByTab(map => {
          delete map[String(tabId)];
        });
      }
      sendResponse({ok:true});
    } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteOpenWebsterMultiVerse') {
    if (!(await isSuiteEnabled()) ||
        !(await isAuthorizedContentScriptSender(sender)) ||
        !isSourceCollectorContentScriptSender(sender)) {
      sendResponse({ok:false, error:'Unauthorized sender'});
      return true;
    }
    try {
      sendResponse(await openBlbMultiVerseRefs(message.refs || [], true));
    } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteStudyTopicHistory') {
    try { sendResponse(await getStudyTopicHistory(message.topic)); } catch (error) { sendResponse({ok:false, error:String(error), refs:[], strongs:[], searchTerms:[]}); }
    return true;
  }

  // A history batch is owned by the service worker once accepted. Popup closure
  // must not interrupt later destinations in the same user-requested batch.
  if (message.type === 'blbSuiteOpenStrongHistoryBatch') {
    const values = Array.isArray(message.values)
      ? [...new Set(message.values.map(value => canonicalStrongValue(value)).filter(Boolean))]
      : [];
    if (!values.length || values.length > 200) {
      sendResponse({ok:false, reason:values.length > 200 ? 'too-many-destinations' : 'empty'});
      return true;
    }
    const failures = [];
    let opened = 0;
    for (let index = 0; index < values.length; index++) {
      const value = values[index];
      const url = resolveStrongDestinationUrl(value);
      if (!url) { failures.push({value, reason:'invalid-strong'}); continue; }
      const activate = index === values.length - 1;
      try {
        const result = await openBlbDestination(url, activate, activate);
        if (result?.id != null || result?.tab?.id != null) opened++;
        else failures.push({value, reason:'tab-open-failed'});
      } catch (error) {
        failures.push({value, reason:'tab-open-failed', error:String(error)});
      }
    }
    sendResponse({ok:failures.length === 0, opened, total:values.length, failures});
    return true;
  }

  if (message.type === 'blbSuiteOpenHistorySearchTermsBatch') {
    const urls = Array.isArray(message.urls) ? [...new Set(message.urls.map(value => String(value || '').trim()).filter(Boolean))] : [];
    if (!urls.length || urls.length > 200) {
      sendResponse({ok:false, reason:urls.length > 200 ? 'too-many-destinations' : 'empty'});
      return true;
    }
    const failures = [];
    let opened = 0;
    for (const url of urls) {
      let validSearchUrl = false;
      try {
        const parsed = new URL(url);
        validSearchUrl = parsed.origin === 'https://www.blueletterbible.org' &&
          parsed.pathname === '/search/search.cfm' && !!parsed.search;
      } catch (_) {}
      if (!validSearchUrl) {
        failures.push({url, reason:'invalid-url'});
        continue;
      }
      try {
        const result = await openBlbDestination(url, true, true);
        if (result?.id != null || result?.tab?.id != null) opened++;
        else failures.push({url, reason:'tab-open-failed'});
      } catch (error) {
        failures.push({url, reason:'tab-open-failed', error:String(error)});
      }
    }
    sendResponse({ok:failures.length === 0, opened, total:urls.length, failures});
    return true;
  }

  if (message.type === 'blbSuiteImportStudyTestData') {
    try {
      const added = await seedStudyTestData();
      sendResponse({ok:true, added});
    } catch (error) {
      console.error('KJV Scripture Tools: unable to import study test data:', error);
      sendResponse({ok:false, error:String(error)});
    }
    return true;
  }

  if (message.type === 'blbSuiteClassifySelection') {
    if (!(await isSuiteEnabled())) {
      sendResponse({ok:true, valid:false, type:'DISABLED'});
      return true;
    }
    try {
      const decision = await classifySelectionForBlb(String(message.text || ''));
      sendResponse({ok:true, ...decision});
    } catch (error) {
      console.error('KJV Scripture Tools selection classification:', error);
      sendResponse({ok:true, valid:false, type:'INVALID'});
    }
    return true;
  }

  if (message.type === 'blbSuiteOpenCurrentSelection') {
    // Reuse the command's complete site-policy path while pinning selection
    // reads and selection clearing to the requesting document.
    try {
      const result = await handleOpenBibleSelectionCommand(sender);
      sendResponse(result || {ok:false, reason:'selection-not-opened'});
    } catch (error) {
      console.error('KJV Scripture Tools Alt+B message:', error);
      sendResponse({ok:false, error:String(error)});
    }
    return true;
  }

  if (message.type === 'blbSuiteOpenSelectionText' || message.type === 'blbSuiteOpenDoubleClickSelectionText') {
    const isDoubleClickAction = message.type === 'blbSuiteOpenDoubleClickSelectionText';
    const expectedStudySessionId = await getStudyCaptureSessionIdAtRequestStart();
    if (!(await isSuiteEnabled())) {
      sendResponse({ok:false, reason:'disabled'});
      return true;
    }
    // Optional host access can be revoked while this document's content script
    // is still resident. Re-check the sender tab at dispatch time so neither
    // the floating Show on BLB button nor Double-click can use stale access.
    if (!(await isAuthorizedContentScriptSender(sender))) {
      sendResponse({ok:false, reason:'host-permission-revoked'});
      return true;
    }
    if (!(await isActiveTabContentScriptSender(sender))) {
      sendResponse({ok:false, reason:'unauthorized-sender'});
      return true;
    }
    const text = String(message.text || '').trim();
    if (!text) {
      sendResponse({ok:false});
      return true;
    }
    // Deduplicate at the message boundary. This is intentionally generic: it
    // protects Show on BLB, Double-Click BLB, and any other future caller from
    // duplicate delivery before the request reaches tab management.
    if (!shouldAcceptSelectionOpenRequest(sender?.tab?.id, text, message.requestId, contentScriptSenderDocumentId(sender))) {
      sendResponse({ok:true, deduplicated:true});
      return true;
    }
    // Double-Click has its own decision path: its content-script gesture
    // resolver uses the physical click position and passes an explicit
    // contextualReference when it has one. Do not run the Show on BLB / Alt+B
    // contextual-selection fallback here; it can replace the clicked token's
    // local context with another nearby occurrence.
    if (isDoubleClickAction) {
      try {
        if (normalizeSiteHostname(hostnameFromTabUrl(sender?.tab?.url)) === BLB_HOSTNAME) {
          const result = await openBlbPageSelection(text, message.tabBehavior || {activeIfNew:true, activateExisting:true}, expectedStudySessionId);
          sendResponse({...result, sourceSite:BLB_HOSTNAME, actionSource:'double-click'});
          return true;
        }
        const behavior = message.tabBehavior && typeof message.tabBehavior === 'object' ? {
          activeIfNew: !!message.tabBehavior.activeIfNew,
          activateExisting: !!message.tabBehavior.activateExisting
        } : {activeIfNew:true, activateExisting:true};
        // This explicit override is emitted only by the Double-Click resolver
        // for a numbered book name without a chapter/verse. Keep it separate
        // from Show on BLB and Alt+B selection classification.
        const standaloneBookNumber=Number(message.standaloneBookNumber);
        if (Number.isInteger(standaloneBookNumber) && standaloneBookNumber >= 1 && standaloneBookNumber <= 66) {
          const standaloneBook=bookData.find(book => Number(book.bookNumber) === standaloneBookNumber);
          if (standaloneBook) {
            // BOOKS entries expose urlKey, not a prebuilt url property.
            // Resolve the canonical first verse through the shared reference
            // core so standalone numeric book labels (1–66) open the real BLB
            // destination instead of creating an empty extension tab.
            const standaloneBookReference = resolveBibleReference(
              standaloneBook.name, 1, 1, 1
            );
            if (!standaloneBookReference?.url) {
              sendResponse({ok:false, reason:'standalone-book-reference-unavailable'});
              return true;
            }
            await openBlbDestination(
              standaloneBookReference.url,
              !!behavior.activeIfNew,
              !!behavior.activateExisting
            );
            sendResponse({ok:true,bookOnly:true,standaloneNumericBook:true,actionSource:'double-click'});
            return true;
          }
        }
        const criteriaSearchText=String(message.criteriaSearchText || '').trim();
        // Criteria Search is textual, never a destination for bare numbers or
        // numeric reference fragments. Keep this guard at the dispatch boundary
        // so every content-script caller is protected, even if its classifier
        // accidentally supplies criteriaSearchText.
        if (criteriaSearchText && /^[\\d\\s:.,;\\-–—]+$/.test(criteriaSearchText)) {
          sendResponse({ok:false, reason:'numeric-only-criteria-search'});
          return true;
        }
        if (criteriaSearchText) {
          await openBlbDestination(
            `${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(criteriaSearchText).replace(/%20/g,'+')}`,
            !!behavior.activeIfNew,
            !!behavior.activateExisting
          );
          sendResponse({ok:true,criteriaSearch:true,actionSource:'double-click'});
          return true;
        }
        if (Array.isArray(message.contextualReference?.refs) && message.contextualReference.refs.length > 1) {
          const contextualStudyCapture = recordStudyRefs(message.contextualReference.refs.map(ref => parseBlbKjvUrlToStudyRef(ref.url)).filter(Boolean), expectedStudySessionId);
          const result = await openBlbMultiVerseRefs(message.contextualReference.refs, !!behavior.activeIfNew || !!behavior.activateExisting);
          await contextualStudyCapture;
          sendResponse({...result, contextual:true, multiVerse:true, actionSource:'double-click'});
          return true;
        }
        const doubleClickSelectedRefs = extractBibleRefsFromSelectedTextUncached(normalizeSelectedScriptureText(text));
        if (message.contextualReference?.url && doubleClickSelectedRefs.length < 2) {
          await openSelectedPdfBibleRefs(text, behavior, message.contextualReference, expectedStudySessionId);
          sendResponse({ok:true, contextual:true, actionSource:'double-click'});
          return true;
        }
        const doubleClickBookOnly = getSelectedBookOnlyReference(normalizeSelectedScriptureText(text));
        if (doubleClickBookOnly?.url && !message.contextualReference?.url) {
          await recordStudyRefs([parseBlbKjvUrlToStudyRef(doubleClickBookOnly.url)].filter(Boolean), expectedStudySessionId);
          await openBlbDestination(doubleClickBookOnly.url, !!behavior.activeIfNew, !!behavior.activateExisting);
          sendResponse({ok:true, bookOnly:true, actionSource:'double-click'});
          return true;
        }
        await openSelectedPdfBibleRefs(text, behavior, null, expectedStudySessionId);
        sendResponse({ok:true, actionSource:'double-click'});
      } catch (error) {
        console.error('KJV Scripture Tools Double-Click selection:', error);
        sendResponse({ok:false});
      }
      return true;
    }

    try {
      const behavior = message.tabBehavior && typeof message.tabBehavior === 'object' ? {
        activeIfNew: !!message.tabBehavior.activeIfNew,
        activateExisting: !!message.tabBehavior.activateExisting
      } : {activeIfNew:true, activateExisting:true};
      const normalizedToken = normalizeSelectedScriptureText(text).normalize('NFKC');
      const isSingleToken = !!normalizedToken && !/\s/.test(normalizedToken) &&
        /^[\p{L}\p{N}][\p{L}\p{N}.'-]*$/u.test(normalizedToken);
      // Message-based Show on BLB handoffs that do not already carry a
      // validated positional result must resolve while the page's live Range
      // is still available. This keeps test/integration callers on the same
      // content-script entry point as the native right-click menu and Alt+B.
      const contextualReference = message.contextualReference ||
        (!message.contextualReferenceResolved && isSingleToken
          ? await getContextualSelectionReference(sender?.tab?.id, text)
          : null);
      const criteriaSearchText = String(message.criteriaSearchText || '').trim();
      if (!contextualReference && criteriaSearchText) {
        const criteriaBook = resolveBibleBook(criteriaSearchText);
        if (!criteriaBook) {
          sendResponse({ok:false, reason:'invalid-numbered-book-search'});
          return true;
        }
        await openBlbDestination(
          `${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(criteriaBook.name).replace(/%20/g,'+')}`,
          !!behavior.activeIfNew,
          !!behavior.activateExisting
        );
        sendResponse({ok:true,criteriaSearch:true,actionSource:'show-on-blb'});
        return true;
      }
      const result = await openSharedSelectionAction({
        tabId:sender?.tab?.id,
        tabUrl:sender?.url || sender?.tab?.url || '',
        text,
        behavior,
        documentId:contentScriptSenderDocumentId(sender),
        contextualReference:contextualReference || null,
        contextualReferenceResolved: message.contextualReferenceResolved === true || !!contextualReference,
        directUrl:message.directUrl || '',
        expectedStudySessionId
      });
      sendResponse(result);
    } catch (error) {
      console.error('KJV Scripture Tools shared selection action:', {
        tabId:sender?.tab?.id ?? null,
        tabUrl:sender?.tab?.url || '',
        selectedText:String(message.text || ''),
        requestId:String(message.requestId || ''),
        error:String(error),
        stack:error?.stack || ''
      });
      sendResponse({ok:false, reason:'selection-open-failed', error:String(error)});
    }
    return true;
  }

  if (message.type === 'blbSuiteStudyCaptureActive') {
    if (!(await isSuiteEnabled()) ||
        !(await isAuthorizedContentScriptSender(sender, BLB_AND_WEBSTER_CONTENT_SCRIPT_HOSTS))) {
      sendResponse({ok:false, error:'Unauthorized sender'});
      return true;
    }
    try {
      const data = await getStudySessions();
      const current = data.sessions.find(s => s.id === data.currentId);
      const active = !!current && String(current.title || '').trim().toLowerCase() !== 'uncategorized';
      sendResponse({ok:true, active, sessionId:active ? current.id : '', recordingTopic:current?.title || ''});
    } catch (error) { sendResponse({ok:false, error:String(error), active:false, recordingTopic:''}); }
    return true;
  }

  if (message.type === 'blbSuiteStopStudyRecording') {
    const expectedSessionId = String(message.sessionId || '').trim();
    if (!expectedSessionId) { sendResponse({ok:false, reason:'stale-session'}); return true; }
    try { sendResponse(await stopStudyRecording('manual', undefined, expectedSessionId)); }
    catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteSetMasterEnabled') {
    const enabled = message.enabled === true;
    runMasterToggle(async () => {
      if (!enabled) {
        const stopped = await stopStudyRecordingUnlocked();
        if (!stopped?.ok) return {ok:false, reason:stopped?.reason || 'study-stop-failed'};
      }
      await chrome.storage.local.set({
        masterEnabled:enabled,
        studySelectedTopic:'',
        studySelectedTopicRequestId:`master-toggle-${Date.now()}-${Math.random().toString(36).slice(2)}`
      });
      return {ok:true, enabled};
    }).then(sendResponse).catch(error => sendResponse({ok:false,error:String(error)}));
    return true;
  }

  if (message.type === 'blbSuitePrepareSiteFeatureToggle') {
    try {
      const origin = String(message.origin || '');
      let originHost = '';
      try { originHost = new URL(origin).hostname; } catch (_) {}
      if (isSensitiveSiteHostname(originHost)) { sendResponse({ok:false,blockedSensitiveSite:true}); return true; }
      const feature = message.feature === 'pageButton' ? 'pageButton' : message.feature === 'doubleClick' ? 'doubleClick' : '';
      const parsed = new URL(origin.endsWith('/*') ? origin.slice(0,-1) : origin);
      if (!feature || !/^https?:$/.test(parsed.protocol)) { sendResponse({ok:false}); return true; }
      const key = normalizeSiteHostname(parsed.hostname);
      const blbSite = key === BLB_HOSTNAME;
      if (!key || (blbSite && feature !== 'pageButton')) {
        sendResponse({ok:false,...(blbSite ? {blockedBlbDoubleClick:true} : {})});
        return true;
      }
      const permissionOrigin = parsed.origin + '/*';
      let requestId = '';
      const prepared = await serializePendingSiteFeatureToggleMutation(async () => {
        const data = await chrome.storage.local.get({
          masterEnabled:true,pendingSiteFeatureToggles:{},siteFeaturePreferenceRequestIds:{}
        });
        if (data.masterEnabled === false) return false;
        const pending = data.pendingSiteFeatureToggles && typeof data.pendingSiteFeatureToggles === 'object'
          ? {...data.pendingSiteFeatureToggles} : {};
        const entries = Object.fromEntries(pendingSiteFeatureEntries(pending[permissionOrigin]));
        const requestedAt = Date.now();
        requestId = requestedAt + '-' + Math.random().toString(36).slice(2);
        entries[feature] = {requestedAt,requestId};
        pending[permissionOrigin] = serializePendingSiteFeatureEntries(Object.entries(entries));
        const requestIds = data.siteFeaturePreferenceRequestIds && typeof data.siteFeaturePreferenceRequestIds === 'object'
          ? {...data.siteFeaturePreferenceRequestIds} : {};
        // Claim latest intent before Chrome's permission prompt resolves.
        // This immediately fences off any older popup's delayed rollback.
        requestIds[permissionOrigin + '|' + feature] = requestId;
        await chrome.storage.local.set({
          pendingSiteFeatureToggles:pending,
          siteFeaturePreferenceRequestIds:requestIds
        });
        return true;
      });
      if (prepared) await schedulePendingSiteFeatureToggleCleanup();
      sendResponse(prepared ? {ok:true,pending:true,requestId} : {ok:false});
    } catch (error) { sendResponse({ok:false,error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteCancelSiteFeatureToggle') {
    try {
      const origin = String(message.origin || '');
      const parsed = new URL(origin.endsWith('/*') ? origin.slice(0,-1) : origin);
      const feature = message.feature === 'pageButton' ? 'pageButton' : message.feature === 'doubleClick' ? 'doubleClick' : '';
      if (!feature || !/^https?:$/.test(parsed.protocol)) { sendResponse({ok:false}); return true; }
      const permissionOrigin = parsed.origin + '/*';
      await serializePendingSiteFeatureToggleMutation(async () => {
        const data = await chrome.storage.local.get({
          pendingSiteFeatureToggles:{},siteFeaturePreferenceRequestIds:{}
        });
        const pending = data.pendingSiteFeatureToggles && typeof data.pendingSiteFeatureToggles === 'object'
          ? {...data.pendingSiteFeatureToggles} : {};
        const entries = Object.fromEntries(pendingSiteFeatureEntries(pending[permissionOrigin]));
        const requestIds = data.siteFeaturePreferenceRequestIds && typeof data.siteFeaturePreferenceRequestIds === 'object'
          ? {...data.siteFeaturePreferenceRequestIds} : {};
        const requestKey = permissionOrigin + '|' + feature;
        // A popup may cancel only the pending permission intent it created.
        if (!message.requestId || entries[feature]?.requestId !== message.requestId ||
            requestIds[requestKey] !== message.requestId) return;
        delete entries[feature];
        delete requestIds[requestKey];
        const remaining = serializePendingSiteFeatureEntries(Object.entries(entries));
        if (remaining) pending[permissionOrigin] = remaining;
        else delete pending[permissionOrigin];
        await chrome.storage.local.set({
          pendingSiteFeatureToggles:pending,
          siteFeaturePreferenceRequestIds:requestIds
        });
      });
      sendResponse({ok:true});
    } catch (error) { sendResponse({ok:false,error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteSetSiteFeaturePreference' &&
      (message.siteKey === '__blb_local_pdf__' || message.siteKey === '__blb_pdf_viewer__')) {
    try {
      const feature = message.feature === 'pageButton' ? 'pageButton' : '';
      if (!feature || typeof message.enabled !== 'boolean' ||
          (message.requestId != null && (typeof message.requestId !== 'string' || message.requestId.length > 160))) {
        sendResponse({ok:false});
        return true;
      }
      const siteKey = message.siteKey;
      const ok = await serializePendingSiteFeatureToggleMutation(async () => {
        const data = await chrome.storage.local.get({
          masterEnabled:true,
          pageSelectionButtonSites:{}
        });
        if (message.enabled && data.masterEnabled === false) return false;
        const pageSites = data.pageSelectionButtonSites && typeof data.pageSelectionButtonSites === 'object'
          ? {...data.pageSelectionButtonSites} : {};
        pageSites[siteKey] = message.enabled;
        await chrome.storage.local.set({pageSelectionButtonSites:pageSites});
        return true;
      });
      // Synchronize the focused PDF's native menu before acknowledging the
      // popup write. The storage listener remains the recovery path for other
      // windows and worker wakeups.
      if (ok) {
        try {
          const tabs = await chrome.tabs.query({active:true,lastFocusedWindow:true});
          if (tabs[0] && pageSelectionSettingKeyFromTab(tabs[0]) === siteKey) {
            await syncPdfSelectionContextMenuVisibility(tabs[0]);
          }
        } catch (_) {}
      }
      sendResponse({ok:ok === true});
    } catch (error) { sendResponse({ok:false,error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteSetSiteFeaturePreference') {
    try {
      const origin = String(message.origin || '');
      const parsed = new URL(origin.endsWith('/*') ? origin.slice(0,-1) : origin);
      const feature = message.feature === 'pageButton' ? 'pageButton' : message.feature === 'doubleClick' ? 'doubleClick' : '';
      const enabled = message.enabled === true;
      const key = normalizeSiteHostname(parsed.hostname);
      if (!feature || typeof message.enabled !== 'boolean' || !/^https?:$/.test(parsed.protocol) ||
          !key || isSensitiveSiteHostname(parsed.hostname) ||
          (key === BLB_HOSTNAME && feature !== 'pageButton')) {
        sendResponse({ok:false});
        return true;
      }
      const permissionOrigin = parsed.origin + '/*';
      await serializePendingSiteFeatureToggleMutation(async () => {
        const data = await chrome.storage.local.get({
          masterEnabled:true,pendingSiteFeatureToggles:{},
          pageSelectionButtonSites:{},doubleClickBlbSites:{},siteFeaturePreferenceRequestIds:{}
        });
        if (enabled && (data.masterEnabled === false || !message.requestId)) return false;
        const pending = data.pendingSiteFeatureToggles && typeof data.pendingSiteFeatureToggles === 'object'
          ? {...data.pendingSiteFeatureToggles} : {};
        const entries = Object.fromEntries(pendingSiteFeatureEntries(pending[permissionOrigin]));
        const requestIds = data.siteFeaturePreferenceRequestIds && typeof data.siteFeaturePreferenceRequestIds === 'object'
          ? {...data.siteFeaturePreferenceRequestIds} : {};
        const requestKey = permissionOrigin + '|' + feature;
        if (message.conditionalRollback === true) {
          // A failed activation may undo only the exact ON request that started
          // it. A newer popup write replaces this token, making stale rollback
          // an acknowledged no-op rather than an overwrite.
          if (!message.requestId || requestIds[requestKey] !== message.requestId) return true;
          delete entries[feature];
          delete requestIds[requestKey];
        } else if (enabled && entries[feature]?.requestId !== message.requestId) {
          // The permission onAdded handler may have committed this exact
          // pending intent before the popup's request promise resolves. Treat
          // that already-applied ON state as success, but never overwrite OFF
          // or a newer preference write from another popup.
          const existingSites = feature === 'pageButton'
            ? data.pageSelectionButtonSites : data.doubleClickBlbSites;
          return existingSites?.[key] === true && requestIds[requestKey] === message.requestId;
        } else {
          delete entries[feature];
          if (message.requestId) requestIds[requestKey] = message.requestId;
          else delete requestIds[requestKey];
        }
        const remaining = serializePendingSiteFeatureEntries(Object.entries(entries));
        if (remaining) pending[permissionOrigin] = remaining;
        else delete pending[permissionOrigin];
        const pageSites = data.pageSelectionButtonSites && typeof data.pageSelectionButtonSites === 'object'
          ? {...data.pageSelectionButtonSites} : {};
        const doubleSites = data.doubleClickBlbSites && typeof data.doubleClickBlbSites === 'object'
          ? {...data.doubleClickBlbSites} : {};
        if (feature === 'pageButton') pageSites[key] = enabled;
        else doubleSites[key] = enabled;
        await chrome.storage.local.set({
          pendingSiteFeatureToggles:pending,
          pageSelectionButtonSites:pageSites,
          doubleClickBlbSites:doubleSites,
          siteFeaturePreferenceRequestIds:requestIds
        });
        return true;
      }).then(ok => sendResponse({ok:ok !== false}));
    } catch (error) { sendResponse({ok:false,error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteEnsureContentScript') {
    const tabId = Number(message.tabId || sender?.tab?.id);
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!isHttpPageUrl(tab?.url)) {
        sendResponse({ok:false, reason:'unsupported-page'});
        return true;
      }
      const ok = await ensureContentScriptInTabWithRetry(tabId);
      sendResponse({ok, ...(ok ? {} : {reason:'activation-failed'})});
    } catch (error) {
      sendResponse({
        ok:false,
        reason:isTabUnavailableError(error) ? 'tab-unavailable' : 'activation-failed',
        error:String(error)
      });
    }
    return true;
  }

  if (message.type === 'blbSuiteCaptureStudyRefs') {
    if (!(await isSuiteEnabled()) ||
        !(await isAuthorizedContentScriptSender(sender, BLB_CONTENT_SCRIPT_HOSTS))) {
      sendResponse({ok:false, error:'Unauthorized sender'});
      return true;
    }
    try {
      const expectedSessionId = String(message.sessionId || '').trim();
      if (!expectedSessionId) { sendResponse({ok:true, added:0, stale:true}); return true; }
      const refs = Array.isArray(message.refs) ? message.refs : [];
      const added = await recordStudyRefs(refs, expectedSessionId);
      sendResponse({ok:true, added:added ?? 0, stale:added === null});
    } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }


  if (message.type === 'blbSuiteCaptureStudySearchTerm') {
    if (!(await isSuiteEnabled()) ||
        !(await isAuthorizedContentScriptSender(sender, BLB_AND_WEBSTER_CONTENT_SCRIPT_HOSTS))) {
      sendResponse({ok:false, error:'Unauthorized sender'});
      return true;
    }
    try {
      const expectedSessionId = String(message.sessionId || '').trim();
      if (!expectedSessionId) { sendResponse({ok:true, recorded:false, stale:true}); return true; }
      const recorded = await recordStudySearchTerm(message.term, expectedSessionId);
      sendResponse({ok:true, recorded:recorded === true, stale:recorded === null});
    } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteCaptureStudyStrong') {
    if (!(await isSuiteEnabled()) ||
        !(await isAuthorizedContentScriptSender(sender, BLB_CONTENT_SCRIPT_HOSTS))) {
      sendResponse({ok:false, error:'Unauthorized sender'});
      return true;
    }
    try {
      const expectedSessionId = String(message.sessionId || '').trim();
      if (!expectedSessionId) { sendResponse({ok:true, recorded:false, stale:true}); return true; }
      const recorded = await recordStudyStrong(message.value, expectedSessionId);
      sendResponse({ok:true, recorded:recorded === true, stale:recorded === null});
    } catch (error) { sendResponse({ok:false, error:String(error)}); }
    return true;
  }

  if (message.type === 'blbSuiteBeginRedirectToggle') {
    const requestId = String(message.requestId || '');
    if (!requestId || requestId.length > 160) { sendResponse({ok:false}); return true; }
    serializePendingSiteFeatureToggleMutation(async () => {
      await chrome.storage.local.set({redirectToggleRequestId:requestId, redirectEnabled:message.enabled === true});
      return true;
    }).then(ok => sendResponse({ok:ok === true, requestId})).catch(error => sendResponse({ok:false,error:String(error)}));
    return true;
  }

  if (message.type === 'blbSuiteCommitRedirectToggle') {
    const requestId = String(message.requestId || '');
    if (!requestId || requestId.length > 160) { sendResponse({ok:false}); return true; }
    serializePendingSiteFeatureToggleMutation(async () => {
      const state = await chrome.storage.local.get({redirectToggleRequestId:''});
      if (state.redirectToggleRequestId !== requestId) return false;
      await chrome.storage.local.set({redirectEnabled:message.enabled === true});
      return true;
    }).then(ok => sendResponse({ok:ok === true, stale:ok === false})).catch(error => sendResponse({ok:false,error:String(error)}));
    return true;
  }

  if (message.type === 'blbSuiteRefreshRedirectRules') {
    try {
      sendResponse(await installRules());
    } catch (error) {
      sendResponse({ok:false, error:String(error)});
    }
    return true;
  }

  if (message.type === 'blbSuiteSyncSelectionContextMenu') {
    if (!(await isSuiteEnabled()) || !(await isAuthorizedContentScriptSender(sender))) {
      sendResponse({ok:false, error:'Unauthorized sender'});
      return true;
    }
    // The content script waits for this response before exposing the floating
    // Show on BLB button. Await the native-menu visibility update so the two
    // controls become visible atomically from the user's point of view.
    const selectionMenuGeneration = beginSelectionMenuContextSync();
    chrome.tabs.query({active:true,lastFocusedWindow:true}).then(tabs => {
      if (!isSelectionMenuContextSyncCurrent(selectionMenuGeneration) || !tabs[0]) {
        sendResponse({ok:false});
        return;
      }
      return syncWebSelectionContextMenuVisibility(tabs[0], false, selectionMenuGeneration)
        .then(() => sendResponse({ok:true}));
    }).catch(() => sendResponse({ok:false}));
    return true;
  }

  if (message.type === 'blbSuiteOpenScriptTaggerUrl') {
    if (!(await isSuiteEnabled())) { sendResponse({ok:false}); return true; }
    if (!(await isAuthorizedContentScriptSender(sender))) {
      sendResponse({ok:false, error:'Unauthorized sender'});
      return true;
    }
    const url = String(message.url || '');
    if (!/^https:\/\/www\.blueletterbible\.org\//i.test(url)) { sendResponse({ok:false}); return true; }
    // ScriptTagger requires per-verse identity: the general BLB destination
    // key intentionally equates chapter-only and verse-1 URLs, so use its
    // stricter keyed find-or-create path while sharing the serialized creation
    // queue. Identical clicks coalesce; different verse keys cannot share tabs.
    openScriptTaggerDestination(url).then(() => sendResponse({ok:true})).catch(error => {
      console.error('KJV Scripture Tools ScriptTagger destination:', error);
      sendResponse({ok:false, error:String(error)});
    });
    return true;
  }

  if (message.type === 'blbSuiteOpenBibleRefRange') {
    if (!(await isSuiteEnabled())) { sendResponse({ok:false}); return true; }
    if (!(await isAuthorizedContentScriptSender(sender))) {
      sendResponse({ok:false, error:'Unauthorized sender'});
      return true;
    }
    try {
      const source = new URL(String(message.url || ''));
      if (!['bibleref.com', 'www.bibleref.com'].includes(source.hostname.toLowerCase())) {
        sendResponse({ok:false});
        return true;
      }
      const match = source.pathname.match(/^\/([^/]+)\/(\d+)\/([^/]+)-(\d+)-(\d+)-(\d+)\.html$/i);
      if (!match) { sendResponse({ok:false}); return true; }
      const bookName = decodeURIComponent(match[1]);
      const chapter = Number(match[2]);
      const slugChapter = Number(match[4]);
      const startVerse = Number(match[5]);
      const endVerse = Number(match[6]);
      if (slugChapter !== chapter) { sendResponse({ok:false}); return true; }
      if (!Number.isInteger(chapter) || chapter < 1 || !Number.isInteger(startVerse) || startVerse < 1 ||
          !Number.isInteger(endVerse) || endVerse <= startVerse) {
        sendResponse({ok:false});
        return true;
      }
      const resolved = resolveBibleReference(bookName, chapter, startVerse, endVerse);
      if (!resolved?.book?.urlKey) { sendResponse({ok:false}); return true; }
      const target = 'https://www.blueletterbible.org/kjv/' +
        resolved.book.urlKey + '/' + resolved.chapter + '/' + resolved.from +
        (resolved.to != null && resolved.to !== resolved.from ? '-' + resolved.to : '') + '/';
      openBlbDestination(target, !!message.activeIfNew, !!message.activateExisting)
        .then(() => sendResponse({ok:true}))
        .catch(error => {
          console.error('KJV Scripture Tools BibleRef range destination:', error);
          sendResponse({ok:false, error:String(error)});
        });
    } catch (error) {
      sendResponse({ok:false, error:String(error)});
    }
    return true;
  }

  if (message.type === 'blbSuiteOpenBackgroundUrl') {
    if (!(await isSuiteEnabled())) { sendResponse({ok:false}); return true; }
    if (!(await isAuthorizedContentScriptSender(sender))) {
      sendResponse({ok:false, reason:'host-permission-revoked'});
      return true;
    }
    const url = String(message.url || '');
    if (!/^https:\/\/www\.blueletterbible\.org\//i.test(url)) { sendResponse({ok:false}); return true; }
    openBlbDestination(url, !!message.activeIfNew, !!message.activateExisting).then(() => sendResponse({ok:true})).catch(error => {
      console.error('KJV Scripture Tools Background BLB URL:', error);
      sendResponse({ok:false, error:String(error)});
    });
    return true;
  }

  if (message.type !== 'blbSuiteRunBCommand') return;
  handleBCommand(String(message.text || '')).then(() => sendResponse({ok:true})).catch(error => {
    console.error('KJV Scripture Tools tutorial command:', error);
    sendResponse({ok:false});
  });
  return true;
  })().catch(error => {
    const details = describeScriptInjectionError(error);
    console.error('KJV Scripture Tools async message handler failed: ' + JSON.stringify({
      messageType:String(message?.type || ''),
      requestId:String(message?.requestId || ''),
      senderTabId:sender?.tab?.id ?? null,
      senderUrl:sender?.tab?.url || '',
      ...details
    }));
    try {
      sendResponse({
        ok:false,
        reason:'message-handler-failed',
        error:details.errorMessage || details.errorString,
        diagnostic:details
      });
    } catch (_) {}
  });
  return true;
});

// Keep the original BLB /net fallback as a fast main-frame redirect.
const dynamicRules = [
  {id:1,priority:1,action:{type:"redirect",redirect:{regexSubstitution:"https://www.blueletterbible.org/kjv/\\1/\\2/\\3-\\4/"}}},
  {id:2,priority:1,action:{type:"redirect",redirect:{regexSubstitution:"https://www.blueletterbible.org/kjv/\\1/\\2/\\3/"}}}
];

dynamicRules[0].condition={regexFilter:"^https://www\\.blueletterbible\\.org/net/([a-zA-Z0-9]+)/([a-zA-Z0-9]+)/([a-zA-Z0-9]+)-([a-zA-Z0-9]+)/s_\\d+$",resourceTypes:["main_frame"]};
dynamicRules[1].condition={regexFilter:"^https://www\\.blueletterbible\\.org/net/([a-zA-Z0-9]+)/([a-zA-Z0-9]+)/([a-zA-Z0-9]+)/s_\\d+$",resourceTypes:["main_frame"]};

// DNR updates are global state. Serialize every startup, storage-change, and
// explicit refresh so an older storage snapshot cannot finish after a newer
// OFF update and restore redirect rules.
let dynamicRulesUpdateQueue = Promise.resolve();
function installRules() {
  const operation = dynamicRulesUpdateQueue
    .catch(() => {})
    .then(async () => {
      const data = await chrome.storage.local.get({redirectEnabled:false, masterEnabled:true});
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: dynamicRules.map(x=>x.id),
        addRules: data.masterEnabled !== false && data.redirectEnabled === true ? dynamicRules : []
      });
      return {ok:true};
    })
    .catch(error => {
      console.error("KJV Scripture Tools DNR setup:", error);
      return {ok:false, error:String(error)};
    });
  dynamicRulesUpdateQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

// ---------- PDF selected-text Bible-reference helper ----------
// Chrome's built-in PDF viewer is a protected extension page, so a normal
// content script cannot reliably read its internal PDF text. Chrome's
// context-menu API, however, receives selected text directly from the PDF
// viewer. This provides a reliable fallback for selectable PDF text.

function extractBibleRefsFromSelectedTextUncached(text) {
  const refs = [];
  const seen = new Set();
  const cachedPatterns = extractBibleRefsFromSelectedTextUncached.cachedPatterns || (
    extractBibleRefsFromSelectedTextUncached.cachedPatterns = (() => {
      const forms = [];
      const escapePattern = value => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      for (const book of BOOKS) {
        const bookForms = new Set(getBibleBookForms(book));
        for (const form of bookForms) {
          const clean = String(form || '').trim();
          if (!clean) continue;
          const numericBookForm = /^\d+$/.test(clean);
          const bookBoundary = numericBookForm ? '(?!\\d)' : '';
          forms.push({
            book,
            form: clean,
            re: new RegExp(
              (numericBookForm || /^(?:[1-3]|i{1,3})\s+/i.test(clean) ? '' : '(?<![1-3]\\s)(?<!i\\s)(?<!ii\\s)(?<!iii\\s)') +
              '(?<![A-Za-z0-9])' +
              escapePattern(clean).replace(/\s+/g, '\\s+') +
              bookBoundary +
              '\\s*(\\d+)\\s*:\\s*(\\d+)(?:\\s*-\\s*(\\d+))?(?!\\d)(?!-(?!\\s*\\d))',
              'gi'
            )
          });
        }
      }
      forms.sort((a,b) => b.form.length - a.form.length);
      return forms;
    })()
  );
  const resolveBook = resolveBibleBook;
  const isShadowedBookMatch = index => {
    if (index <= 0) return false;
    const lowerSource = source.toLowerCase();
    return ['1 ', '2 ', '3 ', 'i ', 'ii ', 'iii ']
      .some(prefix => {
        const prefixStart = index - prefix.length;
        if (prefixStart < 0) return false;
        if (lowerSource.slice(prefixStart, index) !== prefix) return false;
        // The apparent prefix must be a standalone token. Without this
        // boundary check, a preceding verse such as "Romans 16:21 1 Corinthians"
        // makes the final "1 " of "21 " look like the book-number prefix.
        return prefixStart === 0 || !/[a-z0-9]/i.test(lowerSource[prefixStart - 1]);
      });
  };
  const source = String(text || '')
    // Facebook rich-text selections may contain invisible bidi/formatting
    // characters inside a book name (for example between "1" and
    // "Corinthians"). Normalize them here as well as at the UI entry points,
    // so every parser caller receives the same canonical text.
    .replace(/[\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gi, '')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    // A Unicode dash after a reference can be ordinary authored prose
    // ("John 3:16 — free gift"), not an incomplete verse range. Normalize
    // dash characters only when they introduce a numeric range endpoint;
    // preserving prose punctuation lets the reference regex retain the verse.
    .replace(/[\u2010-\u2015\u2212](?=\s*\d)/g, '-');

  const addRef = (book, chapter, from, to, originalText) => {
    if (!book || !Number.isInteger(chapter) || !Number.isInteger(from) || !Number.isInteger(to)) return;
    if (chapter < 1 || from < 1 || to < from) return;

    const resolved = resolveBibleReference(book.name, chapter, from, to);
    if (!resolved) return;
    const key = `${resolved.book.urlKey}|${resolved.chapter}|${resolved.from}|${resolved.to}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({
      book: resolved.book.name,
      chapter: resolved.chapter,
      from: resolved.from,
      to: resolved.to,
      text: String(originalText || '').trim(),
      url: resolved.url
    });
  };

  // Chapter-only ranges (for example, "Genesis 42-46") must expand to
  // every verse in every chapter. All selection entry points feed this shared
  // extractor, so Double-Click, Alt+B, right-click, and Show on BLB use the
  // same MultiVerse reference set instead of falling back to the first chapter.
  // Do not match chapter:verse references or one-chapter books as chapter ranges.
  const chapterRangeRe = /(?<![A-Za-z0-9])(?!and\b|or\b)((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s+(\d+)(?!\s*[:.]\s*\d)\s*-\s*(\d+)(?!\s*[:.]\s*\d)(?![A-Za-z0-9])/gi;
  let chapterRangeMatch;
  while ((chapterRangeMatch = chapterRangeRe.exec(source))) {
    if (isShadowedBookMatch(chapterRangeMatch.index)) continue;
    const book = resolveBook(chapterRangeMatch[1].trim());
    if (!book || Number(book.chapterCount) === 1) continue;
    const startChapter = Number(chapterRangeMatch[2]);
    const endChapter = Number(chapterRangeMatch[3]);
    if (!Number.isInteger(startChapter) || !Number.isInteger(endChapter) ||
        startChapter < 1 || endChapter < startChapter ||
        endChapter > Number(book.chapterCount)) continue;
    for (let chapter = startChapter; chapter <= endChapter; chapter++) {
      const maxVerse = Number(book.verses?.[chapter - 1]);
      if (!Number.isInteger(maxVerse) || maxVerse < 1) continue;
      addRef(book, chapter, 1, maxVerse, chapterRangeMatch[0]);
    }
  }

  // Pass 1: references with an explicit chapter:verse separator. The book
  // token may touch the chapter ("prv1:2") or have spaces around the colon.
  // Support both hyphenated ranges (Romans 10:9-12) and comma-separated
  // verse ranges (Romans 10:9,10). A comma-separated consecutive pair is
  // normalized to the same continuous range, so Romans 10:9,10 opens 9-10.
  // We deliberately scan the WHOLE selected string with a global expression,
  // rather than consuming one match and skipping the remainder of a line.
  // Cross-chapter ranges such as "Genesis 1:1-8:15" must be expanded
  // chapter by chapter. Otherwise the same-chapter matcher below accepts the
  // prefix "Genesis 1:1-8" and silently drops the end chapter/verse.
  const crossChapterRangeRe = /(?<![A-Za-z0-9])((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s*(\d+)\s*:\s*(\d+)\s*-\s*(\d+)\s*:\s*(\d+)(?!\d)/gi;
  let m;
  while ((m = crossChapterRangeRe.exec(source))) {
    if (isShadowedBookMatch(m.index)) continue;
    const rawBook = m[1].trim();
    const book = resolveBook(rawBook);
    if (!book) continue;
    const startChapter = Number(m[2]);
    const startVerse = Number(m[3]);
    const endChapter = Number(m[4]);
    const endVerse = Number(m[5]);
    if (!Number.isInteger(startChapter) || !Number.isInteger(endChapter) ||
        startChapter < 1 || endChapter < startChapter ||
        endChapter > Number(book.chapterCount)) continue;
    const startMax = Number(book.verses?.[startChapter - 1]);
    const endMax = Number(book.verses?.[endChapter - 1]);
    if (!Number.isInteger(startMax) || !Number.isInteger(endMax) ||
        startVerse < 1 || startVerse > startMax ||
        endVerse < 1 || endVerse > endMax) continue;
    for (let chapter = startChapter; chapter <= endChapter; chapter++) {
      const maxVerse = Number(book.verses?.[chapter - 1]);
      const from = chapter === startChapter ? startVerse : 1;
      const to = chapter === endChapter ? endVerse : maxVerse;
      addRef(book, chapter, from, to, m[0]);
    }
  }

  // Same-chapter ranges. Do not accept a partial prefix when the endpoint is
  // actually the chapter number in a cross-chapter range (e.g. "-8:15").
  const colonRangeRe = /(?<![A-Za-z0-9])((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s*(\d+)\s*:\s*(\d+)\s*-\s*(\d+)(?!\s*:\s*\d+)/gi;
  while ((m = colonRangeRe.exec(source))) {
    if (isShadowedBookMatch(m.index)) continue;
    const rawBook = m[1].trim();
    const book = resolveBook(rawBook);
    if (!book) continue;
    addRef(book, Number(m[2]), Number(m[3]), Number(m[4]), m[0]);
  }

  // Generic same-book comma continuations. Bible selections commonly omit
  // the book name after the first reference, and may omit the chapter too:
  //   Psalm 12:6-7, 19:7-11, 119:9-16, 119:89-105
  //   Rom. 11:11-25, 15:8, 16; 2 Cor. 5:16
  // In the second form, bare "16" means Romans 15:16 because the current
  // chapter remains 15 until the semicolon starts a new explicit-book group.
  // This is deliberately limited to semicolon-delimited clauses that begin
  // with a resolvable book reference, so ordinary prose numbers are not
  // promoted to Bible references.
  const sameBookClauseRe = /^\s*((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s+(\d+)\s*:\s*(\d+)\s*(?:-\s*(\d+))?/i;
  for (const clause of source.split(/\s*;\s*/)) {
    const leading = clause.match(sameBookClauseRe);
    if (!leading) continue;
    const book = resolveBook(leading[1].trim());
    if (!book) continue;

    let currentChapter = Number(leading[2]);
    let rest = clause.slice(leading[0].length);
    // The first explicit reference is already handled by the normal scanner.
    // Parse only comma continuations from here onward.
    for (const tokenRaw of rest.split(',')) {
      const token = tokenRaw.trim();
      if (!token) continue;
      let cm = token.match(/^(\d+)\s*:\s*(\d+)(?:\s*-\s*(\d+))?$/);
      if (cm) {
        currentChapter = Number(cm[1]);
        addRef(book, currentChapter, Number(cm[2]), Number(cm[3] || cm[2]), token);
        continue;
      }
      cm = token.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (cm && Number.isInteger(currentChapter)) {
        const verseFrom = Number(cm[1]);
        const verseTo = Number(cm[2] || cm[1]);
        // A bare comma continuation is a verse within the current chapter.
        // Never pass an impossible verse to resolveBibleReference(), because
        // that resolver intentionally clamps out-of-range values for explicit
        // references. Clamping here would turn text such as
        // "Psalms 1:2, 105:1" into the historical false positive Psalm 1:6.
        // A token containing a colon (105:1) is handled above as a new
        // chapter:verse reference and is therefore allowed when chapter 105
        // is valid for the book.
        const maxVerse = Number(book.verses?.[currentChapter - 1]);
        if (!Number.isInteger(maxVerse) || verseFrom < 1 || verseTo < verseFrom || verseTo > maxVerse) {
          continue;
        }
        addRef(book, currentChapter, verseFrom, verseTo, token);
      }
    }
  }

  // Semicolon chapter:verse continuations. A common multi-reference form is
  // `1 Corinthians 15:58; 12:27`, where the book name is intentionally omitted
  // from the second clause. Only accept this shorthand when the preceding
  // semicolon-delimited clause began with an explicit, resolvable book
  // reference; this prevents ordinary prose numbers after semicolons from
  // becoming Bible references.
  const semicolonContinuationRe = /^\s*(\d+)\s*:\s*(\d+)(?:\s*-\s*(\d+))?(?=$|[\s,.;:!?\)\]\}])/i;
  const priorExplicitRefRe = /(?:^|[\s(])((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s+\d+\s*:\s*\d+(?:\s*-\s*\d+)?\s*\)?\s*$/i;
  const clauses = source.split(/\s*;\s*/);
  for (let i = 1; i < clauses.length; i++) {
    const previousClause = clauses[i - 1];
    const currentClause = clauses[i];
    const priorExplicitRef = previousClause.match(priorExplicitRefRe);
    if (!priorExplicitRef) continue;
    const book = resolveBook(priorExplicitRef[1].trim());
    if (!book) continue;
    const cm = currentClause.match(semicolonContinuationRe);
    if (!cm) continue;
    const chapter = Number(cm[1]);
    const from = Number(cm[2]);
    const to = Number(cm[3] || cm[2]);
    const maxVerse = Number(book.verses?.[chapter - 1]);
    if (!Number.isInteger(maxVerse) || chapter < 1 || chapter > book.chapterCount || from < 1 || to < from || to > maxVerse) continue;
    addRef(book, chapter, from, to, cm[0].trim());
  }

  // Comma-separated verses. For consecutive verses such as 9,10 or 9,10,11,
  // treat the selection as one continuous range. For non-consecutive verses,
  // open each verse separately in BLB MultiVerse.
  const colonCommaRe = /(?<![A-Za-z0-9])((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s*(\d+)\s*:\s*(\d+)((?:\s*,\s*\d+(?:\s*:\s*\d+)?(?:\s*-\s*\d+)?)+)(?![A-Za-z0-9]|\s+[A-Za-z])/gi;
  while ((m = colonCommaRe.exec(source))) {
    if (isShadowedBookMatch(m.index)) continue;
    const book = resolveBook(m[1].trim());
    if (!book) continue;
    let currentChapter = Number(m[2]);
    const firstVerse = Number(m[3]);
    const rangeText = String(m[4] || '').replace(/^,\s*/, '');
    const ranges = [{ chapter: currentChapter, from: firstVerse, to: firstVerse }];
    for (const tokenRaw of rangeText.split(',')) {
      const token = tokenRaw.trim();
      let item = token.match(/^(\d+)\s*:\s*(\d+)(?:\s*-\s*(\d+))?$/);
      if (item) {
        currentChapter = Number(item[1]);
        ranges.push({chapter:currentChapter, from:Number(item[2]), to:Number(item[3] || item[2])});
        continue;
      }
      item = token.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (item) ranges.push({chapter:currentChapter, from:Number(item[1]), to:Number(item[2] || item[1])});
    }

    const validRanges = ranges.filter(range => {
      const maxVerse = Number(book.verses?.[range.chapter - 1]);
      return Number.isInteger(maxVerse) && range.chapter >= 1 &&
        range.chapter <= book.chapterCount && range.from >= 1 &&
        range.to >= range.from && range.to <= maxVerse;
    });
    if (!validRanges.length) continue;

    // Preserve compact behavior for consecutive single verses in one chapter,
    // but keep disjoint ranges and explicit chapter changes separate.
    const firstChapter = validRanges[0].chapter;
    const allSingles = validRanges.every(range => range.from === range.to && range.chapter === firstChapter);
    const consecutive = allSingles && validRanges.every((range, index) =>
      index === 0 || range.from === validRanges[index - 1].to + 1
    );
    const addRangeUnlessAlreadyCovered = range => {
      // Other parser passes also recognize comma continuations. Avoid adding
      // an overlapping singleton/range when that pass already preserved it.
      const overlapsExisting = refs.some(ref =>
        ref.book === book.name && ref.chapter === range.chapter &&
        ref.from <= range.to && ref.to >= range.from
      );
      if (!overlapsExisting) addRef(book, range.chapter, range.from, range.to, m[0]);
    };
    if (consecutive) {
      addRangeUnlessAlreadyCovered({
        chapter:firstChapter,
        from:validRanges[0].from,
        to:validRanges[validRanges.length - 1].to
      });
    } else {
      validRanges.forEach(addRangeUnlessAlreadyCovered);
    }
  }

  // Pass 1b: ordinary single-verse references. Ranges and comma lists have
  // already been handled above, so this expression cannot swallow their
  // endpoints and reduce them to only the first verse.
  const colonRe = /(?<![A-Za-z0-9])((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s*(\d+)\s*:\s*(\d+)(?!\d)(?!\s*-)(?!\s*,\s*\d+(?:\s*$|\s*[,;]))/gi;
  while ((m = colonRe.exec(source))) {
    if (isShadowedBookMatch(m.index)) continue;
    const rawBook = m[1].trim();
    const book = resolveBook(rawBook);
    if (!book) continue;
    addRef(book, Number(m[2]), Number(m[3]), Number(m[3]), m[0]);
  }

  // Robust explicit-book pass. The older generic expressions above allow
  // several words before the chapter number so they can recognize aliases,
  // but that greediness can consume ordinary prose immediately before a real
  // book name (for example "... says, Hebrews 10:7") and then fail book
  // resolution. Scan the authoritative book forms directly as a final safety
  // net. Also accept conventional Roman-numeral forms such as "I Timothy".
  for (const item of cachedPatterns) {
    item.re.lastIndex = 0;
    while ((m = item.re.exec(source))) {
      // Never allow a suffix book form to become a second reference when it
      // occurs inside a numbered/Roman book name. This same positional rule
      // applies to every parser pass, so all numbered-book families behave
      // identically.
      if (isShadowedBookMatch(m.index)) continue;
      const prefixStart = Math.max(0, m.index - 8);
      const prefix = source.slice(prefixStart, m.index);
      const prefixMatch = prefix.match(/(?:^|\\s)((?:[1-3]|i{1,3})\\s+)$/i);
      if (prefixMatch && !/^(?:[1-3]|i{1,3})\\s+/i.test(item.form)) {
        const combined = prefixMatch[1] + item.form;
        if (resolveBook(combined)) continue;
      }
      const chapter = Number(m[1]);
      const from = Number(m[2]);
      const to = Number(m[3] || m[2]);
      addRef(item.book, chapter, from, to, m[0]);
    }
  }

  // Pass 2: chapter-only references such as "Ephesians 5", "Eph 5",
  // or "1 Corinthians 13". These are valid Bible references even though no
  // verse number is supplied. Open the complete chapter on BLB.
  // Require an explicit book name/alias followed by a valid chapter number;
  // this keeps ordinary prose numbers from being interpreted as references.
  const chapterOnlyRe = /(?<![A-Za-z0-9])((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s+(\d+)(?!\s*[:.]\s*\d)(?!\s*-\s*\d)(?=$|[\s,.;:!?\)\]\}])/gi;
  while ((m = chapterOnlyRe.exec(source))) {
    if (isShadowedBookMatch(m.index)) continue;
    const book = resolveBook(m[1]);
    if (!book) continue;
    const chapter = Number(m[2]);
    if (!Number.isInteger(chapter) || chapter < 1) continue;
    // One-chapter books use the numeric suffix as the verse (for example,
    // Jude 10), so do not also interpret it as a chapter-only reference.
    if (book.chapterCount === 1) continue;

    const resolved = resolveBibleReference(book.name, chapter, null, null);
    if (!resolved) continue;
    const key = `${resolved.book.urlKey}|${resolved.chapter}|chapter`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push({
      book: resolved.book.name,
      chapter: resolved.chapter,
      from: null,
      to: null,
      text: String(m[0] || '').trim(),
      url: resolved.url
    });
  }

  // Pass 3: compact/separated references such as "Rom 8 28" and one-chapter
  // books such as "Jude 10" / "jde10". Only one-chapter books are allowed to
  // use the chapter-less form, preventing ordinary prose numbers from being
  // interpreted as Bible references.
  const oneChapterRe = /(?<![A-Za-z0-9])(?<![1-3]\s)(?<!i\s)(?<!ii\s)(?<!iii\s)((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s*(\d+)(?:\s*-\s*(\d+))?(?!\s*[:.]\s*\d)(?![A-Za-z0-9])/gi;
  while ((m = oneChapterRe.exec(source))) {
    if (isShadowedBookMatch(m.index)) continue;
    const book = resolveBook(m[1]);
    if (!book || book.chapterCount !== 1) continue;
    addRef(book, 1, Number(m[2]), Number(m[3] || m[2]), m[0]);
  }

  // Pass 4: separated chapter/verse form. This keeps the older PDF behavior
  // (for example "Rom 8 28") while still validating against bookData.
  const spacedRe = /(?<![A-Za-z0-9])((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s+(\d+)\s+(\d+)(?:\s*-\s*(\d+))?(?![A-Za-z0-9])/gi;
  while ((m = spacedRe.exec(source))) {
    if (isShadowedBookMatch(m.index)) continue;
    const book = resolveBook(m[1]);
    if (!book) continue;
    const chapter = Number(m[2]);
    // A one-chapter book cannot use an out-of-range chapter in a spaced
    // chapter/verse match. Otherwise numbered prose after a verse can be
    // misread as another reference (for example, "Philemon 25 3").
    if (book.chapterCount === 1 && chapter !== 1) continue;
    addRef(book, chapter, Number(m[3]), Number(m[4] || m[3]), m[0]);
  }

  // The shared parser is authoritative for conventional references and
  // abbreviated reference lists. The legacy extractor remains a fallback for
  // compact/spaced forms and chapter-only references that the shared parser
  // intentionally does not cover. Previously the legacy results were inserted
  // first, so a duplicate canonical reference could suppress the shared
  // parser's better source token and corrupt shorthand-list ordering.
  const sharedRefs = resolveBibleReferenceText(source);
  // Rich-text pages can flatten adjacent selection blocks so a broad
  // whole-selection match spans a later reference. Reparse visual lines
  // independently as a recovery pass, while retaining the whole-selection
  // pass for shorthand references that legitimately span lines.
  const lineSeparatedSharedRefs = source
    .split(/\r?\n|\u2028|\u2029/)
    .flatMap(line => resolveBibleReferenceText(line));
  const mergedRefs = [];
  const mergedKeys = new Set();
  const appendCanonical = parsed => {
    const sourceToken = String(parsed.text || '').trim();
    // Reject a parser match that ends in the middle of a numeric token.
    // For example, "Rom. 15:1" must not be accepted from "Rom. 15:16",
    // and "1 Cor. 6:2" must not be accepted from "1 Cor. 6:11".
    // Check the original source rather than relying on an individual regex
    // pass to enforce the same digit-boundary rule.
    if (sourceToken && /\d$/.test(sourceToken)) {
      let hasOccurrence = false;
      let hasCompleteOccurrence = false;
      for (let candidate = source.indexOf(sourceToken); candidate >= 0; candidate = source.indexOf(sourceToken, candidate + 1)) {
        hasOccurrence = true;
        if (!/\d/.test(source[candidate + sourceToken.length] || '')) {
          hasCompleteOccurrence = true;
          break;
        }
      }
      if (hasOccurrence && !hasCompleteOccurrence) return;
    }
    // Drop the shared parser's verse-one normalization when the source token
    // is chapter-only; the local chapter-only scan preserves it as null range.
    if (parsed.from === 1 && parsed.to === 1 && /^.+\s+\d+\s*$/.test(sourceToken)) return;
    const canonical = resolveBibleReference(parsed.book, parsed.chapter, parsed.from, parsed.to);
    if (!canonical) return;
    // The shared resolver normalizes a chapter-only reference to verse 1
    // for URL construction. Do not let that implementation detail erase the
    // chapter-only identity when merging parser results: MultiVerse must
    // expand the entire chapter, and a chapter reference must not collide
    // with an explicit reference to verse 1.
    const wholeChapter = parsed.from == null && parsed.to == null;
    const key = `${canonical.book.urlKey}|${canonical.chapter}|${wholeChapter ? 'chapter' : `${canonical.from}|${canonical.to}`}`;
    if (mergedKeys.has(key)) return;
    mergedKeys.add(key);
    mergedRefs.push(wholeChapter ? {...parsed, from:null, to:null} : parsed);
  };
  for (const parsed of sharedRefs) appendCanonical(parsed);
  for (const parsed of lineSeparatedSharedRefs) appendCanonical(parsed);
  for (const parsed of refs) appendCanonical(parsed);

  // Preserve source order using occurrence-aware positions. Exact source
  // locations from the shared parser are preferred for shorthand entries;
  // textual fallback is retained for legacy compact/spaced references.
  const positioned = [];
  const usedPositions = new Set();
  for (const ref of mergedRefs) {
    const needle = String(ref.text || '').trim();
    let start = -1;
    if (needle) {
      for (let candidate = source.indexOf(needle); candidate >= 0; candidate = source.indexOf(needle, candidate + 1)) {
        if (!usedPositions.has(candidate)) {
          start = candidate;
          break;
        }
      }
    }
    if (start >= 0) usedPositions.add(start);
    positioned.push({ ref, start });
  }
  positioned.sort((a, b) => {
    if (a.start < 0) return b.start < 0 ? 0 : 1;
    if (b.start < 0) return -1;
    return a.start - b.start;
  });
  return positioned.map(item => item.ref);
}

function normalizeSelectedScriptureText(selectionText) {
  return globalThis.BLBSelectionTextHelpers.normalizeSelectedScriptureText(selectionText);
}

function stripLeadingSelectionMarkers(selectionText) {
  return globalThis.BLBSelectionTextHelpers.stripLeadingSelectionMarkers(selectionText);
}

async function isKjvVocabularySelection(selectionText) {
  const source = stripLeadingSelectionMarkers(selectionText);
  const words = source.match(/\S+/g) || [];
  if (!source || !words.length) return false;
  await ensureKjvCorpusWordIndexLoaded();
  return words.every(word => {
    const normalized = String(word).trim()
      .replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '')
      .toLowerCase();
    return !!normalized && KJV_CORPUS_WORD_INDEX.has(normalized);
  });
}

const selectionBookNamePatterns = (() => {
  const escapeRegex = value => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const aliases = new Set();
  for (const book of bookData) {
    if (book?.name) aliases.add(String(book.name).trim());
    if (book?.urlKey) aliases.add(String(book.urlKey).trim());
    if (Array.isArray(book?.aliases)) book.aliases.forEach(alias => alias && aliases.add(String(alias).trim()));
  }
  if (typeof BOOK_ALIASES === 'object' && BOOK_ALIASES) {
    Object.keys(BOOK_ALIASES).forEach(alias => alias && aliases.add(String(alias).trim()));
  }
  return [...aliases]
    .filter(Boolean)
    // Short aliases such as "is", "am", "he", etc. are valid only
    // when they participate in an actual Bible reference (e.g. "Is 53:6").
    // They must never act as generic book-name hits inside ordinary prose.
    .filter(alias => alias.length >= 3)
    .sort((a,b) => b.length - a.length)
    .map(alias => new RegExp(`(?<![A-Za-z0-9])${escapeRegex(alias).replace(/\s+/g, '\\s+')}(?![A-Za-z0-9])`, 'i'));
})();

function selectionContainsBibleBookName(selectionText) {
  const source = normalizeSelectedScriptureText(selectionText).toLowerCase();
  if (!source) return false;
  // Match a complete book-name/abbreviation token, including numbered books.
  // The static regex list is built once rather than for every selection.
  return selectionBookNamePatterns.some(re => re.test(source));
}

function selectionContainsNumber(selectionText) {
  return /\d/.test(String(selectionText || ''));
}

// ---------- KJV passage extraction for multi-word selections ----------
// This is deliberately a search-string extractor, not a verse resolver. It
// finds substantial contiguous KJV wording inside a larger selection and
// sends the extracted wording to BLB Criteria Search in quoted OR terms.
// The full KJV verse corpus is local; no network request or page scan is used.
const KJV_PASSAGE_MIN_WORDS = 2;
const KJV_PASSAGE_MAX_TERMS = 8;
const KJV_PASSAGE_CACHE_LIMIT = 64;
// Cited-verse wording exclusion needs a stronger overlap than the generic
// two-word Criteria threshold. A two-word overlap can be ordinary authored
// prose (for example, "truth and") that merely happens to occur inside the
// cited verse. The Criteria-stage excludedVerseTexts guard still blocks such
// fragments from being searched.
const KJV_CITED_VERSE_MIN_EXCLUSION_WORDS = 5;
const kjvPassageQueryCache = new Map();

// Build-time generated KJV phrase candidate index. It is intentionally only a
// candidate gate; exact contiguous KJV verification remains authoritative.
function hashKjvPhraseWords(words, seed, prime) {
  let hash = seed >>> 0;
  for (const word of words) {
    for (let i = 0; i < word.length; i++) {
      hash ^= word.charCodeAt(i);
      hash = Math.imul(hash, prime) >>> 0;
    }
    hash ^= 32;
    hash = Math.imul(hash, prime) >>> 0;
  }
  return hash >>> 0;
}

function isGeneratedKjvPhraseCandidate(phraseWords) {
  const wordCount = phraseWords.length;
  if (wordCount < 2 || wordCount > 5) return false;
  const key = `${wordCount}:${hashKjvPhraseWords(phraseWords, 2166136261, 16777619)}:${hashKjvPhraseWords(phraseWords, 2166136261, 2246822519)}`;
  return Boolean(KJV_CORPUS_PHRASE_INDEX && KJV_CORPUS_PHRASE_INDEX[key]);
}

// Very short exact KJV fragments can still be too generic for Criteria Search.
// Longer matches are preferred; this filter mainly governs the 2- and 3-word boundary cases.
const KJV_PASSAGE_STOPWORDS = new Set([
  'a','an','and','are','as','at','be','been','but','by','for','from','had','has','have',
  'he','her','him','his','i','if','in','into','is','it','me','my','nor','not','of','on','or',
  'our','us','she','that','the','their','them','then','there','these','they','this','those','thou',
  'thy','to','was','we','were','which','who','whom','with','ye','you','your','unto','upon','when','where','while'
]);

const KJV_PASSAGE_GENERIC_WORDS = new Set([
  'said','saith','say','says','came','come','go','went','goeth','come','pass','make','made',
  'do','did','done','hath','have','had','was','were','is','are','be','been','being','lord'
]);

const KJV_PASSAGE_SHORT_WHITELIST = new Set([
  'jesus wept','fear not','behold i','holy ghost','eternal life','everlasting life',
  'living water','born again','good works','faith cometh','kingdom come','shew mercy',
  'all have sinned','god is light','god is love','son of god','word of god',
  'children of god','gift of god','in the beginning'
]);

const KJV_PASSAGE_WEAK_SHORT = new Set([
  'the lord','the word','the son','the children','the house','the king','the earth','the land',
  'the people','the man','the way','the truth','of god','in god','with god','by god','for god',
  'from god','to god','of the','in the','on the','at the','to the','for the','from the','unto the',
  'upon the','with the','and he','and she','and they','he said','he came','he had','he was',
  'they said','they came','they were','there was','there were','it was','it came','came to',
  'came to pass','it came to pass','the lord said','saith the lord','and it came',
  'and the lord','of the lord','in the lord','from the lord','unto the lord','before the lord','after the lord',
  'with the lord','by the lord','for the lord','the word of','the house of','the son of','the children of',
  'according to his','according to the','and he said','and he came','and they said','and they came',
  'then he said','when he had','that he might','which he had','that the lord','for he was','and there was',
  'there was a','there were many','one of the','some of the','many of the','all of the','part of the',
  'out of the','into the land','in the land','upon the earth','of the word'
]);

function findExactKjvPhraseInLoadedCorpus(phraseWords) {
  const words = Array.isArray(phraseWords) ? phraseWords.filter(Boolean) : [];
  if (words.length < 2 || !Array.isArray(KJV_CORPUS_VERSES)) return null;
  const phrase = ' ' + words.join(' ') + ' ';
  // The packaged verse entries are already lowercase and punctuation-normalized.
  // Exact boundary matching preserves the authoritative contiguous-verse check.
  for (const entry of KJV_CORPUS_VERSES) {
    const verseText = String(entry?.[3] || '');
    if ((' ' + verseText + ' ').includes(phrase)) return entry;
  }
  return null;
}

function isMeaningfulShortKjvPassage(text, wordCount) {
  const normalized = String(text || '').toLowerCase().trim();
  if (!normalized) return false;
  // Explicitly listed noisy fragments remain excluded even when a fragment
  // happens to contain four words. Longer genuine KJV runs are still accepted
  // because their full text will not equal one of these exact noise entries.
  if (KJV_PASSAGE_WEAK_SHORT.has(normalized)) return false;
  if (isGeneratedKjvPhraseCandidate(normalized.split(/\s+/).filter(Boolean))) return true;
  if (wordCount >= 4) return true;
  if (KJV_PASSAGE_SHORT_WHITELIST.has(normalized)) return true;
  const words = normalized.split(/\s+/).filter(Boolean);
  const stopCount = words.filter(w => KJV_PASSAGE_STOPWORDS.has(w)).length;
  if (wordCount === 2) {
    if (KJV_PASSAGE_SHORT_WHITELIST.has(normalized)) return true;
    // Keep short KJV expressions on the same generated-index gate used by
    // the long-selection scanner. This prevents ordinary unique fragments
    // from becoming search terms merely because they occur once in the corpus.
    return isGeneratedKjvPhraseCandidate(words);
  }
  if (stopCount > 1) return false;
  const contentWords = words.filter(w => !KJV_PASSAGE_STOPWORDS.has(w));
  return contentWords.some(w => !KJV_PASSAGE_GENERIC_WORDS.has(w));
}


function isKjvScannerCandidate(text, wordCount) {
  const normalized = String(text || '').toLowerCase().trim();
  if (!normalized) return false;
  const words = normalized.split(/\s+/).filter(Boolean);
  if (wordCount === 2) {
    if (KJV_PASSAGE_WEAK_SHORT.has(normalized)) return false;
    if (KJV_PASSAGE_SHORT_WHITELIST.has(normalized)) return true;
    // Two-word matches are now admitted only through the generated KJV
    // phrase index. The index deliberately keeps useful short expressions
    // while excluding one-off verb/object coincidences such as "thanked god"
    // and generic article+noun references such as "the preacher".
    return words.length === 2 && isGeneratedKjvPhraseCandidate(words);
  }
  if (wordCount < 3) return false;
  const meaningfulWords = words.filter(word =>
    !KJV_PASSAGE_STOPWORDS.has(word) && !KJV_PASSAGE_GENERIC_WORDS.has(word)
  );
  if (meaningfulWords.length >= 3) return true;
  // Exact corpus-gated short expressions with two meaningful words and one
  // stopword (for example, "walk by faith") are legitimate KJV phrases.
  // Verify the exact contiguous phrase against the compact residual index so
  // this does not admit arbitrary three-word prose.
  if (wordCount === 3 && meaningfulWords.length >= 2) {
    return residualPhraseExistsInCorpus(words) === true;
  }
  return false;
}


function normalizeKjvPassageWords(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/’/g, "'")
    // Punctuation is irrelevant to Criteria Search for this feature. Keep
    // apostrophes and hyphens because they can be part of KJV lexical forms.
    .replace(/[^a-z0-9'\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function makeQuotedCriteriaOrQuery(terms) {
  const unique = [];
  const seen = new Set();
  for (const term of terms) {
    const clean = String(term || '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    unique.push(clean);
  }
  return unique.map(term => `"${term.replace(/"/g, '')}"`).join(' OR ');
}

function longestCommonKjvPassage(selectionWords, verseWords, seedPositions) {
  if (selectionWords.length < KJV_PASSAGE_MIN_WORDS || verseWords.length < KJV_PASSAGE_MIN_WORDS) return null;
  let best = null;
  for (let j = 0; j <= verseWords.length - KJV_PASSAGE_MIN_WORDS; j++) {
    const seed = verseWords.slice(j, j + KJV_PASSAGE_MIN_WORDS).join(' ');
    const starts = seedPositions.get(seed);
    if (!starts) continue;

    for (const i of starts) {
      let left = 0;
      while (i - left - 1 >= 0 && j - left - 1 >= 0 && selectionWords[i-left-1] === verseWords[j-left-1]) left++;
      let right = KJV_PASSAGE_MIN_WORDS;
      while (i + right < selectionWords.length && j + right < verseWords.length && selectionWords[i+right] === verseWords[j+right]) right++;
      const length = left + right;
      if (!best || length > best.length) {
        best = {
          selectionStart: i - left,
          selectionEnd: i + right,
          length,
          text: selectionWords.slice(i-left, i+right).join(' ')
        };
      }
    }
  }
  return best;
}


// ---------- KJV contiguous verse-range resolver ----------
// When a selection contains actual KJV verse text but no nearby citation, use
// the local corpus to identify the complete contiguous verse span. This is a
// reference resolver, not a Criteria Search: once the span is known, BLB is
// opened directly on that range.
// ---------- KJV contiguous verse-range resolver ----------
// When a selection contains actual KJV verse text but no nearby citation, use
// the local corpus to identify the complete contiguous verse span. This is a
// reference resolver, not a Criteria Search: once the span is known, BLB is
// opened directly on that range.
//
// Performance note: do not normalize all 31,102 verses up front. The existing
// compact word→verse postings index is used to identify only verses that could
// contain one of the selection's 3/4-word seeds. Candidate verse text is then
// normalized lazily, preserving the existing exact matcher and range rules.
const kjvRangeVerseEntryCache = new Map();

function getKjvRangeVerseEntry(index) {
  const n = Number(index);
  if (!Number.isInteger(n) || !Array.isArray(KJV_CORPUS_VERSES) || !KJV_CORPUS_VERSES[n]) return null;
  if (kjvRangeVerseEntryCache.has(n)) return kjvRangeVerseEntryCache.get(n);
  const entry = KJV_CORPUS_VERSES[n];
  const verse = {
    bookNumber: Number(entry[0]),
    chapter: Number(entry[1]),
    verse: Number(entry[2]),
    words: normalizeKjvPassageWords(entry[3]),
    text: String(entry[3] || '')
  };
  if (!Number.isInteger(verse.bookNumber) ||
      !Number.isInteger(verse.chapter) ||
      !Number.isInteger(verse.verse) ||
      !verse.words.length) return null;
  kjvRangeVerseEntryCache.set(n, verse);
  return verse;
}

function getKjvRangeCandidateVerseIndexes(words, seedLength) {
  if (!KJV_CORPUS_WORD_VERSE_INDEX || typeof decodeKjvResidualWordVerseIndexes !== 'function') return [];
  const postingCache = new Map();
  const getPostings = word => {
    const key = String(word || '').toLowerCase();
    if (!postingCache.has(key)) postingCache.set(key, decodeKjvResidualWordVerseIndexes(key));
    return postingCache.get(key);
  };

  const candidates = new Set();
  const seenSeeds = new Set();
  let hasUnindexedSeed = false;
  for (let i = 0; i <= words.length - seedLength; i++) {
    const seedWords = words.slice(i, i + seedLength);
    const seed = seedWords.join(' ');
    if (seenSeeds.has(seed)) continue;
    seenSeeds.add(seed);

    // The compact index is an acceleration aid, not a completeness contract:
    // some common words may have no posting list. Use the rarest indexed word
    // as the candidate anchor, then let the existing exact matcher verify the
    // complete contiguous seed. This preserves correctness without scanning
    // all 31,102 verses for every seed.
    let anchorPostings = null;
    for (const word of new Set(seedWords)) {
      const postings = getPostings(word);
      if (!postings.length) continue;
      if (!anchorPostings || postings.length < anchorPostings.length) anchorPostings = postings;
    }
    if (!anchorPostings) {
      // Without an indexed word in this seed, the compact index cannot prove
      // that all matching verses are represented. Preserve correctness by
      // falling back to the complete 31,102-verse corpus for this selection.
      hasUnindexedSeed = true;
      continue;
    }

    for (const verseIndex of anchorPostings) candidates.add(verseIndex);
  }

  if (hasUnindexedSeed && Array.isArray(KJV_CORPUS_VERSES)) {
    return KJV_CORPUS_VERSES.map((_, index) => index);
  }
  return [...candidates];
}
function findKjvVerseRangeForSelection(selectionText) {
  const words = normalizeKjvPassageWords(selectionText);
  // A range resolver needs enough text to distinguish Scripture from ordinary
  // prose. Short exact phrases continue through the normal KJV search path.
  if (words.length < 5) return null;

  const seedLength = words.length >= 8 ? 4 : 3;
  // Candidate lookup uses longer 3/4-word anchors, but the exact matcher
  // uses KJV_PASSAGE_MIN_WORDS (currently 2) as its lookup key. Keep these
  // concerns separate: the longer seed narrows candidate verses, while the
  // matcher positions must use the same key size it actually probes.
  const matchSeedLength = KJV_PASSAGE_MIN_WORDS;
  const seedPositions = new Map();
  for (let i = 0; i <= words.length - matchSeedLength; i++) {
    const seed = words.slice(i, i + matchSeedLength).join(' ');
    let positions = seedPositions.get(seed);
    if (!positions) { positions = []; seedPositions.set(seed, positions); }
    if (positions.length < 4) positions.push(i);
  }

  const candidateIndexes = getKjvRangeCandidateVerseIndexes(words, seedLength);
  if (!candidateIndexes.length) return null;

  let best = null;
  let bestMatchedWordCount = 0;
  const bestMatchedVerseIndexes = new Set();
  for (const verseIndex of candidateIndexes) {
    const first = getKjvRangeVerseEntry(verseIndex);
    if (!first || first.words.length < seedLength) continue;

    // Use the existing exact contiguous matcher, but only against verses whose
    // seed words are all present according to the existing corpus postings.
    const match = longestCommonKjvPassage(words, first.words, seedPositions);
    if (!match || match.length < seedLength || !isMeaningfulShortKjvPassage(match.text, match.length)) continue;

    // The match may begin/end inside a verse. Extend it across adjacent corpus
    // verses only when the selected words continue exactly from the verse boundary.
    let startEntry = first;
    let selectionStart = match.selectionStart;
    let selectionEnd = match.selectionEnd;
    let matchedWords = match.length;

    let endCorpusIndex = verseIndex;
    while (selectionEnd < words.length && endCorpusIndex + 1 < KJV_CORPUS_VERSES.length) {
      const next = getKjvRangeVerseEntry(endCorpusIndex + 1);
      if (!next) break;
      let take = 0;
      while (take < next.words.length &&
             selectionEnd + take < words.length &&
             words[selectionEnd + take] === next.words[take]) take++;
      if (!take) break;
      if (take < Math.min(next.words.length, words.length - selectionEnd)) break;
      matchedWords += take;
      selectionEnd += take;
      endCorpusIndex++;
    }

    // Expand backward similarly when the selected quotation starts in the
    // middle of the preceding verse sequence.
    let startCorpusIndex = verseIndex;
    while (selectionStart > 0 && startCorpusIndex > 0) {
      const prev = getKjvRangeVerseEntry(startCorpusIndex - 1);
      if (!prev) break;
      let take = 0;
      while (take < prev.words.length &&
             selectionStart - 1 - take >= 0 &&
             words[selectionStart - 1 - take] === prev.words[prev.words.length - 1 - take]) take++;
      if (!take) break;
      if (take < Math.min(prev.words.length, selectionStart)) break;
      matchedWords += take;
      selectionStart -= take;
      startCorpusIndex--;
      startEntry = prev;
    }

    const endEntry = getKjvRangeVerseEntry(endCorpusIndex);
    if (!startEntry || !endEntry) continue;

    // A direct BLB range must remain within one chapter. If commentary or
    // punctuation surrounds the match, use the matched verse span rather than
    // forcing unrelated text into the range.
    if (startEntry.bookNumber !== endEntry.bookNumber || startEntry.chapter !== endEntry.chapter) continue;

    const book = bookData.find(b => Number(b.bookNumber) === startEntry.bookNumber);
    if (!book) continue;
    const resolved = resolveBibleReference(book.name, startEntry.chapter, startEntry.verse, endEntry.verse);
    if (!resolved) continue;

    const candidate = {
      book: resolved.book.name,
      chapter: resolved.chapter,
      from: resolved.from,
      to: resolved.to,
      url: resolved.url,
      matchedWords,
      selectionStart,
      selectionEnd
    };
    if (candidate.matchedWords > bestMatchedWordCount) {
      bestMatchedWordCount = candidate.matchedWords;
      bestMatchedVerseIndexes.clear();
      bestMatchedVerseIndexes.add(verseIndex);
    } else if (candidate.matchedWords === bestMatchedWordCount) {
      bestMatchedVerseIndexes.add(verseIndex);
    }
    if (!best || candidate.matchedWords > best.matchedWords) best = candidate;
  }

  // A direct verse is valid only when the exact matched term(s) identify
  // exactly one verse in the full KJV corpus. Candidate frequency/rarity is
  // never a semantic decision; it only narrows the exact-match candidates.
  // Likewise, a contiguous match spanning multiple verses is not a single
  // verse result and therefore cannot use the direct-verse path.
  if (bestMatchedVerseIndexes.size !== 1 || !best) return null;
  if (best.from !== best.to) return null;
  return best;
}

const kjvResidualShortPhraseCache = new Map();
const kjvResidualWordVerseCache = new Map();
const kjvResidualPhraseCountCache = new Map();

function hasSortedKjvVerseIndex(indexes, target) {
  let low = 0;
  let high = indexes.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const value = indexes[middle];
    if (value === target) return true;
    if (value < target) low = middle + 1;
    else high = middle - 1;
  }
  return false;
}

function residualPhraseExistsInCorpus(phraseWords) {
  const words = (Array.isArray(phraseWords) ? phraseWords : [])
    .map(word => String(word || '').toLowerCase().trim())
    .filter(Boolean);
  if (words.length < 3 || words.length > 5 || words.length !== phraseWords.length) return null;
  if (!Array.isArray(KJV_CORPUS_VERSES) || !KJV_CORPUS_WORD_VERSE_INDEX) return null;

  // The word→verse postings are sorted by corpus index. Intersect their
  // candidate verse lists, starting with the rarest word, then verify exact
  // adjacency inside each candidate verse. This preserves the old full-corpus
  // phrase-set result without building three large Sets over every verse.
  const postings = words.map(decodeKjvResidualWordVerseIndexes);
  if (postings.some(indexes => !indexes.length)) return false;

  let anchorIndex = 0;
  for (let i = 1; i < postings.length; i++) {
    if (postings[i].length < postings[anchorIndex].length) anchorIndex = i;
  }

  for (const verseIndex of postings[anchorIndex]) {
    let candidate = true;
    for (let i = 0; i < postings.length; i++) {
      if (i === anchorIndex) continue;
      if (!hasSortedKjvVerseIndex(postings[i], verseIndex)) {
        candidate = false;
        break;
      }
    }
    if (!candidate) continue;

    const entry = KJV_CORPUS_VERSES[verseIndex];
    const verseWords = entry ? normalizeKjvPassageWords(entry[3]) : [];
    for (let start = 0; start <= verseWords.length - words.length; start++) {
      let same = true;
      for (let i = 0; i < words.length; i++) {
        if (verseWords[start + i] !== words[i]) {
          same = false;
          break;
        }
      }
      if (same) return true;
    }
  }
  return false;
}

function residualPhraseDefinitelyAbsent(phraseWords) {
  const n = Array.isArray(phraseWords) ? phraseWords.length : 0;
  const words = n > 5 ? phraseWords.slice(0, 5) : phraseWords;
  if (!Array.isArray(words) || words.length < 3 || words.length > 5) return false;
  // If the compact postings are unavailable, fail open and let the later
  // exact KJV candidate verifier decide. Never reject a phrase on missing data.
  const exists = residualPhraseExistsInCorpus(words);
  return exists === false;
}

function decodeKjvResidualWordVerseIndexes(word) {
  const key = String(word || '').toLowerCase();
  if (kjvResidualWordVerseCache.has(key)) return kjvResidualWordVerseCache.get(key);
  const encoded = KJV_CORPUS_WORD_VERSE_INDEX?.[key];
  if (!encoded) { kjvResidualWordVerseCache.set(key, []); return []; }
  const bytes = atob(encoded);
  const indexes = [];
  let value = 0, shift = 0, previous = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes.charCodeAt(i);
    value += (b & 127) << shift;
    if (b & 128) { shift += 7; continue; }
    previous += value;
    indexes.push(previous);
    value = 0;
    shift = 0;
  }
  kjvResidualWordVerseCache.set(key, indexes);
  return indexes;
}

function isResidualProseShortKjvPhraseInCorpus(phraseWords) {
  const normalized = phraseWords.map(w => String(w || '').toLowerCase().trim()).filter(Boolean);
  if (normalized.length !== 2 || !KJV_CORPUS_WORD_VERSE_INDEX) return false;
  const phrase = normalized.join(' ');
  if (kjvResidualShortPhraseCache.has(phrase)) return kjvResidualShortPhraseCache.get(phrase);
  // Reuse the compact word→verse index already used by the long-selection
  // scanner. Decode only the candidate lists for these two words, then verify
  // the exact adjacent pair in those candidate verses. This avoids building a
  // corpus-wide two-word Set merely to answer one residual-prose question.
  const a = decodeKjvResidualWordVerseIndexes(normalized[0]);
  const b = new Set(decodeKjvResidualWordVerseIndexes(normalized[1]));
  let found = false;
  for (const verseIndex of a) {
    if (!b.has(verseIndex)) continue;
    const entry = KJV_CORPUS_VERSES[verseIndex];
    const words = entry ? normalizeKjvPassageWords(entry[3]) : [];
    for (let i = 0; i < words.length - 1; i++) {
      if (words[i] === normalized[0] && words[i + 1] === normalized[1]) {
        found = true;
        break;
      }
    }
    if (found) break;
  }
  kjvResidualShortPhraseCache.set(phrase, found);
  return found;
}

function countResidualKjvPhraseOccurrences(phraseWords) {
  const normalized = phraseWords.map(w => String(w || '').toLowerCase().trim()).filter(Boolean);
  const phrase = normalized.join(' ');
  if (kjvResidualPhraseCountCache.has(phrase)) return kjvResidualPhraseCountCache.get(phrase);
  if (!normalized.length || !KJV_CORPUS_WORD_VERSE_INDEX) return 0;
  let anchorWord = normalized[0];
  let anchorIndexes = decodeKjvResidualWordVerseIndexes(anchorWord);
  for (const word of normalized.slice(1)) {
    const indexes = decodeKjvResidualWordVerseIndexes(word);
    if (indexes.length < anchorIndexes.length) { anchorWord = word; anchorIndexes = indexes; }
  }
  let count = 0;
  for (const verseIndex of anchorIndexes) {
    const entry = KJV_CORPUS_VERSES[verseIndex];
    const words = entry ? normalizeKjvPassageWords(entry[3]) : [];
    for (let i = 0; i <= words.length - normalized.length; i++) {
      let same = true;
      for (let j = 0; j < normalized.length; j++) {
        if (words[i + j] !== normalized[j]) { same = false; break; }
      }
      if (same) count++;
      if (count > 4) break;
    }
    if (count > 4) break;
  }
  kjvResidualPhraseCountCache.set(phrase, count);
  return count;
}

function isResidualProseShortKjvPhraseCandidate(phraseWords) {
  if (!Array.isArray(phraseWords) || (phraseWords.length !== 2 && phraseWords.length !== 3)) return false;
  const normalized = phraseWords.map(w => String(w || '').toLowerCase().trim()).filter(Boolean);
  if (normalized.length !== phraseWords.length) return false;
  const phrase = normalized.join(' ');
  if (KJV_PASSAGE_WEAK_SHORT.has(phrase)) return false;
  const contentWords = normalized.filter(w => !KJV_PASSAGE_STOPWORDS.has(w) && !KJV_PASSAGE_GENERIC_WORDS.has(w));
  // Residual prose may contain meaningful three-word KJV expressions with one
  // content word (for example, "walk in truth" and "not in vain"). The
  // corpus-derived gate remains authoritative, so this does not admit arbitrary
  // prose: the exact phrase must occur contiguously in the KJV corpus.
  if (normalized.length === 2 && contentWords.length < 2) return false;
  if (normalized.length === 3) {
    const residualGenericWords = new Set(['through','together','way','let']);
    const residualContentWords = normalized.filter(w => !KJV_PASSAGE_STOPWORDS.has(w) && !residualGenericWords.has(w) && !KJV_PASSAGE_GENERIC_WORDS.has(w));
    if (residualContentWords.length < 1) return false;
    // A one-content-word three-word phrase is admitted only when the phrase
    // begins with a stopword and ends with its content word. This keeps useful
    // expressions such as "not in vain" while avoiding broader continuations
    // such as "through faith and" that would change an existing Criteria term.
    const firstIsStop = KJV_PASSAGE_STOPWORDS.has(normalized[0]);
    const lastIsContent = !KJV_PASSAGE_STOPWORDS.has(normalized[2]) && !KJV_PASSAGE_GENERIC_WORDS.has(normalized[2]);
    if (residualContentWords.length === 1 && (!firstIsStop || !lastIsContent)) return false;
    if (residualContentWords.length === 1 && countResidualKjvPhraseOccurrences(normalized) > 4) return false;
  }
  if (normalized.length === 2) return isResidualProseShortKjvPhraseInCorpus(normalized);

  // Avoid lazily constructing a corpus-wide 3-word Set. Intersect the
  // existing compact word→verse postings, then verify the exact adjacent
  // triple only in those candidate verses.
  if (normalized.length === 3) {
    const postings = normalized.map(word => decodeKjvResidualWordVerseIndexes(word));
    if (postings.some(list => !list.length)) return false;
    let anchor = 0;
    for (let i = 1; i < postings.length; i++) {
      if (postings[i].length < postings[anchor].length) anchor = i;
    }
    const candidateSet = new Set(postings[anchor]);
    for (let i = 0; i < postings.length; i++) {
      if (i === anchor) continue;
      const allowed = new Set(postings[i]);
      for (const verseIndex of candidateSet) {
        if (!allowed.has(verseIndex)) candidateSet.delete(verseIndex);
      }
      if (!candidateSet.size) return false;
    }
    for (const verseIndex of candidateSet) {
      const entry = KJV_CORPUS_VERSES[verseIndex];
      const verseWords = entry ? normalizeKjvPassageWords(entry[3]) : [];
      for (let i = 0; i <= verseWords.length - 3; i++) {
        if (verseWords[i] === normalized[0] &&
            verseWords[i + 1] === normalized[1] &&
            verseWords[i + 2] === normalized[2]) return true;
      }
    }
  }
  return false;
}

function removeQuotedTextFromSelection(source) {
  return String(source || '').replace(/[“”"]([^“”"]*)[“”"]/g, ' ');
}

function extractKjvPassageSearchQuery(selectionText, excludedVerseTexts = [], options = {}) {
  const cacheKey = normalizeSelectedScriptureText(selectionText);
  // When explicit Bible references were already extracted, wording belonging
  // to those cited verses must never become a second Criteria Search term.
  // Keep this exclusion scoped to the current call; it must not alter the
  // normal passage cache behavior for selections without extracted refs.
  const excluded = (Array.isArray(excludedVerseTexts) ? excludedVerseTexts : [])
    .map(v => normalizeKjvPassageWords(v))
    .filter(words => words.length >= KJV_PASSAGE_MIN_WORDS);
  const isExcludedVerseWording = text => {
    const candidate = normalizeKjvPassageWords(text);
    // Only apply the residual cited-verse guard to substantial runs. Short
    // fragments can legitimately occur in independently authored prose (for
    // example, "not in vain") and must not be suppressed merely because
    // the same words also occur in a cited verse.
    if (!candidate.length || !excluded.length) return false;
    // Two-word fragments remain fully protected. For 3-4 word fragments, the
    // physical cited-verse remover is intentionally conservative so that an
    // independently authored sentence can retain a meaningful phrase such as
    // "not in vain". Longer runs are substantial enough to remain excluded.
    if (candidate.length <= 2 || candidate.length >= KJV_CITED_VERSE_MIN_EXCLUSION_WORDS) {
      // continue with the verse containment check
    } else {
      return false;
    }
    return excluded.some(verseWords => {
      if (candidate.length > verseWords.length) return false;
      outer: for (let i = 0; i <= verseWords.length - candidate.length; i++) {
        for (let j = 0; j < candidate.length; j++) {
          if (candidate[j] !== verseWords[i + j]) continue outer;
        }
        return true;
      }
      return false;
    });
  };
  const allowResidualProseTerms = Boolean(options?.allowResidualProseTerms);
  if (!excluded.length && !allowResidualProseTerms && kjvPassageQueryCache.has(cacheKey)) return kjvPassageQueryCache.get(cacheKey);

  const words = normalizeKjvPassageWords(cacheKey);
  if (words.length < KJV_PASSAGE_MIN_WORDS) {
    kjvPassageQueryCache.set(cacheKey, null);
    return null;
  }

  if (!Array.isArray(KJV_CORPUS_VERSES)) {
    kjvPassageQueryCache.set(cacheKey, null);
    return null;
  }

  // For a short selection, 2-word seeds preserve legitimate 2- and 3-word
  // KJV phrase searches. For a long selection, use 4-word seeds first so an
  // ordinary article containing thousands of common 2-word combinations does
  // not cause a quadratic-style corpus comparison. A short-phrase fallback
  // is performed only after the passage attempt fails.
  const seedLength = words.length <= 8 ? 2 : 4;
  const seedPositions = new Map();
  for (let i = 0; i <= words.length - seedLength; i++) {
    const seed = words.slice(i, i + seedLength).join(' ');
    let positions = seedPositions.get(seed);
    if (!positions) { positions = []; seedPositions.set(seed, positions); }
    positions.push(i);
  }

  const matches = [];

  // Quoted Scripture snippets are often editorially shortened. For example,
  // 1 Timothy 4:7 is commonly quoted as “exercise thyself unto godliness”,
  // while the KJV contains the additional word “rather”. When explicit Bible
  // references are also present in the same selection, preserve these quoted
  // snippets as Criteria Search terms by allowing one omitted corpus word.
  const quotedSegments = [];
  const quoteRe = /[“”"]([^“”"]{8,})[“”"]/g;
  let quoteMatch;
  while ((quoteMatch = quoteRe.exec(cacheKey))) {
    const quoteWords = normalizeKjvPassageWords(quoteMatch[1]);
    if (quoteWords.length >= KJV_PASSAGE_MIN_WORDS) {
      const prefixWords = normalizeKjvPassageWords(cacheKey.slice(0, quoteMatch.index));
      quotedSegments.push({words:quoteWords, start:prefixWords.length});
    }
  }

  const decodeWordVerseIndexesForShortPath = word => {
    const key = String(word || '').toLowerCase();
    const encoded = KJV_CORPUS_WORD_VERSE_INDEX?.[key];
    if (!encoded) return [];
    const bytes = atob(encoded);
    const indexes = [];
    let value = 0, shift = 0, previous = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes.charCodeAt(i);
      value += (b & 127) << shift;
      if (b & 128) { shift += 7; continue; }
      previous += value; indexes.push(previous); value = 0; shift = 0;
    }
    return indexes;
  };
  const candidateVerseIndexesForWords = phraseWords => {
    // The short-path matcher searches for any 2-word contiguous run inside
    // the selection, not necessarily the entire selection. Build candidates
    // as the union of the rarest-word lists for each adjacent seed so every
    // possible exact match remains reachable without scanning the whole corpus.
    const candidates = new Set();
    if (phraseWords.length < 2) return [];
    for (let i = 0; i < phraseWords.length - 1; i++) {
      const a = decodeWordVerseIndexesForShortPath(phraseWords[i]);
      const b = decodeWordVerseIndexesForShortPath(phraseWords[i + 1]);
      if (!a.length || !b.length) continue;
      const smaller = a.length <= b.length ? a : b;
      const largerSet = new Set(a.length <= b.length ? b : a);
      for (const verseIndex of smaller) if (largerSet.has(verseIndex)) candidates.add(verseIndex);
    }
    return [...candidates];
  };
  const addQuotedCorpusMatches = () => {
    if (!quotedSegments.length || !Array.isArray(KJV_CORPUS_VERSES)) return;
    for (const quoted of quotedSegments) {
      const quoteWords = quoted.words;
      let best = null;
      const candidateIndexes = candidateVerseIndexesForWords(quoteWords);
      for (const verseIndex of candidateIndexes) {
        const entry = KJV_CORPUS_VERSES[verseIndex];
        if (!entry) continue;
        const verseWords = normalizeKjvPassageWords(entry[3]);
        if (verseWords.length < quoteWords.length) continue;
        for (let start = 0; start <= verseWords.length - quoteWords.length; start++) {
          let qi = 0, gaps = 0, vi = start;
          while (qi < quoteWords.length && vi < verseWords.length) {
            if (quoteWords[qi] === verseWords[vi]) { qi++; vi++; continue; }
            if (gaps >= 1) break;
            gaps++; vi++;
          }
          if (qi === quoteWords.length && gaps <= 1) {
            const text = quoteWords.join(' ');
            if (!isMeaningfulShortKjvPassage(text, quoteWords.length)) continue;
            if (!best || quoteWords.length > best.length) {
              best = {length:quoteWords.length, text, selectionStart:quoted.start, selectionEnd:quoted.start + quoteWords.length, verseId:`${entry[0]}:${entry[1]}:${entry[2]}`};
            }
            break;
          }
        }
        if (best) break;
      }
      if (best && !matches.some(m => m.text === best.text)) matches.push(best);
    }
  };

  // Temporary experiment: for selections longer than 8 words,
  // skip the legacy full-corpus pass because the static word→verse scanner
  // below reproduces its relevant matches. Keep the original path for <=8.
  if (words.length <= 8) {
    // Narrow the legacy short-selection corpus scan with the compact word→verse
    // index. Any exact contiguous match must contain every selected word, so
    // verifying only verses containing the rarest selected word preserves the
    // exact matching semantics without scanning/normalizing every KJV verse.
    const candidateIndexes = candidateVerseIndexesForWords(words);
    for (const verseIndex of candidateIndexes) {
      const entry = KJV_CORPUS_VERSES[verseIndex];
      if (!entry) continue;
      const verseWords = normalizeKjvPassageWords(entry[3]);
      if (verseWords.length < seedLength) continue;
      const match = longestCommonKjvPassage(words, verseWords, seedPositions);
      const matchText = String(match?.text || '').trim() || words.slice(match?.selectionStart || 0, match?.selectionEnd || 0).join(' ');
      const residualShortCandidate = allowResidualProseTerms && match && match.length === 2
        && isResidualProseShortKjvPhraseCandidate(normalizeKjvPassageWords(matchText));
      if (match && match.length >= seedLength
          && (isMeaningfulShortKjvPassage(matchText, match.length) || residualShortCandidate)
          && !isExcludedVerseWording(matchText)) {
        matches.push({length:match.length, text:matchText, selectionStart:match.selectionStart, selectionEnd:match.selectionEnd, verseId:`${entry[0]}:${entry[1]}:${entry[2]}`});
      }
    }
  }

  addQuotedCorpusMatches();

  // Long selections are scanned left-to-right. At each position, prefer the
  // longest contiguous KJV phrase that uniquely identifies one verse. A 3+
  // word phrase must resolve to exactly one verse; a 2-word phrase is allowed
  // only when it also resolves to exactly one verse. Once a verse is identified,
  // the scanner advances past the entire matched region so smaller fragments
  // inside that same region are never searched again.
  if (words.length > 8) {
    const matchedVerseIds = new Set(matches.map(match => String(match.verseId || '')));
    const maxPhraseWords = Math.min(12, words.length);
    let cursor = 0;

    // The static word→verse index replaces the old per-selection phraseSeedIndex.
    // It only narrows candidates; exact contiguous phrase verification remains
    // unchanged so scanner behavior stays equivalent to the established baseline.
    const phraseMatchCache = new Map();
    const decodedWordVerseCache = new Map();
    const verseWordsCache = new Map();
    const decodeWordVerseIndexes = word => {
      const key = String(word || '').toLowerCase();
      if (decodedWordVerseCache.has(key)) return decodedWordVerseCache.get(key);
      const encoded = KJV_CORPUS_WORD_VERSE_INDEX[key];
      if (!encoded) { decodedWordVerseCache.set(key, []); return []; }
      const bytes = atob(encoded);
      const indexes = [];
      let value = 0;
      let shift = 0;
      let previous = 0;
      for (let i = 0; i < bytes.length; i++) {
        const b = bytes.charCodeAt(i);
        value += (b & 127) << shift;
        if (b & 128) { shift += 7; continue; }
        previous += value;
        indexes.push(previous);
        value = 0;
        shift = 0;
      }
      decodedWordVerseCache.set(key, indexes);
      return indexes;
    };
    const getVerseWords = verseIndex => {
      if (verseWordsCache.has(verseIndex)) return verseWordsCache.get(verseIndex);
      const entry = KJV_CORPUS_VERSES[verseIndex];
      const words = entry ? normalizeKjvPassageWords(entry[3]) : [];
      verseWordsCache.set(verseIndex, words);
      return words;
    };

    const findUniqueVerseForPhrase = phraseWords => {
      const phrase = phraseWords.join(' ');
      if (phraseMatchCache.has(phrase)) return phraseMatchCache.get(phrase);

      // Use the rarest word in the phrase as the candidate anchor. This avoids
      // scanning verses for common words such as "the" or "lord" while keeping
      // exact phrase verification identical to the previous implementation.
      let candidateIndexes = [];
      for (const word of phraseWords) {
        const candidates = decodeWordVerseIndexes(word);
        if (!candidateIndexes.length || candidates.length < candidateIndexes.length) {
          candidateIndexes = candidates;
        }
      }

      let foundVerseIndex = null;
      for (const verseIndex of candidateIndexes) {
        const verseWords = getVerseWords(verseIndex);
        if (verseWords.length < phraseWords.length) continue;
        let found = false;
        for (let start = 0; start <= verseWords.length - phraseWords.length; start++) {
          let same = true;
          for (let k = 0; k < phraseWords.length; k++) {
            if (phraseWords[k] !== verseWords[start + k]) { same = false; break; }
          }
          if (same) { found = true; break; }
        }
        if (!found) continue;
        if (foundVerseIndex !== null && foundVerseIndex !== verseIndex) {
          const result = {unique:false, verseId:null, verseIndex:null};
          phraseMatchCache.set(phrase, result);
          return result;
        }
        foundVerseIndex = verseIndex;
      }

      const result = foundVerseIndex !== null
        ? {unique:true, verseId:`${KJV_CORPUS_VERSES[foundVerseIndex][0]}:${KJV_CORPUS_VERSES[foundVerseIndex][1]}:${KJV_CORPUS_VERSES[foundVerseIndex][2]}`, verseIndex:foundVerseIndex}
        : {unique:false, verseId:null, verseIndex:null};
      phraseMatchCache.set(phrase, result);
      return result;
    };

    // Short-expression fallback: some useful biblical expressions are not
    // distinctive enough to identify one verse, but are still exact KJV
    // wording worth sending to Criteria Search. Keep this deliberately narrow
    // so ordinary prose coincidences (for example, "opportunity to") do not
    // become search terms merely because they happen to occur in the corpus.
    const isShortExpressionCandidate = phraseWords => {
      const phrase = phraseWords.join(' ');
      return KJV_PASSAGE_SHORT_WHITELIST.has(phrase)
        || isGeneratedKjvPhraseCandidate(phraseWords)
        || (allowResidualProseTerms && isResidualProseShortKjvPhraseCandidate(phraseWords));
    };

    const findAnyVerseForPhrase = phraseWords => {
      const phrase = phraseWords.join(' ');
      const cacheKey = `any:${phrase}`;
      if (phraseMatchCache.has(cacheKey)) return phraseMatchCache.get(cacheKey);
      let candidateIndexes = [];
      for (const word of phraseWords) {
        const candidates = decodeWordVerseIndexes(word);
        if (!candidateIndexes.length || candidates.length < candidateIndexes.length) candidateIndexes = candidates;
      }
      for (const verseIndex of candidateIndexes) {
        const verseWords = getVerseWords(verseIndex);
        if (verseWords.length < phraseWords.length) continue;
        for (let start = 0; start <= verseWords.length - phraseWords.length; start++) {
          let same = true;
          for (let k = 0; k < phraseWords.length; k++) {
            if (phraseWords[k] !== verseWords[start + k]) { same = false; break; }
          }
          if (same) {
            const result = {found:true, verseId:`${KJV_CORPUS_VERSES[verseIndex][0]}:${KJV_CORPUS_VERSES[verseIndex][1]}:${KJV_CORPUS_VERSES[verseIndex][2]}`, verseIndex};
            phraseMatchCache.set(cacheKey, result);
            return result;
          }
        }
      }
      const result = {found:false, verseId:null, verseIndex:null};
      phraseMatchCache.set(cacheKey, result);
      return result;
    };

    while (cursor < words.length && matches.length < KJV_PASSAGE_MAX_TERMS) {
      let accepted = null;

      // Start with the normal 3-word phrase. If it is too broad, make it
      // longer until the corpus can identify exactly one verse. A distinctive
      // 2-word phrase is the short-phrase exception and is checked only when
      // no 3+ word phrase can be accepted at this position. This deliberately
      // stops at the first meaningful unique phrase instead of chasing the
      // absolute longest phrase across punctuation or into the next thought.
      const longest = Math.min(maxPhraseWords, words.length - cursor);
      for (let length = Math.min(3, longest); length <= longest; length++) {
        const phraseWords = words.slice(cursor, cursor + length);
        const phrase = phraseWords.join(' ');
        if (isExcludedVerseWording(phrase)) continue;
        if (allowResidualProseTerms && residualPhraseDefinitelyAbsent(phraseWords)) continue;
        const standardCandidate = isKjvScannerCandidate(phrase, length);
        const shortExpressionCandidate = isShortExpressionCandidate(phraseWords);
        if (!standardCandidate && !shortExpressionCandidate) continue;

        const result = shortExpressionCandidate
          ? findAnyVerseForPhrase(phraseWords)
          : findUniqueVerseForPhrase(phraseWords);
        if (!result.unique && !result.found) continue;

        // If this verse was already identified, still consume this exact KJV
        // region. Otherwise the same verse could be searched repeatedly from
        // overlapping text farther along in the selection.
        accepted = {
          length,
          text:phrase,
          selectionStart:cursor,
          selectionEnd:cursor + length,
          verseId:result.verseId,
          verseIndex:result.verseIndex
        };
        break;
      }

      if (!accepted && longest >= 2) {
        const phraseWords = words.slice(cursor, cursor + 2);
        const phrase = phraseWords.join(' ');
        const shortExpressionCandidate = isShortExpressionCandidate(phraseWords);
        if (!isExcludedVerseWording(phrase) && (isKjvScannerCandidate(phrase, 2) || shortExpressionCandidate)) {
          const result = shortExpressionCandidate
            ? findAnyVerseForPhrase(phraseWords)
            : findUniqueVerseForPhrase(phraseWords);
          if ((result.unique || result.found) && (isKjvScannerCandidate(phrase, 2) || shortExpressionCandidate)) {
            accepted = {
              length:2,
              text:phrase,
              selectionStart:cursor,
              selectionEnd:cursor + 2,
              verseId:result.verseId,
              verseIndex:result.verseIndex
            };
          }
        }
      }

      if (!accepted) {
        cursor++;
        continue;
      }

      // Once a verse is identified, consume the largest contiguous portion of
      // the selected text that also belongs to that same KJV verse. This is the
      // actual Option A boundary: shorter phrases later inside the same quoted
      // passage are never reconsidered. The selected wording itself is not
      // changed; this range exists only as scanner bookkeeping.
      const matchedVerseIndex = Number.isInteger(accepted.verseIndex) ? accepted.verseIndex : -1;
      const matchedVerse = matchedVerseIndex >= 0 ? { words:getVerseWords(matchedVerseIndex) } : null;
      if (matchedVerse) {
        let bestEnd = accepted.selectionEnd;
        let selectionIndex = accepted.selectionStart;
        let verseIndex = matchedVerse.words.indexOf(words[selectionIndex]);
        while (selectionIndex < words.length && verseIndex >= 0 && verseIndex < matchedVerse.words.length) {
          if (words[selectionIndex] !== matchedVerse.words[verseIndex]) break;
          selectionIndex++;
          verseIndex++;
          bestEnd = selectionIndex;
        }
        accepted.selectionEnd = Math.max(accepted.selectionEnd, bestEnd);
      }

      if (!matchedVerseIds.has(accepted.verseId)) {
        matches.push(accepted);
        matchedVerseIds.add(accepted.verseId);
      }

      // Option A: consume the whole matched region, not merely the verse record.
      // The cursor therefore skips every shorter phrase contained inside this
      // successful match and resumes only on the remaining, unprocessed text.
      cursor = accepted.selectionEnd;
    }
  }

  if (!matches.length) {
    kjvPassageQueryCache.set(cacheKey, null);
    return null;
  }

  // Prefer longer exact KJV runs. When several passages are present, preserve
  // distinct extracted statements rather than collapsing them into one query.
  // The verse id is used only for deduplication here; it is never exposed to
  // the search layer and we do not choose a verse ourselves.
  matches.sort((a,b) => b.length - a.length || a.text.localeCompare(b.text));
  const selectedTerms = [];
  const seenTexts = new Set();
  const selectedSpans = [];
  for (const match of matches) {
    const normalized = match.text.trim();
    if (seenTexts.has(normalized)) continue;
    // A shorter match that overlaps a longer match is part of that same
    // statement. Never partition a stronger KJV run into smaller search terms.
    const overlaps = selectedSpans.some(span =>
      match.selectionStart < span.end && match.selectionEnd > span.start
    );
    if (overlaps) continue;
    selectedTerms.push(normalized);
    seenTexts.add(normalized);
    selectedSpans.push({start:match.selectionStart, end:match.selectionEnd});
    if (selectedTerms.length >= KJV_PASSAGE_MAX_TERMS) break;
  }

  const query = makeQuotedCriteriaOrQuery(selectedTerms);
  kjvPassageQueryCache.set(cacheKey, query || null);
  if (kjvPassageQueryCache.size > KJV_PASSAGE_CACHE_LIMIT) {
    const oldest = kjvPassageQueryCache.keys().next().value;
    kjvPassageQueryCache.delete(oldest);
  }
  return query || null;
}

// Resolve a KJV verse directly from the canonical corpus position instead
// of lazily building a 31,102-entry Map on the first paragraph selection.
// BOOKS already contains every chapter's verse count, so chapter offsets can
// be built once from only the small book/chapter metadata.
let kjvBookChapterOffsets = null;
function getKjvVerseTextByRefKey(bookNumber, chapter, verse) {
  if (!Array.isArray(KJV_CORPUS_VERSES)) return null;

  const bookNo = Number(bookNumber);
  const chapterNo = Number(chapter);
  const verseNo = Number(verse);
  if (!Number.isInteger(bookNo) || !Number.isInteger(chapterNo) || !Number.isInteger(verseNo) || verseNo < 1) return null;

  if (!kjvBookChapterOffsets) {
    const offsets = new Map();
    let offset = 0;
    for (const book of bookData) {
      const number = Number(book.bookNumber);
      const chapterCount = Number(book.chapterCount || book.verses?.length || 0);
      for (let ch = 1; ch <= chapterCount; ch++) {
        offsets.set(number + ':' + ch, offset);
        offset += Number(book.verses?.[ch - 1] || 0);
      }
    }
    kjvBookChapterOffsets = offsets;
  }

  const chapterOffset = kjvBookChapterOffsets.get(bookNo + ':' + chapterNo);
  if (!Number.isInteger(chapterOffset)) return null;
  const entry = KJV_CORPUS_VERSES[chapterOffset + verseNo - 1];
  if (!entry) return null;
  if (Number(entry[0]) !== bookNo || Number(entry[1]) !== chapterNo || Number(entry[2]) !== verseNo) return null;
  return String(entry[3] || '').trim() || null;
}

function getKjvVerseTextForSelectionRef(ref) {
  if (!ref || ref.from == null) return null;
  const refBookName = String(ref.book || '').trim().toLowerCase();
  const book = bookData.find(b => String(b.name || '').trim().toLowerCase() === refBookName);
  if (!book || !Array.isArray(KJV_CORPUS_VERSES)) return null;
  const from = Number(ref.from);
  const to = Number(ref.to ?? ref.from);
  const chapter = Number(ref.chapter);
  if (!Number.isInteger(from) || !Number.isInteger(to) || !Number.isInteger(chapter) || to < from) return null;
  const parts = [];
  for (let verse = from; verse <= to; verse++) {
    const text = getKjvVerseTextByRefKey(book.bookNumber, chapter, verse);
    if (!text) return null;
    parts.push(text);
  }
  return parts.join(' ').trim() || null;
}

function removeKjvVerseTextFromSelection(source, refs) {
  let remaining = String(source || '');
  if (!remaining || !Array.isArray(refs) || !refs.length) return remaining;

  // Remove the explicit reference text first. This prevents the reference
  // itself from becoming part of the KJV contiguous-text search below.
  const referenceTexts = [...new Set(refs.map(r => String(r?.text || '').trim()).filter(Boolean))]
    .sort((a,b) => b.length - a.length);
  for (const refText of referenceTexts) {
    const escaped = refText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    remaining = remaining.replace(new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'ig'), ' ');
  }

  // The selected paragraph may contain only part of a cited verse. Find the
  // longest contiguous KJV word run shared by the selection and each cited
  // verse, then remove that run from the search source. This exclusion is
  // deliberately reference-scoped: unrelated paragraph wording remains.
  for (const ref of refs) {
    const verseText = getKjvVerseTextForSelectionRef(ref);
    if (!verseText) continue;
    const selectionWords = normalizeKjvPassageWords(remaining);
    const verseWords = normalizeKjvPassageWords(verseText);
    if (selectionWords.length < KJV_PASSAGE_MIN_WORDS || verseWords.length < KJV_PASSAGE_MIN_WORDS) continue;

    let best = null;
    for (let i = 0; i < selectionWords.length; i++) {
      for (let j = 0; j < verseWords.length; j++) {
        if (selectionWords[i] !== verseWords[j]) continue;
        let k = 0;
        while (i + k < selectionWords.length && j + k < verseWords.length && selectionWords[i + k] === verseWords[j + k]) k++;
        if (!best || k > best.length) best = {start:i, length:k};
      }
    }
    if (!best) continue;

    const words = selectionWords.slice(best.start, best.start + best.length);
    const tokenRe = words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^A-Za-z0-9]+');
    const re = new RegExp(`(?<![A-Za-z0-9])${tokenRe}(?![A-Za-z0-9])`, 'i');
    // A short overlap is cited-verse wording only when it begins at a sentence
    // boundary (for example, "John 14:6. The way ..."). Mid-sentence two- to
    // four-word overlaps can be independently authored prose, so leave those
    // in place and let the Criteria-stage exclusion guard handle substantial
    // cited-verse runs.
    let removeMatch = best.length >= KJV_CITED_VERSE_MIN_EXCLUSION_WORDS;
    if (!removeMatch && best.length >= KJV_PASSAGE_MIN_WORDS) {
      const match = remaining.match(re);
      if (match && match.index != null) {
        const before = remaining.slice(0, match.index).trimEnd();
        removeMatch = !before || /[.!?;:—–-][\s\"'”’)]*$/.test(before);
      }
    }
    if (!removeMatch) continue;
    remaining = remaining.replace(re, ' ');
  }

  return normalizeSelectedScriptureText(remaining);
}

function extractResidualProseShortCriteriaQuery(selectionText, excludedVerseTexts = []) {
  const words = normalizeKjvPassageWords(selectionText);
  if (words.length < 2) return null;
  const excluded = (Array.isArray(excludedVerseTexts) ? excludedVerseTexts : [])
    .map(v => normalizeKjvPassageWords(v)).filter(Boolean);
  const isExcluded = phraseWords => excluded.some(verseWords => {
    for (let i = 0; i <= verseWords.length - phraseWords.length; i++) {
      let same = true;
      for (let j = 0; j < phraseWords.length; j++) if (verseWords[i + j] !== phraseWords[j]) { same = false; break; }
      if (same) return true;
    }
    return false;
  });
  const terms = [];
  const seen = new Set();
  for (let i = 0; i < words.length - 1 && terms.length < KJV_PASSAGE_MAX_TERMS; i++) {
    const pair = [words[i], words[i + 1]];
    const phrase = pair.join(' ');
    if (seen.has(phrase) || isExcluded(pair)) continue;
    if (!isResidualProseShortKjvPhraseCandidate(pair)) continue;
    terms.push(phrase);
    seen.add(phrase);
  }
  return makeQuotedCriteriaOrQuery(terms) || null;
}

async function classifySelectionForBlb(selectionText) {
  const raw = normalizeSelectedScriptureText(selectionText);
  const source = stripLeadingSelectionMarkers(raw);
  if (!source) return {valid:false, type:'EMPTY', text:''};
  // Classify the current selection directly. No selection text or decision is
  // cached between gestures, preventing stale selections from affecting a
  // later Show on BLB, Alt+B, right-click, or Double-Click action.
  const strong = canonicalStrongValue(source);
  if (strong) {
    return {valid:true, type:'STRONG', text:source, strong};
  }

  const directRef = getDirectSelectedReference(source);
  if (directRef) {
    return {valid:true, type:'REFERENCE', text:source, directRef};
  }

  const bookOnly = getSelectedBookOnlyReference(source);
  if (bookOnly) {
    // A complete Bible book name is always a book destination. Earlier
    // Double-Click work sent vocabulary-overlapping book names such as
    // "Psalms" to BLB search to avoid duplicate tabs. The duplicate-safe
    // destination opener now makes that workaround unnecessary.
    return {
      valid:true,
      type:'BOOK',
      text:source,
      bookOnly,
      directRef:{book:bookOnly.book.name, chapter:1, from:1, to:1, url:bookOnly.url}
    };
  }

  // A standalone number 1-66 is a Bible-book selector for Show on BLB,
  // Alt+B, and Double-Click. Do not treat it as an ordinary search.
  if (/^\d+$/.test(source)) {
    const n = Number(source);
    if (n >= 1 && n <= 66) {
      const book = bookData.find(b => Number(b.bookNumber) === n);
      if (book) {
        const url = `${BLB_HOME_URL}kjv/${book.urlKey}/1/`;
        return {
          valid:true, type:'BOOK', text:source,
          bookOnly:{book, url},
          directRef:{book:book.name, chapter:1, from:1, to:1, url}
        };
      }
    }
    return {valid:false, type:'INVALID', text:source};
  }

  const wordCount = (source.match(/\S+/g) || []).length;

  // Extract explicit Bible references BEFORE contiguous KJV analysis. A
  // selection may intentionally contain both cited references and quoted
  // Scripture wording. In that mixed case we must preserve both outputs: the
  // citations go to MultiVerse and the KJV wording goes to Criteria Search.
  const extractedRefs = extractBibleRefsFromSelectedTextUncached(source);

  // When there are explicit references, do not let the contiguous KJV-range
  // resolver collapse the entire mixed selection into a single verse. The
  // explicit citations are authoritative, and the remaining selected wording
  // can independently produce Criteria Search terms.
  if (!extractedRefs.length) {
    if (normalizeKjvPassageWords(source).length >= 5) await ensureKjvVerseCorpusLoaded();
    const corpusRange = findKjvVerseRangeForSelection(source);
    if (corpusRange?.url) {
      return {
        valid:true,
        type:'KJV_REFERENCE_RANGE',
        text:source,
        refs:[corpusRange],
        directRef:corpusRange
      };
    }
  }

  // Remove only the explicit reference labels for the mixed-selection search
  // path. Quoted Scripture wording remains available to the KJV corpus so it
  // can become a Criteria Search term. This is required when a user selects
  // prose containing references such as “exercise thyself unto godliness”
  // (1 Timothy 4:7) and “work out your own salvation” (Philippians 2:12).
  let remainingText = extractedRefs.length
    ? source.replace(/(?:\(\s*)?((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s+\d+\s*:\s*\d+(?:\s*-\s*\d+)?(?:\s*\))?/gi, (match) => {
        const inner = match.replace(/[()]/g, '').trim();
        return resolveBibleBook(inner.replace(/\s+\d+\s*:\s*\d+(?:\s*-\s*\d+)?$/, '') || '') ? ' ' : match;
      })
    : source;

  // When a selection contains explicit references, the cited verse text is
  // already represented by those references and must NOT be searched again.
  // Remove only wording that belongs to the extracted references; unrelated
  // paragraph text remains eligible for the normal Criteria retrieval.
  if (extractedRefs.length) await ensureKjvVerseCorpusLoaded();
  const excludedVerseTexts = extractedRefs.length ? extractedRefs
    .map(ref => getKjvVerseTextForSelectionRef(ref))
    .filter(Boolean) : [];
  if (extractedRefs.length) {
    remainingText = removeKjvVerseTextFromSelection(remainingText, extractedRefs);
  }

  // Quoted material is editorially supplied text, not independent paragraph
  // prose. Exclude every quoted segment before Criteria extraction so a quoted
  // Scripture phrase cannot become a Criteria term merely because it is valid
  // KJV wording. Unquoted prose remains eligible for generic corpus-derived
  // term retrieval.
  remainingText = removeQuotedTextFromSelection(remainingText);

  const remainingWordCount = (remainingText.match(/\S+/g) || []).length;

  // The exact short whitelist is already deliberately curated to avoid noisy
  // phrases. Verify its complete normalized wording directly in the verse
  // corpus, so a common first phrase does not also have to load the word index
  // and generated phrase-hash index. Non-whitelist phrases retain the existing
  // indexed verification path below.
  const shortPhraseWords = normalizeKjvPassageWords(remainingText);
  if (!extractedRefs.length
      && shortPhraseWords.length >= 2
      && shortPhraseWords.length <= 4) {
    const shortPhrase = shortPhraseWords.join(' ');
    if (KJV_PASSAGE_SHORT_WHITELIST.has(shortPhrase)) {
      // The curated whitelist is validated against normalized KJV verse text
      // by the focused regression test. Avoid loading the corpus for this path.
      const query = makeQuotedCriteriaOrQuery([shortPhrase]);
      return {valid:true, type:'KJV_PASSAGE', text:query, kjvPassageQuery:query};
    }
  }

  if (remainingWordCount >= KJV_PASSAGE_MIN_WORDS) {
    // Explicit-reference residual prose uses the complete corpus scanner, but
    // does not need the generated phrase candidate index. Keep that asset
    // deferred for this path; ordinary multi-word KJV phrase searches below
    // still load it through their unchanged classification branch.
    if (extractedRefs.length) {
      await ensureKjvVerseCorpusLoaded();
    } else {
      await Promise.all([ensureKjvVerseCorpusLoaded(), ensureKjvPhraseIndexLoaded()]);
    }
    // Keep the cited-verse wording excluded all the way through the final
    // Criteria Search extraction. This is a second guard after physical text
    // removal: if punctuation, typography, or a partial citation caused a
    // fragment to survive, that fragment still cannot be reintroduced as a
    // search term merely because it is valid KJV wording.
    let passageQuery;
    if (extractedRefs.length) {
      // Use the complete residual-prose Criteria scanner. Its candidate checks
      // are corpus-index-gated, preserving established behavior while avoiding
      // expensive exact verification for phrases absent from the KJV corpus.
      passageQuery = extractKjvPassageSearchQuery(remainingText, excludedVerseTexts, {allowResidualProseTerms:true});
    } else {
      passageQuery = extractKjvPassageSearchQuery(remainingText, excludedVerseTexts);
    }
    if (passageQuery) {
      if (extractedRefs.length) {
        return {valid:true, type:'REFERENCE_AND_KJV_PASSAGE', text:source, refs:extractedRefs, remainingText, kjvPassageQuery:passageQuery};
      }
      // Preserve the existing classification contract. This experiment
      // changes only when corpus data is loaded, not how Criteria selections
      // are classified or routed.
      return {valid:true, type:'KJV_PASSAGE', text:passageQuery, kjvPassageQuery:passageQuery};
    }
  }

  if (extractedRefs.length) {
    return {valid:true, type:'REFERENCE', text:source, refs:extractedRefs};
  }

  const hasNumber = selectionContainsNumber(source);

  // Only selections containing a number can be Bible references here; book-only
  // references were resolved immediately above. Avoid the heavier multi-pass
  // reference parser for ordinary KJV words and phrases.
  if (!hasNumber) {
    if (wordCount === 1 && await isKjvVocabularySelection(source)) {
      return {valid:true, type:'KJV_WORD', text:source};
    }
    if (wordCount > 1) {
      await Promise.all([ensureKjvVerseCorpusLoaded(), ensureKjvPhraseIndexLoaded()]);
      // Multi-word selections must actually occur in the KJV corpus. Merely
      // having every individual word in the KJV vocabulary is not sufficient:
      // ordinary search terms such as "saved how" would otherwise be treated
      // as Scripture wording and sent to BLB Criteria Search.
      const corpusPhrase = extractKjvPassageSearchQuery(source);
      if (corpusPhrase) {
        return {valid:true, type:'KJV_PHRASE', text:corpusPhrase, kjvPassageQuery:corpusPhrase};
      }
    }
    if (wordCount === 1 && /^[A-Za-z][A-Za-z'’.-]*$/.test(source)) {
      return {valid:false, type:'NON_KJV_SINGLE_WORD', text:source};
    }
    return {valid:false, type:'INVALID', text:source};
  }

  const refs = extractBibleRefsFromSelectedTextUncached(source);
  if (refs.length > 0) {
    return {valid:true, type:'REFERENCE', text:source, refs};
  }

  const hasBookName = selectionContainsBibleBookName(source);

  if (hasNumber && !hasBookName) {
    return {valid:false, type:'INVALID', text:source};
  }

  if (await isKjvVocabularySelection(source)) {
    return {
      valid:true,
      type: wordCount === 1 ? 'KJV_WORD' : 'KJV_PHRASE',
      text:source
    };
  }

  return {valid:false, type:'INVALID', text:source};
}

function getSelectedWholeBookReferencesFromMixedText(selectionText) {
  const source = normalizeSelectedScriptureText(selectionText);
  // Facebook-style posts sometimes list whole books alongside chapter/verse
  // references. Expand the paired shorthand as two complete books instead of
  // letting the verse parser silently discard it.
  const match = /(?<![A-Za-z0-9])1\s*&\s*2\s+Timothy(?![A-Za-z0-9])/i.exec(source);
  if (!match) return [];
  const refs = [];
  for (const bookName of ['1 Timothy', '2 Timothy']) {
    const book = bookData.find(item => String(item.name).toLowerCase() === bookName.toLowerCase());
    if (!book) continue;
    for (let chapter = 1; chapter <= Number(book.chapterCount); chapter++) {
      const verseCount = Number(book.verses?.[chapter - 1]);
      if (!Number.isInteger(verseCount) || verseCount < 1) continue;
      const resolved = resolveBibleReference(book.name, chapter, 1, verseCount);
      if (!resolved) continue;
      refs.push({
        book: resolved.book.name, chapter: resolved.chapter, from: 1,
        to: verseCount, text: match[0], url: resolved.url
      });
    }
  }
  return refs;
}

function getSelectedBookOnlyReference(selectionText) {
  const source = normalizeSelectedScriptureText(selectionText);
  const resolved = resolveBibleBookOnly(source);
  if (!resolved) return null;
  return { book: resolved.book, url: resolved.url };
}

function getDirectSelectedReference(selectionText) {
  const source = stripLeadingSelectionMarkers(normalizeSelectedScriptureText(selectionText));
  if (!source) return null;
  return resolveDirectBibleReference(source);
}

function getCompactBookChapterSelection(selectionText) {
  const token = normalizeSelectedScriptureText(selectionText).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9.'-]*$/.test(token)) return null;
  for (let split = token.length - 1; split > 0; split--) {
    const rawBookPart = token.slice(0, split);
    const compactKey = rawBookPart.replace(/\s+/g, '').toLowerCase();
    const book = resolveBibleBook(rawBookPart) || bookData.find(item =>
      String(item.name || '').replace(/\s+/g, '').toLowerCase() === compactKey ||
      String(item.urlKey || '').replace(/\s+/g, '').toLowerCase() === compactKey ||
      (item.aliases || []).some(alias =>
        String(alias).replace(/\s+/g, '').toLowerCase() === compactKey
      )
    );
    const chapterText = token.slice(split);
    if (book && /^\d{1,3}$/.test(chapterText)) {
      return {book, chapter:Number(chapterText)};
    }
  }
  return null;
}

function isContextualReferenceForCompactSelection(selectionText, contextualReference) {
  const compact = getCompactBookChapterSelection(selectionText);
  if (!compact || !contextualReference?.url) return false;
  const contextBook = typeof contextualReference.book === 'string'
    ? contextualReference.book.trim().toLowerCase()
    : String(contextualReference.book?.name || contextualReference.book?.bookName ||
        contextualReference.book?.book || '').trim().toLowerCase();
  return !!contextBook
    && contextBook === String(compact.book.name || '').trim().toLowerCase()
    && Number(contextualReference.chapter) === compact.chapter;
}

async function openBlbBook(bookOrNumber, tabBehavior = {activeIfNew:true, activateExisting:true}) {
  const raw = String(bookOrNumber || '').trim().toLowerCase();
  const book = bookData.find(b =>
    String(b.bookNumber || '').toLowerCase() === raw ||
    String(b.name || '').toLowerCase() === raw ||
    String(b.urlKey || '').toLowerCase() === raw ||
    (b.aliases || []).some(a => String(a).toLowerCase() === raw)
  );
  if (!book) return null;

  // IMPORTANT: this de-duplication is only for book navigation coming from
  // Double-Click / Alt+B / Show on BLB selection handling. The omnibox `b ...`
  // command still deliberately uses the same opener with activeIfNew:true,
  // so an explicit b-command may create a new tab as before.
  const bookNumber = String(book.bookNumber);
  const key = `blb-book|${bookNumber}`;
  if (pendingBlbDestinations.has(key)) return pendingBlbDestinations.get(key);


  const operation = (async () => {
    const target = `${BLB_HOME_URL}kjv/${book.urlKey}/1/`;
    const result = await createBlbTabGeneric(target, !!tabBehavior.activeIfNew, {forceNew:!!tabBehavior.forceNew});
    const tab = result.tab;
    if (tab?.id != null && !tabBehavior.forceNew) rememberBlbTab(key, tab.id);
    if (result.reused && tabBehavior.activateExisting && tab?.id != null) {
      await activateTabWithTransientRetry(tab.id);
      if (tab.windowId != null) {
        try { await chrome.windows.update(tab.windowId, {focused:true}); } catch (_) {}
      }
    }
    return tab;
  })();

  pendingBlbDestinations.set(key, operation);
  try { return await operation; } finally { pendingBlbDestinations.delete(key); }
}

async function getContextualSelectionReference(tabId, selectionText, documentId = null) {
  if (!Number.isInteger(tabId)) return null;
  const measureStage = globalThis.__blbSuiteEnableSelectionStageTiming === true;
  const messageStartedAt = measureStage ? performance.now() : null;
  try {
    const response = await chrome.tabs.sendMessage(tabId, {
      type: 'blbSuiteResolveContextualSelection',
      selectionText: String(selectionText || '')
    }, typeof documentId === 'string' && documentId ? {documentId} : undefined);
    return response?.reference || null;
  } catch (_) {
    // Chrome/Brave PDF viewers and protected pages may reject content-script
    // messaging. In that case the existing selection parser remains the
    // fallback, preserving the PDF-safe right-click path.
    return null;
  } finally {
    if (measureStage) recordBlbBackgroundSelectionStage('context-message-roundtrip', messageStartedAt);
  }
}

async function openSelectedPdfBibleRefs(selectionText, tabBehavior = {activeIfNew:true, activateExisting:true}, contextualRef = null, expectedStudySessionId = undefined) {
  const text = normalizeSelectedScriptureText(selectionText);

  // FAST MULTI-REFERENCE PATH:
  // The explicit-reference parser is already the authoritative source for
  // MultiVerse routing. Do not block tab creation on the full KJV classifier.
  // Start MultiVerse immediately, derive a corpus-validated residual Criteria
  // term in parallel, then run the full classifier only for reconciliation.
  const selectedRefs = extractBibleRefsFromSelectedTextUncached(text);
  const wholeBookRefs = getSelectedWholeBookReferencesFromMixedText(text);
  const combinedRefs = [...selectedRefs, ...wholeBookRefs].sort((a, b) => {
    const aIndex = text.toLowerCase().indexOf(String(a.text || '').toLowerCase());
    const bIndex = text.toLowerCase().indexOf(String(b.text || '').toLowerCase());
    return (aIndex < 0 ? Number.MAX_SAFE_INTEGER : aIndex) - (bIndex < 0 ? Number.MAX_SAFE_INTEGER : bIndex);
  });

  // Double-Click has a separate handoff route. Prefer the DOM-resolved
  // reference whenever the selected token itself is a compact book/chapter
  // and the contextual result identifies that same book and chapter. Do not
  // depend on the text parser producing a chapter-only result first.
  const contextualSupersedesCompactChapter =
    isContextualReferenceForCompactSelection(text, contextualRef);
  if (contextualSupersedesCompactChapter) {
    const studyRef = parseBlbKjvUrlToStudyRef(contextualRef.url);
    await Promise.all([
      openBlbDestination(contextualRef.url, !!tabBehavior.activeIfNew, !!tabBehavior.activateExisting),
      studyRef ? recordStudyRefs([studyRef], expectedStudySessionId) : Promise.resolve()
    ]);
    return;
  }

  if (combinedRefs.length >= 2) {
    // If the selection contains only consecutive verses from one chapter,
    // open the normal BLB range URL instead of creating a MultiVerse request.
    // Keep multi-book, cross-chapter, gapped, and prose-bearing selections on
    // the existing MultiVerse path.
    const selectionOnlyReferences = (() => {
      let residual = text;
      for (const ref of combinedRefs) {
        const from = ref.from == null ? null : Number(ref.from);
        const to = ref.to == null ? from : Number(ref.to);
        const label = String(ref.text || '').trim() || (
          from == null
            ? String(ref.book) + ' ' + String(ref.chapter)
            : String(ref.book) + ' ' + String(ref.chapter) + ':' + String(from) +
              (to != null && to !== from ? '-' + String(to) : '')
        );
        const index = residual.toLowerCase().indexOf(label.toLowerCase());
        if (index >= 0) {
          residual = residual.slice(0, index) + ' ' + residual.slice(index + label.length);
        }
      }
      return residual
        .replace(/\b(?:and|or)\b/gi, ' ')
        .replace(/[\s,;&:().\-–—]+/g, '')
        .length === 0;
    })();
    if (selectionOnlyReferences) {
      // Reuse the shared canonicalizer before range detection: extracted
      // selection refs contain book/chapter/from/to/url but may not have
      // bookNumber or version, both of which the helper requires.
      const canonicalRefs = canonicalMultiVerseSet(combinedRefs).refs;
      const continuousRange = getContinuousSameChapterRange(canonicalRefs);
      if (continuousRange) {
        const book = bookData.find(item =>
          Number(item.bookNumber) === Number(continuousRange.bookNumber)
        );
        const range = book && resolveBibleReference(
          book.name,
          continuousRange.chapter,
          continuousRange.from,
          continuousRange.to
        );
        if (range?.url) {
          await recordStudyRefs(combinedRefs.map(ref => parseBlbKjvUrlToStudyRef(ref.url)).filter(Boolean), expectedStudySessionId);
          await openBlbDestination(
            range.url,
            !!tabBehavior.activeIfNew,
            !!tabBehavior.activateExisting
          );
          return;
        }
      }
    }

    // Start the MultiVerse tab-opening path before doing any Criteria-query
    // extraction. The latter performs corpus lookups and scans the selected
    // text synchronously; on PDF selections it must not sit in front of the
    // first visible reference tab.
    const referenceOpen = openBlbMultiVerseRefs(
      combinedRefs,
      !!tabBehavior.activeIfNew || !!tabBehavior.activateExisting,
    );
    const studyCapture = recordStudyRefs(combinedRefs.map(r => parseBlbKjvUrlToStudyRef(r.url)).filter(Boolean), expectedStudySessionId);

    // Give the destination-tab path its first asynchronous turn before
    // running residual-text / Criteria work. Keep that work after the
    // reference tab is opened, since it is optional to the primary action.
    await referenceOpen;
    await studyCapture;
    await ensureKjvVerseCorpusLoaded();

    const excludedVerseTexts = combinedRefs
      .map(ref => getKjvVerseTextForSelectionRef(ref))
      .filter(Boolean);
    let residualText = removeKjvVerseTextFromSelection(text, combinedRefs);
    residualText = removeQuotedTextFromSelection(residualText);
    const fastCriteriaQuery = extractResidualProseShortCriteriaQuery(residualText, excludedVerseTexts);
    if (fastCriteriaQuery) {
      await openBlbDestination(
        `${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(fastCriteriaQuery).replace(/%20/g,'+')}`,
        false,
        false
      );
    }

    // The fast residual-prose query above is intentionally the only Criteria
    // work in this multi-reference path. Running classifySelectionForBlb here
    // performs synchronous corpus matching on the service worker thread even
    // inside an async IIFE, which can stall unrelated handlers after tabs open.
    // Do not run optional full-classifier reconciliation for multi-reference
    // PDF selections; keep the reference-opening path responsive.
    return;
  }

  // A validated adjacent citation is authoritative for the reference tab.
  // Open it immediately. Full KJV classification is only needed afterward for
  // an optional Criteria Search destination, so it must never delay the user's
  // first visible BLB tab.
  let contextualDecision = null;
  // A complete reference explicitly present in the user's selection must win
  // over an adjacent contextual reference. Context is only a fallback when the
  // selected text itself contains no resolvable Bible reference.
  if (contextualRef?.url && combinedRefs.length === 0) {
    const contextualRefs = [contextualRef];

    if (contextualRefs.length < 2) {
      const studyCapture = recordStudyRefs(
        contextualRefs.map(r => parseBlbKjvUrlToStudyRef(r.url)).filter(Boolean), expectedStudySessionId
      );
      await openBlbDestination(
        contextualRef.url,
        !!tabBehavior.activeIfNew,
        !!tabBehavior.activateExisting
      );
      await studyCapture;
      await ensureKjvVerseCorpusLoaded();
      const excludedVerseTexts = contextualRefs
        .map(ref => getKjvVerseTextForSelectionRef(ref))
        .filter(Boolean);
      let residualText = removeKjvVerseTextFromSelection(text, contextualRefs);
      residualText = removeQuotedTextFromSelection(residualText);
      const fastCriteriaQuery = extractResidualProseShortCriteriaQuery(residualText, excludedVerseTexts);

      // The reference tab is already created. Now run the authoritative
      // classifier and reconcile/open Criteria Search without blocking that
      // first-tab milestone.
      contextualDecision = await classifySelectionForBlb(text);
      const authoritativeQuery = contextualDecision?.kjvPassageQuery || '';
      const criteriaQuery = authoritativeQuery || fastCriteriaQuery;
      if (criteriaQuery) {
        await openBlbDestination(
          `${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(criteriaQuery).replace(/%20/g,'+')}`,
          false,
          false
        );
      }
      return;
    }
  }

  // Reuse the classification already performed above when a contextual
  // reference was supplied. A multi-reference paragraph must never pay the
  // full corpus-classification cost twice.
  const decision = contextualDecision || (await classifySelectionForBlb(text));
  if (!decision.valid) return;
  const cleanedText = decision.text;
  if (!cleanedText) return;

  // KJV passage extraction feeds the existing BLB Criteria Search. The
  // extension does not resolve the verse itself. Multiple extracted passages
  // are quoted terms joined with OR.
  if (decision.type === 'KJV_REFERENCE_RANGE') {
    const ref = decision.directRef || decision.refs?.[0];
    if (ref?.url) {
      await recordStudyRefs([parseBlbKjvUrlToStudyRef(ref.url)].filter(Boolean), expectedStudySessionId);
      await openBlbDestination(ref.url, !!tabBehavior.activeIfNew, !!tabBehavior.activateExisting);
    }
    return;
  }

  if (decision.type === 'KJV_PASSAGE') {
    const blb = `${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(cleanedText).replace(/%20/g,'+')}`;
    await openBlbDestination(blb, !!tabBehavior.activeIfNew, !!tabBehavior.activateExisting);
    return;
  }

  if (decision.type === 'REFERENCE_AND_KJV_PASSAGE') {
    const parsedRefs = decision.refs.map(r => parseBlbKjvUrlToStudyRef(r.url)).filter(Boolean);
    if (parsedRefs.length > 1) {
      // Normally unreachable because the explicit-reference fast path above
      // handles multi-reference selections first. Keep this fallback for
      // classifier-only callers and unusual parser discrepancies.
      const studyCapture = recordStudyRefs(parsedRefs, expectedStudySessionId);
      const referenceOpen = openBlbMultiVerseRefs(
        decision.refs,
        !!tabBehavior.activeIfNew || !!tabBehavior.activateExisting,
      );
      const criteriaOpen = decision.kjvPassageQuery
        ? openBlbDestination(
            `${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(decision.kjvPassageQuery).replace(/%20/g,'+')}`,
            false,
            false
          )
        : Promise.resolve(null);
      await Promise.all([referenceOpen, criteriaOpen, studyCapture]);
    } else if (parsedRefs.length === 1) {
      const studyCapture = recordStudyRefs(parsedRefs, expectedStudySessionId);
      const referenceOpen = openBlbDestination(decision.refs[0].url, !!tabBehavior.activeIfNew, !!tabBehavior.activateExisting);
      const criteriaOpen = decision.kjvPassageQuery
        ? openBlbDestination(
            `${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(decision.kjvPassageQuery).replace(/%20/g,'+')}`,
            false,
            false
          )
        : Promise.resolve(null);
      await Promise.all([referenceOpen, criteriaOpen, studyCapture]);
    }
    return;
  }

  // A single KJV vocabulary word that occurs in exactly one KJV verse is
  // more precise as a direct verse destination than as a Criteria Search.
  // Keep Criteria Search for words with multiple matches, preserving the
  // established behavior for ambiguous vocabulary.
  if (decision.type === 'KJV_WORD') {
    await ensureKjvVerseCorpusLoaded();
    const singleMatch = findSingleKjvPhraseMatch(cleanedText);
    if (singleMatch) {
      const book = bookData.find(b => Number(b.bookNumber) === Number(singleMatch[0]));
      const chapter = Number(singleMatch[1]);
      const verse = Number(singleMatch[2]);
      if (book && Number.isInteger(chapter) && Number.isInteger(verse)) {
        const url = `${BLB_HOME_URL}kjv/${book.urlKey}/${chapter}/${verse}/`;
        await openBlbDestination(url, !!tabBehavior.activeIfNew, !!tabBehavior.activateExisting);
        return;
      }
    }
    const blb = `${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(cleanedText).replace(/%20/g,'+')}`;
    await openBlbDestination(blb, !!tabBehavior.activeIfNew, !!tabBehavior.activateExisting);
    return;
  }

  // Book-only selections use a dedicated book opener. Do not reduce them to
  // a URL comparison: BLB can normalize a book tab to a different chapter URL,
  // and that was the source of the historical duplicate-tab problem.
  if (decision.type === 'STRONG') {
    const url = resolveStrongDestinationUrl(decision.strong);
    if (url) {
      await recordStudyStrong(decision.strong, expectedStudySessionId);
      await openBlbDestination(url, !!tabBehavior.activeIfNew, !!tabBehavior.activateExisting);
    }
    return;
  }

  if (decision.type === 'BOOK') {
    const book = decision.bookOnly?.book || (decision.directRef?.book ? bookData.find(b => b.name === decision.directRef.book) : null);
    if (book) {
      await openBlbBook(book.bookNumber, tabBehavior);
      return;
    }
  }

  // The classifier already resolved the destination. Reuse it rather than
  // parsing the same selection a second time.
  if (decision.directRef) {
    await recordStudyRefs([parseBlbKjvUrlToStudyRef(decision.directRef.url)].filter(Boolean), expectedStudySessionId);
    await openBlbDestination(decision.directRef.url, !!tabBehavior.activeIfNew, !!tabBehavior.activateExisting);
    return;
  }

  if (decision.refs?.length === 1) {
    await recordStudyRefs(decision.refs.map(r => parseBlbKjvUrlToStudyRef(r.url)).filter(Boolean), expectedStudySessionId);
    await openBlbDestination(decision.refs[0].url, !!tabBehavior.activeIfNew, !!tabBehavior.activateExisting);
    return;
  }
  if (decision.refs?.length > 1) {
    const parsedRefs = decision.refs.map(r => parseBlbKjvUrlToStudyRef(r.url)).filter(Boolean);
    await recordStudyRefs(parsedRefs, expectedStudySessionId);
    // Selection-area rule: exactly one resolved reference gets the normal
    // verse window; every selection containing two or more resolved verses
    // goes to one MultiVerse window. Never reduce a multi-reference selection
    // to its first verse just because the references share a chapter.
    await openBlbMultiVerseRefs(decision.refs, !!tabBehavior.activeIfNew || !!tabBehavior.activateExisting);
    return;
  }

  if (decision.bookOnly) {
    // Kept for compatibility with older cached decisions. Current bare-book
    // decisions are emitted as KJV_WORD or BOOK_HOME above.
    const bookName = String(decision.bookOnly.book?.name || '').trim();
    await ensureKjvCorpusWordIndexLoaded();
    const isSingleKjvWord = /^[A-Za-z]+$/.test(bookName) && KJV_CORPUS_WORD_INDEX.has(bookName.toLowerCase());
    if (isSingleKjvWord) {
      await openBlbDestination(`${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(bookName).replace(/%20/g,'+')}`, !!tabBehavior.activeIfNew, !!tabBehavior.activateExisting);
    } else {
      await openBlbHomeNoDuplicate(!!tabBehavior.activeIfNew, !!tabBehavior.activateExisting);
    }
    return;
  }

  if (decision.type === 'BOOK_HOME' || decision.type === 'NON_KJV_SINGLE_WORD') {
    const homeActive = tabBehavior.altB ? false : !!tabBehavior.activeIfNew;
    const homeActivateExisting = tabBehavior.altB ? false : !!tabBehavior.activateExisting;
    await openBlbHomeNoDuplicate(homeActive, homeActivateExisting);
    return;
  }

  // The generic classifier has already established that this is a valid
  // KJV word/phrase. Search it directly on BLB, reusing that decision.
  await openBlbDestination(`${BLB_SEARCH_URL}?Criteria=${encodeURIComponent(cleanedText).replace(/%20/g,'+')}`, !!tabBehavior.activeIfNew, !!tabBehavior.activateExisting);
}

async function getActiveTabSelection(tabId, documentId = null) {
  // Prefer the resident content script on normal web pages. This avoids a
  // scripting.executeScript round-trip and its injection/context overhead on
  // the latency-sensitive Alt+B path. Protected pages (notably PDF viewers)
  // fall back to scripting and retain the documented PDF behavior.
  const measureStage = globalThis.__blbSuiteEnableSelectionStageTiming === true;
  const messageStartedAt = measureStage ? performance.now() : null;
  try {
    const response = await chrome.tabs.sendMessage(
      tabId,
      {type:'blbSuiteGetActiveSelectionText'},
      typeof documentId === 'string' && documentId ? {documentId} : undefined
    );
    if (response?.ok) return String(response.text || '').trim();
  } catch (_) {
  } finally {
    if (measureStage) recordBlbBackgroundSelectionStage('selection-text-message-roundtrip', messageStartedAt);
  }
  const fallbackStartedAt = measureStage ? performance.now() : null;
  try {
    const result = await chrome.scripting.executeScript({
      target: typeof documentId === 'string' && documentId
        ? {tabId, documentIds:[documentId]}
        : {tabId},
      func: () => {
        const selection = window.getSelection?.();
        if (!selection || !selection.rangeCount) return '';
        const range = selection.getRangeAt(0).cloneRange();
        const blockTags = new Set(['ADDRESS','ARTICLE','ASIDE','BLOCKQUOTE','DIV','DL','DT','DD','FIELDSET','FIGCAPTION','FIGURE','FOOTER','FORM','H1','H2','H3','H4','H5','H6','HEADER','LI','MAIN','NAV','OL','P','PRE','SECTION','TABLE','TR','UL']);
        const pieces = [];
        const walk = node => {
          if (node.nodeType === Node.TEXT_NODE) { pieces.push(node.nodeValue || ''); return; }
          if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
          if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') { pieces.push('\n'); return; }
          const isBlock = node.nodeType === Node.ELEMENT_NODE && blockTags.has(node.tagName);
          if (isBlock && pieces.length && !String(pieces[pieces.length - 1]).endsWith('\n')) pieces.push('\n');
          for (const child of node.childNodes) walk(child);
          if (isBlock && pieces.length && !String(pieces[pieces.length - 1]).endsWith('\n')) pieces.push('\n');
        };
        walk(range.cloneContents());
        const reconstructed = pieces.join('').replace(/\u00a0/g, ' ').replace(/[ \\t]*\n[ \\t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
        return reconstructed || selection.toString();
      }
    });
    return String(result?.[0]?.result || '').trim();
  } catch (e) {
    // Protected pages such as Chrome's built-in PDF viewer cannot be scripted.
    // The existing right-click context-menu path remains the PDF-safe method.
    return '';
  } finally {
    if (measureStage) recordBlbBackgroundSelectionStage('selection-text-script-fallback', fallbackStartedAt);
  }
}

async function openBlbPageSelection(selectionText, tabBehavior = {activeIfNew:true, activateExisting:true}, expectedStudySessionId = undefined) {
  const text = normalizeSelectedScriptureText(selectionText);
  if (!text) return {ok:false};

  // Explicit passage references take priority over text search on BLB itself.
  const directRef = getDirectSelectedReference(text);
  const selectedRefs = extractBibleRefsFromSelectedTextUncached(text);
  const bookOnly = getSelectedBookOnlyReference(text);
  if (directRef || selectedRefs.length || bookOnly?.url) {
    await openSelectedPdfBibleRefs(text, tabBehavior, null, expectedStudySessionId);
    return {ok:true, referenceNavigation:true, referenceCount:selectedRefs.length || (directRef || bookOnly ? 1 : 0)};
  }

  const query = text.replace(/\s+/g, ' ').trim();
  const url = BLB_SEARCH_URL + '?Criteria=' + encodeURIComponent(query).replace(/%20/g, '+');
  const result = await openBlbDestination(url, true, true);
  return {ok:true, criteriaSearch:true, reused:!!result?.reused};
}

async function openSharedSelectionAction({
  tabId,
  tabUrl = '',
  text,
  behavior = {activeIfNew:true, activateExisting:true},
  contextualReference = null,
  contextualReferenceResolved = false,
  directUrl = '',
  documentId = null,
  expectedStudySessionId = undefined
}) {
  if (normalizeSiteHostname(hostnameFromTabUrl(tabUrl)) === BLB_HOSTNAME) {
    const result = await openBlbPageSelection(text, behavior, expectedStudySessionId);
    return {...result, sourceSite:BLB_HOSTNAME};
  }

  const validatedDirectUrl = typeof directUrl === 'string' ? directUrl.trim() : '';
  if (validatedDirectUrl && validatedDirectUrl.toLowerCase().startsWith('https://www.blueletterbible.org/kjv/')
      && contextualReference?.url === validatedDirectUrl) {
    const referenceOpen = openBlbDestination(validatedDirectUrl, !!behavior.activeIfNew, !!behavior.activateExisting);
    const studyRef = parseBlbKjvUrlToStudyRef(validatedDirectUrl);
    const studyCapture = studyRef ? recordStudyRefs([studyRef], expectedStudySessionId) : Promise.resolve();
    await Promise.all([referenceOpen, studyCapture]);
    return {ok:true, direct:true};
  }

  const normalized = normalizeSelectedScriptureText(text);
  const numericOnlySelection = /^\d+\.?$/.test(normalized);

  // A bare number has no standalone Bible-reference meaning. When the live
  // DOM Range resolver has supplied a validated BLB verse URL, that positional
  // context must win over the text parser; parsing "22" independently can
  // otherwise route it to an unrelated default-book verse.
  const contextualNumericUrl = numericOnlySelection &&
    typeof contextualReference?.url === 'string' &&
    /^https:\/\/www\.blueletterbible\.org\/kjv\/[a-z0-9]+\/\d+\/\d+(?:-\d+)?\/?$/i.test(contextualReference.url);
  if (contextualNumericUrl) {
    const studyRef = parseBlbKjvUrlToStudyRef(contextualReference.url);
    await Promise.all([
      openBlbDestination(contextualReference.url, !!behavior.activeIfNew, !!behavior.activateExisting),
      studyRef ? recordStudyRefs([studyRef], expectedStudySessionId) : Promise.resolve()
    ]);
    return {ok:true, contextual:true, positionalNumeric:true};
  }

  if (numericOnlySelection && !contextualReference?.url) {
    if (!contextualReferenceResolved) {
      const liveContext = await getContextualSelectionReference(tabId, text, documentId);
      if (liveContext?.url) {
        await openSelectedPdfBibleRefs(text, behavior, liveContext, expectedStudySessionId);
        return {ok:true, contextual:true};
      }
    }
    // Numeric tokens are positional. If their live Range has no valid
    // reference, do not reinterpret them as a default-book verse.
    return {ok:true, unresolvedNumeric:true};
  }
  const direct = getDirectSelectedReference(normalized);
  const strong = canonicalStrongValue(normalized);
  const bookOnly = getSelectedBookOnlyReference(normalized);
  const selectedRefs = extractBibleRefsFromSelectedTextUncached(normalized);

  // A compact book/chapter token (for example, John3 or Romans14) is only
  // chapter-specific by itself. When the DOM-context resolver has identified
  // the immediately adjacent verse, prefer that more precise reference over
  // the parser's chapter-only default (which otherwise opens verse 1).
  // Require the selected token to parse as exactly one book/chapter and the
  // contextual result to identify that same book and chapter; explicit
  // selected verses and unrelated nearby references remain authoritative.
  const contextualMatchesSelectedChapter =
    isContextualReferenceForCompactSelection(normalized, contextualReference);
  if (contextualMatchesSelectedChapter) {
    const studyRef = parseBlbKjvUrlToStudyRef(contextualReference.url);
    await Promise.all([
      openBlbDestination(contextualReference.url, !!behavior.activeIfNew, !!behavior.activateExisting),
      studyRef ? recordStudyRefs([studyRef], expectedStudySessionId) : Promise.resolve()
    ]);
    return {ok:true, contextual:true, compactChapter:true};
  }

  if (Array.isArray(contextualReference?.refs) && contextualReference.refs.length > 1) {
    const studyCapture = recordStudyRefs(
      contextualReference.refs.map(ref => parseBlbKjvUrlToStudyRef(ref.url)).filter(Boolean),
      expectedStudySessionId
    );
    const result = await openBlbMultiVerseRefs(contextualReference.refs, !!behavior.activeIfNew || !!behavior.activateExisting);
    await studyCapture;
    return {...result, contextual:true, multiVerse:true};
  }
  if (contextualReference?.url && selectedRefs.length < 2) {
    await openSelectedPdfBibleRefs(text, behavior, contextualReference, expectedStudySessionId);
    return {ok:true, contextual:true};
  }

  if (!direct && !strong && selectedRefs.length < 2 && contextualReferenceResolved !== true) {
    const contextualRef = await getContextualSelectionReference(tabId, text, documentId);
    if (contextualRef?.url) {
      await openSelectedPdfBibleRefs(text, behavior, contextualRef, expectedStudySessionId);
      return {ok:true, contextual:true};
    }
  }

  if (bookOnly?.url && !contextualReference?.url) {
    await recordStudyRefs([parseBlbKjvUrlToStudyRef(bookOnly.url)].filter(Boolean), expectedStudySessionId);
    await openBlbDestination(bookOnly.url, !!behavior.activeIfNew, !!behavior.activateExisting);
    return {ok:true, bookOnly:true};
  }

  await openSelectedPdfBibleRefs(text, behavior, null, expectedStudySessionId);
  return {ok:true};
}

async function openCurrentSelectionInBlb(tabId, tabUrl = '', documentId = null, expectedStudySessionId = undefined) {
  const text = await getActiveTabSelection(tabId, documentId);
  if (!text) return {ok:false, reason:'empty-selection'};

  // Resolve positional DOM context while the user's live Range is still
  // available. Pass that exact result into the shared action instead of
  // relying on its later text-only fallback for a bare numeric token.
  const contextualReference = await getContextualSelectionReference(tabId, text, documentId);
  return openSharedSelectionAction({
    tabId,
    tabUrl,
    text,
    contextualReference,
    contextualReferenceResolved:true,
    behavior:{activeIfNew:true, activateExisting:true, altB:true},
    expectedStudySessionId
  });
}

function hostnameFromTabUrl(url) {
  try {
    const u = new URL(String(url || ''));
    return normalizeSiteHostname(u.hostname);
  } catch (_) {
    return '';
  }
}

function pageSelectionSettingKeyFromTab(tab) {
  const raw = String(tab?.url || tab?.pendingUrl || '');
  const title = String(tab?.title || '');
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch (_) {}
  const looksPdf = /\.pdf(?:$|[?#&\/])/i.test(decoded) || /\.pdf(?:$|\s|[?#[\]])/i.test(title);
  // Match popup.js getSiteKey(): hosted PDFs use one shared PDF preference,
  // not a preference attached to the hostname serving the PDF bytes.
  if (/^file:/i.test(raw) && looksPdf) return '__blb_local_pdf__';
  if (/^https?:/i.test(raw) && looksPdf) return '__blb_pdf_viewer__';
  if (/^(?:chrome|brave)-extension:/i.test(raw) && (looksPdf || /pdf/i.test(raw))) return '__blb_pdf_viewer__';
  if (/^(?:brave|chrome):\/\//i.test(raw) && (looksPdf || /pdf/i.test(raw))) return '__blb_pdf_viewer__';
  return hostnameFromTabUrl(raw);
}

function isPdfViewerTab(tab) {
  const key = pageSelectionSettingKeyFromTab(tab);
  return key === '__blb_local_pdf__' || key === '__blb_pdf_viewer__';
}

async function isPageButtonEnabledForHostname(hostname) {
  const siteKey = normalizeSiteHostname(hostname);
  if (!siteKey || (siteKey !== BLB_HOSTNAME && siteKey.endsWith('.blueletterbible.org'))) return false;
  // Stale preferences must never bypass the sensitive-site policy.
  if (isSensitiveSiteHostname(siteKey)) return false;
  const data = await chrome.storage.local.get({masterEnabled:true, pageSelectionButtonSites:{}});
  if (data.masterEnabled === false) return false;
  const sites = data.pageSelectionButtonSites && typeof data.pageSelectionButtonSites === 'object' ? data.pageSelectionButtonSites : {};
  // Right-click follows the saved Show on BLB setting for this site.
  // Without an explicit preference, the feature is OFF.
  if (siteKey === BLB_HOSTNAME) return sites[siteKey] === true;
  if (Object.prototype.hasOwnProperty.call(sites, siteKey)) return sites[siteKey] === true;
  return false;
}

async function shouldShowBlbContextMenu(tab, selectionText) {
  // PDF viewers have their own browser-level selection menu. Showing the web
  // item as well creates duplicate "Show on BLB" entries in Chromium's
  // extension submenu because both items share the same visible title.
  if (isPdfViewerTab(tab)) return false;
  // Use the same predicate before exposing the persistent menu and again at
  // click time after a worker wake; stale visibility must never authorize an action.
  if (!(await isSuiteEnabled())) return false;
  const siteKey = pageSelectionSettingKeyFromTab(tab);
  // The right-click action is exactly the same site-based feature as the
  // floating Show on BLB button. Do not require a content-script visibility
  // signal or a classifier just to expose the menu item.
  if (isSensitiveSiteUrl(tab?.url || '')) return false;
  if (!(await hasSelectionActionPermissionForTab(tab))) return false;
  return await isPageButtonEnabledForHostname(siteKey);
}

async function shouldShowPdfSelectionContextMenu(tab) {
  if (!tab || !isPdfViewerTab(tab) || !(await isSuiteEnabled())) return false;
  return await isPageButtonEnabledForHostname(
    pageSelectionSettingKeyFromTab(tab),
    tab.title || ''
  );
}

// One native item serves web pages and PDF viewers. Keeping a single registered
// item avoids Chromium grouping the two same-titled entries under an extension
// submenu. Eligibility and selection retrieval remain tab-type aware.
async function shouldShowSelectionContextMenu(tab, selectionText = '') {
  return isPdfViewerTab(tab)
    ? shouldShowPdfSelectionContextMenu(tab)
    : shouldShowBlbContextMenu(tab, selectionText);
}

let selectionMenuOperation = Promise.resolve();
let selectionMenuKnownPresent = false;
let selectionMenuEnsurePromise = null;
let pdfSelectionMenuKnownPresent = false;
// Keep only the newest visibility request. Opening a MultiVerse batch can
// produce many tab events; serializing each stale snapshot delays the menu
// update on the page the user is actually viewing.
let webSelectionVisibilitySyncGeneration = 0;
let pdfSelectionVisibilitySyncGeneration = 0;

async function ensureWebSelectionContextMenu() {
  if (selectionMenuKnownPresent) return true;
  // Visibility syncs can arrive directly from several tab/content-script
  // paths, outside the serialized install helpers. Share one in-flight
  // existence check so a worker restart cannot race two create() calls.
  if (selectionMenuEnsurePromise) return selectionMenuEnsurePromise;
  selectionMenuEnsurePromise = (async () => {
    const updateExisting = async () => chrome.contextMenus.update('blb-suite-web-selection', {
      title:'Show on BLB\tAlt+B',
      // Clear the old HTTP(S)-only restriction so the same persistent item
      // can also appear in browser-managed PDF viewer documents.
      documentUrlPatterns:[]
    });
    try {
      // The native context-menu item persists across service-worker restarts.
      // Preserve its last synchronized visibility while refreshing the title:
      // deliberately omit `visible` because Chrome owns that state.
      await updateExisting();
      selectionMenuKnownPresent = true;
      return true;
    } catch (_) {}
    try {
      await chrome.contextMenus.create({
        id:'blb-suite-web-selection',
        title:'Show on BLB\tAlt+B',
        contexts:['selection'],
        // One item is shared by ordinary web pages and browser-managed PDF tabs.
        visible:false
      });
      selectionMenuKnownPresent = true;
      return true;
    } catch (createError) {
      // A duplicate-ID error means the browser already owns the persistent
      // item (for example, it appeared between update() and create()). Adopt
      // it by retrying update rather than reporting a false installation
      // failure or repeatedly attempting to create it.
      try {
        await updateExisting();
        selectionMenuKnownPresent = true;
        return true;
      } catch (_) {
        selectionMenuKnownPresent = false;
        return false;
      }
    }
  })();
  try {
    return await selectionMenuEnsurePromise;
  } finally {
    selectionMenuEnsurePromise = null;
  }
}

async function updateSelectionContextMenuVisibility(visible) {
  // Do not rely on contextMenus.onShown for the initial state: by the time
  // onShown runs Chromium may already have snapshotted the native menu. The
  // page content script explicitly asks us to synchronize before exposing
  // the floating button, so this update must be awaited end-to-end.
  const present = await ensureWebSelectionContextMenu();
  if (!present) return false;
  try {
    await chrome.contextMenus.update('blb-suite-web-selection', {visible:!!visible});
    return true;
  } catch (_) {
    return false;
  }
}

async function syncWebSelectionContextMenuVisibility(tab, resolveCurrentActiveTab = true, contextGeneration = null) {
  const generation = ++webSelectionVisibilitySyncGeneration;
  try {
    // Ordinary activation/navigation events resolve the active tab at
    // execution time. A replacement handler has already verified the new
    // active tab identity and must use that exact tab rather than re-querying
    // during Chrome's transient replacement/focus transition.
    const tabs = resolveCurrentActiveTab
      ? await chrome.tabs.query({active:true,lastFocusedWindow:true})
      : [];
    const activeTab = tabs[0] || tab;
    if (!activeTab) {
      if (generation === webSelectionVisibilitySyncGeneration) {
        await updateSelectionContextMenuVisibility(false);
      }
      return false;
    }
    const visible = await shouldShowSelectionContextMenu(activeTab, '');
    // A newer activation/navigation may have started while eligibility was
    // being read. Also verify that an ordinary sync still targets the active
    // tab in the last-focused window before changing the global menu.
    if (generation !== webSelectionVisibilitySyncGeneration || !isSelectionMenuContextSyncCurrent(contextGeneration)) return false;
    if (resolveCurrentActiveTab) {
      const latestTabs = await chrome.tabs.query({active:true,lastFocusedWindow:true});
      if (generation !== webSelectionVisibilitySyncGeneration || !isSelectionMenuContextSyncCurrent(contextGeneration) ||
          latestTabs[0]?.id !== activeTab.id) return false;
    }
    return await updateSelectionContextMenuVisibility(visible);
  } catch (_) {
    if (generation !== webSelectionVisibilitySyncGeneration || !isSelectionMenuContextSyncCurrent(contextGeneration)) return false;
    return await updateSelectionContextMenuVisibility(false);
  }
}

// A prerender/instant replacement has its own tabs.onReplaced event and must
// refresh the global menus when the replacement is the active tab. Do not let
// a replacement in a background window change the last-focused window's menus.
let selectionMenuContextSyncGeneration = 0;
function beginSelectionMenuContextSync() {
  return ++selectionMenuContextSyncGeneration;
}

function isSelectionMenuContextSyncCurrent(generation) {
  return generation == null || generation === selectionMenuContextSyncGeneration;
}

async function syncSelectionMenusAfterTabReplacement(addedTabId) {
  const tabs = await chrome.tabs.query({active:true,lastFocusedWindow:true});
  const activeTab = tabs[0];
  if (!activeTab || activeTab.id !== addedTabId) return false;
  const selectionMenuGeneration = beginSelectionMenuContextSync();
  await Promise.all([
    syncWebSelectionContextMenuVisibility(activeTab, false, selectionMenuGeneration),
    syncPdfSelectionContextMenuVisibility(activeTab, selectionMenuGeneration)
  ]);
  return true;
}

chrome.tabs.onReplaced.addListener(addedTabId => {
  syncSelectionMenusAfterTabReplacement(addedTabId).catch(() => {});
});

// Keep the web selection menu persistent. Its visibility is synchronized on
// page activation/navigation/site-setting changes and directly by the content
// script before the floating Show on BLB button is exposed. Never remove and
// recreate this item during normal operation.
async function installWebSelectionContextMenu() {
  const operation = selectionMenuOperation.then(async () => {
    return await ensureWebSelectionContextMenu();
  });
  selectionMenuOperation = operation.catch(() => false);
  return operation;
}

async function installPdfSelectionContextMenu() {
  selectionMenuOperation = selectionMenuOperation.then(async () => {
    // Remove the legacy second item left by earlier extension versions. The
    // single web-selection item now has no URL pattern restriction and serves
    // both ordinary pages and browser-managed PDF viewers.
    try { await chrome.contextMenus.remove('blb-suite-pdf-selection'); } catch (_) {}
    pdfSelectionMenuKnownPresent = await ensureWebSelectionContextMenu();
  }).catch(() => {});
  return selectionMenuOperation;
}

async function syncPdfSelectionContextMenuVisibility(tab, contextGeneration = null) {
  if (!pdfSelectionMenuKnownPresent) return false;
  const generation = ++pdfSelectionVisibilitySyncGeneration;
  try {
    const enabled = await shouldShowSelectionContextMenu(tab, '');
    // PDF menu visibility is global too. A slow eligibility lookup for an
    // earlier tab must not overwrite the result for the tab now in focus.
    if (generation !== pdfSelectionVisibilitySyncGeneration || !isSelectionMenuContextSyncCurrent(contextGeneration)) return false;
    await chrome.contextMenus.update('blb-suite-web-selection', {visible: enabled});
    return true;
  } catch (_) {
    return false;
  }
}

chrome.tabs.onActivated.addListener(activeInfo => {
  // An activation in a background window must not control the global menus.
  // Once Chrome confirms the activated tab belongs to the focused window,
  // use the same authoritative focused-window synchronizer as focus changes.
  // This resolves the active tab once and refreshes both global menu items
  // together, avoiding a stale per-event tab snapshot during rapid activation.
  chrome.windows.getLastFocused().then(focusedWindow => {
    if (focusedWindow?.id !== activeInfo?.windowId) return;
    syncSelectionMenusForFocusedWindow().catch(() => {});
  }).catch(() => {});
});

// Changing the focused window does not necessarily activate a different tab
// inside that window. Keep the global menus aligned with the newly focused
// window even when no tabs.onActivated event is emitted.
async function syncActionPopupForTab(tab) {
  if (!Number.isInteger(tab?.id)) return false;
  try {
    await chrome.action.setPopup({
      tabId:tab.id,
      // Keep the popup available on restricted pages: popup.js renders the
      // privacy notice there and disables page controls. Content-script
      // injection remains independently blocked by the sensitive-site gate.
      popup:'popup.html'
    });
    return true;
  } catch (_) {
    return false;
  }
}

async function syncSelectionMenusForFocusedWindow() {
  const focusedWindow = await chrome.windows.getLastFocused();
  if (!focusedWindow?.id) return;
  const selectionMenuGeneration = beginSelectionMenuContextSync();
  const tabs = await chrome.tabs.query({active:true, windowId:focusedWindow.id});
  if (!isSelectionMenuContextSyncCurrent(selectionMenuGeneration)) return;
  const tab = tabs[0];
  if (!tab) return;
  await Promise.all([
    syncWebSelectionContextMenuVisibility(tab, false, selectionMenuGeneration),
    syncPdfSelectionContextMenuVisibility(tab, selectionMenuGeneration),
    syncActionPopupForTab(tab)
  ]);
}

// Apply the tab-specific popup override when the worker starts, not only after
// the next focus or navigation event.
syncSelectionMenusForFocusedWindow().catch(() => {});

chrome.windows.onFocusChanged.addListener(windowId => {
  // During a window close Chrome can emit WINDOW_ID_NONE without a subsequent
  // event for the window that receives focus. Resolve the actual last-focused
  // window after the handoff so the global menus do not remain stale.
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    setTimeout(() => {
      syncSelectionMenusForFocusedWindow().catch(() => {});
    }, 50);
    return;
  }
  const selectionMenuGeneration = beginSelectionMenuContextSync();
  chrome.tabs.query({active:true, windowId}).then(tabs => {
    if (!isSelectionMenuContextSyncCurrent(selectionMenuGeneration)) return;
    const tab = tabs[0];
    if (!tab) return;
    syncWebSelectionContextMenuVisibility(tab, false, selectionMenuGeneration).catch(() => {});
    syncPdfSelectionContextMenuVisibility(tab, selectionMenuGeneration).catch(() => {});
  }).catch(() => {});
});

// Closing the focused window can leave Chrome with only a WINDOW_ID_NONE
// focus event. The removal event is a durable lifecycle signal that wakes the
// worker after the handoff and lets us resolve the newly focused window.
chrome.windows.onRemoved.addListener(() => {
  syncSelectionMenusForFocusedWindow().catch(() => {});
});
async function shouldInjectContentScriptForTab(tab, data) {
  if (!tab?.url || !isHttpPageUrl(tab.url) || isSensitiveSiteUrl(tab.url)) return false;
  const key = normalizeSiteHostname(hostnameFromTabUrl(tab.url));
  const pageSites = data.pageSelectionButtonSites && typeof data.pageSelectionButtonSites === 'object' ? data.pageSelectionButtonSites : {};
  const doubleSites = data.doubleClickBlbSites && typeof data.doubleClickBlbSites === 'object' ? data.doubleClickBlbSites : {};
  const hasPageCollectorButton = Object.prototype.hasOwnProperty.call(
    globalThis.BLBSourcePageCollectorSites || {}, key
  );
  // BLB is a manifest-matched first-party destination. Existing BLB tabs
  // must be reactivated after extension updates even when the user has no
  // per-site Show on BLB preference and global redirects are OFF.
  const explicitEnabled = !isSensitiveSiteUrl(tab.url) && (key === BLB_HOSTNAME || hasPageCollectorButton ||
    (pageSites[key] === true || doubleSites[key] === true));

  // Global Redirect External Bible Links is intentionally available on any
  // HTTP(S) host for which the user granted host access. Do not limit runtime
  // injection to REDIRECT_HOSTNAMES: ScriptTagger links are generated on the
  // source website, which may be any site (for example sagacityweb.com).
  const redirectEnabled = data.redirectEnabled === true && await hasHostAccessForTab(tab);
  return explicitEnabled || redirectEnabled;
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === 'complete') {
    // An update query can finish after a newer focus/activation event. Only
    // start a visibility sync if no newer context event has superseded it.
    const observedGeneration = selectionMenuContextSyncGeneration;
    chrome.tabs.query({active:true,lastFocusedWindow:true}).then(async tabs => {
      const activeTab = tabs[0];
      if (observedGeneration !== selectionMenuContextSyncGeneration || activeTab?.id !== tabId) return;
      const focusedWindow = await chrome.windows.getLastFocused();
      if (observedGeneration !== selectionMenuContextSyncGeneration ||
          focusedWindow?.id !== activeTab.windowId) return;
      const selectionMenuGeneration = beginSelectionMenuContextSync();
      syncWebSelectionContextMenuVisibility(activeTab, false, selectionMenuGeneration).catch(() => {});
      syncPdfSelectionContextMenuVisibility(activeTab, selectionMenuGeneration).catch(() => {});
      syncActionPopupForTab(activeTab).catch(() => {});
    }).catch(() => {});
  }
  // On URL changes Chrome may expose the destination in pendingUrl before
  // tab.url is committed. Register its host pattern immediately so a quick
  // follow-up navigation cannot outrun dynamic registration. Inject into the
  // live document only once the committed tab reaches "complete".
  const activationUrl = changeInfo.url ? (tab?.pendingUrl || tab?.url) : tab?.url;
  const activationTab = activationUrl && activationUrl !== tab?.url
    ? {...tab,url:activationUrl,pendingUrl:undefined}
    : tab;
  if ((changeInfo.url || changeInfo.status === 'complete') &&
      activationTab?.url && isHttpPageUrl(activationTab.url)) {
    chrome.storage.local.get({pageSelectionButtonSites:{}, doubleClickBlbSites:{}, redirectEnabled:false}).then(async data => {
      if (!(await shouldInjectContentScriptForTab(activationTab, data))) return null;
      if (changeInfo.status === 'complete' && activationTab.url === tab?.url) {
        // A startup/master-toggle recovery can already be activating this tab
        // while its new BLB document is committing. Reusing that in-flight
        // promise here can report success for the outgoing document (same
        // origin) and leave the newly opened verse page without live handlers.
        // After that older activation settles, run the readiness handshake
        // again against the committed document; this is a refresh when the
        // static manifest bundle is already present, not an unconditional reinjection.
        const earlierActivation = contentScriptInjectionLocks.get(tabId);
        if (earlierActivation) {
          earlierActivation.catch(() => {}).then(async () => {
            let current;
            try { current = await chrome.tabs.get(tabId); } catch (_) { return; }
            if (current?.url !== tab?.url || current?.status !== 'complete') return;
            await ensureContentScriptInTabWithRetry(tabId, tab.url);
          }).catch(() => {});
          return earlierActivation;
        }
        return ensureContentScriptInTabWithRetry(tabId, tab.url);
      }
      // BLB already has static manifest coverage; all other configured
      // hosts need their persistent registration before the next navigation.
      if (normalizeSiteHostname(hostnameFromTabUrl(activationTab.url)) === BLB_HOSTNAME) return null;
      const files = contentScriptFilesForTab(activationTab, data);
      if (!files.length || !(await hasHostAccessForTab(activationTab))) return null;
      return ensureRuntimeContentScriptRegistered(activationTab, files);
    }).catch(() => {});
  }
});

async function handleBlbSelectionContextMenuClick(info, tab) {
  const menuId = String(info?.menuItemId || '');
  if (menuId !== 'blb-suite-web-selection' && menuId !== 'blb-suite-pdf-selection') return;
  const [suiteEnabled, expectedStudySessionId] = await Promise.all([
    isSuiteEnabled(),
    getStudyCaptureSessionIdAtRequestStart()
  ]);
  if (!suiteEnabled) return;
  // Web selections can cross nested block elements (Facebook posts in
  // particular). Chromium's context-menu selectionText may flatten adjacent
  // blocks and make references run together. Re-read the live DOM Range for
  // web pages, preserving block boundaries. Do not discard the browser's
  // native selection text, though: if the DOM serializer omits a nested or
  // partially selected block, the native text can still contain its citation.
  // The reference extractor deduplicates citations found in both sources.
  const pdfClickTraceStart = Date.now();
  const pdfClickTraceId = 'pdfclick-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  const pdfClickTrace = (stage, details = {}) => console.info('[BLB PDF MultiVerse timing]', JSON.stringify({id:pdfClickTraceId, stage, elapsedMs:Date.now()-pdfClickTraceStart, at:Date.now(), ...details}));
  const nativeText = String(info.selectionText || '').trim();
  const isPdfSelection = isPdfViewerTab(tab);
  if (isPdfSelection) pdfClickTrace('context-menu-click', {tabId:tab?.id, selectionChars:nativeText.length});
  let liveText = '';
  let text = nativeText;
  if (!isPdfSelection && Number.isInteger(tab?.id)) {
    liveText = await getActiveTabSelection(tab.id);
    const liveSelectionKey = normalizeSelectedScriptureText(liveText);
    const nativeSelectionKey = normalizeSelectedScriptureText(nativeText);
    // Chromium's context-menu text may retain mathematical/full-width Unicode
    // while the resident content script returns its NFKC parsing copy. Treat
    // those as the same selection instead of concatenating a duplicate cue
    // (for example, "v" + "𝐯"), which would prevent positional cue matching.
    if (liveText && nativeText && liveSelectionKey !== nativeSelectionKey) {
      text = liveText + '\n' + nativeText;
    } else if (liveText) {
      text = liveText;
    }
  }
  if (!text) return;
  const eligible = await shouldShowSelectionContextMenu(tab, text);
  if (!eligible) return;
  try {
    // PDF right-click selections already provide the selected text directly.
    // Avoid a content-script context lookup on protected PDF viewer tabs.
    const contextualRef = isPdfSelection
      ? null
      : await getContextualSelectionReference(tab?.id, text);
    if (isPdfSelection) pdfClickTrace('selection-checks-complete', {combinedTextChars:text.length});
    await openSharedSelectionAction({
      tabId:tab?.id,
      tabUrl:tab?.url || '',
      text,
      behavior:{activeIfNew:true, activateExisting:true},
      contextualReference:contextualRef || null,
      contextualReferenceResolved: !isPdfSelection,
      expectedStudySessionId
    });
    await clearPageSelectionAfterBlbAction(tab?.id);
  } catch (err) {
    console.error('KJV Scripture Tools selection:',err);
  }
}

chrome.contextMenus.onClicked.addListener(handleBlbSelectionContextMenuClick);

async function clearPageSelectionAfterBlbAction(tabId, documentId = null) {
  if (!Number.isInteger(tabId)) return;
  const measureStage = globalThis.__blbSuiteEnableSelectionStageTiming === true;
  const clearStartedAt = measureStage ? performance.now() : null;
  try {
    await chrome.tabs.sendMessage(
      tabId,
      {type:'blbSuiteClearPageSelection'},
      typeof documentId === 'string' && documentId ? {documentId} : undefined
    );
  } catch (_) {
    // Some supported pages (notably PDF viewers) may not expose a content
    // script message endpoint; the BLB action itself should still complete.
  } finally {
    if (measureStage) recordBlbBackgroundSelectionStage('selection-clear-message-roundtrip', clearStartedAt);
  }
}

async function handleOpenBibleSelectionCommand(sender = null) {
  const [suiteEnabled, expectedStudySessionId] = await Promise.all([
    isSuiteEnabled(),
    getStudyCaptureSessionIdAtRequestStart()
  ]);
  if (!suiteEnabled) return {ok:false, reason:'disabled'};
  try {
    let tab;
    if (sender) {
      if (!(await isActiveTabContentScriptSender(sender))) {
        return {ok:false, reason:'unauthorized-sender'};
      }
      tab = sender.tab;
    } else {
      const tabs = await chrome.tabs.query({active:true,currentWindow:true});
      tab = tabs[0];
    }
    if (!tab?.id) return {ok:false, reason:'no-active-tab'};

    // Preserve the feature-policy result for excluded sites before checking
    // optional host access. An enabled site with a revoked grant is still
    // rejected below, but sensitive/disabled sites retain their established
    // site-disabled result.
    const siteKey = pageSelectionSettingKeyFromTab(tab);
    if (!(await isPageButtonEnabledForHostname(siteKey, tab.title || ''))) {
      return {ok:false, reason:'site-disabled'};
    }
    if (!sender && !(await hasSelectionActionPermissionForTab(tab))) {
      return {ok:false, reason:'host-permission-revoked'};
    }
    // Site-policy storage reads can yield. Recheck the original document
    // afterward so a navigation during that await cannot continue the request.
    if (sender && !(await isLiveContentScriptSenderDocument(sender))) {
      return {ok:false, reason:'stale-sender-document'};
    }

    const documentId = contentScriptSenderDocumentId(sender);
    if (siteKey === BLB_HOSTNAME) {
      const selectedText = await getActiveTabSelection(tab.id, documentId);
      if (!selectedText) return {ok:false, reason:'empty-selection'};
      const result = await openBlbPageSelection(selectedText, {activeIfNew:true, activateExisting:true}, expectedStudySessionId);
      await clearPageSelectionAfterBlbAction(tab.id, documentId);
      return {ok:true, ...result};
    }

    // Keep the command and its message bridge on one execution path while
    // pinning all selection reads to the originating document when available.
    const result = await openCurrentSelectionInBlb(tab.id, tab.url || sender?.url || '', documentId, expectedStudySessionId);
    if (result?.ok) await clearPageSelectionAfterBlbAction(tab.id, documentId);
    return result;
  } catch (err) {
    console.error('KJV Scripture Tools Alt+B:', err);
    return {ok:false, error:String(err)};
  }
}

chrome.commands.onCommand.addListener(async command => {
  if (command !== 'open-bible-selection-in-blb') return;
  await handleOpenBibleSelectionCommand();
});

async function injectEnabledTabsForGrantedOrigins(origins) {
  const granted = Array.isArray(origins) ? origins.map(String) : [];
  if (!granted.length) return;
  const data = await chrome.storage.local.get({masterEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{},redirectEnabled:false});
  if (data.masterEnabled === false) return;
  const pageSites = data.pageSelectionButtonSites && typeof data.pageSelectionButtonSites === 'object' ? data.pageSelectionButtonSites : {};
  const doubleSites = data.doubleClickBlbSites && typeof data.doubleClickBlbSites === 'object' ? data.doubleClickBlbSites : {};
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab?.id || !isHttpPageUrl(tab.url) || isSensitiveSiteUrl(tab.url)) continue;
    const pattern = originPatternForUrl(tab.url);
    if (!pattern) continue;
    const key = normalizeSiteHostname(hostnameFromTabUrl(tab.url));
    const grantCoversTab = granted.some(origin =>
      origin === pattern ||
      (origin === 'http://*/*' && String(tab.url).startsWith('http://')) ||
      (origin === 'https://*/*' && String(tab.url).startsWith('https://')) ||
      origin === '*://*/*'
    );
    const redirectEnabled = data.redirectEnabled === true && await hasHostAccessForTab(tab);
    const hasPageCollectorButton = Object.prototype.hasOwnProperty.call(
      globalThis.BLBSourcePageCollectorSites || {}, key
    );
    const siteFeatureEnabled = grantCoversTab && (
      hasPageCollectorButton || pageSites[key] === true || doubleSites[key] === true
    );
    if (redirectEnabled || siteFeatureEnabled) await ensureContentScriptInTabWithRetry(tab.id);
  }
}

async function injectRedirectEnabledTabs() {
  // Enabling redirects after a permission was granted does not trigger onAdded.
  const data = await chrome.storage.local.get({redirectEnabled:false});
  if (data.redirectEnabled !== true) return;
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab?.id || !isHttpPageUrl(tab.url) || isSensitiveSiteUrl(tab.url)) continue;
    if (await hasHostAccessForTab(tab)) await ensureContentScriptInTabWithRetry(tab.id);
  }
}

// Content scripts cannot be unloaded from already-open documents when an
// extension is reloaded. Reconcile configured tabs on update so stale
// document contexts are refreshed/reinjected without requiring users to close
// every tab. ensureContentScriptInTab first asks a resident script to refresh;
// it only injects the current bundle when that script no longer responds.
async function injectConfiguredTabsAfterExtensionUpdate() {
  const data = await chrome.storage.local.get({
    masterEnabled:true,
    pageSelectionButtonSites:{},
    doubleClickBlbSites:{},
    redirectEnabled:false
  });
  if (data.masterEnabled === false) {
    return {eligibleTabIds:[], activatedTabIds:[], failedTabIds:[]};
  }

  const tabs = await chrome.tabs.query({});
  const eligibleTabs = [];
  for (const tab of tabs) {
    if (!tab?.id || !isHttpPageUrl(tab.url)) continue;
    if (await shouldInjectContentScriptForTab(tab, data)) eligibleTabs.push(tab);
  }

  const outcomes = await Promise.all(eligibleTabs.map(async tab => ({
    tabId:tab.id,
    ok:await ensureContentScriptInTabWithRetry(tab.id, tab.url)
  })));
  const result = {
    eligibleTabIds:eligibleTabs.map(tab => tab.id),
    activatedTabIds:outcomes.filter(item => item.ok).map(item => item.tabId),
    failedTabIds:outcomes.filter(item => !item.ok).map(item => item.tabId)
  };
  console.info('KJV Scripture Tools extension-update tab reconciliation: ' + JSON.stringify({
    eligibleCount:result.eligibleTabIds.length,
    activatedCount:result.activatedTabIds.length,
    failedTabIds:result.failedTabIds
  }));
  return result;
}



// Chrome can revoke optional host access outside the extension UI. Reconcile
// persisted registrations immediately so a site no longer retains a runtime
// content-script registration after its grant is removed. Keep the explicit
// site preference intact; a later re-grant can reactivate it through onAdded.
function hostPermissionCoversSitePattern(origin, sitePattern) {
  const value = String(origin || '');
  if (value === '*://*/*') return sitePattern.startsWith('http://') || sitePattern.startsWith('https://');
  if (value === 'https://*/*') return sitePattern.startsWith('https://');
  if (value === 'http://*/*') return sitePattern.startsWith('http://');
  return value === sitePattern;
}

async function updateRevokedSiteHostAccess(origins, revoked) {
  return serializePendingSiteFeatureToggleMutation(async () => {
  const patterns = new Set();
  const values = Array.isArray(origins) ? origins.map(String) : [];
  if (!values.length) return {changedPatterns:[]};

  if (revoked) {
    // A permission removal invalidates any still-pending opt-in for the
    // affected host. Otherwise a delayed permissions.request/onAdded path
    // from another popup could commit that old intent after revocation.
    // Preserve committed site preferences so a deliberate later re-grant can
    // reactivate them, and preserve unrelated origins/features.
    const pendingData = await chrome.storage.local.get({
      pendingSiteFeatureToggles:{},siteFeaturePreferenceRequestIds:{}
    });
    const pending = pendingData.pendingSiteFeatureToggles && typeof pendingData.pendingSiteFeatureToggles === 'object'
      ? {...pendingData.pendingSiteFeatureToggles} : {};
    const requestIds = pendingData.siteFeaturePreferenceRequestIds && typeof pendingData.siteFeaturePreferenceRequestIds === 'object'
      ? {...pendingData.siteFeaturePreferenceRequestIds} : {};
    let pendingChanged = false;
    for (const [pendingOrigin, intent] of Object.entries(pending)) {
      if (!values.some(origin => hostPermissionCoversSitePattern(origin, pendingOrigin))) continue;
      let stillGranted = false;
      try { stillGranted = await chrome.permissions.contains({origins:[pendingOrigin]}); } catch (_) {}
      if (stillGranted) continue;
      for (const [feature, featureIntent] of pendingSiteFeatureEntries(intent)) {
        const requestKey = pendingOrigin + '|' + feature;
        if (featureIntent?.requestId && requestIds[requestKey] === featureIntent.requestId) {
          delete requestIds[requestKey];
        }
      }
      delete pending[pendingOrigin];
      pendingChanged = true;
    }
    if (pendingChanged) {
      await chrome.storage.local.set({
        pendingSiteFeatureToggles:pending,
        siteFeaturePreferenceRequestIds:requestIds
      });
    }

    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab?.id || !isHttpPageUrl(tab.url)) continue;
      const pattern = originPatternForUrl(tab.url);
      if (!pattern || !values.some(origin => hostPermissionCoversSitePattern(origin, pattern))) continue;
      // Another remaining grant (or a required manifest permission) may still
      // authorize this tab. Only mark origins whose access is actually gone.
      if (!(await hasHostAccessForTab(tab))) patterns.add(pattern);
    }
  } else {
    const current = await chrome.storage.local.get({siteHostAccessRevokedSites:{}});
    const map = current.siteHostAccessRevokedSites && typeof current.siteHostAccessRevokedSites === 'object'
      ? current.siteHostAccessRevokedSites : {};
    for (const pattern of Object.keys(map)) {
      if (!values.some(origin => hostPermissionCoversSitePattern(origin, pattern))) continue;
      // A grant event is authoritative, but keep this helper fail-closed if
      // invoked directly or raced with a later revocation.
      if (await chrome.permissions.contains({origins:[pattern]})) patterns.add(pattern);
    }
  }

  if (!patterns.size) return {changedPatterns:[]};
  const current = await chrome.storage.local.get({siteHostAccessRevokedSites:{}});
  const map = current.siteHostAccessRevokedSites && typeof current.siteHostAccessRevokedSites === 'object'
    ? {...current.siteHostAccessRevokedSites} : {};
  for (const pattern of patterns) {
    if (revoked) map[pattern] = true;
    else delete map[pattern];
  }
  await chrome.storage.local.set({siteHostAccessRevokedSites:map});
  return {changedPatterns:[...patterns]};
  });
}
async function handleHostPermissionsRemoved(origins = []) {
  try {
    try {
      await updateRevokedSiteHostAccess(origins, true);
    } catch (error) {
      console.warn('KJV Scripture Tools revoked-site feature state update failed:', String(error));
    }
    // Registration cleanup must still run even if the storage broadcast fails.
    await reconcileRuntimeContentScriptRegistrations();
  } finally {
    await syncSelectionMenusForFocusedWindow();
  }
}

chrome.permissions?.onRemoved?.addListener(permissions => {
  handleHostPermissionsRemoved(permissions?.origins || []).catch(error => {
    console.warn('KJV Scripture Tools permission-revocation reconciliation failed:', String(error));
  });
});

chrome.runtime.onInstalled.addListener(async details => {
  if (details.reason === "install") {
    const data = await chrome.storage.local.get({redirectEnabled:null, masterEnabled:null});
    const defaults = {};
    if (data.redirectEnabled === null) defaults.redirectEnabled = false;
    if (data.masterEnabled === null) defaults.masterEnabled = true;
    if (Object.keys(defaults).length) await chrome.storage.local.set(defaults);
  }
  installRules();
  const selectionMenuGeneration = beginSelectionMenuContextSync();
  installWebSelectionContextMenu().then(() => chrome.tabs.query({active:true,lastFocusedWindow:true})
    .then(tabs => {
      if (isSelectionMenuContextSyncCurrent(selectionMenuGeneration) && tabs[0]) syncWebSelectionContextMenuVisibility(tabs[0], false, selectionMenuGeneration).catch(() => {});
    })
    .catch(() => {}));
  installPdfSelectionContextMenu().then(() => chrome.tabs.query({active:true,lastFocusedWindow:true})
    .then(tabs => {
      if (isSelectionMenuContextSyncCurrent(selectionMenuGeneration) && tabs[0]) syncPdfSelectionContextMenuVisibility(tabs[0], selectionMenuGeneration).catch(() => {});
    })
    .catch(() => {})).catch(() => {});
  if (details.reason === 'update') {
    injectConfiguredTabsAfterExtensionUpdate().catch(error => {
      console.error('KJV Scripture Tools extension-update tab reconciliation failed:', String(error));
    });
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.redirectEnabled?.newValue === true) {
    injectRedirectEnabledTabs().catch(() => {});
  }
  if (changes.masterEnabled?.newValue === true) {
    // Tabs opened while the Suite was OFF may have no resident content script.
    // Revisit all currently eligible tabs when the master switch turns ON;
    // registration reconciliation alone only sees scripts already registered.
    injectConfiguredTabsAfterExtensionUpdate().catch(error => {
      console.error('KJV Scripture Tools master-switch tab activation failed:', String(error));
    });
  }
  if (changes.masterEnabled || changes.redirectEnabled || changes.pageSelectionButtonSites || changes.doubleClickBlbSites) {
    const selectionMenuGeneration = beginSelectionMenuContextSync();
    reconcileRuntimeContentScriptRegistrations().catch(error => {
      console.warn('KJV Scripture Tools runtime registration reconciliation failed:', String(error));
    });
    installRules();
    // Keep the existing web-selection menu item in place. Only its visibility
    // changes with the site preference; removing/recreating it here causes a
    // first-right-click race.
    chrome.tabs.query({active:true,lastFocusedWindow:true})
      .then(tabs => {
        if (!isSelectionMenuContextSyncCurrent(selectionMenuGeneration)) return;
        const tab = tabs[0];
        if (tab) syncWebSelectionContextMenuVisibility(tab, false, selectionMenuGeneration).catch(() => {});
      })
      .catch(() => {});
    // A site preference applies to every already-open tab on that host, not
    // only whichever tab happens to be active when the popup closes. Tabs
    // opened while the feature was OFF have no resident content script, so
    // revisit all currently eligible tabs when either per-site setting changes.
    if (changes.pageSelectionButtonSites || changes.doubleClickBlbSites) {
      injectConfiguredTabsAfterExtensionUpdate().catch(error => {
        console.error('KJV Scripture Tools site-feature tab activation failed:', String(error));
      });
    }
    // Preference changes must not remove/recreate the global PDF menu item.
    // Reinstalling it here creates a window where the action disappears, then
    // returns after asynchronous installation/visibility synchronization.
    chrome.tabs.query({active:true,lastFocusedWindow:true})
      .then(async tabs => {
        if (!isSelectionMenuContextSyncCurrent(selectionMenuGeneration)) return;
        const tab = tabs[0];
        if (tab && isSelectionMenuContextSyncCurrent(selectionMenuGeneration)) await syncPdfSelectionContextMenuVisibility(tab, selectionMenuGeneration);
      })
      .catch(() => {});
  }
  if (changes.currentStudySessionId || changes.studyAutoStopMinutes || changes.masterEnabled) scheduleStudyAutoStopAlarmRefresh();
});

const SITE_FEATURE_PERMISSION_PENDING_TTL_MS = 5 * 60 * 1000;
const SITE_FEATURE_PERMISSION_PENDING_CLEANUP_ALARM = 'site-feature-permission-pending-cleanup';

let pendingSiteFeatureToggleMutationQueue = Promise.resolve();

async function pruneExpiredPendingSiteFeatureToggles(now = Date.now()) {
  const result = await serializePendingSiteFeatureToggleMutation(async () => {
    const data = await chrome.storage.local.get({
      pendingSiteFeatureToggles:{},siteFeaturePreferenceRequestIds:{}
    });
    const pending = data.pendingSiteFeatureToggles && typeof data.pendingSiteFeatureToggles === 'object'
      ? {...data.pendingSiteFeatureToggles} : {};
    const requestIds = data.siteFeaturePreferenceRequestIds && typeof data.siteFeaturePreferenceRequestIds === 'object'
      ? {...data.siteFeaturePreferenceRequestIds} : {};
    const expired = [];
    let changed = false;
    for (const [origin,intent] of Object.entries(pending)) {
      const entries = Object.fromEntries(pendingSiteFeatureEntries(intent));
      for (const [feature,featureIntent] of Object.entries(entries)) {
        const requestedAt = Number(featureIntent?.requestedAt);
        if (!Number.isFinite(requestedAt) || now-requestedAt>SITE_FEATURE_PERMISSION_PENDING_TTL_MS || now<requestedAt) {
          delete entries[feature];
          const requestKey = origin + '|' + feature;
          if (featureIntent?.requestId && requestIds[requestKey] === featureIntent.requestId) delete requestIds[requestKey];
          if (!expired.includes(origin)) expired.push(origin);
          changed = true;
        }
      }
      const remaining = serializePendingSiteFeatureEntries(Object.entries(entries));
      if (remaining) pending[origin] = remaining;
      else if (Object.prototype.hasOwnProperty.call(pending,origin)) {
        delete pending[origin];
        changed = true;
      }
    }
    if (changed) await chrome.storage.local.set({
      pendingSiteFeatureToggles:pending,
      siteFeaturePreferenceRequestIds:requestIds
    });
    return {expired,remaining:pending};
  });
  await schedulePendingSiteFeatureToggleCleanup();
  return {expired:result.expired};
}

async function schedulePendingSiteFeatureToggleCleanup() {
  // Alarm state is derived from the latest persisted intents while holding the
  // same mutation queue used by intent creation, cancellation, and expiry.
  // Reading a caller's earlier snapshot here can clear an alarm that a newer
  // popup intent has just scheduled.
  return serializePendingSiteFeatureToggleMutation(async () => {
    const data = await chrome.storage.local.get({pendingSiteFeatureToggles:{}});
    const pending = data.pendingSiteFeatureToggles && typeof data.pendingSiteFeatureToggles === 'object'
      ? data.pendingSiteFeatureToggles : {};
    let nextExpiry = Infinity;
    for (const intent of Object.values(pending)) {
      for (const [,featureIntent] of pendingSiteFeatureEntries(intent)) {
        const requestedAt = Number(featureIntent?.requestedAt);
        if (Number.isFinite(requestedAt)) {
          nextExpiry = Math.min(nextExpiry,requestedAt + SITE_FEATURE_PERMISSION_PENDING_TTL_MS + 1);
        }
      }
    }
    if (Number.isFinite(nextExpiry)) {
      await chrome.alarms.create(SITE_FEATURE_PERMISSION_PENDING_CLEANUP_ALARM,{when:Math.max(Date.now()+1000,nextExpiry)});
    } else {
      await chrome.alarms.clear(SITE_FEATURE_PERMISSION_PENDING_CLEANUP_ALARM);
    }
  });
}

function serializePendingSiteFeatureToggleMutation(operation) {
  const result = pendingSiteFeatureToggleMutationQueue.then(operation, operation);
  pendingSiteFeatureToggleMutationQueue = result.then(() => undefined, () => undefined);
  return result;
}

function pendingSiteFeatureEntries(intent) {
  if (intent?.features && typeof intent.features === 'object' && !Array.isArray(intent.features)) {
    return Object.entries(intent.features)
      .filter(([feature, value]) =>
        (feature === 'pageButton' || feature === 'doubleClick') && value && typeof value === 'object');
  }
  if (intent?.feature === 'pageButton' || intent?.feature === 'doubleClick') {
    return [[intent.feature, {
      requestedAt:intent.requestedAt,
      ...(intent.requestId ? {requestId:intent.requestId} : {})
    }]];
  }
  return [];
}

function serializePendingSiteFeatureEntries(entries) {
  const valid = Object.fromEntries(entries.filter(([feature]) =>
    feature === 'pageButton' || feature === 'doubleClick'));
  const values = Object.entries(valid);
  if (!values.length) return undefined;
  if (values.length === 1) {
    const [feature, value] = values[0];
    return {feature, requestedAt:value.requestedAt, ...(value.requestId ? {requestId:value.requestId} : {})};
  }
  return {features:valid};
}

async function commitPendingSiteFeatureTogglesForGrantedOrigins(origins, now = Date.now()) {
  const grantedOrigins = new Set(Array.isArray(origins) ? origins.map(String) : []);
  if (!grantedOrigins.size) return {committed:[], expired:[]};
  return serializePendingSiteFeatureToggleMutation(async () => {
    const data = await chrome.storage.local.get({
      masterEnabled:true,pageSelectionButtonSites:{},doubleClickBlbSites:{},pendingSiteFeatureToggles:{},siteFeaturePreferenceRequestIds:{}
    });
    const pending = data.pendingSiteFeatureToggles && typeof data.pendingSiteFeatureToggles === 'object'
      ? {...data.pendingSiteFeatureToggles} : {};
    const pageSites = data.pageSelectionButtonSites && typeof data.pageSelectionButtonSites === 'object'
      ? {...data.pageSelectionButtonSites} : {};
    const doubleSites = data.doubleClickBlbSites && typeof data.doubleClickBlbSites === 'object'
      ? {...data.doubleClickBlbSites} : {};
    const requestIds = data.siteFeaturePreferenceRequestIds && typeof data.siteFeaturePreferenceRequestIds === 'object'
      ? {...data.siteFeaturePreferenceRequestIds} : {};
    const committed = [];
    const expired = [];

    for (const [origin, intent] of Object.entries(pending)) {
      const entries = Object.fromEntries(pendingSiteFeatureEntries(intent));
      if (!Object.keys(entries).length) {
        delete pending[origin];
        expired.push(origin);
        continue;
      }
      if (!grantedOrigins.has(origin)) continue;
      let parsed;
      try { parsed = new URL(origin.endsWith('/*') ? origin.slice(0,-1) : origin); }
      catch (_) {
        for (const [feature, featureIntent] of Object.entries(entries)) {
          const requestKey = origin + '|' + feature;
          if (featureIntent?.requestId && requestIds[requestKey] === featureIntent.requestId) {
            delete requestIds[requestKey];
          }
        }
        delete pending[origin];
        expired.push(origin);
        continue;
      }
      const key = normalizeSiteHostname(parsed.hostname);
      for (const [feature, featureIntent] of Object.entries(entries)) {
        const requestedAt = Number(featureIntent?.requestedAt);
        if (!Number.isFinite(requestedAt) || now-requestedAt>SITE_FEATURE_PERMISSION_PENDING_TTL_MS ||
            now<requestedAt || data.masterEnabled===false || !key ||
            isSensitiveSiteHostname(parsed.hostname) || (key===BLB_HOSTNAME && feature!=='pageButton')) {
          delete entries[feature];
          const requestKey = origin + '|' + feature;
          if (featureIntent?.requestId && requestIds[requestKey] === featureIntent.requestId) {
            delete requestIds[requestKey];
          }
          if (!expired.includes(origin)) expired.push(origin);
          continue;
        }
        if (feature==='pageButton') {
          pageSites[key]=true;
          if (key===BLB_HOSTNAME) doubleSites[key]=false;
        } else doubleSites[key]=true;
        const requestKey = origin + '|' + feature;
        if (featureIntent?.requestId) requestIds[requestKey] = featureIntent.requestId;
        delete entries[feature];
        committed.push({origin,feature});
      }
      const remaining = serializePendingSiteFeatureEntries(Object.entries(entries));
      if (remaining) pending[origin]=remaining;
      else delete pending[origin];
    }
    if (committed.length || expired.length) {
      await chrome.storage.local.set({
        pendingSiteFeatureToggles:pending,
        pageSelectionButtonSites:pageSites,
        doubleClickBlbSites:doubleSites,
        siteFeaturePreferenceRequestIds:requestIds
      });
    }
    return {committed,expired};
  });
}

// Commit any popup intent before scanning tabs. The popup may close while
// Chrome's permission prompt is pending, and the user may switch tabs before
// the grant arrives. Activate every already-open tab covered by the grant;
// checking only the currently active tab can strand the original site tab.
async function handleGrantedHostPermissions(origins) {
  const grantedOrigins = Array.isArray(origins) ? origins.map(String) : [];
  if (!grantedOrigins.length) return {committed:[],expired:[]};
  await updateRevokedSiteHostAccess(grantedOrigins, false);
  const result = await commitPendingSiteFeatureTogglesForGrantedOrigins(grantedOrigins);
  // A revocation callback may already have captured a no-access snapshot and
  // be waiting to remove this origin's persistent registration. Drain that
  // reconciliation before activating the newly granted host, otherwise its
  // delayed unregister can remove the registration created by this grant.
  await reconcileRuntimeContentScriptRegistrations();
  await injectEnabledTabsForGrantedOrigins(grantedOrigins);
  return result;
}


async function recoverPendingSiteFeatureTogglesAfterWorkerStart() {
  const data = await chrome.storage.local.get({pendingSiteFeatureToggles:{}});
  const pending = data.pendingSiteFeatureToggles && typeof data.pendingSiteFeatureToggles === 'object'
    ? data.pendingSiteFeatureToggles : {};
  const grantedOrigins = [];
  for (const origin of Object.keys(pending)) {
    try {
      if (await chrome.permissions.contains({origins:[origin]})) grantedOrigins.push(origin);
    } catch (_) {
      // A transient permission API failure must leave the durable intent
      // untouched so a later worker activation can retry recovery.
    }
  }
  if (!grantedOrigins.length) return {committed:[],expired:[],checked:Object.keys(pending).length};
  const result = await handleGrantedHostPermissions(grantedOrigins);
  return {...result,checked:Object.keys(pending).length};
}

// MV3 workers can be suspended after Chrome grants access but before the
// onAdded handler finishes. The event is not replayed on worker restart, so
// recover durable, still-valid intents whenever this worker instance starts.
chrome.permissions.onAdded.addListener(permissions => {
  handleGrantedHostPermissions(permissions?.origins || []).catch(() => {});
});
// Resolve durable permission intents before reconciling persisted registrations.
// Running these recoveries concurrently can let the registration pass observe
// pre-commit preferences, remove a registration for a newly granted valid
// intent, and then miss recreating it because reconciliation only scans
// registrations that still exist.
async function recoverRuntimeContentScriptRegistrationsAfterWorkerStart() {
  await reconcileRuntimeContentScriptRegistrations();
}
recoverPendingSiteFeatureTogglesAfterWorkerStart()
  .catch(error => {
    console.warn('KJV Scripture Tools pending site permission recovery failed:', String(error));
  })
  .then(() => recoverRuntimeContentScriptRegistrationsAfterWorkerStart())
  .catch(error => {
    console.warn('KJV Scripture Tools worker-start runtime registration recovery failed:', String(error));
  });

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === STUDY_AUTOSTOP_ALARM) checkStudyAutoStop().catch(()=>{});
  if (alarm.name === SITE_FEATURE_PERMISSION_PENDING_CLEANUP_ALARM) {
    pruneExpiredPendingSiteFeatureToggles().catch(error => {
      console.warn('KJV Scripture Tools pending site permission cleanup failed:', String(error));
    });
  }
});
schedulePendingSiteFeatureToggleCleanup().catch(error => {
  console.warn('KJV Scripture Tools pending site permission cleanup scheduling failed:', String(error));
});

chrome.runtime.onStartup.addListener(installRules);
chrome.runtime.onStartup.addListener(() => {
  const selectionMenuGeneration = beginSelectionMenuContextSync();
  installWebSelectionContextMenu().then(() => chrome.tabs.query({active:true,lastFocusedWindow:true})
    .then(tabs => {
      if (isSelectionMenuContextSyncCurrent(selectionMenuGeneration) && tabs[0]) syncWebSelectionContextMenuVisibility(tabs[0], false, selectionMenuGeneration).catch(() => {});
    })
    .catch(() => {}));
  installPdfSelectionContextMenu().then(() => chrome.tabs.query({active:true,lastFocusedWindow:true})
    .then(tabs => {
      if (isSelectionMenuContextSyncCurrent(selectionMenuGeneration) && tabs[0]) syncPdfSelectionContextMenuVisibility(tabs[0], selectionMenuGeneration).catch(() => {});
    })
    .catch(() => {})).catch(() => {});
});
async function recoverConfiguredTabsOnStartup() {
  // Persistent registrations cover future navigations, but Chrome may restore
  // tabs whose documents completed loading before reconciliation finished.
  // Activate those already-open documents only after registrations settle.
  await reconcileRuntimeContentScriptRegistrations();
  return injectConfiguredTabsAfterExtensionUpdate();
}
chrome.runtime.onStartup.addListener(() => {
  recoverConfiguredTabsOnStartup().catch(error => {
    console.error('KJV Scripture Tools browser-startup tab recovery failed:', String(error));
  });
  schedulePersistedRuntimeContentScriptAudit();
});
chrome.runtime.onInstalled.addListener(() => schedulePersistedRuntimeContentScriptAudit());

const initialSelectionMenuGeneration = beginSelectionMenuContextSync();
installWebSelectionContextMenu().then(() => chrome.tabs.query({active:true,lastFocusedWindow:true})
  .then(tabs => {
    if (isSelectionMenuContextSyncCurrent(initialSelectionMenuGeneration) && tabs[0]) {
      syncWebSelectionContextMenuVisibility(tabs[0], false, initialSelectionMenuGeneration).catch(() => {});
    }
  })
  .catch(() => {}));
installPdfSelectionContextMenu().then(() => chrome.tabs.query({active:true,lastFocusedWindow:true})
  .then(tabs => {
    if (isSelectionMenuContextSyncCurrent(initialSelectionMenuGeneration) && tabs[0]) {
      syncPdfSelectionContextMenuVisibility(tabs[0], initialSelectionMenuGeneration).catch(() => {});
    }
  })
  .catch(() => {})).catch(() => {});
scheduleStudyAutoStopAlarmEnsure();