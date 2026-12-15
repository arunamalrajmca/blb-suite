// Cohesive Study Sessions formatting, filtering, and PDF rendering helpers.
// Dependencies are injected so the module can be tested without Chrome APIs.
(function (global) {
  function createStudySessionExportHelpers({ studyBookCanonicalKey, studyBookDisplayName, sortStudyRefs, normalizeStudyTopicKey = value => String(value || '').trim().replace(/\\s+/g, ' ').toLowerCase() }) {
    function displayStudyDate(iso) {
      const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? `${m[2]}/${m[3]}/${m[1]}` : String(iso || '');
    }
    
    function studySessionText(session) {
      const lines = [
        `SESSION_JSON: ${JSON.stringify(String(session.title ?? ''))}`,
        `DATE_JSON: ${JSON.stringify(displayStudyDate(session.date || ''))}`,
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
        for (const strong of session.strongs) {
          lines.push(`STRONG_JSON: ${JSON.stringify(String(strong ?? ''))}`);
        }
      }
      // Encode each value independently so delimiters and embedded line breaks
      // cannot corrupt this line-oriented intermediate representation.
      for (const term of session.searchTerms || []) {
        lines.push(`SEARCH_TERM_JSON: ${JSON.stringify(String(term ?? ''))}`);
      }
      // Never export the MultiVerse bootstrap artifact "Jesus" as a Study Note.
      // This export-side guard also protects PDFs generated from older history that
      // may already contain the stray note. Real notes such as "Jesus Christ" remain.
      const exportNotes = (session.notes || []).filter(note => !/^jesus$/i.test(String(note || '').trim()));
      if (exportNotes.length) {
        lines.push('NOTES:');
        for (const note of exportNotes) {
          lines.push(`NOTE_JSON: ${JSON.stringify(String(note ?? ''))}`);
        }
      }
      return lines.join('\n');
    }
    
    function studySessionTopics(sessions) {
      const topics = [];
      const seen = new Set();
      for (const session of sessions || []) {
        const title = String(session?.title || "").trim();
        if (!title || normalizeStudyTopicKey(title) === "uncategorized") continue;
        const key = normalizeStudyTopicKey(title);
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
        if (/^SESSION_JSON:\s*/i.test(line)) {
          if (current) records.push(current);
          let title = '';
          try {
            const value = JSON.parse(line.replace(/^SESSION_JSON:\s*/i, ''));
            if (typeof value === 'string') title = value;
          } catch (_) {}
          current = { title, date: '', books: [], strongs: [], searchTerms: [], notes: [] };
          currentBook = null;
        } else if (/^SESSION:\s*/i.test(line)) {
          // Backward compatibility with older serialized export content.
          if (current) records.push(current);
          current = { title: line.replace(/^SESSION:\s*/i, '').trim(), date: '', books: [], strongs: [], searchTerms: [], notes: [] };
          currentBook = null;
        } else if (/^DATE_JSON:\s*/i.test(line) && current) {
          try {
            const value = JSON.parse(line.replace(/^DATE_JSON:\s*/i, ''));
            if (typeof value === 'string') current.date = value;
          } catch (_) {}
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
        } else if (/^STRONG_JSON:\s*/i.test(line) && current) {
          try {
            const value = JSON.parse(line.replace(/^STRONG_JSON:\s*/i, ''));
            if (typeof value === 'string' && /^[GH]\d+$/i.test(value.trim())) current.strongs.push(value.trim().toUpperCase());
          } catch (_) {}
        } else if (/^STRONGS:\s*/i.test(line) && current) {
          // Backward compatibility with older serialized export content.
          current.strongs = line.replace(/^STRONGS:\s*/i, '').split(/\s*,\s*/).map(x=>x.trim().toUpperCase()).filter(x=>/^[GH]\d+$/.test(x));
        } else if (/^SEARCH_TERMS:\s*/i.test(line) && current) {
          // Backward compatibility with older serialized export content.
          current.searchTerms = line.replace(/^SEARCH_TERMS:\s*/i, '').split(/\s*\|\s*/).map(x=>x.trim()).filter(Boolean);
        } else if (/^SEARCH_TERM_JSON:\s*/i.test(line) && current) {
          try {
            const term = JSON.parse(line.replace(/^SEARCH_TERM_JSON:\s*/i, ''));
            if (typeof term === 'string' && term.trim()) current.searchTerms.push(term);
          } catch (_) {}
        } else if (/^NOTE_JSON:\s*/i.test(line) && current) {
          try {
            const note = JSON.parse(line.replace(/^NOTE_JSON:\s*/i, ''));
            if (typeof note === 'string') current.notes.push(note);
          } catch (_) {}
        } else if (/^NOTE:\s*/i.test(line) && current) {
          // Backward compatibility with older serialized export content.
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
      const drawJustifiedLine = (font,size,x,yPos,text,targetWidth,bold=false,lastLine=false) => { const value=String(text||''); const spaces=(value.match(/ /g)||[]).length; const natural=pdfTextWidth(value,size,bold); const extra=(!lastLine&&spaces>0)?Math.max(0,(targetWidth-natural)/spaces):0; commands.push('BT',`/${font} ${size} Tf`,`${extra.toFixed(3)} Tw`,`${x} ${yPos} Td`,`(${esc(value)}) Tj`,'0 Tw','ET'); };
    
      const blue = '0.08 0.30 0.55';
      const dark = '0.12 0.13 0.16';
      const muted = '0.42 0.44 0.48';
      const lightLine = '0.72 0.75 0.80';
      const tableFill = '0.94 0.96 0.98';
    
      const contentObjs = [];
      let pages = [];
      let commands = null;
      let y = top;
    
      const addPageFooter = pageNumber => {
        commands.push(lightLine + ' RG', '0.55 w', left + ' 55 m ' + right + ' 55 l S');
        commands.push(muted + ' rg');
        commands.push('BT','0 Tw','/F3 8 Tf',left + ' 41 Td','(KJV SCRIPTURE TOOLS - BIBLE STUDY) Tj','ET');
        commands.push('BT','0 Tw','/F1 7.6 Tf',left + ' 29 Td','(Select text as needed, then right-click and choose "Show on BLB".) Tj','ET');
        commands.push(blue + ' rg');
        commands.push('BT','0 Tw','/F4 8.5 Tf',(right-92) + ' 29 Td','(KJV Scripture Tools user guide) Tj','ET');
        commands.push(muted + ' rg');
        commands.push('BT','0 Tw','/F1 7.4 Tf',(right-34) + ' 41 Td','(' + pageNumber + ') Tj','ET');
      };

      const finishCurrentPage = () => {
        if (commands && commands.length) {
          // Every page, including intermediate continuation pages, receives
          // the same footer and a document-wide sequential page number.
          addPageFooter(pages.length + 1);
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
          while (lineIndex < refLines.length) {
            // Split an oversized single-book row across pages. Reserving the
            // complete row and moving only once is insufficient for imported
            // histories with hundreds of references for one book.
            if (y - contentBottom < 25) {
              startPage(topic, true);
              drawHeader(true);
            }
            const availableLines = Math.max(1, Math.floor((y - contentBottom - 6) / 15));
            const fragmentLines = refLines.slice(lineIndex, lineIndex + availableLines);
            const rowH = Math.max(25, fragmentLines.length * 15 + 6);
            commands.push(`${dark} rg`);
            commands.push(`${tableX} ${y-rowH} m ${right} ${y-rowH} l S`);
            commands.push(`${tableX} ${y-rowH} m ${tableX} ${y} l S`);
            commands.push(`${tableMid} ${y-rowH} m ${tableMid} ${y} l S`);
            commands.push(`${right} ${y-rowH} m ${right} ${y} l S`);
            const rowLabel = bookName;
            commands.push('BT','/F4 12.2 Tf',`${tableX+8} ${y-18} Td`,`(${esc(rowLabel)}) Tj`,'ET');
            for (let i=0;i<fragmentLines.length;i++) {
              drawJustifiedLine('F1',12,refX,y-18-(i*15),fragmentLines[i],refWidth,false,i===fragmentLines.length-1);
            }
            y -= rowH;
            lineIndex += fragmentLines.length;
            if (lineIndex < refLines.length) {
              startPage(topic, true);
              drawHeader(true);
            }
          }
        }
        commands.push(`${lightLine} RG`,'0.7 w',`${tableX} ${y} m ${right} ${y} l S`);
      };
    
      const drawStrongs = topic => {
        const greek = [...new Set((topic.strongs||[]).filter(v => /^G\d+$/.test(String(v).trim().toUpperCase())).map(v=>String(v).trim().toUpperCase()))];
        const hebrew = [...new Set((topic.strongs||[]).filter(v => /^H\d+$/.test(String(v).trim().toUpperCase())).map(v=>String(v).trim().toUpperCase()))];
        if (!greek.length && !hebrew.length) {
          drawSectionHeading("Strongs", topic);
          return;
        }

        const rows = [];
        if (greek.length) rows.push(['G - Greek', greek.join(', ')]);
        if (hebrew.length) rows.push(['H - Hebrew', hebrew.join(', ')]);
        const tableX=left, tableMid=left+126, tableW=right-left, valueX=tableMid+10, valueWidth=right-valueX-8;
        const rowParts = rows.map(row => wrapToWidth(row[1], valueWidth, 11.2, false));
        // Keep the Strongs heading with at least the first table fragment.
        drawSectionHeading("Strongs", topic, 25);
        for (let rowIndex=0;rowIndex<rows.length;rowIndex++) {
          const parts=rowParts[rowIndex];
          let lineIndex=0;
          while (lineIndex<parts.length) {
            if (y-contentBottom<25) startPage(topic,true);
            // Split very large Greek/Hebrew lists into page-sized table fragments.
            // This avoids placing an entire imported row below the printable area.
            const availableLines=Math.max(1,Math.floor((y-contentBottom-10)/14));
            const fragment=parts.slice(lineIndex,lineIndex+availableLines);
            const h=Math.max(25,fragment.length*14+10);
            commands.push(`${tableFill} rg`,`${tableX} ${y-h} ${tableW} ${h} re f`);
            commands.push(`${lightLine} RG`,'0.7 w',`${tableX} ${y} m ${right} ${y} l S`,`${tableX} ${y-h} m ${right} ${y-h} l S`,`${tableX} ${y} m ${tableX} ${y-h} l S`,`${tableMid} ${y} m ${tableMid} ${y-h} l S`,`${right} ${y} m ${right} ${y-h} l S`);
            const label=lineIndex===0?rows[rowIndex][0]:`${rows[rowIndex][0]} (continued)`;
            const labelY=y-17;
            commands.push(`${dark} rg`,'BT','/F4 11.5 Tf',`${tableX+8} ${labelY} Td`,`(${esc(label)}) Tj`,'ET');
            for(let j=0;j<fragment.length;j++) drawJustifiedLine('F1',11.2,valueX,labelY-14*j,fragment[j],valueWidth,false,j===fragment.length-1);
            y-=h;
            lineIndex+=fragment.length;
            if(lineIndex<parts.length) startPage(topic,true);
          }
        }
      };

      const drawSearchTerms = topic => {
        const terms = [...new Set((topic.searchTerms||[]).map(v=>String(v||'').trim().replace(/\s+/g,' ')).filter(Boolean))];
        if (!terms.length) {
          drawSectionHeading('Search Terms', topic);
          return;
        }
        const text = terms.join(', ');
        const termX = left + 5;
        const termWidth = right - termX - 5;
        const termLines = wrapToWidth(text, termWidth, 12, true);
        // Keep the heading with at least the first rendered Search Terms line.
        drawSectionHeading('Search Terms', topic, 16 + 8);
        commands.push(`${dark} rg`);
        // Search-term history is not capped, so an imported topic can contain
        // more wrapped lines than fit on one page. Paginate each line instead
        // of moving once and allowing the rest of the section below the footer.
        for (let i=0;i<termLines.length;i++) {
          ensureSpace(16, topic);
          drawJustifiedLine('F2',12,termX,y,termLines[i],termWidth,true,i===termLines.length-1);
          y -= 16;
        }
        y -= 8;
      };
    
      const drawNotes = topic => {
        if (!topic.notes.length) {
          drawSectionHeading('Notes', topic);
          return;
        }
        const noteX = left + 20;
        const noteWidth = right - noteX - 5;
        const safeWrapNote = value => wrapToWidth(value, noteWidth, 12, true);
        const noteBlocks = topic.notes.map(note => {
          const noteLines = safeWrapNote(note);
          return { noteLines, height: noteLines.length * 17 + 12 };
        });
        const notesHeight = noteBlocks.reduce((sum, block) => sum + block.height, 0);
        const headingHeight = 50;
    
        // If the complete Notes section is small enough to fit on a fresh page,
        // keep the heading and every bullet together whenever the current page
        // does not have enough room. This prevents a small Notes block from
        // leaving one stranded bullet at the bottom of a page.
        // If the section is too large to fit on one page, normal pagination is
        // retained so long Notes sections can flow naturally across pages.
        const titleLineCount = wrapToWidth(topic.title || 'Bible Study', right-left, 21, true).length;
        const dateLineCount = topic.date ? wrapToWidth(`Date  ${topic.date}`, right-left, 13, false).length : 0;
        const freshPageY = top - 11 - ((titleLineCount-1)*24) - 28 - (topic.date ? 34 + ((dateLineCount-1)*18) : 6);
        const freshPageCapacity = freshPageY - contentBottom;
        const completeNotesHeight = headingHeight + notesHeight;
        if (completeNotesHeight <= freshPageCapacity) {
          ensureSpace(completeNotesHeight, topic);
          drawSectionHeading('Notes', topic);
        } else {
          const firstNote = noteBlocks[0];
          drawSectionHeading('Notes', topic, firstNote.height);
        }
    
        for (const block of noteBlocks) {
          const {noteLines} = block;
          // Paginate each note line independently. A single long legacy/imported
          // note can exceed a page; reserving its full height only moves it once
          // and then lets the remaining lines run below the printable area.
          for (let i=0;i<noteLines.length;i++) {
            ensureSpace(i === 0 ? 29 : 17, topic);
            if (i === 0) {
              commands.push(`${dark} rg`,'BT','/F2 12 Tf',`${left+5} ${y} Td`,'(\\267) Tj','ET');
            }
            drawJustifiedLine('F2',12,noteX,y,noteLines[i],noteWidth,true,i===noteLines.length-1);
            y -= 17;
          }
          y -= 12;
        }
      };
    
      for (let topicIndex=0; topicIndex<topicPages.length; topicIndex++) {
        const topic=topicPages[topicIndex];
        startPage(topic,false);
        drawReferences(topic);
        y -= 10;
        drawStrongs(topic);
        y -= 8;
        drawSearchTerms(topic);
        y -= 8;
        drawNotes(topic);
        finishCurrentPage();
      }
    
      for (const page of pages) {
        const stream=page.join('\n');
        contentObjs.push(addObject(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`));
      }
      const pageObjs=[];
      for(let i=0;i<contentObjs.length;i++) pageObjs.push(addObject(`<< /Type /Page /Parent PAGES_PLACEHOLDER /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${regularFont} 0 R /F2 ${boldFont} 0 R /F3 ${sansFont} 0 R /F4 ${sansBoldFont} 0 R >> >> /Contents ${contentObjs[i]} 0 R >>`));
      const pagesObj=addObject(`<< /Type /Pages /Kids [${pageObjs.map(n=>`${n} 0 R`).join(' ')}] /Count ${pageObjs.length} >>`);
      for(const pageObj of pageObjs) objects[pageObj-1]=objects[pageObj-1].replace('PAGES_PLACEHOLDER',`${pagesObj} 0 R`);
      const catalogObj=addObject(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
      let pdf='%PDF-1.4\n%PDFJS\n';
      const offsets=[0];
      for(let i=0;i<objects.length;i++){offsets.push(pdf.length); pdf += `${i+1} 0 obj\n${objects[i]}\nendobj\n`;}
      const xrefOffset=pdf.length;
      pdf += `xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
      for(let i=1;i<=objects.length;i++) pdf += `${String(offsets[i]).padStart(10,'0')} 00000 n \n`;
      pdf += `trailer\n<< /Size ${objects.length+1} /Root ${catalogObj} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
      return btoa(pdf);
    }
    
    function parseStudyFilter(text, prefix) {
      const raw = String(text || '').trim();
      const m = raw.match(new RegExp(`^${prefix}\s*:\s*(.+)$`, 'i'));
      return m ? m[1].trim() : '';
    }
    
    function filterStudySessions(sessions, text) {
      const topic = parseStudyFilter(text, 'topic');
      const dateRaw = parseStudyFilter(text, 'date');
      let result = sessions;
      if (topic) result = result.filter(s => String(s?.title || '').trim().toLowerCase() === topic.toLowerCase());
      if (dateRaw) result = result.filter(s => s.date === dateRaw);
      return result;
    }

    return { displayStudyDate, studySessionText, studySessionTopics, buildStudySessionsPdf, parseStudyFilter, filterStudySessions };
  }

  global.BLBStudySessionExport = { createStudySessionExportHelpers };
})(globalThis);