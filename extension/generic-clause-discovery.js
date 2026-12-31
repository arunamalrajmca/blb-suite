(function(root) {
  // Used only for diagnostic word-density metadata; never for KJV candidate eligibility.
  const diagnosticFunctionWords = new Set(('a an and are as at be been but by for from had has have he her him his i if in into is it me my nor not of on or our she that the their them then there these they this those thou thy to was we were which who whom with ye you your unto upon when where while whose shall should would could will can may might must do does did done being am art hath doth said saith say says came come go went goeth pass maketh made').split(' '));
  const words = value => String(value || '').toLowerCase().replace(/’/g,"'").replace(/[^a-z0-9'-]+/g,' ').replace(/\s+/g,' ').trim().split(/\s+/).filter(Boolean);
  const contentWordCount = tokens => tokens.filter(word=>!diagnosticFunctionWords.has(word)).length;
  const findContiguousWordPhraseRange = (container, phrase) => {
    const containerWords=words(container), phraseWords=words(phrase);
    if(!phraseWords.length || phraseWords.length>=containerWords.length) return null;
    for(let start=0;start<=containerWords.length-phraseWords.length;start++) {
      if(phraseWords.every((word,index)=>containerWords[start+index]===word)) {
        return {start,end:start+phraseWords.length};
      }
    }
    return null;
  };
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
    // Bare noun phrases such as "work of Christ" are grammatical even without
    // an opening determiner. Require an explicit noun/preposition structure;
    // KJV relevance remains a separate, mandatory validation step.
    const hasBareNounPhraseStructure=!beginsLikeNounPhrase &&
      tokens.length>=2 &&
      !prepositions.has(tokens[0]) &&
      !auxiliaries.has(tokens[0]) &&
      !['and','or','but','nor','yet'].includes(tokens[0]) &&
      tokens.some((word,index)=>index>0 && prepositions.has(word) &&
        tokens.slice(index+1).some(following=>
          !determiners.has(following) && !prepositions.has(following) &&
          !auxiliaries.has(following) && !['and','or','but','nor','yet'].includes(following)
        )
      );
    if((beginsLikeNounPhrase || hasBareNounPhraseStructure) && hasNounLikeHead) {
      return {accepted:true,form:'noun-phrase',predicateType:'not-required-for-phrase',wordCount:tokens.length,contentWordCount:contentWordCount(tokens)};
    }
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

  async function validateKjvRelevance(statement, kjvVerses, indexedContext = null, minimumCoverage = 0.8) {
    const statementWords=words(statement);
    // Searchability is separate from grammar and diagnostic vocabulary lists.
    // Require a multiword candidate, then search using every token; no function-
    // word inventory may decide whether the candidate reaches KJV validation.
    if(statementWords.length<2 || !Array.isArray(kjvVerses)) return null;
    const matchesByText=new Map();
    if (indexedContext) {
      // Use the existing compact word→verse postings to narrow verification to
      // verses containing the rarest candidate word. Exact contiguous wording
      // is still checked against the normalized verse text, and every matching
      // verse is retained.
      let anchorWord = '';
      let anchorPostings = [];
      const anchorWords = [...new Set(statementWords)];
      // Every candidate token may anchor an exact KJV search. Select the
      // rarest available token for efficiency; no stop-word inventory may
      // exclude a token from consideration.
      if (!anchorWords.length) return null;
      for (const word of anchorWords) {
        const postings = indexedContext.decodeVerseIndexes(word);
        if (postings.length && (!anchorPostings.length || postings.length < anchorPostings.length)) {
          anchorWord = word;
          anchorPostings = postings;
        }
      }
      if (!anchorPostings.length) return null;
      const anchorOffsets = [];
      for (let i = 0; i < statementWords.length; i++) if (statementWords[i] === anchorWord) anchorOffsets.push(i);
      let inspectedVerseCount = 0;
      for (const verseIndex of anchorPostings) {
        const verseWords = indexedContext.getVerseWords(verseIndex);
        const verse = kjvVerses[verseIndex];
        if (!verse || !verseWords.length) continue;
        // Small candidate sets complete quickly; avoid a timer yield whose background-worker delay can dwarf the scan itself.
        // Keep periodic yielding for larger posting lists so long validations remain cooperative.
        if (anchorPostings.length > 512 && ++inspectedVerseCount % 256 === 0) await yieldToBackgroundEvents();
        for (const anchorOffset of anchorOffsets) {
          for (let verseStart = 0; verseStart < verseWords.length; verseStart++) {
            if (verseWords[verseStart] !== anchorWord) continue;
            let left = 0;
            while (anchorOffset-left-1 >= 0 && verseStart-left-1 >= 0 &&
              statementWords[anchorOffset-left-1] === verseWords[verseStart-left-1]) left++;
            let right = 1;
            while (anchorOffset+right < statementWords.length && verseStart+right < verseWords.length &&
              statementWords[anchorOffset+right] === verseWords[verseStart+right]) right++;
            const length = left + right;
            const matchedWords = statementWords.slice(anchorOffset-left, anchorOffset+right);
            if (matchedWords.length < 2) continue;
            const text = matchedWords.join(' ');
            let group = matchesByText.get(text);
            if (!group) { group = {start:anchorOffset-left,end:anchorOffset+right,length,text,verses:[]}; matchesByText.set(text,group); }
            const verseId = String(verse[0])+':'+String(verse[1])+':'+String(verse[2]);
            if (!group.verses.some(item => item.id === verseId)) group.verses.push({id:verseId,book:verse[0],chapter:verse[1],verse:verse[2]});
          }
        }
      }
    } else {
      await ensureNormalizedKjvVerses(kjvVerses);
      let inspectedVerseCount = 0;
      const seedLength=Math.min(5,statementWords.length);
      for(let start=0;start<=statementWords.length-seedLength;start++) {
        const seed=statementWords.slice(start,start+seedLength);
        if(seed.length<2) continue;
        for(const record of normalizedKjvVerses) {
          if (++inspectedVerseCount % 256 === 0) await yieldToBackgroundEvents();
          const verse=record.entry, verseWords=record.words;
          if(verseWords.length<seedLength) continue;
          for(let verseStart=0;verseStart<=verseWords.length-seedLength;verseStart++) {
            let same=true;
            for(let offset=0;offset<seedLength;offset++) {
              if(verseWords[verseStart+offset]!==seed[offset]) {same=false;break;}
            }
            if(!same) continue;
            let left=0;
            while(start-left-1>=0 && verseStart-left-1>=0 && statementWords[start-left-1]===verseWords[verseStart-left-1]) left++;
            let right=seedLength;
            while(start+right<statementWords.length && verseStart+right<verseWords.length && statementWords[start+right]===verseWords[verseStart+right]) right++;
            const length=left+right, matchedWords=statementWords.slice(start-left,start+right);
            if(matchedWords.length<2) continue;
            const text=matchedWords.join(' ');
            let group=matchesByText.get(text);
            if(!group) {group={start:start-left,end:start+right,length,text,verses:[]};matchesByText.set(text,group);}
            const verseId=String(verse[0])+':'+String(verse[1])+':'+String(verse[2]);
            if(!group.verses.some(item=>item.id===verseId)) group.verses.push({id:verseId,book:verse[0],chapter:verse[1],verse:verse[2]});
          }
        }
      }
    }
    const ranked=[...matchesByText.values()].sort((a,b)=>
      (b.length/statementWords.length)-(a.length/statementWords.length) ||
      b.length-a.length || a.start-b.start || b.verses.length-a.verses.length
    );
    // Prefer a match covering at least 80% of the discovered construction.
    // Only when no such match exists may discovery fall back to the strongest
    // exact multiword substring; the extracted substring is then the candidate
    // itself and consists entirely of KJV wording. Other callers retain their
    // stricter minimumCoverage requirement.
    const coverageQualified=ranked.find(item=>item.length/statementWords.length>=0.8)||null;
    const best=coverageQualified || (minimumCoverage===0 ? ranked[0]||null : null);
    if(!best || best.length/statementWords.length<minimumCoverage) return null;
    // KJV corpus matching, not a hand-maintained vocabulary list, determines
    // whether the candidate contains searchable Scripture wording.
    return best;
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
    const source = String(residualText || '').trim();
    if (!source || !Array.isArray(kjvVerses)) {
      return {source, units:[], unitEvaluations:[], candidates:[], diagnostics:{ready:false}};
    }
    normalizedKjvVerses = null;
    const indexedContext = createIndexedRelevanceContext(kjvVerses, wordVerseIndex);
    const excludedVerseIds = getExcludedVerseIds(kjvVerses, excludedVerseRefs);
    const units = sentenceUnits(source);
    const candidates = [];
    const unitEvaluations = [];
    let evaluatedClauseCount = 0;
    let grammaticalClauseCount = 0;
    let kjvRelevantClauseCount = 0;
    let singleVerseMatchCount = 0;
    let multiVerseClauseCount = 0;
    let rejectedByMultiVerseCoverageCount = 0;
    for (let index = 0; index < units.length; index++) {
      const sentence = units[index];
      const evaluations = [];
      for (const discovered of discoverClauseUnits(sentence)) {
        const clause = discovered.text;
        evaluatedClauseCount++;
        const grammaticalAssessment = assessGrammaticalForm(clause);
        // Grammar inventories are descriptive hints only. They must never
        // prevent a candidate from reaching canonical KJV validation.
        const grammar = {
          ...grammaticalAssessment,
          accepted:grammaticalAssessment.accepted,
          form:grammaticalAssessment.accepted ? grammaticalAssessment.form : 'unclassified',
          predicateType:grammaticalAssessment.accepted ? grammaticalAssessment.predicateType : 'not-required-for-kjv-match',
          wordCount:words(clause).length,
          contentWordCount:contentWordCount(words(clause))
        };
        if (grammaticalAssessment.accepted) grammaticalClauseCount++;
        // Find the strongest contiguous multiword KJV phrase within this
        // discovered construction in one corpus pass. If the full construction
        // does not meet the 80% threshold, the extracted exact KJV substring is
        // still a valid candidate in its own right (100% KJV wording); unrelated
        // surrounding source words must not hide it.
        const relevance = await validateKjvRelevance(clause, kjvVerses, indexedContext, 0);
        if (relevance) kjvRelevantClauseCount++;
        if (relevance?.verses?.length === 1) singleVerseMatchCount++;
        if (relevance?.verses?.length > 1) {
          multiVerseClauseCount++;
          if (relevance.verses.every(verse => excludedVerseIds.has(verse.id))) {
            rejectedByMultiVerseCoverageCount++;
          }
        }
        evaluations.push({
          text:clause,
          kind:discovered.kind,
          grammaticality:grammar,
          searchability:relevance
            ? {searchable:true, matchedText:relevance.text, matchingVerseCount:relevance.verses.length}
            : {searchable:false, reason:'no-sufficient-KJV-match'}
        });
        if (!relevance || !relevance.verses.length ||
            relevance.verses.every(verse => excludedVerseIds.has(verse.id))) continue;
        // Keep the source construction's grammar in unit diagnostics, but
        // assess the extracted phrase separately for redundancy pruning.
        // An unclassified exact KJV phrase remains eligible; it simply cannot
        // masquerade as a complete shorter construction when pruning another.
        const candidateGrammar = assessGrammaticalForm(relevance.text);
        candidates.push({
          phrase:relevance.text,
          sourceUnit:sentence,
          sourceUnitIndex:index,
          clauseKind:discovered.kind,
          wordCount:relevance.length,
          contentWordCount:contentWordCount(words(relevance.text)),
          criteriaQuery:'"' + relevance.text + '"',
          matchingVerses:relevance.verses,
          grammaticality:candidateGrammar,
          sourceGrammaticality:grammar,
          qualityReasons:[
            'grammar assessment is advisory (' + grammar.form + ')',
            'grammatical acceptability assessed without requiring semantic completeness',
            'candidate is an exact contiguous KJV phrase preserved from the source construction',
            'KJV wording covers 100% of the extracted candidate words (minimum 80%)',
            'all matching KJV verses retained (' + relevance.verses.length + ')'
          ]
        });
      }
      unitEvaluations.push({sentence, evaluations});
    }
    const uniqueCandidates = [];
    const byQuery = new Map();
    for (const candidate of candidates) {
      const existing = byQuery.get(candidate.criteriaQuery);
      if (!existing) {
        candidate.sourceCandidates = [{
          phrase:candidate.phrase,
          sourceUnit:candidate.sourceUnit,
          sourceUnitIndex:candidate.sourceUnitIndex,
          kind:candidate.clauseKind
        }];
        byQuery.set(candidate.criteriaQuery, candidate);
        uniqueCandidates.push(candidate);
        continue;
      }
      existing.sourceCandidates.push({
        phrase:candidate.phrase,
        sourceUnit:candidate.sourceUnit,
        sourceUnitIndex:candidate.sourceUnitIndex,
        kind:candidate.clauseKind
      });
      for (const verse of candidate.matchingVerses) {
        if (!existing.matchingVerses.some(item => item.id === verse.id)) existing.matchingVerses.push(verse);
      }
    }
    // Remove a longer candidate only when at least two independently valid,
    // non-overlapping shorter constructions contained within it collectively
    // cover every verse it would add to the OR query. Verse-set coverage is
    // mandatory; containment alone is never enough, and any uncovered verse
    // keeps the longer candidate.
    const coveragePrunedCandidates = [];
    const retainedCandidates = uniqueCandidates.filter(candidate => {
      const candidateVerseIds = new Set(candidate.matchingVerses.map(verse => verse.id));
      if (!candidateVerseIds.size) return true;
      const shorterCoverage = new Set();
      const shorterCandidates = [];
      for (const other of uniqueCandidates) {
        if (other === candidate || other.wordCount >= candidate.wordCount) continue;
        // A shorter construction must be an actual contiguous part of this
        // candidate. Do not let an unrelated clause from another sentence
        // erase it merely because both happen to match the same KJV verse.
        const range = findContiguousWordPhraseRange(candidate.phrase, other.phrase);
        if (!range) continue;
        // Only independently well-formed shorter constructions can make a
        // longer construction redundant. A matching fragment such as
        // "after me" or "were created" must not erase a complete KJV clause.
        // Grammar remains advisory for extraction; it is used here only to
        // distinguish actual shorter clauses/phrases from incidental spans.
        if (other.grammaticality?.accepted !== true) continue;
        shorterCandidates.push({candidate:other,range});
      }
      // Nested/overlapping fragments are one construction, not two independent
      // clauses. Count only non-overlapping spans (adjacent clauses are allowed).
      shorterCandidates.sort((a,b)=>a.range.start-b.range.start || b.range.end-a.range.end);
      const disjointShorterCandidates = [];
      for (const item of shorterCandidates) {
        const previous = disjointShorterCandidates[disjointShorterCandidates.length-1];
        if (previous && item.range.start < previous.range.end) continue;
        disjointShorterCandidates.push(item);
      }
      for (const item of disjointShorterCandidates) {
        for (const verse of item.candidate.matchingVerses) shorterCoverage.add(verse.id);
      }
      // A single shorter clause or two overlapping fragments may share the
      // same verse without replacing the larger statement's useful context.
      const fullyCovered = disjointShorterCandidates.length >= 2 &&
        [...candidateVerseIds].every(id => shorterCoverage.has(id));
      if (fullyCovered) coveragePrunedCandidates.push(candidate);
      return !fullyCovered;
    });
    const diagnostics = {
      ready:true,
      sentenceCount:units.length,
      evaluatedClauseCount,
      grammaticalClauseCount,
      kjvRelevantClauseCount,
      singleVerseMatchCount,
      multiVerseClauseCount,
      rejectedByMultiVerseCoverageCount,
      discoveredClauseCount:candidates.length,
      rawCandidateCount:candidates.length,
      duplicateQueryCollapsedCount:candidates.length - uniqueCandidates.length,
      redundantCoveragePrunedCount:coveragePrunedCandidates.length,
      redundantCoveragePrunedQueries:coveragePrunedCandidates.map(candidate=>candidate.criteriaQuery),
      retainedClauseCount:retainedCandidates.length,
      candidateCount:retainedCandidates.length
    };
    // A zero-candidate result is otherwise indistinguishable from a discovery
    // phase that never ran. Emit one compact service-worker diagnostic only
    // when no generic clause survives; no reference or navigation behavior is
    // involved.
    if (diagnostics.retainedClauseCount === 0) {
      console.info('[KJV-ST] Generic clause discovery found no retained clauses.', diagnostics);
    }
    return {
      source,
      units,
      unitEvaluations,
      candidates:retainedCandidates,
      diagnostics
    };
  }
  root.BLBGenericClauseDiscovery = {discoverGenericClauseCandidates, qualifyCriteriaTerms};
})(globalThis);
