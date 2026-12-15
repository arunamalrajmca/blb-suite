// Cohesive Study Sessions formatting, filtering, and PDF rendering helpers.
// Dependencies are injected so the module can be tested without Chrome APIs.
(function (global) {
  function createStudySessionExportHelpers({ studyBookCanonicalKey, studyBookDisplayName, sortStudyRefs }) {
    function displayStudyDate(iso) {
      const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? `${m[2]}/${m[3]}/${m[1]}` : String(iso || '');
    }
    
    function studySessionText(session) {
      const lines = [
        `SESSION: ${session.title}`,
        `DATE: ${displayStudyDate(session.date || '')}`,
        ''
      ];
      // Group by the canonical book identity, not the literal stored book name.
      // Older/imported study data can contain aliases such as "Psalm" and
      // "Psalms"; treating those as different keys creates duplicate PDF rows.
      // Canonicalization here also makes the export robust against other book
      // aliases/casing without changing the stored history.
      const refsByBook = new Map();
      for (const ref of sortStudyRefs(session.refs || [])) {
        const key = studyBookCanonicalKey(ref.book);
        const book = studyBookDisplayName(ref.book);
        if (!key || !book) continue;
        if (!refsByBook.has(key)) refsByBook.set(key, {name:book, refs:[]});
        refsByBook.get(key).refs.push(ref);
      }
      for (const {name:book, refs} of refsByBook.values()) {
        lines.push(`BOOK: ${book}`);
        // PDF/export references must contain chapter:verse only. Older/test data
        // may have ref.text values such as "Psalm 12:6-7"; never carry the book
        // name into the References column because the book is already in the
        // first table column. Prefer the structured chapter/from/to fields.
        // Keep Bible versions distinct in the PDF. The stored Study history
        // treats a reference in two versions as two separate records; dropping
        // the version here silently collapsed those records into one location.
        const seenBookRefs = new Set();
        const bookRefs = refs
          .sort((a,b) =>
            (a.chapter-b.chapter) ||
            ((a.from ?? 0)-(b.from ?? 0)) ||
            ((a.to ?? 0)-(b.to ?? 0)) ||
            String(a.version || 'kjv').localeCompare(String(b.version || 'kjv'))
          )
          .map(ref => {
            const chapter = Number(ref.chapter);
            if (!Number.isInteger(chapter)) return '';
            let refText;
            if (ref.from == null) {
              refText = String(chapter);
            } else {
              const from = Number(ref.from);
              const to = ref.to == null ? from : Number(ref.to);
              if (!Number.isInteger(from) || !Number.isInteger(to)) return '';
              refText = `${chapter}:${from}${to !== from ? `-${to}` : ''}`;
            }
            const version = String(ref.version || 'kjv').trim().toUpperCase() || 'KJV';
            return `${refText} (${version})`;
          })
          .filter(Boolean)
          .filter(refText => {
            if (seenBookRefs.has(refText)) return false;
            seenBookRefs.add(refText);
            return true;
          });
        lines.push(`REFS: ${bookRefs.join(', ')}`);
      }
      if ((session.strongs || []).length) {
        lines.push('STRONGS: ' + session.strongs.join(', '));
      }
      if ((session.searchTerms || []).length) {
        lines.push('SEARCH_TERMS: ' + session.searchTerms.join(' | '));
      }
      // Never export the MultiVerse bootstrap artifact "Jesus" as a Study Note.
      // This export-side guard also protects PDFs generated from older history that
      // may already contain the stray note. Real notes such as "Jesus Christ" remain.
      const exportNotes = (session.notes || []).filter(note => !/^jesus$/i.test(String(note || '').trim()));
      if (exportNotes.length) {
        lines.push('NOTES:');
        for (const note of exportNotes) lines.push(`NOTE: ${note}`);
      }
      return lines.join('\n');
    }
    
    function studySessionTopics(sessions) {
      const topics = [];
      const seen = new Set();
      for (const session of sessions || []) {
        const title = String(session?.title || "").trim();
        if (!title || title.toLowerCase() === "uncategorized") continue;
        const key = title.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        topics.push(title);
      }
      return topics;
    }
    
    function buildStudySessionsPdf(content, options = {}) {
      const safeText = String(content || '')
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2013\u2014]/g, '-')
        .replace(/\u2026/g, '...')
        .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '?');
    
      const pageWidth = 595, pageHeight = 842;
      const left = 54, right = 541, top = 782;
      const contentBottom = 108;
      const lines = safeText.split(/\r?\n/);
    
      const records = [];
      let current = null;
      let currentBook = null;
      for (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        if (/^SESSION:\s*/i.test(line)) {
          if (current) records.push(current);
          current = { title: line.replace(/^SESSION:\s*/i, '').trim(), date: '', books: [], strongs: [], searchTerms: [], notes: [] };
          currentBook = null;
        } else if (/^DATE:\s*/i.test(line) && current) {
          current.date = line.replace(/^DATE:\s*/i, '').trim();
        } else if (/^BOOK:\s*/i.test(line) && current) {
          const name = studyBookDisplayName(line.replace(/^BOOK:\s*/i, '').trim());
          currentBook = { name, refs: [] };
          current.books.push(currentBook);
        } else if (/^REFS:\s*/i.test(line) && current && currentBook) {
          const refs = line.replace(/^REFS:\s*/i, '').trim();
          if (refs) {
            const normalizedRefs = refs.split(/\s*,\s*/).map(ref => ref.trim()).filter(Boolean);
            if (normalizedRefs.length) currentBook.refs.push(normalizedRefs.join(', '));
          }
        } else if (/^STRONGS:\s*/i.test(line) && current) {
          current.strongs = line.replace(/^STRONGS:\s*/i, '').split(/\s*,\s*/).map(x=>x.trim().toUpperCase()).filter(x=>/^[GH]\d+$/.test(x));
        } else if (/^SEARCH_TERMS:\s*/i.test(line) && current) {
          current.searchTerms = line.replace(/^SEARCH_TERMS:\s*/i, '').split(/\s*\|\s*/).map(x=>x.trim()).filter(Boolean);
        } else if (/^NOTE:\s*/i.test(line) && current) {
          current.notes.push(line.replace(/^NOTE:\s*/i, '').trim());
        }
      }
      if (current) records.push(current);
    
      const topicPages = records.length ? records : [{title:'Bible Study', date:'', books:[], strongs:[], searchTerms:[], notes:[]}];
      const objects = [];
      const addObject = body => { objects.push(body); return objects.length; };
      const regularFont = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>');
      const boldFont = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold >>');
      const sansFont = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
      const sansBoldFont = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
      const esc = text => String(text).replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
      const TIMES_ROMAN_WIDTHS = [250,333,408,500,500,833,778,180,333,333,500,564,250,333,250,278,500,500,500,500,500,500,500,500,500,500,278,278,564,564,564,444,921,722,667,667,722,611,556,722,722,333,389,722,611,889,722,722,556,722,667,556,611,722,722,944,722,722,611,333,278,333,469,500,333,444,500,444,500,444,333,500,500,278,278,500,278,778,500,500,500,500,333,389,278,500,500,722,500,500,444,480,200,480,541];
      const TIMES_BOLD_WIDTHS = [250,333,555,500,500,1000,833,278,333,333,500,570,250,333,250,278,500,500,500,500,500,500,500,500,500,500,333,333,570,570,570,500,930,722,667,722,722,667,611,778,778,389,500,778,667,944,722,778,611,778,722,556,667,722,722,1000,722,722,667,333,278,333,581,500,333,500,556,444,556,444,333,500,556,278,333,556,278,833,556,500,556,556,444,389,333,556,722,500,500,444,394,220,394,520];
      const pdfTextWidth = (text, size, bold=false) => { const widths = bold ? TIMES_BOLD_WIDTHS : TIMES_ROMAN_WIDTHS; let total=0; for (const ch of String(text||'')) { const c=ch.charCodeAt(0); total += (c>=32 && c<=126 ? widths[c-32] : 500); } return total*size/1000; };
      const wrapToWidth = (text, maxWidth, size, bold=false) => { const normalized=String(text||'').trim().replace(/\s+/g,' '); if(!normalized) return ['']; const out=[]; let line=''; for(const ch of normalized){ const candidate=line+ch; if(line && pdfTextWidth(candidate,size,bold)>maxWidth){ out.push(line); line=ch===' '?'':ch; } else line=candidate; } if(line) out.push(line); return out; };
      const drawJustifiedLine = (font,size,x,yPos,text,targetWidth,bold=false,lastLine=false) => { const value=String(text||''); const spaces=(value.match(/ /g)||[]).length; const natural=pdfTextWidth(value,size,bold); const extra=(!lastLine&&spaces>0)?Math.max(0,(targetWidth-natural)/spaces):0; commands.push('BT',`/${font} ${size} Tf`,`${extra.toFixed(3)} Tw`,`${x} ${yPos} Td`,`(${esc(value)}) Tj`,'ET'); };
    
      const blue = '0.08 0.30 0.55';
      const dark = '0.12 0.13 0.16';
      const muted = '0.42 0.44 0.48';
      const lightLine = '0.72 0.75 0.80';
      const tableFill = '0.94 0.96 0.98';
    
      const contentObjs = [];
      let pages = [];
      let commands = null;
      let y = top;
    
      const finishCurrentPage = () => {
        if (commands && commands.length) {
          pages.push(commands);
          commands = null;
        }
      };
    
      const startPage = (topic, continuation = false) => {
        finishCurrentPage();
        commands = [];
        y = top;
        commands.push(`${blue} rg`);
        const titleText = `${topic.title || 'Bible Study'}${continuation ? ' - Continued' : ''}`;
        const titleLines = wrapToWidth(titleText, right-left, 21, true);
        for (let i=0;i<titleLines.length;i++) {
          commands.push('BT','/F4 21 Tf',`${left} ${y-(i*24)} Td`,`(${esc(titleLines[i])}) Tj`,'ET');
        }
        y -= 11 + ((titleLines.length-1)*24);
        commands.push(`${blue} RG`,'1.1 w',`${left} ${y} m ${right} ${y} l S`);
        y -= 28;
        if (!continuation && topic.date) {
          commands.push(`${dark} rg`);
          const dateLines = wrapToWidth(`Date  ${topic.date}`, right-left, 13, false);
          for (let i=0;i<dateLines.length;i++) {
            commands.push('BT','/F3 13 Tf',`${left} ${y-(i*18)} Td`,`(${esc(dateLines[i])}) Tj`,'ET');
          }
          y -= 34 + ((dateLines.length-1)*18);
        } else {
          y -= 6;
        }
      };
    
      const ensureSpace = (needed, topic) => {
        if (y - needed >= contentBottom) return;
        startPage(topic, true);
      };
    
      const drawSectionHeading = (text, topic, keepWithNext = 0) => {
        // Keep a section heading together with the beginning of its content.
        // This is dynamic: if the heading is comfortably placed in the remaining
        // space, it stays there; if the heading + first content block would cross
        // the page boundary, the whole group starts on the next page.
        // The 50pt value is the heading's own vertical footprint.
        ensureSpace(50 + Math.max(0, keepWithNext), topic);
        y -= 22;
        commands.push(`${blue} rg`);
        commands.push('BT','/F4 14 Tf',`${left} ${y} Td`,`(${esc(text)}) Tj`,'ET');
        y -= 28;
      };
    
      const drawReferences = topic => {
        const tableX = left, col1 = 126, tableMid = tableX + col1, tableW = right-left, refX = tableMid+10, refWidth = right-refX-8, headerH = 25;
        const firstBook = topic.books[0];
        const firstRowH = firstBook ? 25 : 0;
        // Reserve the table header and first row with the heading.
        drawSectionHeading('References', topic, topic.books.length ? headerH + firstRowH + 10 : 0);
        if (!topic.books.length) return;
    
        const drawHeader = continuation => {
          ensureSpace(headerH + 15, topic);
          if (continuation) {
            commands.push(`${muted} rg`);
            commands.push('BT','/F3 8.5 Tf',`${left} ${y} Td`,'(References continued) Tj','ET');
            y -= 16;
          }
          commands.push(`${tableFill} rg`,`${tableX} ${y-headerH+5} ${tableW} ${headerH} re f`);
          commands.push(`${lightLine} RG`,'0.7 w');
          commands.push(`${tableX} ${y+5} m ${right} ${y+5} l S`);
          commands.push(`${tableX} ${y-headerH+5} m ${tableX} ${y+5} l S`);
          commands.push(`${tableMid} ${y-headerH+5} m ${tableMid} ${y+5} l S`);
          commands.push(`${right} ${y-headerH+5} m ${right} ${y+5} l S`);
          commands.push(`${dark} rg`);
          commands.push('BT','/F4 11.5 Tf',`${tableX+8} ${y-12} Td`,'(Chapter Name) Tj','ET');
          commands.push('BT','/F4 11.5 Tf',`${refX} ${y-12} Td`,'(References) Tj','ET');
          y -= headerH;
        };
        ensureSpace(headerH + 10, topic);
        drawHeader(false);
    
        for (const book of topic.books) {
          const refs = book.refs.join(', ').replace(/\s*,\s*/g, ', ');
          const refLines = refs ? wrapToWidth(refs, refWidth, 12, false) : [''];
          const canonicalBookName = studyBookDisplayName(book.name);
          const bookName = canonicalBookName === 'Psalms' ? 'Psalm' : canonicalBookName;
          let lineIndex = 0;