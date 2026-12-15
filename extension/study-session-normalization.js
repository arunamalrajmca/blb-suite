// Cohesive Study Sessions normalization and storage sanitization helpers.
// The canonical reference resolver is injected so contracts can run without Chrome APIs.
(function (global) {
  function createStudySessionNormalizationHelpers({ canonicalStoredRef }) {
    function normalizeStudyNoteKey(value) {
      return String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    }

    // Topic labels use case-insensitive, whitespace-insensitive identity,
    // without compatibility normalization of user-authored names.
    function normalizeStudyTopicKey(value) {
      return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
    }
    
    function titleCaseStudyNote(value) {
      const text = String(value || '').trim().replace(/\s+/g, ' ');
      if (!text) return '';
      const small = new Set(['a','an','and','as','at','by','for','from','in','of','on','or','the','to','with']);
      return text.split(' ').map((word, index) => {
        const m = word.match(/^(.*?)([A-Za-z]+)([^A-Za-z]*)$/);
        if (!m) return word;
        const letters = m[2];
        const lower = letters.toLowerCase();
        const cased = (index > 0 && small.has(lower)) ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
        return `${m[1]}${cased}${m[3]}`;
      }).join(' ');
    }

    function canonicalStoredStrong(value) {
      const raw = String(value || '').trim().toUpperCase();
      const m = raw.match(/^([GH])0*(\d+)$/);
      if (!m) return null;
      const number = Number(m[2]);
      if (!Number.isInteger(number) || number < 1) return null;
      return `${m[1]}${number}`;
    }

    function studyTopicStorageKey(session) {
      // Topic identity follows the same case/whitespace rules as topic
      // creation and UI grouping. Do not apply NFKC here: Study topic titles
      // are user-authored labels, not external Bible/reference input.
      const titleKey = typeof session?.title === 'string'
        ? normalizeStudyTopicKey(session.title)
        : '';
      // A missing/blank legacy title does not identify a shared Study Topic.
      // Keep those sessions isolated so unrelated histories are not deduplicated.
      return titleKey ? `topic:${titleKey}` : `session:${String(session?.id || '')}`;
    }
    
    function sanitizeStudySessions(sessions) {
      // Storage can contain legacy or partially corrupted entries. Discard
      // non-session values before reading session fields so one bad record
      // cannot prevent the remaining Study history from loading.
      const list = Array.isArray(sessions)
        ? sessions.filter(session => session && typeof session === 'object' && !Array.isArray(session))
        : [];
      let changed = !Array.isArray(sessions) || list.length !== sessions.length;
    
      // These maps deliberately span all sessions belonging to the same Study Topic.
      // This prevents repeated captures of the same item from separate recording
      // periods from becoming duplicates in topic history.
      const topicRefs = new Map();
      const topicStrongs = new Map();
      const topicSearchTerms = new Map();
      const topicNotes = new Map();
    
      const usedSessionIds = new Set();

      for (const session of list) {
        if (typeof session.title !== 'string') {
          session.title = '';
          changed = true;
        }

        const originalId = typeof session.id === 'string' ? session.id.trim() : '';
        let sessionId = originalId;
        if (!sessionId || usedSessionIds.has(sessionId)) {
          do {
            sessionId = `study-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
          } while (usedSessionIds.has(sessionId));
          session.id = sessionId;
          changed = true;
        } else if (session.id !== sessionId) {
          session.id = sessionId;
          changed = true;
        }
        usedSessionIds.add(sessionId);

        const topicKey = studyTopicStorageKey(session);
        const refMap = topicRefs.get(topicKey) || new Map();
        const strongMap = topicStrongs.get(topicKey) || new Map();
        const searchTermMap = topicSearchTerms.get(topicKey) || new Map();
        const noteMap = topicNotes.get(topicKey) || new Map();
    
        // References: resolve every stored book spelling/alias through the same
        // canonical 66-book resolver used by capture paths, then deduplicate by
        // canonical book/chapter/verse/version within the whole topic.
        const refs = [];
        for (const raw of Array.isArray(session.refs) ? session.refs : []) {
          const ref = canonicalStoredRef(raw);
          if (!ref) { changed = true; continue; }
          const key = `${ref.bookNumber}|${ref.chapter}|${ref.from ?? ''}|${ref.to ?? ''}|${ref.version}`;
          if (refMap.has(key)) { changed = true; continue; }
          refMap.set(key, ref);
          refs.push(ref);
          if (JSON.stringify(raw) !== JSON.stringify(ref)) changed = true;
        }
        if (!Array.isArray(session.refs) || refs.length !== session.refs.length) changed = true;
        if (JSON.stringify(refs) !== JSON.stringify(session.refs || [])) changed = true;
        session.refs = refs;
    
        // Strong's: canonicalize prefix/number and deduplicate across the whole topic.
        const strongs = [];
        for (const raw of Array.isArray(session.strongs) ? session.strongs : []) {
          const value = canonicalStoredStrong(raw);
          if (!value) { changed = true; continue; }
          if (strongMap.has(value)) { changed = true; continue; }
          strongMap.set(value, value);
          strongs.push(value);
          if (String(raw) !== value) changed = true;
        }
        strongs.sort((a,b) => a[0].localeCompare(b[0]) || Number(a.slice(1)) - Number(b.slice(1)));
        if (!Array.isArray(session.strongs) || JSON.stringify(strongs) !== JSON.stringify(session.strongs)) changed = true;
        session.strongs = strongs;
    
        // Search terms: normalize whitespace and deduplicate case-insensitively.
        // Search terms are deliberately separate from Notes; Notes are populated
        // only by the Study Notes text box.
        const searchTerms = [];
        for (const raw of Array.isArray(session.searchTerms) ? session.searchTerms : []) {
          if (typeof raw !== 'string') { changed = true; continue; }
          const cleaned = raw.trim().replace(/\s+/g, ' ');
          const key = normalizeStudyNoteKey(cleaned);
          if (!key || searchTermMap.has(key)) { if (cleaned || key) changed = true; continue; }
          searchTermMap.set(key, cleaned);
          searchTerms.push(cleaned);
          if (String(raw) !== cleaned) changed = true;
        }
        if (!Array.isArray(session.searchTerms) || JSON.stringify(searchTerms) !== JSON.stringify(session.searchTerms)) changed = true;
        session.searchTerms = searchTerms;
    
        // Notes: normalize whitespace and conventional title capitalization, reject
        // the MultiVerse bootstrap artifact, and deduplicate across the whole topic.
        const notes = [];
        for (const raw of Array.isArray(session.notes) ? session.notes : []) {
          if (typeof raw !== 'string') { changed = true; continue; }
          const cleaned = raw.trim().replace(/\s+/g, ' ');
          const key = normalizeStudyNoteKey(cleaned);
          if (!key || key === 'jesus') { changed = true; continue; }
          const text = titleCaseStudyNote(cleaned);
          const normalizedKey = normalizeStudyNoteKey(text);
          if (noteMap.has(normalizedKey)) { changed = true; continue; }
          noteMap.set(normalizedKey, text);
          notes.push(text);
          if (String(raw) !== text) changed = true;
        }
        if (!Array.isArray(session.notes) || JSON.stringify(notes) !== JSON.stringify(session.notes)) changed = true;
        session.notes = notes;
    
        topicRefs.set(topicKey, refMap);
        topicStrongs.set(topicKey, strongMap);
        topicSearchTerms.set(topicKey, searchTermMap);
        topicNotes.set(topicKey, noteMap);
      }
      return {sessions:list, changed};
    }

    return { normalizeStudyNoteKey, normalizeStudyTopicKey, titleCaseStudyNote, canonicalStoredStrong, studyTopicStorageKey, sanitizeStudySessions };
  }
  global.BLBStudySessionNormalization = { createStudySessionNormalizationHelpers };
})(globalThis);
