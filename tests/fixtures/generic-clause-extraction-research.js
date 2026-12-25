// Test-only research: discover clauses from selection context before KJV validation.
function installGenericClauseExtractionResearch() {
  const stop = new Set(('a an and are as at be been but by for from had has have he her him his i if in into is it me my nor not of on or our she that the their them then there these they this those thou thy to was we were which who whom with ye you your unto upon when where while whose shall should would could will can may might must do does did done being am art hath doth said saith say says came come go went goeth pass maketh made').split(' '));
  const words = value => String(value || '').toLowerCase().replace(/’/g,"'").replace(/[^a-z0-9'-]+/g,' ').replace(/\s+/g,' ').trim().split(/\s+/).filter(Boolean);
  const contentWordCount = tokens => tokens.filter(word=>!stop.has(word)).length;
  // References are removed first, so periods in book abbreviations or chapter
  // notation cannot terminate a sentence. Each remaining period advances to
  // the next sentence; processing never stops at the first one.
  const sentenceUnits = value => String(value || '').trim().split(/\.\s+/).map(x=>x.trim().replace(/[.!?;:]+$/,'').trim()).filter(Boolean);
  function removeReferenceLabels(source, refs) {
    if (!refs.length) return source;
    return source.replace(/(?:\(\s*)?((?:[1-3]\s*)?[A-Za-z][A-Za-z.'-]{1,24}(?:\s+[A-Za-z][A-Za-z.'-]{1,24}){0,3})\s+\d+\s*:\s*\d+(?:\s*-\s*\d+)?(?:\s*\))?/gi, match => {
      const inner=match.replace(/[()]/g,'').trim();
      return resolveBibleBook(inner.replace(/\s+\d+\s*:\s*\d+(?:\s*-\s*\d+)?$/,'') || '') ? ' ' : match;
    });
  }
  // Meaningfulness is grammatical/contextual, not a word-count threshold.
  // This lightweight structural check is deliberately separate from KJV
  // searchability and is not a substitute for a full natural-language parser.
  function assessStatement(statement) {
    const tokens=words(statement);
    if(!tokens.length) return {accepted:false,reason:'empty-statement'};
    const terminalPronouns=new Set(['me','him','her','it','us','them','thee','thou','you']);
    if(stop.has(tokens[tokens.length-1]) && !terminalPronouns.has(tokens[tokens.length-1])) {
      return {accepted:false,reason:'incomplete-ending'};
    }
    const finiteAuxiliaries=new Set(['am','are','is','was','were','be','been','hath','has','have','had','do','does','did','doth','shall','should','will','would','can','could','may','might','must']);
    let predicateIndex=-1, predicateType='';
    for(let index=0;index<tokens.length;index++) {
      const word=tokens[index];
      if(finiteAuxiliaries.has(word)) {
        // A copula/auxiliary needs a complement or a following lexical verb.
        const hasFollowingPredicate=tokens.slice(index+1).some(token=>!stop.has(token) || /^(saved|given|known|written|spoken|seen|done|made|born|sent|called|kept|led|held)$/.test(token));
        if(hasFollowingPredicate || (index===0 && word==='be' && tokens.length>1)) {
          predicateIndex=index; predicateType='finite-auxiliary'; break;
        }
      }
      if(index>0 && /(?:ed|eth|th)$/.test(word)) {
        predicateIndex=index; predicateType='finite-verb-form'; break;
      }
      if(index>0 && /s$/.test(word) && !/(?:ss|us|is)$/.test(word)) {
        predicateIndex=index; predicateType='third-person-verb-form'; break;
      }
      if(index>0 && /^(walk|live|love|believe|trust|know|see|hear|say|give|take|make|come|go|rejoice|speak|follow|keep|serve|work|abide|remain|continue)$/.test(word)) {
        predicateIndex=index; predicateType='verb-after-subject'; break;
      }
    }
    // Permit inverted/passive constructions such as "by grace are ye saved".
    if(predicateIndex<0) {
      const auxIndex=tokens.findIndex((word,index)=>index>0 && finiteAuxiliaries.has(word));
      if(auxIndex>=0 && tokens.slice(auxIndex+1).some(word=>/(?:ed|en|eth|th)$/.test(word))) {
        predicateIndex=auxIndex; predicateType='inverted-auxiliary';
      }
    }
    if(predicateIndex<0) return {accepted:false,reason:'no-finite-predicate'};
    const subjectPronouns=new Set(['i','we','you','he','she','they','ye','thou']);
    const hasSubjectBefore=contentWordCount(tokens.slice(0,predicateIndex))>0 || tokens.slice(0,predicateIndex).some(word=>subjectPronouns.has(word));
    const hasSubjectOrImperative=hasSubjectBefore || (tokens[0]==='be' && tokens.length>1);
    if(!hasSubjectOrImperative) return {accepted:false,reason:'no-subject-or-imperative'};
    return {accepted:true,predicateType,wordCount:tokens.length,contentWordCount:contentWordCount(tokens)};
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
      const semicolon=text.indexOf(';');
      if(semicolon>=0) text=text.slice(0,semicolon).trim();
      const independentContinuation=/,\s*(?:and|but|yet|or|nor)\s+(?=(?:that|this|these|those|he|she|it|they|we|you|I|the|a|an|his|her|their|our)\b)/i.exec(text);
      if(independentContinuation) text=text.slice(0,independentContinuation.index).trim();
      if(words(text).length && !found.some(item=>item.text===text)) {
        found.push({text,kind:coordinated?'coordinated-clause':'subordinate-clause'});
      }
    }
    return found;
  }
  let normalizedKjvVerses=null;
  function validateKjvRelevance(statement) {
    const statementWords=words(statement);
    // Searchability has its own threshold: a useful query needs at least two
    // meaningful words in an exact contiguous KJV match. This is not a
    // meaningfulness threshold; a statement can be meaningful but unsearchable.
    if(statementWords.length<2 || !Array.isArray(KJV_CORPUS_VERSES)) return null;
    if(!normalizedKjvVerses) normalizedKjvVerses=KJV_CORPUS_VERSES.map(entry=>({entry,words:words(entry?.[3])}));
    const matchesByText=new Map();
    for(let start=0;start<statementWords.length;start++) {
      for(let seedLength=2;seedLength<=Math.min(5,statementWords.length-start);seedLength++) {
        const seed=statementWords.slice(start,start+seedLength);
        if(contentWordCount(seed)<2) continue;
        for(const record of normalizedKjvVerses) {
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
            if(contentWordCount(matchedWords)<2) continue;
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
      b.length-a.length || b.verses.length-a.verses.length
    );
    const best=ranked[0]||null;
    if(!best || best.length/statementWords.length<0.5) return null;
    return best;
  }
  function discoverGenericClauseCandidates(selectionText) {
    const source=String(selectionText||'').trim();
    if(!source || typeof extractBibleRefsFromSelectedTextUncached!=='function') {
      return {source,references:[],residualText:source,units:[],candidates:[],reviewQueue:[],diagnostics:{ready:false}};
    }
    const references=extractBibleRefsFromSelectedTextUncached(source);
    let residualText=removeReferenceLabels(source,references);
    if(references.length) {
      if(typeof removeKjvVerseTextFromSelection==='function') residualText=removeKjvVerseTextFromSelection(residualText,references);
      if(typeof normalizeMixedReferenceResidualText==='function') residualText=normalizeMixedReferenceResidualText(residualText);
    }
    const units=sentenceUnits(residualText), candidates=[], unitEvaluations=[];
    for(let index=0;index<units.length;index++) {
      const sentence=units[index], evaluations=[];
      for(const discovered of discoverClauseUnits(sentence)) {
        const clause=discovered.text, quality=assessStatement(clause);
        const relevance=quality.accepted ? validateKjvRelevance(clause) : null;
        evaluations.push({text:clause,kind:discovered.kind,meaningfulness:quality,searchability:relevance ? {searchable:true,matchedText:relevance.text,matchingVerseCount:relevance.verses.length} : {searchable:false,reason:quality.accepted?'no-sufficient-KJV-match':'not-a-complete-statement'}});
        if(!quality.accepted || !relevance) continue;
        const criteriaQuery='"'+relevance.text+'"';
        candidates.push({
          phrase:clause,sourceUnit:sentence,sourceUnitIndex:index,clauseKind:discovered.kind,
          wordCount:quality.wordCount,contentWordCount:quality.contentWordCount,
          criteriaQuery,matchingVerses:relevance.verses,
          qualityReasons:['grammatical statement assessment passed ('+quality.predicateType+')','meaningfulness assessed independently of word count','candidate preserved in original wording','KJV match covers '+relevance.length+' of '+quality.wordCount+' statement words','all matching KJV verses retained ('+relevance.verses.length+')'],
          reviewStatus:'PENDING'
        });
      }
      unitEvaluations.push({sentence,evaluations});
    }
    const clauseCandidates=candidates.filter(item=>item.clauseKind!=='sentence');
    const filteredCandidates=candidates.filter(candidate=>{
      if(candidate.clauseKind!=='sentence') return true;
      const sentenceTokens=words(candidate.criteriaQuery.replace(/^"|"$/g,''));
      return !clauseCandidates.some(clause=>{
        if(clause.sourceUnitIndex!==candidate.sourceUnitIndex) return false;
        const clauseTokens=words(clause.criteriaQuery.replace(/^"|"$/g,''));
        if(clauseTokens.length>sentenceTokens.length) return false;
        return sentenceTokens.some((_,start)=>clauseTokens.every((token,offset)=>sentenceTokens[start+offset]===token));
      });
    });
    const uniqueCandidates=[], candidateByQuery=new Map();
    for(const candidate of filteredCandidates) {
      const existing=candidateByQuery.get(candidate.criteriaQuery);
      if(!existing) {
        candidate.sourceCandidates=[{phrase:candidate.phrase,sourceUnit:candidate.sourceUnit,sourceUnitIndex:candidate.sourceUnitIndex,kind:candidate.clauseKind}];
        candidateByQuery.set(candidate.criteriaQuery,candidate);uniqueCandidates.push(candidate);continue;
      }
      existing.sourceCandidates.push({phrase:candidate.phrase,sourceUnit:candidate.sourceUnit,sourceUnitIndex:candidate.sourceUnitIndex,kind:candidate.clauseKind});
      for(const verse of candidate.matchingVerses) if(!existing.matchingVerses.some(item=>item.id===verse.id)) existing.matchingVerses.push(verse);
    }
    return {
      source,references:references.map(ref=>({book:ref.book,chapter:ref.chapter,from:ref.from,to:ref.to})),
      residualText,units,unitEvaluations,candidates:uniqueCandidates,
      reviewQueue:uniqueCandidates.map((item,index)=>({id:index+1,phrase:item.phrase,status:'PENDING',criteriaQuery:item.criteriaQuery,matchingVerses:item.matchingVerses,sourceCandidates:item.sourceCandidates,qualityReasons:item.qualityReasons})),
      diagnostics:{ready:true,referenceCount:references.length,sentenceCount:units.length,rawCandidateCount:candidates.length,candidateCount:uniqueCandidates.length}
    };
  }
  globalThis.discoverGenericClauseCandidates=discoverGenericClauseCandidates;
}
module.exports={installGenericClauseExtractionResearch};
