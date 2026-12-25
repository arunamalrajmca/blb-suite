// Independent generic candidate discovery. Test-only; does not call existing extractors.
function installGenericClauseExtractionResearch() {
  const stop = new Set(('a an and are as at be been but by for from had has have he her him his i if in into is it me my nor not of on or our she that the their them then there these they this those thou thy to was we were which who whom with ye you your unto upon when where while whose shall should would could will can may might must do does did done being am art hath doth said saith say says came come go went goeth pass maketh made lord').split(' '));
  const words = value => String(value || '').toLowerCase().replace(/’/g,"'").replace(/[^a-z0-9'-]+/g,' ').replace(/\s+/g,' ').trim().split(/\s+/).filter(Boolean);
  const unitsOf = value => String(value || '').trim().split(/\n\s*\n+|(?<=[.!?;:])\s+/).map(x=>x.trim()).filter(Boolean);
  const offsetsOf = value => { const out=[]; const re=/[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g; let m; while((m=re.exec(value))) out.push({start:m.index,end:re.lastIndex}); return out; };
  const quoted = (source,start,end) => {
    const left=source.slice(0,start), right=source.slice(end);
    const open=Math.max(left.lastIndexOf('“'),left.lastIndexOf('"'),left.lastIndexOf('‘'));
    const closes=[right.indexOf('”'),right.indexOf('"'),right.indexOf('’')].filter(x=>x>=0).map(x=>x+end);
    return open>=0 && closes.some(x=>x>start);
  };
  function assessCandidateQuality(phraseWords, coverage, isQuoted) {
    const contentWords=phraseWords.filter(word=>!stop.has(word));
    if(phraseWords.length<4) return {accepted:false,reason:'too-short'};
    if(contentWords.length<3) return {accepted:false,reason:'insufficient-content-words'};
    if(stop.has(phraseWords[phraseWords.length-1])) return {accepted:false,reason:'incomplete-grammatical-ending'};
    if(coverage<0.55&&!isQuoted) return {accepted:false,reason:'incidental-low-context-coverage'};
    return {accepted:true,contentWordCount:contentWords.length};
  }
  function discoverGenericClauseCandidates(selectionText) {
    const source=String(selectionText||'').trim();
    if(!source || !Array.isArray(KJV_CORPUS_VERSES)) return {source,units:[],candidates:[],reviewQueue:[],diagnostics:{corpusReady:false}};
    const units=unitsOf(source), records=new Map();
    let corpusVerseCount=0;
    for(let unitIndex=0;unitIndex<units.length;unitIndex++) {
      const unit=units[unitIndex], sw=words(unit);
      if(sw.length<4) continue;
      const starts=new Map();
      for(let i=0;i<=sw.length-4;i++){const key=sw.slice(i,i+4).join(' ');if(!starts.has(key))starts.set(key,[]);starts.get(key).push(i);}
      const offsets=offsetsOf(unit);
      for(let vi=0;vi<KJV_CORPUS_VERSES.length;vi++) {
        const entry=KJV_CORPUS_VERSES[vi], vw=words(entry?.[3]);
        if(vw.length<4) continue;
        corpusVerseCount++;
        for(let j=0;j<=vw.length-4;j++) {
          const positions=starts.get(vw.slice(j,j+4)); if(!positions) continue;
          for(const si of positions) {
            let left=0; while(si-left-1>=0&&j-left-1>=0&&sw[si-left-1]===vw[j-left-1]) left++;
            let right=4; while(si+right<sw.length&&j+right<vw.length&&sw[si+right]===vw[j+right]) right++;
            const phraseWords=sw.slice(si-left,si+right);
            const first=si-left,last=si+right-1;
            const start=offsets[first]?.start??0,end=offsets[last]?.end??unit.length;
            const coverage=phraseWords.length/sw.length, isQuoted=quoted(unit,start,end);
            const quality=assessCandidateQuality(phraseWords,coverage,isQuoted);
            if(!quality.accepted) continue;
            const phrase=phraseWords.join(' ');
            if(!records.has(phrase)) records.set(phrase,{phrase,wordCount:phraseWords.length,contentWordCount:quality.contentWordCount,sourceUnit:unit,sourceUnitIndex:unitIndex,sourceExcerpt:unit.slice(Math.max(0,start-70),Math.min(unit.length,end+70)),sourceSpan:{start,end},coverage:Number(coverage.toFixed(3)),quoted:isQuoted,verseIds:new Set()});
            const rec=records.get(phrase); rec.verseIds.add([entry[0],entry[1],entry[2]].join(':'));
            if(coverage>rec.coverage){rec.sourceUnit=unit;rec.sourceUnitIndex=unitIndex;rec.sourceExcerpt=unit.slice(Math.max(0,start-70),Math.min(unit.length,end+70));rec.sourceSpan={start,end};rec.coverage=Number(coverage.toFixed(3));rec.quoted=isQuoted;}
          }
        }
      }
    }
    const candidates=[...records.values()].map(rec=>{
      const frequency=rec.verseIds.size;
      const score=Number((Math.min(1,rec.coverage)*0.45+Math.min(1,rec.wordCount/8)*0.35+Math.min(1,rec.contentWordCount/4)*0.2).toFixed(3));
      const qualityReasons=[rec.wordCount+' contiguous KJV words',rec.contentWordCount+' content words',Math.round(rec.coverage*100)+'% of source clause',frequency+' matching KJV verse(s)'];
      if(rec.quoted) qualityReasons.push('explicitly quoted in source');
      return {...rec,verseIds:[...rec.verseIds],verseFrequency:frequency,score,qualityReasons,reviewStatus:'PENDING'};
    }).sort((a,b)=>b.score-a.score||b.wordCount-a.wordCount||a.phrase.localeCompare(b.phrase));
    return {source,units,candidates,reviewQueue:candidates.map((x,i)=>({id:i+1,phrase:x.phrase,status:'PENDING',score:x.score,qualityReasons:x.qualityReasons,sourceExcerpt:x.sourceExcerpt,verseFrequency:x.verseFrequency})),diagnostics:{corpusReady:true,unitCount:units.length,corpusVerseCount}};
  }
  globalThis.discoverGenericClauseCandidates=discoverGenericClauseCandidates;
}
module.exports={installGenericClauseExtractionResearch};
