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
    const requested=new Map();
    const wordingById=new Map();
    for (const id of requestedVerseIds || []) {
      const [book,chapter,verse]=String(id).split(':').map(Number);
      if (!Number.isInteger(book) || !Number.isInteger(chapter) || !Number.isInteger(verse)) continue;
      requested.set(book*1000000 + chapter*1000 + verse, String(id));
    }
    if (!requested.size) return wordingById;
    // Retain only wording for verses matched in this selection. A full 31,102-
    // entry Map duplicates the original-case corpus's lookup structure and
    // needlessly raises peak memory on large selections in MV3 workers.
    // Scan the compact ordered array once and stop as soon as every requested
    // verse has been found. This avoids per-ID binary-search parsing overhead
    // while keeping the retained lookup proportional to the current selection.
    for (const entry of source) {
      if (!entry) continue;
      const key=entry[0]*1000000 + entry[1]*1000 + entry[2];
      const id=requested.get(key);
      if (id === undefined) continue;
      wordingById.set(id,entry);
      if (wordingById.size === requested.size) break;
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

  async function qualifyCriteriaTerms(terms, kjvVerses, wordVerseIndex = null) {
    const indexedContext = createIndexedRelevanceContext(kjvVerses, wordVerseIndex);
    const qualified = [];
    for (const rawTerm of Array.isArray(terms) ? terms : []) {
      const term = words(rawTerm).join(' ');
      if (!term || qualified.some(item => item.term === term)) continue;
      const relevance = await validateKjvRelevance(term, kjvVerses, indexedContext);
      if (!relevance || words(relevance.text).join(' ') !== term) continue;
      if (!relevance.verses.length) continue;
      // Criteria qualification is independent of MultiVerse coverage. A verse
      // may legitimately appear in both result paths; neither path suppresses
      // matches discovered by the other.
      qualified.push({term, matchingVerses:relevance.verses});
    }
    return qualified;
  }

  async function discoverGenericClauseCandidates(residualText, kjvVerses, wordVerseIndex = null) {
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
    const separatorValidationCache=new Map();
    const byQuery=new Map();
    const diagnosticMatchesByQuery=new Map();
    const unitEvaluations=[];
    let evaluatedPhraseCount=0, rawCandidateCount=0, exactKjvMatchCount=0, separatorExpansionCount=0;

    const addCandidate=(phrase,unit,index,kind,relevance)=>{
      if(!relevance?.verses?.length) return;
      const criteriaQuery='"'+relevance.text+'"';
      if(!diagnosticMatchesByQuery.has(criteriaQuery)) {
        diagnosticMatchesByQuery.set(criteriaQuery,{multiVerse:relevance.verses.length>1});
      }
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
      const sourceText=String(unit||'').replace(/’/g,"'");
      const sourceTokenRanges=[];
      const sourceTokenPattern=/[a-z0-9'-]+/gi;
      let sourceTokenMatch;
      while((sourceTokenMatch=sourceTokenPattern.exec(sourceText))) {
        sourceTokenRanges.push({
          start:sourceTokenMatch.index,
          end:sourceTokenMatch.index+sourceTokenMatch[0].length
        });
      }
      const hasClauseSeparator=gap=>/[,;:]|\b(?:and|or)\b/i.test(gap);
      const hasClauseBoundaryAtStart=index=>{
        if(index<=0 || index>=sourceTokenRanges.length) return false;
        const gap=sourceText.slice(sourceTokenRanges[index-1].end,sourceTokenRanges[index].start);
        return hasClauseSeparator(gap) || sourceWords[index-1]==='and' || sourceWords[index-1]==='or';
      };
      const hasClauseBoundaryAtEnd=index=>{
        if(index<=0 || index>=sourceTokenRanges.length) return false;
        const gap=sourceText.slice(sourceTokenRanges[index-1].end,sourceTokenRanges[index].start);
        return hasClauseSeparator(gap) || sourceWords[index]==='and' || sourceWords[index]==='or';
      };
      // Count source bigrams examined, independently of whether any exact KJV
      // phrase is found. This keeps evaluation diagnostics meaningful for a
      // genuine zero-match result.
      evaluatedPhraseCount+=sourceWords.length-1;
      // Keep only the longest exact span beginning at each source occurrence.
      // Shorter spans at the same occurrence are embedded subphrases and must
      // not be emitted; equal-length matches merge every supporting verse.
      const foundByStart=new Map();
      const addFoundSpan=(text,start,end,verse)=>{
        let item=foundByStart.get(start);
        if(item && end<item.end) return;
        if(!item || end>item.end) {
          item={text,start,end,verses:[],verseIds:new Set()};
          foundByStart.set(start,item);
        }
        if(item.text!==text) return;
        const id=String(verse[0])+':'+String(verse[1])+':'+String(verse[2]);
        if(!item.verseIds.has(id)) {
          item.verseIds.add(id);
          item.verses.push({id,book:verse[0],chapter:verse[1],verse:verse[2]});
        }
      };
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
          // Group identical bounded contexts, but retain every source offset.
          // The representative accelerates matching; all offsets preserve occurrence identity.
          const contextStart=Math.max(0,sourceStart-maxVerseWordCount);
          const contextEnd=Math.min(sourceWords.length,sourceStart+maxVerseWordCount+2);
          const contextSignature=(sourceStart-contextStart)+separator+sourceWords.slice(contextStart,contextEnd).join(separator);
          let starts=distinctStarts.get(contextSignature);
          if(!starts) {starts=[];distinctStarts.set(contextSignature,starts);}
          starts.push(sourceStart);
        }
        const verseWordsCache=new Map();
        // Aggregate matching verses once per distinct source context/span.
        // Expanding every source occurrence for every matching verse creates a
        // large Cartesian product for repeated common bigrams (e.g. long pasted
        // selections). Keep the occurrence coordinates grouped until the
        // maximal span for each occurrence is known.
        const groupedMatches=new Map();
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
            for(const [contextSignature,sourceStarts] of distinctStarts) {
              if((++cooperativeWork & 2047)===0) await yieldToBackgroundEvents();
              const representative=sourceStarts[0];
              let left=0;
              while(representative-left-1>=0 && verseStart-left-1>=0 &&
                sourceWords[representative-left-1]===verseWords[verseStart-left-1]) left++;
              let right=2;
              while(representative+right<sourceWords.length && verseStart+right<verseWords.length &&
                sourceWords[representative+right]===verseWords[verseStart+right]) right++;
              const text=sourceWords.slice(representative-left,representative+right).join(' ');
              const groupKey=key+separator+contextSignature+separator+left+':'+right+':'+text;
              let group=groupedMatches.get(groupKey);
              if(!group) {
                group={text,left,right,sourceStarts,verses:new Map()};
                groupedMatches.set(groupKey,group);
              }
              const id=String(verse[0])+':'+String(verse[1])+':'+String(verse[2]);
              if(!group.verses.has(id)) group.verses.set(id,verse);
            }
          }
        }

        // For each absolute source start, retain the longest span and merge
        // verses only from groups that support that exact span. The later
        // ordered sweep still preserves overlapping phrases that extend past
        // an earlier phrase's end.
        const bestGroupsByStart=new Map();
        for(const group of groupedMatches.values()) {
          for(const sourceStart of group.sourceStarts) {
            const start=sourceStart-group.left;
            const end=sourceStart+group.right;
            let best=bestGroupsByStart.get(start);
            if(!best || end>best.end) {
              best={start,end,text:group.text,groups:[group]};
              bestGroupsByStart.set(start,best);
            } else if(end===best.end && best.text===group.text) {
              best.groups.push(group);
            }
          }
        }
        for(const best of bestGroupsByStart.values()) {
          const item={text:best.text,start:best.start,end:best.end,verses:[],verseIds:new Set()};
          for(const group of best.groups) {
            for(const verse of group.verses.values()) {
              const id=String(verse[0])+':'+String(verse[1])+':'+String(verse[2]);
              if(item.verseIds.has(id)) continue;
              item.verseIds.add(id);
              item.verses.push({id,book:verse[0],chapter:verse[1],verse:verse[2]});
            }
          }
          if(item.verses.length) foundByStart.set(item.start,item);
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
              addFoundSpan(text,sourceStart,sourceStart+length,verse);
            }
          }
        }
      }

      // The compact bigram-position index is an accelerator. If it produces
      // no exact spans for this unit, fall back to the canonical corpus scan.
      // This protects short residual selections from incomplete/stale index
      // postings without imposing a corpus scan on ordinary successful units.
      if(indexedContext && foundByStart.size===0) {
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
              addFoundSpan(text,sourceStart,sourceStart+length,verse);
            }
          }
        }
      }
      const orderedSpans=[...foundByStart.values()].sort((a,b)=>
        a.start-b.start || b.end-a.end || a.text.localeCompare(b.text)
      );
      // A shorter exact KJV phrase must not be manufactured from a source
      // occurrence already covered by a longer exact phrase. Sweep by source
      // start and retain the greatest end seen; this is O(n log n), not an
      // all-pairs containment scan on long selections.
      const maximal=[];
      let greatestEnd=-1;
      for(const span of orderedSpans) {
        // A phrase that begins after a source clause separator is an
        // independent occurrence. A separator after the phrase is not enough:
        // it must not preserve an embedded tail such as "of God" from
        // "the sons of God;".
        const hasIndependentClauseBoundary = hasClauseBoundaryAtStart(span.start);
        if(!hasIndependentClauseBoundary && span.end<=greatestEnd) continue;
        maximal.push(span);
        greatestEnd=Math.max(greatestEnd,span.end);
      }
      return maximal.map(({verseIds,...span})=>span);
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
      // Recreate source-unit boundary checks in this scope. The matching-span
      // helper has its own local closures; separator filtering must not rely
      // on those inaccessible bindings.
      const boundarySourceText=String(unit||'').replace(/’/g,"'");
      const boundarySourceWords=words(unit);
      const boundarySourceTokenRanges=[];
      const boundarySourceTokenPattern=/[a-z0-9'-]+/gi;
      let boundaryTokenMatch;
      while((boundaryTokenMatch=boundarySourceTokenPattern.exec(boundarySourceText))) {
        boundarySourceTokenRanges.push({
          start:boundaryTokenMatch.index,
          end:boundaryTokenMatch.index+boundaryTokenMatch[0].length
        });
      }
      const hasClauseSeparator=gap=>/[,;:]|\b(?:and|or)\b/i.test(gap);
      const hasClauseBoundaryAtStart=index=>{
        if(index<=0 || index>=boundarySourceTokenRanges.length) return false;
        const gap=boundarySourceText.slice(boundarySourceTokenRanges[index-1].end,boundarySourceTokenRanges[index].start);
        return hasClauseSeparator(gap) || boundarySourceWords[index-1]==='and' || boundarySourceWords[index-1]==='or';
      };
      const hasClauseBoundaryAtEnd=index=>{
        if(index<=0 || index>=boundarySourceTokenRanges.length) return false;
        const gap=boundarySourceText.slice(boundarySourceTokenRanges[index-1].end,boundarySourceTokenRanges[index].start);
        return hasClauseSeparator(gap) || boundarySourceWords[index]==='and' || boundarySourceWords[index]==='or';
      };
      const separatorClauses=new Set();
      const spanStarts=[],greatestEndsByStart=[];
      let greatestSpanEnd=-1;
      for(const span of spans) {
        greatestSpanEnd=Math.max(greatestSpanEnd,span.end);
        spanStarts.push(span.start);
        greatestEndsByStart.push(greatestSpanEnd);
      }
      const isContainedByLongerSpan=(start,end)=>{
        // A punctuation/conjunction boundary marks an independent clause even
        // when its token range lies inside a longer normalized phrase.
        if(hasClauseBoundaryAtStart(start) || hasClauseBoundaryAtEnd(end)) return false;
        let low=0,high=spanStarts.length;
        while(low<high) {
          const middle=(low+high)>>1;
          if(spanStarts[middle]<start) low=middle+1;
          else high=middle;
        }
        // Any earlier-starting span that reaches this end contains the
        // occurrence, including a suffix with the same end coordinate.
        if(low>0 && greatestEndsByStart[low-1]>=end) return true;
        // Spans are sorted by descending end for equal starts, so the first
        // span at this start is the longest same-start containment candidate.
        return low<spanStarts.length && spanStarts[low]===start && spans[low].end>end;
      };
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
          if(!isContainedByLongerSpan(occurrence.start,occurrence.end)) {
            separatorClauses.add(occurrence.text);
          }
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
      // Criteria candidates are never rejected because their verses also occur
      // in MultiVerse. Keep this zero-valued field for diagnostics consumers.
      rejectedByMultiVerseCoverageCount:0,
      // "Discovered" counts usable candidate phrases after exact KJV matching.
      // evaluatedClauseCount/rawCandidateCount preserve the number of maximal
      // occurrence spans inspected during extraction.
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
