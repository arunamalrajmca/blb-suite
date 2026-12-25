// Test-only research: discover clauses from selection context before KJV validation.
function installGenericClauseExtractionResearch() {
  const stop = new Set(('a an and are as at be been but by for from had has have he her him his i if in into is it me my nor not of on or our she that the their them then there these they this those thou thy to was we were which who whom with ye you your unto upon when where while whose shall should would could will can may might must do does did done being am art hath doth said saith say says came come go went goeth pass maketh made').split(' '));
  const words = value => String(value || '').toLowerCase().replace(/’/g,"'").replace(/[^a-z0-9'-]+/g,' ').replace(/\s+/g,' ').trim().split(/\s+/).filter(Boolean);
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
  function assessSentence(sentence) {
    const tokens=words(sentence), content=tokens.filter(word=>!stop.has(word));
    if(tokens.length<5) return {accepted:false,reason:'too-short'};
    if(content.length<3) return {accepted:false,reason:'insufficient-content-words'};
    const terminalPronouns=new Set(['me','him','her','it','us','them','thee','thou','you']);
    if(stop.has(tokens[tokens.length-1]) && !terminalPronouns.has(tokens[tokens.length-1])) {
      return {accepted:false,reason:'incomplete-ending'};
    }
    return {accepted:true,wordCount:tokens.length,contentWordCount:content.length};
  }
  // Discover the complete sentence independently. KJV data is used only as a
  // post-discovery relevance check: a short incidental overlap must not make
  // an otherwise unrelated sentence a candidate.
  function discoverClauseUnits(sentence) {
    const found=[{text:sentence,kind:'sentence'}];
    // Discover subordinate clauses from grammatical introducers only when
    // enough material follows to form a clause. This does not split at every
    // conjunction or comma, and it runs before any KJV lookup.
    // An introductory subordinate clause commonly ends at a comma; the
    // following main clause is an independent discovery unit. Keep this
    // structural rule separate from sentence segmentation and do not split
    // arbitrary commas inside a sentence.
    const introductory=/^\s*(although|because|when|while|whereas|if|unless|since|after|before|though|once|until|lest)\b/i.exec(sentence);
    if(introductory) {
      const comma=sentence.indexOf(',',introductory[0].length);
      if(comma>=0) {
        const mainClause=sentence.slice(comma+1).trim();
        if(words(mainClause).length>=5 && !found.some(item=>item.text===mainClause)) {
          found.push({text:mainClause,kind:'main-clause'});
        }
      }
    }
    const marker=/\b(that|because|although|when|while|whereas|if|unless|since|after|before|though|which|who|whom|whose|where|until|once|lest|for|but|yet|nor|or|and)\b/gi;
    let match;
    while((match=marker.exec(sentence))) {
      const connector=match[1].toLowerCase();
      const coordinated=/^(and|but|yet|nor|or|for)$/.test(connector);
      // Coordinators start a candidate after the conjunction; subordinate
      // introducers remain part of the candidate wording.
      let text=sentence.slice(match.index+(coordinated?match[0].length:0)).trim();
      // Respect strong grammatical boundaries within a sentence. A semicolon
      // closes the current clause; a comma plus an explicit new subject after
      // a coordinator begins a new clause. Do not split shared-subject
      // predicates such as "charity suffereth long, and is kind".
      const semicolon=text.indexOf(';');
      if(semicolon>=0) text=text.slice(0,semicolon).trim();
      const independentContinuation=/,\\s*(?:and|but|yet|or|nor)\\s+(?=(?:that|this|these|those|he|she|it|they|we|you|I|the|a|an|his|her|their|our)\\b)/i.exec(text);
      if(independentContinuation) text=text.slice(0,independentContinuation.index).trim();
      if(words(text).length>=5 && !found.some(item=>item.text===text)) {
        found.push({text,kind:coordinated?'coordinated-clause':'subordinate-clause'});
      }
    }
    return found;
  }
  let normalizedKjvVerses=null;
  function validateKjvRelevance(clause) {
    const sentenceWords=words(clause);
    if(sentenceWords.length<5 || !Array.isArray(KJV_CORPUS_VERSES)) return null;
    if(!normalizedKjvVerses) normalizedKjvVerses=KJV_CORPUS_VERSES.map(entry=>({entry,words:words(entry?.[3])}));
    const matchesByText=new Map();
    for(let start=0;start<=sentenceWords.length-5;start++) {
      const seed=sentenceWords.slice(start,start+5);
      // Require at least two meaningful words in the seed, then at least
      // three in the complete contiguous match.
      if(seed.filter(word=>!stop.has(word)).length<2) continue;
      for(const record of normalizedKjvVerses) {
        const verse=record.entry;
        const verseWords=record.words;
        if(verseWords.length<5) continue;
        for(let verseStart=0;verseStart<=verseWords.length-5;verseStart++) {
          let same=true;
          for(let offset=0;offset<5;offset++) {
            if(verseWords[verseStart+offset]!==seed[offset]) {same=false;break;}
          }
          if(!same) continue;
          let left=0;
          while(start-left-1>=0 && verseStart-left-1>=0
            && sentenceWords[start-left-1]===verseWords[verseStart-left-1]) left++;
          let right=5;
          while(start+right<sentenceWords.length && verseStart+right<verseWords.length
            && sentenceWords[start+right]===verseWords[verseStart+right]) right++;
          const length=left+right;
          const matchedWords=sentenceWords.slice(start-left,start+right);
          if(matchedWords.filter(word=>!stop.has(word)).length<3) continue;
          const text=matchedWords.join(' ');
          let group=matchesByText.get(text);
          if(!group) {
            group={start:start-left,end:start+right,length,text,verses:[]};
            matchesByText.set(text,group);
          }
          const verseId=String(verse[0])+':'+String(verse[1])+':'+String(verse[2]);
          if(!group.verses.some(item=>item.id===verseId)) {
            group.verses.push({id:verseId,book:verse[0],chapter:verse[1],verse:verse[2]});
          }
        }
      }
    }
    const ranked=[...matchesByText.values()].sort((a,b)=>
      b.length-a.length || b.verses.length-a.verses.length
    );
    const best=ranked[0]||null;
    if(!best || best.length<5 || best.length/sentenceWords.length<0.5) return null;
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
        const clause=discovered.text;
        const quality=assessSentence(clause);
        // KJV lookup happens only after sentence/clause discovery. The match
        // must be substantial in both meaningful-word content and coverage.
        const relevance=quality.accepted ? validateKjvRelevance(clause) : null;
        evaluations.push({text:clause,kind:discovered.kind,quality,relevance:relevance && {text:relevance.text,length:relevance.length}});
        if(!quality.accepted || !relevance || relevance.length/words(clause).length<0.5) continue;
        const criteriaQuery='"'+relevance.text+'"';
        candidates.push({
          phrase:clause,
          sourceUnit:sentence,
          sourceUnitIndex:index,
          clauseKind:discovered.kind,
          wordCount:quality.wordCount,
          contentWordCount:quality.contentWordCount,
          criteriaQuery,
          matchingVerses:relevance.verses,
          qualityReasons:[quality.wordCount+' words in discovered '+discovered.kind,quality.contentWordCount+' content words','candidate preserved in original wording','KJV overlap covers '+relevance.length+' of '+quality.wordCount+' candidate words and contains at least three meaningful words','all matching KJV verses retained ('+relevance.verses.length+')'],
          reviewStatus:'PENDING'
        });
      }
      unitEvaluations.push({sentence,evaluations});
    }
    // Multiple discovery paths can converge on the same Criteria query.
    // Keep one review item while retaining all source provenance and every
    // matching verse; duplicate candidates must not inflate the review queue.
    const clauseCandidates=candidates.filter(item=>item.clauseKind!=='sentence');
    const filteredCandidates=candidates.filter(candidate=>{
      if(candidate.clauseKind!=='sentence') return true;
      const sentenceQuery=candidate.criteriaQuery.replace(/^"|"$/g,'');
      return !clauseCandidates.some(clause=>
        clause.sourceUnitIndex===candidate.sourceUnitIndex &&
        sentenceQuery!==clause.criteriaQuery.replace(/^"|"$/g,'') &&
        sentenceQuery.includes(clause.criteriaQuery.replace(/^"|"$/g,''))
      );
    });
    const uniqueCandidates=[], candidateByQuery=new Map();
    for(const candidate of filteredCandidates) {
      const existing=candidateByQuery.get(candidate.criteriaQuery);
      if(!existing) {
        candidate.sourceCandidates=[{phrase:candidate.phrase,sourceUnit:candidate.sourceUnit,sourceUnitIndex:candidate.sourceUnitIndex,kind:candidate.clauseKind}];
        candidateByQuery.set(candidate.criteriaQuery,candidate);
        uniqueCandidates.push(candidate);
        continue;
      }
      existing.sourceCandidates.push({phrase:candidate.phrase,sourceUnit:candidate.sourceUnit,sourceUnitIndex:candidate.sourceUnitIndex,kind:candidate.clauseKind});
      for(const verse of candidate.matchingVerses) {
        if(!existing.matchingVerses.some(item=>item.id===verse.id)) existing.matchingVerses.push(verse);
      }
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
