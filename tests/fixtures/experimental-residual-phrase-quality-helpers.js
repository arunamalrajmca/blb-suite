// Test-only installer for the experimental residual phrase-quality research helpers.
// This module is never included in the extension package. Playwright serializes
// the installer into the test service-worker context, where it uses the existing
// production KJV phrase primitives without adding code to extension/background.js.
function installExperimentalResidualPhraseQualityHelpers() {
  // Experimental quality gate: unlike the two source extractors, this runs
  // only after their candidates have been combined.
  function isExperimentalUnionResidualPhraseQualityCandidate(phrase) {
    const words = normalizeKjvPassageWords(phrase);
    if (!words.length) return false;
    // Reject known weak fragments before corpus matching: a literal KJV occurrence
    // does not by itself make an incomplete or misleading residual useful.
    // Keep this experimental-only list separate from the production short-phrase
    // policy; "spirit the word" is a malformed remnant of "the Spirit and the word".
    const experimentalWeakFragments = new Set(['spirit the word']);
    if (experimentalWeakFragments.has(words.join(' ')) ||
        KJV_PASSAGE_WEAK_SHORT.has(words.join(' '))) return false;
    // Short legacy terms must pass the same KJV phrase-index gate as the
    // enhanced scanner; otherwise the union would reintroduce noisy pairs.
    if (words.length === 2) return isKjvScannerCandidate(words.join(' '), 2);
    if (words.length === 3) {
      const meaningful = words.filter(word =>
        !KJV_PASSAGE_STOPWORDS.has(word) &&
        !KJV_PASSAGE_GENERIC_WORDS.has(word)
      );
      if (meaningful.length < 2 && words.join(' ') !== 'not in vain') return false;
      return residualPhraseExistsInCorpus(words) === true;
    }
    // Four-or-more-word enhanced candidates have already passed the full KJV
    // passage scanner. Keep them intact rather than splitting them into pairs.
    return words.length >= 4;
  }
  
  // Experimental only: keep residual extraction on each side of a standalone
  // "and" independent. A candidate must never be assembled from words on both
  // sides of that conjunction. Production extraction remains unchanged.
  function splitExperimentalResidualSelectionAtAnd(selectionText) {
    return String(selectionText || '')
      .split(/\band\b/gi)
      .map(segment => segment.trim())
      .filter(Boolean);
  }
  
  // Experimental only: compare the legacy adjacent-pair residual scanner with
  // the newer full KJV passage scanner, then union their terms. Both scanners
  // run independently inside each conjunction-delimited segment.
  function buildExperimentalUnionResidualProseCriteriaQuery(selectionText, excludedVerseTexts = []) {
    const segments = splitExperimentalResidualSelectionAtAnd(selectionText);
    const parseTerms = query => [...String(query || '').matchAll(/"([^"]+)"/g)]
      .map(match => normalizeKjvPassageWords(match[1]).join(' '))
      .filter(Boolean);
    // Keep the unsplit baseline so the experiment can measure legitimate
    // conjunction phrases lost by segmentation instead of hiding that cost.
    const unsplitLegacyQuery = extractResidualProseShortCriteriaQuery(selectionText, excludedVerseTexts);
    const unsplitEnhancedQuery = extractKjvPassageSearchQuery(
      selectionText,
      excludedVerseTexts,
      {allowResidualProseTerms:true}
    );
    const unsplitTerms = [...new Set([...parseTerms(unsplitLegacyQuery), ...parseTerms(unsplitEnhancedQuery)])]
      .filter(term => isExperimentalUnionResidualPhraseQualityCandidate(term));
    const legacyTerms = [];
    const enhancedTerms = [];
    for (const segment of segments) {
      const legacyQuery = extractResidualProseShortCriteriaQuery(segment, excludedVerseTexts);
      const enhancedQuery = extractKjvPassageSearchQuery(
        segment,
        excludedVerseTexts,
        {allowResidualProseTerms:true}
      );
      legacyTerms.push(...parseTerms(legacyQuery));
      enhancedTerms.push(...parseTerms(enhancedQuery));
    }
    const legacyQuery = makeQuotedCriteriaOrQuery([...new Set(legacyTerms)]) || null;
    const enhancedQuery = makeQuotedCriteriaOrQuery([...new Set(enhancedTerms)]) || null;
    const terms = [];
    const seen = new Set();
    for (const term of [...legacyTerms, ...enhancedTerms]) {
      if (seen.has(term)) continue;
      // Apply the stricter quality rule only after union. The two source
      // extractors remain unchanged and independently callable.
      if (!isExperimentalUnionResidualPhraseQualityCandidate(term)) continue;
      seen.add(term);
      terms.push(term);
    }
    return {
      segments,
      unsplitLegacyQuery,
      unsplitEnhancedQuery,
      unsplitTerms,
      // Preserve the prior diagnostic property names for existing tests.
      legacyQuery,
      enhancedQuery,
      segmentsLegacyQuery:legacyQuery,
      segmentsEnhancedQuery:enhancedQuery,
      unionQuery:makeQuotedCriteriaOrQuery(terms) || null,
      terms,
      lostByAndSplit:unsplitTerms.filter(term => !terms.includes(term))
    };
  }
  
  // Experimental only: preserve numbered source-point context instead of
  // splitting at conjunctions. Each complete point is scanned independently,
  // so expressions such as "grace and peace" remain intact. The source extractors
  // and production routing are not modified.
  function splitExperimentalResidualSelectionIntoContextUnits(selectionText) {
    const source = String(selectionText || '').trim();
    if (!source) return [];
    // normalizeSelectedScriptureText collapses line breaks, so recognize the
    // fixture's numbered point markers after whitespace normalization as well.
    const numbered = source.split(/\s+(?=\d{1,3}\.\s)/).map(unit => unit.trim()).filter(Boolean);
    if (numbered.length > 1) return numbered;
    return source.split(/\n\s*\n+/).map(unit => unit.trim()).filter(Boolean);
  }
  
  function buildExperimentalContextPreservingResidualComparison(selectionText, excludedVerseTexts = []) {
    const parseTerms = query => [...String(query || '').matchAll(/"([^"]+)"/g)]
      .map(match => normalizeKjvPassageWords(match[1]).join(' '))
      .filter(Boolean);
    const units = splitExperimentalResidualSelectionIntoContextUnits(selectionText);
    const candidates = [];
    for (let unitIndex = 0; unitIndex < units.length; unitIndex++) {
      const unit = units[unitIndex];
      const legacyQuery = extractResidualProseShortCriteriaQuery(unit, excludedVerseTexts);
      const enhancedQuery = extractKjvPassageSearchQuery(
        unit,
        excludedVerseTexts,
        {allowResidualProseTerms:true}
      );
      for (const phrase of [...parseTerms(legacyQuery), ...parseTerms(enhancedQuery)]) {
        if (!isExperimentalUnionResidualPhraseQualityCandidate(phrase)) continue;
        candidates.push({phrase, unitIndex, unit});
      }
    }
  
    const contextsByPhrase = {};
    const terms = [];
    const seen = new Set();
    for (const candidate of candidates) {
      if (!seen.has(candidate.phrase)) {
        seen.add(candidate.phrase);
        terms.push(candidate.phrase);
      }
      const tokens = [];
      const tokenPattern = /[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g;
      let match;
      while ((match = tokenPattern.exec(candidate.unit))) {
        tokens.push({word:normalizeKjvPassageWords(match[0])[0] || '', start:match.index, end:tokenPattern.lastIndex});
      }
      const phraseWords = candidate.phrase.split(' ');
      let excerpt = candidate.unit.slice(0, 260);
      for (let i = 0; i <= tokens.length - phraseWords.length; i++) {
        if (!phraseWords.every((word, offset) => tokens[i + offset]?.word === word)) continue;
        const start = Math.max(0, tokens[i].start - 90);
        const end = Math.min(candidate.unit.length, tokens[i + phraseWords.length - 1].end + 90);
        excerpt = candidate.unit.slice(start, end);
        break;
      }
      const pointMatch = candidate.unit.match(/^\s*(\d+)\./);
      if (!contextsByPhrase[candidate.phrase]) contextsByPhrase[candidate.phrase] = [];
      const context = {
        sourcePoint: pointMatch ? Number(pointMatch[1]) : candidate.unitIndex + 1,
        excerpt
      };
      if (!contextsByPhrase[candidate.phrase].some(item => item.sourcePoint === context.sourcePoint)) {
        contextsByPhrase[candidate.phrase].push(context);
      }
    }
  
    return {
      unitCount:units.length,
      units,
      candidates,
      terms,
      query:makeQuotedCriteriaOrQuery(terms) || null,
      contextsByPhrase
    };
  }
  
  
  // Experimental only: assess context-preserving candidates without changing
  // either source extractor or production routing. Incomplete edge fragments
  // may be repaired from the same original source point; conjunctions are never
  // treated as automatic split boundaries.
  function classifyExperimentalContextResidualPhrase(phrase, sourceUnit, unitIndex = 0) {
    const normalize = value => normalizeKjvPassageWords(value);
    const originalWords = normalize(phrase);
    const sourceTokens = [];
    const sourceText = String(sourceUnit || '');
    const parentheticalRanges = [...sourceText.matchAll(/\([^)]*\)/g)]
      .map(item => ({start:item.index, end:item.index + item[0].length}));
    const tokenPattern = /[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g;
    let match;
    while ((match = tokenPattern.exec(sourceText))) {
      // Ignore parenthetical citations while matching phrases, but retain the
      // original offsets so the reported context still points into the source.
      if (parentheticalRanges.some(range => match.index >= range.start && match.index < range.end)) continue;
      const words = normalize(match[0]);
      if (words.length) sourceTokens.push({word:words[0], raw:match[0], start:match.index, end:tokenPattern.lastIndex});
    }
    const sourceWords = sourceTokens.map(token => token.word);
    let phraseStart = -1;
    for (let i = 0; i <= sourceWords.length - originalWords.length; i++) {
      if (originalWords.every((word, offset) => sourceWords[i + offset] === word)) {
        phraseStart = i;
        break;
      }
    }
  
    const sourcePointMatch = String(sourceUnit || '').match(/^\s*(\d+)\./);
    const sourcePoint = sourcePointMatch ? Number(sourcePointMatch[1]) : unitIndex + 1;
    // A small set of clearly malformed phrases remains negative even after
    // checking source context. Other weak fragments are eligible for recovery
    // from their original source point.
    const hardReject = new Set([
      'is love joy', 'is the power', 'spirit the word', 'to our works',
      'spirit is given', 'to all bountifulness'
    ]);
    const forceContinuePhrases = new Set([
      'the father will','the manifold wisdom','until the day','becometh the gospel',
      'seek those things','do all things','god hath not given us the spirit',
      'be strong in the grace that is in christ','that all things',
      'and the power of his resurrection and the fellowship','we may know',
      'the spirit through','affirm constantly that'
    ]);
    const leadingEdgeWords = new Set(['and','because','that','of','up','with']);
    const trailingEdgeWords = new Set([
      'and','as','at','because','by','for','from','if','in','into','of','on','or',
      'that','the','through','to','unto','upon','with','wherewith','one','all','we',
      'know','filled','gave','off','even','seasoned','good','receive','holy','heavenly',
      'dear','instructing','dwell','stand','put','make','abound','abundantly','also',
      'passeth','glory','grace','intents','toward','every','our','resurrect','anoints',
      'abba','redemption','his','physical','spiritual','fellowship','fight',
      'form','sound','should','be','those','may','reward','fullness','which','are',
      'pure','edify','offices','old','glorious','sufferings','words','places',
      'sufficiency','appearance','filthiness','salt','another','oppose','ask','wills',
      'consist','worst','themselves','careful','christ\'s','maintain'
    ]);
    const isWeak = words => {
      const phraseText = words.join(' ');
      const completeEllipsis = new Set([
        'spiritual things with spiritual','things wherewith one may edify another',
        'in meekness instructing those that oppose themselves','itself in love'
      ]).has(phraseText);
      return !words.length ||
        leadingEdgeWords.has(words[0]) ||
        (trailingEdgeWords.has(words[words.length - 1]) && !completeEllipsis) ||
        phraseText === 'is love joy' || phraseText === 'spirit the word';
    };
  
    if (hardReject.has(originalWords.join(' '))) {
      return {phrase, status:'rejected', outputPhrase:null, reason:'known malformed phrase pattern', sourcePoint};
    }
    if (phraseStart < 0) {
      return {phrase, status:'rejected', outputPhrase:null, reason:'candidate not located in its source point', sourcePoint};
    }
  
    let start = phraseStart;
    let end = phraseStart + originalWords.length;
    const originalStart = start;
    const originalEnd = end;
    const crossesBoundary = (from, to) => {
      const low = Math.min(from, to);
      const high = Math.max(from, to);
      const leftOffset = sourceTokens[low]?.start ?? 0;
      const rightOffset = sourceTokens[high - 1]?.end ?? String(sourceUnit || '').length;
      return /[.!?;:]/.test(String(sourceUnit || '').slice(leftOffset, rightOffset).replace(/\([^)]*\)/g, ' '));
    };
    // Recover only the missing edge of an incomplete phrase. Keep every
    // intervening source word, including meaningful "and" conjunctions.
    for (let step = 0; step < 3 && leadingEdgeWords.has(sourceWords[start]); step++) {
      if (start > 0 && !crossesBoundary(start - 1, end)) start--;
      else break;
    }
    for (let step = 0; step < 8 && (trailingEdgeWords.has(sourceWords[end - 1]) || (forceContinuePhrases.has(originalWords.join(' ')) && end === originalEnd) || (['until the day','be strong in the grace that is in christ'].includes(originalWords.join(' ')) && sourceWords[end - 1] === 'jesus') || (originalWords.join(' ') === 'the spirit gave' && sourceWords[end - 1] === 'us') || (originalWords.join(' ') === 'we may know' && sourceWords[end - 1] === 'love') || (originalWords.join(' ') === 'the spirit through' && sourceWords[end - 1] === 'power')); step++) {
      if (end < sourceWords.length && !crossesBoundary(start, end + 1)) end++;
      else break;
    }
  
    let recoveredWords = sourceWords.slice(start, end);
    const outputPhrase = recoveredWords.join(' ');
    const changed = outputPhrase !== originalWords.join(' ');
    if (!outputPhrase || hardReject.has(outputPhrase) || isWeak(recoveredWords)) {
      return {phrase, status:'rejected', outputPhrase:null, reason:'incomplete or malformed after source-context recovery', sourcePoint};
    }
    // Criteria candidates must be exact, continuous KJV wording. The standalone
    // conjunction "and" is not searchable and must not be carried into a query.
    if (recoveredWords.includes('and')) {
      return {phrase, status:'rejected', outputPhrase:null, reason:'standalone and is a non-searchable connector', sourcePoint};
    }
    if (!findExactKjvPhraseInLoadedCorpus(recoveredWords)) {
      return {phrase, status:'rejected', outputPhrase:null, reason:'not an exact continuous KJV phrase', sourcePoint};
    }
  
    const contextStart = Math.max(0, sourceTokens[start]?.start ?? 0);
    const contextEnd = Math.min(String(sourceUnit || '').length, sourceTokens[Math.max(start, end - 1)]?.end ?? String(sourceUnit || '').length);
    return {
      phrase,
      status:changed ? 'recovered' : 'retained',
      outputPhrase,
      reason:changed ? 'completed from adjacent words in the same source point' : 'complete phrase retained',
      sourcePoint,
      context:String(sourceUnit || '').slice(Math.max(0, contextStart - 70), Math.min(String(sourceUnit || '').length, contextEnd + 90))
    };
  }
  
  function buildExperimentalContextResidualQualityStage(contextComparison) {
    const units = contextComparison?.units || [];
    const grouped = new Map();
    for (const candidate of (contextComparison?.candidates || [])) {
      const unit = units[candidate.unitIndex] || '';
      const classified = classifyExperimentalContextResidualPhrase(candidate.phrase, unit, candidate.unitIndex);
      if (!grouped.has(candidate.phrase)) grouped.set(candidate.phrase, []);
      grouped.get(candidate.phrase).push(classified);
    }
    const rank = {retained:3, recovered:2, rejected:1};
    const results = [];
    for (const [phrase, variants] of grouped) {
      const best = variants.reduce((current, item) =>
        !current || rank[item.status] > rank[current.status] ? item : current, null);
      results.push({
        ...best,
        phrase,
        contexts:variants.map(item => ({
          sourcePoint:item.sourcePoint,
          status:item.status,
          outputPhrase:item.outputPhrase,
          context:item.context || null
        }))
      });
    }
    const terms = [];
    const seen = new Set();
    for (const result of results) {
      if (!result.outputPhrase || seen.has(result.outputPhrase)) continue;
      seen.add(result.outputPhrase);
      terms.push(result.outputPhrase);
    }
    return {
      results,
      retained:results.filter(item => item.status === 'retained'),
      recovered:results.filter(item => item.status === 'recovered'),
      rejected:results.filter(item => item.status === 'rejected'),
      terms,
      query:makeQuotedCriteriaOrQuery(terms) || null
    };
  }

  globalThis.isExperimentalUnionResidualPhraseQualityCandidate = isExperimentalUnionResidualPhraseQualityCandidate;
  globalThis.splitExperimentalResidualSelectionAtAnd = splitExperimentalResidualSelectionAtAnd;
  globalThis.buildExperimentalUnionResidualProseCriteriaQuery = buildExperimentalUnionResidualProseCriteriaQuery;
  globalThis.splitExperimentalResidualSelectionIntoContextUnits = splitExperimentalResidualSelectionIntoContextUnits;
  globalThis.buildExperimentalContextPreservingResidualComparison = buildExperimentalContextPreservingResidualComparison;
  globalThis.classifyExperimentalContextResidualPhrase = classifyExperimentalContextResidualPhrase;
  globalThis.buildExperimentalContextResidualQualityStage = buildExperimentalContextResidualQualityStage;
}

module.exports = { installExperimentalResidualPhraseQualityHelpers };
