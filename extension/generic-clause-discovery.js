(function(root) {
  const stop = new Set(('a an and are as at be been but by for from had has have he her him his i if in into is it me my nor not of on or our she that the their them then there these they this those thou thy to was we were which who whom with ye you your unto upon when where while whose shall should would could will can may might must do does did done being am art hath doth said saith say says came come go went goeth pass maketh made').split(' '));
  const words = value => String(value || '').toLowerCase().replace(/’/g,"'").replace(/[^a-z0-9'-]+/g,' ').replace(/\s+/g,' ').trim().split(/\s+/).filter(Boolean);
  const contentWordCount = tokens => tokens.filter(word=>!stop.has(word)).length;
  // The caller supplies residual prose after its existing reference and cited-verse
  // handling. This module never parses, removes, or loads Bible references.
  // Each remaining period advances to the next sentence; processing never stops at the first one.
  const sentenceUnits = value => String(value || '').trim().split(/(?:\r?\n)+|\.\s+/).map(x=>x.trim().replace(/[.!;:]+$/,'').trim()).filter(Boolean);

  // Assess grammatical form, not semantic sense or sentence completeness.
  // Clauses and well-formed phrases may be useful candidates even when they
  // do not express a complete or sensible thought. This is a lightweight
  // structural heuristic, not a full grammar parser.
  function assessGrammaticalForm(statement) {
    const source=String(statement||'').trim().replace(/[.!?]+$/,'').trim();
    const tokens=words(source);
    if(!tokens.length) return {accepted:false,reason:'empty-construction'};
    const auxiliaries=new Set(['am','are','is','was','were','be','been','being','hath','has','have','had','do','does','did','doth','shall','should','will','would','can','could','may','might','must']);
    const subjectPronouns=new Set(['i','we','you','he','she','they','ye','thou','who','what']);
    const knownLexicalVerbs=new Set(['abide','ask','believe','come','consider','depart','fear','follow','forgive','give','go','hear','hold','keep','know','let','look','love','make','pray','rejoice','remember','repent','seek','serve','speak','take','trust','watch','work']);
    const prepositions=new Set(['about','above','across','after','against','among','around','at','before','behind','below','beneath','beside','between','beyond','by','despite','during','from','in','inside','into','near','of','off','on','onto','out','outside','over','through','throughout','to','toward','under','until','unto','upon','with','within','without']);
    const determiners=new Set(['a','an','the','this','that','these','those','my','your','his','her','its','our','their']);
    // Only unmistakably dangling coordinators/determiners are rejected here.
    // Do not reject a construction merely because it ends in an auxiliary
    // ("God is") or a stranded preposition in a grammatical relative clause
    // ("the man I spoke to").
    const danglingWords=new Set(['a','an','the','and','but','or','nor','yet']);
    if(danglingWords.has(tokens[tokens.length-1])) return {accepted:false,reason:'dangling-structural-word'};
    // Reject a finite copula/auxiliary placed after an already expressed lexical
    // predicate (e.g. “God love is” or “Love God is”). This is a narrow word-order
    // guard, not a semantic judgement or a general-purpose grammar parser.
    const laterAuxiliaryIndex=tokens.findIndex((word,index)=>index>0 && auxiliaries.has(word));
    // Common KJV verb forms also function as nouns (notably "love" and
    // "work"). A lexical-looking word immediately governed by a determiner
    // or preposition is nominal in constructions such as "the love of God
    // is shed abroad" and must not be treated as a misplaced predicate.
    const isLikelyNominalUse=index=>index>0 &&
      (determiners.has(tokens[index-1]) || prepositions.has(tokens[index-1]));
    const earlierLexicalVerbIndex=tokens.findIndex((word,index)=>
      index>0 && knownLexicalVerbs.has(word) && !isLikelyNominalUse(index)
    );
    const relativeMarkerBeforeAuxiliary=tokens.slice(1,laterAuxiliaryIndex).some(word=>['who','whom','whose','which','that'].includes(word));
    if(laterAuxiliaryIndex>0 && earlierLexicalVerbIndex>=0 && earlierLexicalVerbIndex<laterAuxiliaryIndex && !relativeMarkerBeforeAuxiliary) {
      return {accepted:false,reason:'malformed-predicate-order'};
    }
    if(laterAuxiliaryIndex>0 && knownLexicalVerbs.has(tokens[0])) {
      return {accepted:false,reason:'malformed-predicate-order'};
    }

    let predicateIndex=-1,predicateType='',inverted=false;
    for(let index=0;index<tokens.length;index++) {
      const word=tokens[index];
      if(auxiliaries.has(word)) {
        const following=tokens.slice(index+1);
        const hasComplement=following.some(token=>!danglingWords.has(token) && !['and','but','or'].includes(token));
        if(hasComplement || index===tokens.length-1) {predicateIndex=index;predicateType='finite-auxiliary';break;}
      }
      if(index>0 && /(?:ed|eth|th)$/.test(word) && word.length>3) {predicateIndex=index;predicateType='inflected-lexical-verb';break;}
      if(index>0 && /s$/.test(word) && !/(?:ss|us|is)$/.test(word) && word.length>3) {predicateIndex=index;predicateType='third-person-lexical-verb';break;}
      if(index>0 && knownLexicalVerbs.has(word)) {predicateIndex=index;predicateType='lexical-verb';break;}
      if(index>0 && /ing$/.test(word) && index>1 && auxiliaries.has(tokens[index-1])) {predicateIndex=index-1;predicateType='auxiliary-progressive';break;}
    }
    if(predicateIndex<0) {
      const auxIndex=tokens.findIndex((word,index)=>index>0 && auxiliaries.has(word));
      if(auxIndex>=0 && tokens.slice(auxIndex+1).some(word=>/(?:ed|en|eth|th)$/.test(word))) {
        predicateIndex=auxIndex;predicateType='inverted-auxiliary';inverted=true;
      }
    }
    const introductoryWords=new Set(['and','but','for','yet','because','although','when','while','whereas','if','unless','since','after','before','though','once','until','lest','that']);
    const subjectStart=introductoryWords.has(tokens[0])?1:0;
    if(predicateIndex>=0 && prepositions.has(tokens[subjectStart]) && tokens.slice(predicateIndex+1).some(word=>subjectPronouns.has(word))) inverted=true;
    const hasSubjectBefore=index=>{
      const prefix=tokens.slice(subjectStart,index);
      if(!prefix.length || prepositions.has(prefix[0])) return false;
      return prefix.some(word=>subjectPronouns.has(word) || (!determiners.has(word) && !prepositions.has(word) && !['and','but','or'].includes(word)));
    };
    const hasSubjectAfter=index=>tokens.slice(index+1).some(word=>subjectPronouns.has(word) || (!determiners.has(word) && !prepositions.has(word)));
    if(tokens[0]==='that' && tokens[1]==='be' && subjectPronouns.has(tokens[2])) inverted=true;
    const isQuestion=String(statement||'').trim().endsWith('?');
    const hasSubject=predicateIndex>=0 && (hasSubjectBefore(predicateIndex) || (isQuestion && hasSubjectAfter(predicateIndex)) || (inverted && hasSubjectAfter(predicateIndex)));
    const imperative=(predicateIndex<0 && knownLexicalVerbs.has(tokens[0]) && tokens.length>1) ||
      (tokens[0]==='be' && subjectPronouns.has(tokens[1]) && tokens.length>2);
    if(predicateIndex>=0 && hasSubject) {
      // An introductory “that” introduces a content clause, not a relative clause.
      const hasRelativeMarker= tokens.slice(1,predicateIndex).some(word=>['who','whom','whose','which','that'].includes(word));
      const hasMatrixPredicate=tokens.slice(predicateIndex+1).some((word,index)=>{
        const absoluteIndex=predicateIndex+1+index;
        return auxiliaries.has(word) || (absoluteIndex>0 && /(?:ed|eth|th)$/.test(word) && word.length>3) ||
          (absoluteIndex>0 && knownLexicalVerbs.has(word));
      });
      const form=hasRelativeMarker && !hasMatrixPredicate && (determiners.has(tokens[0]) || subjectPronouns.has(tokens[0])) ? 'relative-clause-phrase' : 'clause';
      return {accepted:true,form,predicateType,wordCount:tokens.length,contentWordCount:contentWordCount(tokens)};
    }
    if(imperative) return {accepted:true,form:'verb-phrase',predicateType:'imperative',wordCount:tokens.length,contentWordCount:contentWordCount(tokens)};

    // Accept structurally plausible noun phrases and relative-clause phrases;
    // their meaning and independence are deliberately not judged here.
    const hasNounLikeHead=tokens.some((word,index)=>index>0 && !determiners.has(word) && !prepositions.has(word) && !auxiliaries.has(word) && !['and','or','but','who','which','that','whose','whom'].includes(word) && !/(?:ed|eth|th)$/.test(word));
    const beginsLikeNounPhrase=determiners.has(tokens[0]) || subjectPronouns.has(tokens[0]);
    if(beginsLikeNounPhrase && hasNounLikeHead) return {accepted:true,form:'noun-phrase',predicateType:'not-required-for-phrase',wordCount:tokens.length,contentWordCount:contentWordCount(tokens)};
    if(predicateIndex>=0 && !hasSubject) return {accepted:false,reason:'invalid-clause-subject-order'};
    return {accepted:false,reason:'unrecognized-grammatical-construction'};
  }
  // Discover the complete sentence independently. KJV data is used only as a
  // post-discovery relevance check; short complete statements are not rejected
  // merely because they contain fewer words than longer statements.
  function discoverClauseUnits(sentence) {
    const found=[{text:sentence,kind:'sentence'}];
    const introductory=/^\s*(although|because|when|while|whereas|if|unless|since|after|before|though|once|until|lest)\b/i.exec(sentence);
    if(introductory) {
      const comma=sentence.indexOf(',',introductory[0].length);
      if(comma>=0) {
        const mainClause=sentence.slice(comma+1).trim();
        if(words(mainClause).length && !found.some(item=>item.text===mainClause)) found.push({text:mainClause,kind:'main-clause'});
      }
    }
    const marker=/\b(that|because|although|when|while|whereas|if|unless|since|after|before|though|which|who|whom|whose|where|until|once|lest|for|but|yet|nor|or|and)\b/gi;
    let match;
    while((match=marker.exec(sentence))) {
      const connector=match[1].toLowerCase();
      const coordinated=/^(and|but|yet|nor|or|for)$/.test(connector);
      // A coordinator at the very start belongs to the sentence itself; it
      // does not introduce a second clause within that sentence.
      if(coordinated && match.index===0) continue;
      let text=sentence.slice(match.index+(coordinated?match[0].length:0)).trim();
      const clauseBoundary=text.search(/[,;:—–]/);
      const markerContinuation=clauseBoundary>=0 && connector==='that' &&
        /^(?:and|but|yet|nor|or)\b/i.test(text.slice(clauseBoundary+1).trim());
      if(clauseBoundary>=0 && !markerContinuation) text=text.slice(0,clauseBoundary).trim();
      const independentContinuation=/,\s*(?:and|but|yet|or|nor)\s+(?=(?:that|this|these|those|he|she|it|they|we|you|I|the|a|an|his|her|their|our)\b)/i.exec(text);
      if(independentContinuation) text=text.slice(0,independentContinuation.index).trim();
      const trailingSubordinateContinuation=/,\s*(?=(?:because|although|when|while|whereas|if|unless|since|after|before|though|until|once|lest)\b)/i.exec(text);
      if(trailingSubordinateContinuation) text=text.slice(0,trailingSubordinateContinuation.index).trim();
      if(words(text).length && !found.some(item=>item.text===text)) {
        found.push({text,kind:coordinated?'coordinated-clause':'subordinate-clause'});
      }
      if(connector==='that') {
        let contentClause=sentence.slice(match.index+match[0].length).trim();
        const contentBoundary=contentClause.search(/[,;:—–]/);
        if(contentBoundary>=0) {
          const continuation=contentClause.slice(contentBoundary+1).trim();
          const sharedPredicate=/^(?:and|but|yet|nor|or)\b/i.test(continuation);
          if(!sharedPredicate) contentClause=contentClause.slice(0,contentBoundary).trim();
        }
        const trailingSubordinateContinuation=/,\s*(?=(?:because|although|when|while|whereas|if|unless|since|after|before|though|until|once|lest)\b)/i.exec(contentClause);
        if(trailingSubordinateContinuation) contentClause=contentClause.slice(0,trailingSubordinateContinuation.index).trim();
        if(words(contentClause).length && !found.some(item=>item.text===contentClause)) {
          found.push({text:contentClause,kind:'content-clause'});
        }
      }
    }
    // Punctuation can delimit a complete clause even when no grammatical
    // marker introduces it (for example, a quotation after "the statement,"
    // or a second clause after a semicolon). Evaluate contiguous punctuation
    // spans independently, then validate their grammar and KJV relevance.
    const pieces=sentence.split(/[,;:—–]/).map(value=>value.trim()).filter(Boolean);
    for(let start=0;start<pieces.length;start++) {
      for(let end=start;end<pieces.length;end++) {
        if(start===0 && end===pieces.length-1) continue;
        const text=pieces.slice(start,end+1).join(' ').trim();
        if(!text || found.some(item=>item.text===text)) continue;
        const includesCoordinator=/\b(?:and|but|or|nor|yet|for)\b/i.test(pieces.slice(start+1,end+1).join(' '));
        found.push({text,kind:includesCoordinator?'coordinated-clause':'punctuation-delimited-clause'});
      }
    }
    return found;
  }
  let normalizedKjvVerses=null;
  const yieldToBackgroundEvents = () => new Promise(resolve => setTimeout(resolve, 0));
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
        for(const anchorOffset of anchorOffsets) {
          const verseStart=verseWords.findIndex((word,index)=>index===0 || word===anchorWord
            ? word===anchorWord && index>=anchorOffset
            : false);
          // Check every possible alignment; the anchor narrows the posting list.
          for(let position=0;position<=verseWords.length-phraseWords.length;position++) {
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
    const indexedContext=createIndexedRelevanceContext(kjvVerses,wordVerseIndex);
    const excludedVerseIds=getExcludedVerseIds(kjvVerses,excludedVerseRefs);
    const verseById=new Map(kjvVerses.map(entry=>[String(entry?.[0])+':'+String(entry?.[1])+':'+String(entry?.[2]),entry]));
    const separatorValidationCache=new Map();
    const units=sentenceUnits(source);
    const byQuery=new Map();
    const unitEvaluations=[];
    let evaluatedPhraseCount=0, exactKjvMatchCount=0, separatorExpansionCount=0;

    const addCandidate=(phrase,unit,index,kind,relevance)=>{
      if(!relevance?.verses?.length || relevance.verses.every(verse=>excludedVerseIds.has(verse.id))) return;
      const criteriaQuery='"'+relevance.text+'"';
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
      const found=new Map();
      if(indexedContext) {
        // Every exact phrase of at least two words contains a source bigram.
        // Anchor each bigram on the rarer token's verse postings, then verify
        // adjacency. This avoids unioning postings for every common source word.
        const bigrams=[];
        for(let sourceStart=0;sourceStart<sourceWords.length-1;sourceStart++) {
          const left=sourceWords[sourceStart], right=sourceWords[sourceStart+1];
          const leftPostings=indexedContext.decodeVerseIndexes(left);
          const rightPostings=indexedContext.decodeVerseIndexes(right);
          if(!leftPostings.length || !rightPostings.length) continue;
          bigrams.push({
            sourceStart,left,right,
            postings:leftPostings.length<=rightPostings.length?leftPostings:rightPostings
          });
        }
        let inspected=0;
        for(const bigram of bigrams) {
          for(const verseIndex of bigram.postings) {
            if(++inspected%1024===0 && inspected>4096) await yieldToBackgroundEvents();
            const verse=kjvVerses[verseIndex];
            if(!verse) continue;
            const verseWords=indexedContext.getVerseWords(verseIndex);
            if(verseWords.length<2) continue;
            for(let verseStart=0;verseStart<verseWords.length-1;verseStart++) {
              if(verseWords[verseStart]!==bigram.left || verseWords[verseStart+1]!==bigram.right) continue;
              let left=0;
              while(bigram.sourceStart-left-1>=0 && verseStart-left-1>=0 &&
                sourceWords[bigram.sourceStart-left-1]===verseWords[verseStart-left-1]) left++;
              let right=2;
              while(bigram.sourceStart+right<sourceWords.length && verseStart+right<verseWords.length &&
                sourceWords[bigram.sourceStart+right]===verseWords[verseStart+right]) right++;
              const text=sourceWords.slice(bigram.sourceStart-left,bigram.sourceStart+right).join(' ');
              let item=found.get(text);
              if(!item) {item={text,start:bigram.sourceStart-left,end:bigram.sourceStart+right,verses:[]};found.set(text,item);}
              const id=String(verse[0])+':'+String(verse[1])+':'+String(verse[2]);
              if(!item.verses.some(value=>value.id===id)) item.verses.push({id,book:verse[0],chapter:verse[1],verse:verse[2]});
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
      return [...found.values()];
    }

    // A separator creates additional clause candidates only when it occurs
    // in the actual KJV verse wording. It never replaces the full matched span.
    function verseDelimitedClauses(verseText, sourceUnit) {
      const sourceWords=words(sourceUnit);
      const clauses=new Set();
      const segments=String(verseText||'').split(/[,;:]|\b(?:and|or)\b/gi).map(words).filter(part=>part.length>=2);
      for(const segment of segments) {
        for(let sourceStart=0;sourceStart<sourceWords.length;sourceStart++) {
          for(let segmentStart=0;segmentStart<segment.length;segmentStart++) {
            if(sourceWords[sourceStart]!==segment[segmentStart]) continue;
            let length=0;
            while(sourceStart+length<sourceWords.length && segmentStart+length<segment.length &&
              sourceWords[sourceStart+length]===segment[segmentStart+length]) length++;
            if(length>=2) clauses.add(sourceWords.slice(sourceStart,sourceStart+length).join(' '));
          }
        }
      }
      return [...clauses];
    }

    for(let index=0;index<units.length;index++) {
      const unit=units[index];
      const spans=await findMatchingSpans(unit);
      const evaluations=[];
      for(const span of spans) {
        evaluatedPhraseCount++;
        exactKjvMatchCount++;
        const relevance={text:span.text,length:words(span.text).length,verses:span.verses};
        addCandidate(span.text,unit,index,'complete-kjv-span',relevance);
        evaluations.push({text:span.text,kind:'complete-kjv-span',grammaticality:{accepted:null,reason:'not-used'},searchability:{searchable:true,matchingVerseCount:span.verses.length}});
        for(const verseMatch of span.verses) {
          const verseEntry=verseById.get(verseMatch.id);
          for(const clause of verseDelimitedClauses(verseEntry?.[3],unit)) {
            separatorExpansionCount++;
            let clauseMatch=separatorValidationCache.get(clause);
            if(clauseMatch===undefined) {
              clauseMatch=await validateKjvRelevance(clause,kjvVerses,indexedContext);
              separatorValidationCache.set(clause,clauseMatch||null);
            }
            if(!clauseMatch) continue;
            addCandidate(clause,unit,index,'kjv-separator-clause',clauseMatch);
          }
        }
      }
      unitEvaluations.push({sentence:unit,evaluations});
    }
    const candidates=[...byQuery.values()];
    const diagnostics={
      ready:true,sentenceCount:units.length,evaluatedClauseCount:evaluatedPhraseCount,
      grammaticalClauseCount:0,kjvRelevantClauseCount:exactKjvMatchCount,
      singleVerseMatchCount:candidates.filter(item=>item.matchingVerses.length===1).length,
      multiVerseClauseCount:candidates.filter(item=>item.matchingVerses.length>1).length,
      rejectedByMultiVerseCoverageCount:0,discoveredClauseCount:evaluatedPhraseCount,
      rawCandidateCount:evaluatedPhraseCount,retainedClauseCount:candidates.length,
      candidateCount:candidates.length,separatorExpansionCount
    };
    if(!candidates.length) console.info('[KJV-ST] Generic clause discovery found no retained clauses.',diagnostics);
    return {source,units,unitEvaluations,candidates,diagnostics};
  }
  root.BLBGenericClauseDiscovery = {discoverGenericClauseCandidates, qualifyCriteriaTerms};
})(globalThis);
