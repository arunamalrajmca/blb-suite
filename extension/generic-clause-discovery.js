(function(root) {
  const words = value => String(value || '').toLowerCase().replace(/’/g,"'").replace(/[^a-z0-9'-]+/g,' ').replace(/\s+/g,' ').trim().split(/\s+/).filter(Boolean);
  // The caller supplies residual prose after its existing reference and cited-verse
  // handling. This module never parses, removes, or loads Bible references.
  // Each remaining period advances to the next sentence; processing never stops at the first one.
  const sentenceUnits = value => String(value || '').trim().split(/(?:\r?\n)+|\.\s+/).map(x=>x.trim().replace(/[.!;:]+$/,'').trim()).filter(Boolean);
  let normalizedKjvVerses=null;
  const yieldToBackgroundEvents = () => new Promise(resolve => setTimeout(resolve, 0));

  async function getOriginalCaseVerseWordingById(kjvVerses, requestedVerseIds) {
    if (!Array.isArray(root.KJV_CORPUS_ORIGINAL_CASE) &&
        typeof root.ensureKjvOriginalCaseVerseCorpusLoaded === 'function') {
      await root.ensureKjvOriginalCaseVerseCorpusLoaded();
    }
    const source=Array.isArray(root.KJV_CORPUS_ORIGINAL_CASE)
      ? root.KJV_CORPUS_ORIGINAL_CASE
      : kjvVerses;
    const requested=new Set(requestedVerseIds || []);
    const wordingById=new Map();
    if (!requested.size) return wordingById;
    // Retain only wording for verses matched in this selection. A full 31,102-
    // entry Map duplicates the original-case corpus's lookup structure and
    // needlessly raises peak memory on large selections in MV3 workers.
    // The packaged KJV corpus is in canonical book/chapter/verse order.
    // Binary-search each requested verse so a long article with many source
    // units does not rescan all 31,102 entries for every unit.
    for (const id of requested) {
      const [book,chapter,verse]=id.split(':').map(Number);
      let low=0,high=source.length-1;
      while(low<=high) {
        const middle=(low+high)>>1;
        const entry=source[middle];
        const entryBook=Number(entry?.[0]);
        const entryChapter=Number(entry?.[1]);
        const entryVerse=Number(entry?.[2]);
        if(entryBook===book && entryChapter===chapter && entryVerse===verse) {
          wordingById.set(id,entry);
          break;
        }
        if(entryBook<book ||
            (entryBook===book && entryChapter<chapter) ||
            (entryBook===book && entryChapter===chapter && entryVerse<verse)) {
          low=middle+1;
        } else {
          high=middle-1;
        }
      }
    }
    return wordingById;
  }
  async function ensureNormalizedKjvVerses(kjvVerses) {
    if (normalizedKjvVerses) return normalizedKjvVerses;
    const normalized = [];
    for (let start = 0; start < kjvVerses.length; start += 256) {
      const end = Math.min(kjvVerses.length, start + 256);
      for (let index = start; index < end; index++) {
        const entry = kjvVerses[index];
        normalized.push({entry, words:words(entry?.[3])});
      }
      if (end < kjvVerses.length) await yieldToBackgroundEvents();
    }
    normalizedKjvVerses = normalized;
    return normalizedKjvVerses;
  }
  function createIndexedRelevanceContext(kjvVerses, wordVerseIndex) {
    if (!wordVerseIndex || typeof wordVerseIndex !== 'object') return null;
    const decodedWordVerseCache = new Map();
    const verseWordsCache = new Map();
    const decodeVerseIndexes = word => {
      const key = String(word || '').toLowerCase();
      if (decodedWordVerseCache.has(key)) return decodedWordVerseCache.get(key);
      const encoded = wordVerseIndex[key];
      if (!encoded) { decodedWordVerseCache.set(key, []); return []; }
      const bytes = atob(encoded);
      const indexes = [];
      let value = 0, shift = 0, previous = 0;
      for (let i = 0; i < bytes.length; i++) {
        const byte = bytes.charCodeAt(i);
        value += (byte & 127) << shift;
        if (byte & 128) { shift += 7; continue; }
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
      const entry = kjvVerses[verseIndex];
      const verseTokens = words(entry?.[3]);
      verseWordsCache.set(verseIndex, verseTokens);
      return verseTokens;
    };
    return {decodeVerseIndexes, getVerseWords};
  }

  const KJV_BIGRAM_POSITION_STRIDE = 1024;
  async function getKjvBigramVersePositionIndex(kjvVerses, sourceBigramKeys) {
    // Index only bigrams that actually occur in this selection. A corpus-wide
    // bigram map retains hundreds of thousands of keys and postings even when
    // the selected article uses only a small fraction of them. On memory-
    // constrained MV3 workers that persistent allocation can close the
    // message channel before Show on BLB responds.
    const index = new Map();
    const separator = String.fromCharCode(0);
    let maxVerseWordCount = 0;
    let postingCount = 0;
    if (!sourceBigramKeys.size) {
      index.maxVerseWordCount = 1;
      index.postingCount = 0;
      return index;
    }
    for (let verseIndex = 0; verseIndex < kjvVerses.length; verseIndex++) {
      // Tokenize one verse at a time here. Do not populate the indexed
      // relevance context's verse-word cache with the entire KJV corpus;
      // only candidate verses need to remain cached during exact comparison.
      const verseWords = words(kjvVerses[verseIndex]?.[3]);
      if (verseWords.length > maxVerseWordCount) maxVerseWordCount = verseWords.length;
      for (let position = 0; position < verseWords.length - 1; position++) {
        const key = verseWords[position] + separator + verseWords[position + 1];
        if (!sourceBigramKeys.has(key)) continue;
        let postings = index.get(key);
        if (!postings) {
          postings = [];
          index.set(key, postings);
        }
        postings.push(verseIndex * KJV_BIGRAM_POSITION_STRIDE + position);
        postingCount++;
      }
      if ((verseIndex & 255) === 255) await yieldToBackgroundEvents();
    }
    // A source match cannot extend farther than the longest KJV verse.
    // Keep lightweight counts for regression diagnostics without retaining
    // any selection wording.
    index.maxVerseWordCount = maxVerseWordCount;
    index.postingCount = postingCount;
    return index;
  }

  async function validateKjvRelevance(statement, kjvVerses, indexedContext = null) {
    const phraseWords=words(statement);
    if(phraseWords.length<2 || !Array.isArray(kjvVerses)) return null;
    if(indexedContext) {
      let anchorWord='', anchorPostings=[];
      for(const word of new Set(phraseWords)) {
        const postings=indexedContext.decodeVerseIndexes(word);
        if(postings.length && (!anchorPostings.length || postings.length<anchorPostings.length)) {
          anchorWord=word;
          anchorPostings=postings;
        }
      }
      if(!anchorPostings.length) return null;
      const anchorOffsets=[];
      for(let i=0;i<phraseWords.length;i++) if(phraseWords[i]===anchorWord) anchorOffsets.push(i);
      const verses=[];
      for(const verseIndex of anchorPostings) {
        const verse=kjvVerses[verseIndex];
        const verseWords=indexedContext.getVerseWords(verseIndex);
        if(!verse || verseWords.length<phraseWords.length) continue;
        let matched=false;
        // The posting list guarantees that the anchor word occurs in this
        // verse. Inspect only its actual positions instead of rescanning every
        // possible phrase start for every anchor offset.
        for(let position=0;position<=verseWords.length-phraseWords.length;position++) {
          for(const anchorOffset of anchorOffsets) {
            if(verseWords[position+anchorOffset]!==anchorWord) continue;
            let same=true;
            for(let offset=0;offset<phraseWords.length;offset++) {
              if(verseWords[position+offset]!==phraseWords[offset]) {same=false;break;}
            }
            if(same) {matched=true;break;}
          }
          if(matched) break;
        }
        if(matched) verses.push({id:String(verse[0])+':'+String(verse[1])+':'+String(verse[2]),book:verse[0],chapter:verse[1],verse:verse[2]});
      }
      return verses.length ? {start:0,end:phraseWords.length,length:phraseWords.length,text:phraseWords.join(' '),verses} : null;
    }
    await ensureNormalizedKjvVerses(kjvVerses);
    const verses=[];
    let inspected=0;
    for(const record of normalizedKjvVerses) {
      if(++inspected%256===0) await yieldToBackgroundEvents();
      const verseWords=record.words;
      let matched=false;
      for(let position=0;position<=verseWords.length-phraseWords.length;position++) {
        let same=true;
        for(let offset=0;offset<phraseWords.length;offset++) {
          if(verseWords[position+offset]!==phraseWords[offset]) {same=false;break;}
        }
        if(same) {matched=true;break;}
      }
      if(matched) {
        const verse=record.entry;
        verses.push({id:String(verse[0])+':'+String(verse[1])+':'+String(verse[2]),book:verse[0],chapter:verse[1],verse:verse[2]});
      }
    }
    return verses.length ? {start:0,end:phraseWords.length,length:phraseWords.length,text:phraseWords.join(' '),verses} : null;
  }

  function getExcludedVerseIds(kjvVerses, excludedVerseRefs = []) {
    const ids = new Set();
    const rangesByChapter = new Map();
    for (const ref of Array.isArray(excludedVerseRefs) ? excludedVerseRefs : []) {
      const book = Number(ref?.bookNumber);
      const chapter = Number(ref?.chapter);
      const from = ref?.from == null ? 1 : Number(ref.from);
      const to = ref?.to == null ? (ref?.from == null ? Number.MAX_SAFE_INTEGER : from) : Number(ref.to);
      if (!Number.isInteger(book) || !Number.isInteger(chapter) ||
          !Number.isInteger(from) || !(Number.isInteger(to) || to === Number.MAX_SAFE_INTEGER)) continue;
      // KJV chapter numbers are all below 1000, so this numeric composite key
      // is collision-free for the canonical book/chapter pair.
      const key = book * 1000 + chapter;
      let ranges = rangesByChapter.get(key);
      if (!ranges) {
        ranges = [];
        rangesByChapter.set(key, ranges);
      }
      ranges.push([from, to]);
    }
    if (!rangesByChapter.size) return ids;
    // Scan the corpus once rather than rescanning all 31,102 verses for every
    // MultiVerse reference. The numeric key avoids per-verse string allocation.
    for (const verse of kjvVerses) {
      const ranges = rangesByChapter.get(Number(verse?.[0]) * 1000 + Number(verse?.[1]));
      if (!ranges) continue;
      const verseNumber = Number(verse?.[2]);
      for (const [from, to] of ranges) {
        if (verseNumber >= from && verseNumber <= to) {
          ids.add(String(verse[0])+':'+String(verse[1])+':'+String(verse[2]));
          break;
        }
      }
    }
    return ids;
  }

  async function qualifyCriteriaTerms(terms, kjvVerses, wordVerseIndex = null, excludedVerseRefs = []) {
    const indexedContext = createIndexedRelevanceContext(kjvVerses, wordVerseIndex);
    const excludedIds = getExcludedVerseIds(kjvVerses, excludedVerseRefs);
    const qualified = [];
    for (const rawTerm of Array.isArray(terms) ? terms : []) {
      const term = words(rawTerm).join(' ');
      if (!term || qualified.some(item => item.term === term)) continue;
      const relevance = await validateKjvRelevance(term, kjvVerses, indexedContext);
      if (!relevance || words(relevance.text).join(' ') !== term) continue;
      const matchingVerseIds = relevance.verses.map(verse => verse.id);
      // Reject only when every exact KJV match is already represented in
      // MultiVerse. A single uncovered match is still useful Criteria material;
      // partially overlapping multi-hit results also remain eligible.
      if (!matchingVerseIds.length || matchingVerseIds.every(id => excludedIds.has(id))) continue;
      qualified.push({term, matchingVerses:relevance.verses});
    }
    return qualified;
  }

  async function discoverGenericClauseCandidates(residualText, kjvVerses, wordVerseIndex = null, excludedVerseRefs = []) {
    const source=String(residualText||'').trim();
    if(!source || !Array.isArray(kjvVerses)) return {source,units:[],unitEvaluations:[],candidates:[],diagnostics:{ready:false}};
    normalizedKjvVerses=null;
    const units=sentenceUnits(source);
    const sourceBigramKeys=new Set();
    const separator=String.fromCharCode(0);
    for(const unit of units) {
      const sourceWords=words(unit);
      for(let position=0;position<sourceWords.length-1;position++) {
        sourceBigramKeys.add(sourceWords[position]+separator+sourceWords[position+1]);
      }
    }
    const indexedContext=createIndexedRelevanceContext(kjvVerses,wordVerseIndex);
    const indexedBigramPositionIndex=indexedContext
      ? await getKjvBigramVersePositionIndex(kjvVerses,sourceBigramKeys)
      : null;
    const excludedVerseIds=getExcludedVerseIds(kjvVerses,excludedVerseRefs);
    const separatorValidationCache=new Map();
    const byQuery=new Map();
    const diagnosticMatchesByQuery=new Map();
    const unitEvaluations=[];
    let evaluatedPhraseCount=0, rawCandidateCount=0, exactKjvMatchCount=0, separatorExpansionCount=0;

    const addCandidate=(phrase,unit,index,kind,relevance)=>{
      if(!relevance?.verses?.length) return;
      const criteriaQuery='"'+relevance.text+'"';
      // Record exact KJV relevance before MultiVerse coverage filtering so
      // diagnostics distinguish "no KJV match" from "all matches covered".
      if(!diagnosticMatchesByQuery.has(criteriaQuery)) {
        const fullyCovered=relevance.verses.every(verse=>excludedVerseIds.has(verse.id));
        diagnosticMatchesByQuery.set(criteriaQuery,{
          multiVerse:relevance.verses.length>1,
          rejectedByMultiVerseCoverage:relevance.verses.length>1 && fullyCovered
        });
      }
      if(relevance.verses.every(verse=>excludedVerseIds.has(verse.id))) return;
      const existing=byQuery.get(criteriaQuery);
      if(existing) {
        for(const verse of relevance.verses) if(!existing.matchingVerses.some(item=>item.id===verse.id)) existing.matchingVerses.push(verse);
        existing.sourceCandidates.push({phrase,sourceUnit:unit,sourceUnitIndex:index,kind});
        return;
      }
      byQuery.set(criteriaQuery,{
        phrase:relevance.text,sourceUnit:unit,sourceUnitIndex:index,clauseKind:kind,
        wordCount:words(relevance.text).length,contentWordCount:null,criteriaQuery,
        matchingVerses:relevance.verses.slice(),
        sourceCandidates:[{phrase,sourceUnit:unit,sourceUnitIndex:index,kind}],
        qualityReasons:[
          'candidate is an exact contiguous multiword KJV phrase',
          'no grammar, stop-word, content-word-density, or coverage threshold is applied',
          'all matching KJV verses are retained'
        ]
      });
    };

    // Return the maximal contiguous KJV spans found inside the source unit.
    // Each span is retained whole; shorter phrases are not generated by
    // arbitrary n-gram pruning.
    async function findMatchingSpans(unit) {
      const sourceWords=words(unit);
      if(sourceWords.length<2) return [];
      // Count source bigrams examined, independently of whether any exact KJV
      // phrase is found. This keeps evaluation diagnostics meaningful for a
      // genuine zero-match result.
      evaluatedPhraseCount+=sourceWords.length-1;
      const found=new Map();
      if(indexedContext) {
        // Index source bigrams once. Their posting intersections identify the
        // verses worth inspecting; each such verse is then scanned only once,
        // regardless of how many source bigrams occur in it.
        // Expand each source-context/KJV-posting pair directly into the
        // deduplicated result map. The former implementation first copied every
        // pair into sourceBigramStartsByVerse arrays, retaining the full
        // Cartesian product in memory before doing the exact word comparison.
        // Long selections with common bigrams could therefore exhaust the MV3
        // service worker even though the loop cooperatively yielded.
        let cooperativeWork=0;
        const separator=String.fromCharCode(0);
        const maxVerseWordCount=indexedBigramPositionIndex.maxVerseWordCount || 1;
        const distinctSourceStartsByBigram=new Map();
        for(let sourceStart=0;sourceStart<sourceWords.length-1;sourceStart++) {
          if((++cooperativeWork & 2047)===0) await yieldToBackgroundEvents();
          const key=sourceWords[sourceStart]+separator+sourceWords[sourceStart+1];
          let distinctStarts=distinctSourceStartsByBigram.get(key);
          if(!distinctStarts) {
            distinctStarts=new Map();
            distinctSourceStartsByBigram.set(key,distinctStarts);
          }
          // Positions with the same surrounding window cannot produce
          // different maximal phrase matches; keep one representative.
          const contextStart=Math.max(0,sourceStart-maxVerseWordCount);
          const contextEnd=Math.min(sourceWords.length,sourceStart+maxVerseWordCount+2);
          const contextSignature=sourceWords.slice(contextStart,contextEnd).join(separator);
          if(!distinctStarts.has(contextSignature)) distinctStarts.set(contextSignature,sourceStart);
        }
        const verseWordsCache=new Map();
        for(const [key,distinctStarts] of distinctSourceStartsByBigram) {
          const postings=indexedBigramPositionIndex.get(key)||[];
          for(const encodedPosition of postings) {
            if((++cooperativeWork & 2047)===0) await yieldToBackgroundEvents();
            const verseIndex=Math.floor(encodedPosition/KJV_BIGRAM_POSITION_STRIDE);
            const verseStart=encodedPosition-verseIndex*KJV_BIGRAM_POSITION_STRIDE;
            const verse=kjvVerses[verseIndex];
            if(!verse) continue;
            let verseWords=verseWordsCache.get(verseIndex);
            if(!verseWords) {
              verseWords=indexedContext.getVerseWords(verseIndex);
              verseWordsCache.set(verseIndex,verseWords);
            }
            for(const sourceStart of distinctStarts.values()) {
              if((++cooperativeWork & 2047)===0) await yieldToBackgroundEvents();
              let left=0;
              while(sourceStart-left-1>=0 && verseStart-left-1>=0 &&
                sourceWords[sourceStart-left-1]===verseWords[verseStart-left-1]) left++;
              let right=2;
              while(sourceStart+right<sourceWords.length && verseStart+right<verseWords.length &&
                sourceWords[sourceStart+right]===verseWords[verseStart+right]) right++;
              const text=sourceWords.slice(sourceStart-left,sourceStart+right).join(' ');
              let item=found.get(text);
              if(!item) {item={text,start:sourceStart-left,end:sourceStart+right,verses:[],verseIds:new Set()};found.set(text,item);}
              const id=String(verse[0])+':'+String(verse[1])+':'+String(verse[2]);
              if(!item.verseIds.has(id)) {item.verseIds.add(id);item.verses.push({id,book:verse[0],chapter:verse[1],verse:verse[2]});}
            }
          }
        }

      } else {
        await ensureNormalizedKjvVerses(kjvVerses);
        let inspected=0;
        for(const record of normalizedKjvVerses) {
          if(++inspected%256===0) await yieldToBackgroundEvents();
          const verseWords=record.words, verse=record.entry;
          for(let sourceStart=0;sourceStart<sourceWords.length;sourceStart++) {
            for(let verseStart=0;verseStart<verseWords.length;verseStart++) {
              if(sourceWords[sourceStart]!==verseWords[verseStart]) continue;
              let length=0;
              while(sourceStart+length<sourceWords.length && verseStart+length<verseWords.length &&
                sourceWords[sourceStart+length]===verseWords[verseStart+length]) length++;
              if(length<2) continue;
              const text=sourceWords.slice(sourceStart,sourceStart+length).join(' ');
              let item=found.get(text);
              if(!item) {item={text,start:sourceStart,end:sourceStart+length,verses:[]};found.set(text,item);}
              const id=String(verse[0])+':'+String(verse[1])+':'+String(verse[2]);
              if(!item.verses.some(value=>value.id===id)) item.verses.push({id,book:verse[0],chapter:verse[1],verse:verse[2]});
            }
          }
        }
      }

      // The compact bigram-position index is an accelerator. If it produces
      // no exact spans for this unit, fall back to the canonical corpus scan.
      // This protects short residual selections from incomplete/stale index
      // postings without imposing a corpus scan on ordinary successful units.
      if(indexedContext && found.size===0) {
        await ensureNormalizedKjvVerses(kjvVerses);
        let inspected=0;
        for(const record of normalizedKjvVerses) {
          if(++inspected%256===0) await yieldToBackgroundEvents();
          const verseWords=record.words, verse=record.entry;
          for(let sourceStart=0;sourceStart<sourceWords.length;sourceStart++) {
            for(let verseStart=0;verseStart<verseWords.length;verseStart++) {
              if(sourceWords[sourceStart]!==verseWords[verseStart]) continue;
              let length=0;
              while(sourceStart+length<sourceWords.length && verseStart+length<verseWords.length &&
                sourceWords[sourceStart+length]===verseWords[verseStart+length]) length++;
              if(length<2) continue;
              const text=sourceWords.slice(sourceStart,sourceStart+length).join(' ');
              let item=found.get(text);
              if(!item) {item={text,start:sourceStart,end:sourceStart+length,verses:[]};found.set(text,item);}
              const id=String(verse[0])+':'+String(verse[1])+':'+String(verse[2]);
              if(!item.verses.some(value=>value.id===id)) item.verses.push({id,book:verse[0],chapter:verse[1],verse:verse[2]});
            }
          }
        }
      }
      return [...found.values()];
    }

    // A separator creates additional clause candidates only when it occurs
    // in the actual KJV verse wording. It never replaces the full matched span.
    function verseDelimitedClauses(verseText, sourceUnit) {
      const sourceWords=words(sourceUnit);
      const sourcePositionsByWord=new Map();
      for(let sourceStart=0;sourceStart<sourceWords.length;sourceStart++) {
        let positions=sourcePositionsByWord.get(sourceWords[sourceStart]);
        if(!positions) {positions=[];sourcePositionsByWord.set(sourceWords[sourceStart],positions);}
        positions.push(sourceStart);
      }
      const segments=String(verseText||'').split(/[.,;:]|\b(?:and|or)\b/gi).map(words).filter(part=>part.length>=2);
      const occurrences=[];
      for(const segment of segments) {
        const sourceStarts=sourcePositionsByWord.get(segment[0])||[];
        for(const sourceStart of sourceStarts) {
          if(sourceStart+segment.length>sourceWords.length) continue;
          let matches=true;
          for(let offset=0;offset<segment.length;offset++) {
            if(sourceWords[sourceStart+offset]!==segment[offset]) {
              matches=false;
              break;
            }
          }
          if(matches) occurrences.push({text:segment.join(' '),start:sourceStart,end:sourceStart+segment.length});
        }
      }
      return occurrences;
    }

    for(let index=0;index<units.length;index++) {
      const unit=units[index];
      const discoveredSpans=await findMatchingSpans(unit);
      rawCandidateCount+=discoveredSpans.length;
      // Keep every exact KJV span. A source occurrence may legitimately
      // participate in more than one independently valid phrase or clause.
      const spans=discoveredSpans.slice().sort((a,b)=>
        a.start-b.start||a.end-b.end||a.text.localeCompare(b.text)
      );
      const evaluations=[];
      // A verse can contain several overlapping source spans. Separator
      // expansion depends on the verse wording and source unit, not on how
      // many spans happened to discover that verse. Collect verse IDs first
      // so each verse is expanded exactly once per source unit.
      const matchedVerses=new Map();
      for(const span of spans) {
        exactKjvMatchCount++;
        const relevance={text:span.text,length:words(span.text).length,verses:span.verses};
        addCandidate(span.text,unit,index,'complete-kjv-span',relevance);
        evaluations.push({text:span.text,kind:'complete-kjv-span',grammaticality:{accepted:null,reason:'not-used'},searchability:{searchable:true,matchingVerseCount:span.verses.length}});
        for(const verseMatch of span.verses) {
          if(!matchedVerses.has(verseMatch.id)) matchedVerses.set(verseMatch.id,verseMatch);
        }
      }
      // Discover all separator clauses before validating. This deduplicates
      // clauses across verses and overlapping spans, avoiding repeated index
      // lookups and full KJV relevance scans for identical wording.
      const separatorClauses=new Set();
      if(matchedVerses.size) {
        // The relevance corpus is punctuation-normalized for compact indexing.
        // Separator expansion must use the authoritative KJV verse wording,
        // which retains commas, semicolons, colons, and conjunctions.
        const verseWordingById=await getOriginalCaseVerseWordingById(kjvVerses,matchedVerses.keys());
        const separatorOccurrences=[];
        for(const verseMatch of matchedVerses.values()) {
          const verseEntry=verseWordingById.get(verseMatch.id);
          separatorOccurrences.push(...verseDelimitedClauses(verseEntry?.[3],unit));
        }
        // Keep all independently validated separator clauses. Overlapping
        // source positions are not exclusive: the same occurrence can support
        // multiple distinct exact KJV clauses.
        for(const occurrence of separatorOccurrences) {
          separatorClauses.add(occurrence.text);
        }
      }
      separatorExpansionCount+=separatorClauses.size;
      for(const clause of separatorClauses) {
        let clauseMatch=separatorValidationCache.get(clause);
        if(clauseMatch===undefined) {
          clauseMatch=await validateKjvRelevance(clause,kjvVerses,indexedContext);
          // Separator extraction already proves this exact clause occurs in
          // an authoritative KJV verse. If the compact index misses it, use
          // the exhaustive corpus matcher rather than silently dropping it.
          if(!clauseMatch) clauseMatch=await validateKjvRelevance(clause,kjvVerses,null);
          separatorValidationCache.set(clause,clauseMatch||null);
        }
        if(!clauseMatch) continue;
        addCandidate(clause,unit,index,'kjv-separator-clause',clauseMatch);
      }
      unitEvaluations.push({sentence:unit,evaluations});
    }
    const candidates=[...byQuery.values()];
    const diagnostics={
      ready:true,sentenceCount:units.length,evaluatedClauseCount:evaluatedPhraseCount,
      grammaticalClauseCount:0,kjvRelevantClauseCount:exactKjvMatchCount,
      singleVerseMatchCount:candidates.filter(item=>item.matchingVerses.length===1).length,
      multiVerseClauseCount:[...diagnosticMatchesByQuery.values()].filter(item=>item.multiVerse).length,
      rejectedByMultiVerseCoverageCount:[...diagnosticMatchesByQuery.values()].filter(item=>item.rejectedByMultiVerseCoverage).length,
      // "Discovered" counts usable candidate phrases after exact-match and
      // MultiVerse-coverage filtering. evaluatedClauseCount/rawCandidateCount
      // preserve the number of maximal spans inspected during extraction.
      discoveredClauseCount:candidates.length,
      rawCandidateCount,retainedClauseCount:candidates.length,
      candidateCount:candidates.length,separatorExpansionCount,
      sourceBigramCount:sourceBigramKeys.size,
      indexedBigramCount:indexedBigramPositionIndex?.size || 0,
      indexedBigramPostingCount:indexedBigramPositionIndex?.postingCount || 0
    };
    if(!candidates.length) console.info('[KJV-ST] Generic clause discovery found no retained clauses.',diagnostics);
    return {source,units,unitEvaluations,candidates,diagnostics};
  }
  root.BLBGenericClauseDiscovery = {discoverGenericClauseCandidates, qualifyCriteriaTerms};
})(globalThis);
