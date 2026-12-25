// Test-only research: discover clauses from selection context before KJV validation.
function installGenericClauseExtractionResearch() {
  const stop = new Set(('a an and are as at be been but by for from had has have he her him his i if in into is it me my nor not of on or our she that the their them then there these they this those thou thy to was we were which who whom with ye you your unto upon when where while whose shall should would could will can may might must do does did done being am art hath doth said saith say says came come go went goeth pass maketh made lord').split(' '));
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
    if(stop.has(tokens[tokens.length-1])) return {accepted:false,reason:'incomplete-ending'};
    return {accepted:true,wordCount:tokens.length,contentWordCount:content.length};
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
    const units=sentenceUnits(residualText), candidates=[];
    for(let index=0;index<units.length;index++) {
      const sentence=units[index];
      const quality=assessSentence(sentence);
      if(!quality.accepted) continue;
      // Discovery retains the sentence in the author's own wording. The KJV
      // corpus is consulted only afterward to validate search relevance.
      const criteriaQuery=extractKjvPassageSearchQuery(sentence, [], {allowResidualProseTerms:true});
      if(!criteriaQuery) continue;
      candidates.push({
        phrase:sentence,
        sourceUnit:sentence,
        sourceUnitIndex:index,
        wordCount:quality.wordCount,
        contentWordCount:quality.contentWordCount,
        criteriaQuery,
        qualityReasons:[quality.wordCount+' words in source sentence',quality.contentWordCount+' content words','sentence preserved in original wording','KJV relevance validated for Criteria Search'],
        reviewStatus:'PENDING'
      });
    }
    return {
      source,references:references.map(ref=>({book:ref.book,chapter:ref.chapter,from:ref.from,to:ref.to})),
      residualText,units,candidates,
      reviewQueue:candidates.map((item,index)=>({id:index+1,phrase:item.phrase,status:'PENDING',criteriaQuery:item.criteriaQuery,qualityReasons:item.qualityReasons})),
      diagnostics:{ready:true,referenceCount:references.length,sentenceCount:units.length,candidateCount:candidates.length}
    };
  }
  globalThis.discoverGenericClauseCandidates=discoverGenericClauseCandidates;
}
module.exports={installGenericClauseExtractionResearch};
