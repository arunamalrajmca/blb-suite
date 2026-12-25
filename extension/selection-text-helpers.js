// Cohesive pure helpers for normalizing selected scripture text and stripping selection markers.
(function (global) {
function normalizeSelectedScriptureText(selectionText) {
    return String(selectionText || '')
      // Match the shared Bible-reference normalization contract. This is a
      // parsing copy; the source/page display text remains unchanged.
      .normalize('NFKC')
      .replace(/[\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '')
      .replace(/[\u00a0\u2007\u202f]/g, ' ')
      // Preserve dash punctuation before prose (for example, a reference
      // followed by an em-dash aside). Normalize Unicode dashes only when
      // they introduce a numeric verse-range endpoint.
      .replace(/[\u2010-\u2015\u2212](?=\s*\d)/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
  }

function stripLeadingSelectionMarkers(selectionText) {
    let source = String(selectionText || '').trim();
    let previous = '';
    while (source && source !== previous) {
      previous = source;
      source = source.replace(/^(?:[*_~]+\s*)+/, '');
      source = source.replace(/\s*(?:[*_~]+)+$/, '');
      source = source.replace(/^(?:[•◦▪▫‣⁃·●○■□◆◇◉◌–—]\s*)+/, '');
      source = source.replace(/^Verse\s+\d+\s*[.):-]\s*/i, '');
      source = source.replace(/^(?:\d+|[A-HJ-Za-hj-z])[.):-]\s+(?=\S)/, '');
      // Lowercase Roman-numeral outline markers only. Preserve uppercase I.
      source = source.replace(/^(?:i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii|xiii|xiv|xv|xvi|xvii|xviii|xix|xx)[.):-]\s+(?=\S)/, '');
    }
    return source.trim();
  }

function normalizeSingleWordForKjvVocabulary(selectionText) {
    // Strip only surrounding non-letter characters; preserve internal spelling.
    return String(selectionText || '')
      .normalize('NFKC')
      .trim()
      .replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '')
      .toLowerCase();
  }

  global.BLBSelectionTextHelpers = Object.freeze({
    normalizeSelectedScriptureText,
    stripLeadingSelectionMarkers,
    normalizeSingleWordForKjvVocabulary
  });
})(globalThis);


// Generic clause extraction is defined alongside the existing selection helpers.
// Its analyzer state is initialized lazily by background.js when needed.
// Production generic clause discovery for selection routing.
// Clause discovery is independent of KJV lookup; only grammatical constructions
// with a strong contiguous KJV match are returned as Criteria candidates.
// The grammar assessor is intentionally conservative and heuristic.
(function(global) {
// Discover clauses from selection context before KJV validation.
function installGenericClauseExtractionProduction() {
  const stop = new Set(('a an and are as at be been but by for from had has have he her him his i if in into is it me my nor not of on or our she that the their them then there these they this those thou thy to was we were which who whom with ye you your unto upon when where while whose shall should would could will can may might must do does did done being am art hath doth said saith say says came come go went goeth pass maketh made').split(' '));
  const words = value => String(value || '').toLowerCase().replace(/’/g,"'").replace(/[^a-z0-9'-]+/g,' ').replace(/\s+/g,' ').trim().split(/\s+/).filter(Boolean);
  const contentWordCount = tokens => tokens.filter(word=>!stop.has(word)).length;
  // References are removed first, so periods in book abbreviations or chapter
  // notation cannot terminate a sentence. Each remaining period advances to
  // the next sentence; processing never stops at the first one.
  // Treat line breaks as independent discovery units. Long selections often
  // contain numbered lists or copied newsletter blocks; joining every line
  // into one sentence makes punctuation-span discovery grow quadratically.
  // Each line remains independently eligible for grammatical and KJV checks.
  const sentenceUnits = value => String(value || '').trim()
    .split(/(?:\r?\n)+|\.\s+/)
    .map(x=>x.trim().replace(/[.!;:]+$/,'').trim())
    .filter(Boolean);
  function removeReferenceLabels(source, refs) {
    let remaining = String(source || '');
    const referenceTexts = [...new Set((Array.isArray(refs) ? refs : [])
      .map(ref => String(ref?.text || '').trim())
      .filter(Boolean))]
      .sort((a, b) => b.length - a.length);
    for (const referenceText of referenceTexts) {
      const escaped = referenceText.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
      remaining = remaining.replace(
        new RegExp('(?<![A-Za-z0-9])' + escaped + '(?![A-Za-z0-9])', 'ig'),
        ' '
      );
    }
    return remaining;
  }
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
    const earlierLexicalVerbIndex=tokens.findIndex((word,index)=>index>0 && knownLexicalVerbs.has(word));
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
  const normalizedVerseWordsCache = new Map();
  function getNormalizedVerseWords(verseIndex, verse) {
    if (normalizedVerseWordsCache.has(verseIndex)) return normalizedVerseWordsCache.get(verseIndex);
    const normalized = words(verse?.[3]);
    normalizedVerseWordsCache.set(verseIndex, normalized);
    // Keep memory bounded on older machines and unusually broad selections.
    if (normalizedVerseWordsCache.size > 512) {
      const oldest = normalizedVerseWordsCache.keys().next().value;
      normalizedVerseWordsCache.delete(oldest);
    }
    return normalized;
  }
  // Production validation uses the existing compact word-to-verse postings
  // index. It examines only verses containing a rare word from each candidate
  // seed, then verifies the complete contiguous phrase. This avoids normalizing
  // all 31,102 KJV verses for every selection.
  function validateKjvRelevance(statement) {
    const statementWords=words(statement);
    if(statementWords.length<2 || !Array.isArray(KJV_CORPUS_VERSES)) return null;
    const matchesByText=new Map();
    const seedLength=Math.min(5,statementWords.length);
    const fullCorpusIndexes=()=>KJV_CORPUS_VERSES.map((_,index)=>index);
    for(let start=0;start<=statementWords.length-seedLength;start++) {
      const seed=statementWords.slice(start,start+seedLength);
      const exactSingleContentSeed=seedLength===statementWords.length && seedLength>=4 && contentWordCount(seed)===1;
      if(contentWordCount(seed)<2 && !exactSingleContentSeed) continue;
      let verseIndexes=null;
      if(typeof decodeKjvResidualWordVerseIndexes==='function' &&
          typeof KJV_CORPUS_WORD_VERSE_INDEX==='object' && KJV_CORPUS_WORD_VERSE_INDEX) {
        let rarest=null;
        for(const word of seed) {
          if(stop.has(word)) continue;
          const postings=decodeKjvResidualWordVerseIndexes(word);
          if(postings.length && (!rarest || postings.length<rarest.length)) rarest=postings;
        }
        verseIndexes=rarest || fullCorpusIndexes();
      } else {
        verseIndexes=fullCorpusIndexes();
      }
      for(const verseIndex of verseIndexes) {
        const verse=KJV_CORPUS_VERSES[verseIndex];
        if(!verse) continue;
        const verseWords=getNormalizedVerseWords(verseIndex,verse);
        if(verseWords.length<seedLength) continue;
        for(let verseStart=0;verseStart<=verseWords.length-seedLength;verseStart++) {
          let same=true;
          for(let offset=0;offset<seedLength;offset++) {
            if(verseWords[verseStart+offset]!==seed[offset]) {same=false;break;}
          }
          if(!same) continue;
          let left=0;
          while(start-left-1>=0 && verseStart-left-1>=0 &&
            statementWords[start-left-1]===verseWords[verseStart-left-1]) left++;
          let right=seedLength;
          while(start+right<statementWords.length && verseStart+right<verseWords.length &&
            statementWords[start+right]===verseWords[verseStart+right]) right++;
          const length=left+right, matchedWords=statementWords.slice(start-left,start+right);
          const exactSingleContentMatch=matchedWords.length===statementWords.length && matchedWords.length>=4 && contentWordCount(matchedWords)===1;
          if(contentWordCount(matchedWords)<2 && !exactSingleContentMatch) continue;
          const text=matchedWords.join(' ');
          let group=matchesByText.get(text);
          if(!group) {group={start:start-left,end:start+right,length,text,verses:[]};matchesByText.set(text,group);}
          const verseId=String(verse[0])+':'+String(verse[1])+':'+String(verse[2]);
          if(!group.verses.some(item=>item.id===verseId)) group.verses.push({id:verseId,book:verse[0],chapter:verse[1],verse:verse[2]});
        }
      }
    }
    const ranked=[...matchesByText.values()].sort((a,b)=>
      (b.length/statementWords.length)-(a.length/statementWords.length) ||
      b.length-a.length || b.verses.length-a.verses.length
    );
    const best=ranked[0]||null;
    if(!best || best.length/statementWords.length<0.8) return null;
    const matchedWords=words(best.text);
    if(['a','an','the','and','but','or','nor','yet'].includes(matchedWords[matchedWords.length-1])) return null;
    const matchedContentWords=contentWordCount(matchedWords);
    const exactSingleContentPhrase=matchedContentWords===1 && best.length>=4 &&
      best.length===statementWords.length && best.verses.length===1;
    if(matchedContentWords/best.length<0.4 && !exactSingleContentPhrase) return null;
    return best;
  }
  function findGenericClauseCriteriaMatchingVerses(phrase) {
    const match=validateKjvRelevance(String(phrase||''));
    return match?.verses || [];
  }

  function discoverGenericClauseProductionCandidates(selectionText) {
    const source=String(selectionText||'').trim();
    if(!source || typeof extractBibleRefsFromSelectedTextUncached!=='function') return {candidates:[]};
    const references=extractBibleRefsFromSelectedTextUncached(source);
    let residualText=removeReferenceLabels(source,references);
    if(references.length) {
      if(typeof removeKjvVerseTextFromSelection==='function') residualText=removeKjvVerseTextFromSelection(residualText,references);
      if(typeof normalizeMixedReferenceResidualText==='function') residualText=normalizeMixedReferenceResidualText(residualText);
    }

    // Production returns only Scripture-validated Criteria candidates. Research
    // diagnostics and the human-review queue are deliberately not carried into
    // the live service-worker path.
    const candidatesByQuery=new Map();
    for(const sentence of sentenceUnits(residualText)) {
      for(const discovered of discoverClauseUnits(sentence)) {
        const clause=discovered.text;
        const grammar=assessGrammaticalForm(clause);
        if(!grammar.accepted) continue;
        const relevance=validateKjvRelevance(clause);
        if(!relevance) continue;
        const criteriaQuery='"'+relevance.text+'"';
        let candidate=candidatesByQuery.get(criteriaQuery);
        if(!candidate) {
          candidate={
            phrase:clause,
            criteriaQuery,
            matchingVerses:relevance.verses.slice(),
            wordCount:grammar.wordCount
          };
          candidatesByQuery.set(criteriaQuery,candidate);
          continue;
        }
        for(const verse of relevance.verses) {
          if(!candidate.matchingVerses.some(item=>item.id===verse.id)) candidate.matchingVerses.push(verse);
        }
      }
    }
    return {candidates:[...candidatesByQuery.values()]};
  }
  globalThis.discoverGenericClauseProductionCandidates=discoverGenericClauseProductionCandidates;
  globalThis.findGenericClauseCriteriaMatchingVerses=findGenericClauseCriteriaMatchingVerses;
}

  global.BLBGenericClauseExtraction = Object.freeze({
    install: installGenericClauseExtractionProduction
  });
})(globalThis);
