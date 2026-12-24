// Generic, test-only clause candidate comparison. Never imported by extension runtime.
// Both strategies use the existing corpus-backed extractors; this layer only
// varies the context window and records provenance for human review.
function installGenericClauseExtractionResearch() {
  const parseQuery = query => [...String(query || '').matchAll(/"([^"]+)"/g)]
    .map(match => normalizeKjvPassageWords(match[1]).join(' '))
    .filter(Boolean);

  const splitIntoContextUnits = selectionText => {
    const source = normalizeSelectedScriptureText(selectionText);
    if (!source) return [];
    // Preserve conjunctions and complete source wording. Paragraph boundaries
    // are primary; sentence boundaries provide narrower independent windows.
    const paragraphs = String(selectionText || '').split(/\n\s*\n+/).map(x => x.trim()).filter(Boolean);
    const sourceUnits = paragraphs.length > 1 ? paragraphs : [source];
    return sourceUnits.flatMap(paragraph =>
      paragraph.split(/(?<=[.!?;:])\s+/).map(x => x.trim()).filter(Boolean)
    );
  };

  const contextForPhrase = (phrase, sourceText) => {
    const source = String(sourceText || '');
    const normalizedSource = normalizeKjvPassageWords(source);
    const words = normalizeKjvPassageWords(phrase);
    let foundAt = -1;
    outer: for (let i = 0; i <= normalizedSource.length - words.length; i++) {
      for (let j = 0; j < words.length; j++) {
        if (normalizedSource[i + j] !== words[j]) continue outer;
      }
      foundAt = i;
      break;
    }
    if (foundAt < 0) return source.slice(0, 240);
    // Token offsets are used only to display source context; no phrase is
    // reconstructed or edited by this function.
    const tokenRe = /[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g;
    const offsets = [];
    let match;
    while ((match = tokenRe.exec(source))) offsets.push({start:match.index, end:tokenRe.lastIndex});
    const start = Math.max(0, (offsets[foundAt]?.start || 0) - 90);
    const end = Math.min(source.length, (offsets[foundAt + words.length - 1]?.end || source.length) + 90);
    return source.slice(start, end);
  };

  function compareGenericClauseExtraction(selectionText, excludedVerseTexts = []) {
    const source = normalizeSelectedScriptureText(selectionText);
    if (!source) return {source, units:[], candidates:[], reviewQueue:[]};

    // Strategy A: scan the entire selected text as one context. This preserves
    // cross-clause relationships and does not split on "and".
    const wholeLegacy = parseQuery(extractResidualProseShortCriteriaQuery(source, excludedVerseTexts));
    const wholeEnhanced = parseQuery(extractKjvPassageSearchQuery(
      source, excludedVerseTexts, {allowResidualProseTerms:true}
    ));

    // Strategy B: scan independently within sentence-level context units.
    // This can reveal local phrases without allowing words from adjacent
    // sentences to combine into one candidate.
    const units = splitIntoContextUnits(selectionText);
    const byUnit = [];
    for (let unitIndex = 0; unitIndex < units.length; unitIndex++) {
      const unit = units[unitIndex];
      const legacy = parseQuery(extractResidualProseShortCriteriaQuery(unit, excludedVerseTexts));
      const enhanced = parseQuery(extractKjvPassageSearchQuery(
        unit, excludedVerseTexts, {allowResidualProseTerms:true}
      ));
      for (const phrase of legacy) byUnit.push({phrase, strategy:'context-legacy', unitIndex, unit});
      for (const phrase of enhanced) byUnit.push({phrase, strategy:'context-enhanced', unitIndex, unit});
    }

    const records = new Map();
    const add = (phrase, strategy, unitIndex, unit) => {
      const key = normalizeKjvPassageWords(phrase).join(' ');
      if (!key) return;
      if (!records.has(key)) records.set(key, {
        phrase:key, provenance:[], contexts:[], reviewStatus:'PENDING',
        reviewNote:'', sourceExcerpt:contextForPhrase(key, unit || source)
      });
      const record = records.get(key);
      if (!record.provenance.includes(strategy)) record.provenance.push(strategy);
      if (Number.isInteger(unitIndex) && !record.contexts.some(x => x.unitIndex === unitIndex)) {
        record.contexts.push({unitIndex, text:unit});
      }
    };

    for (const phrase of wholeLegacy) add(phrase, 'whole-legacy', null, source);
    for (const phrase of wholeEnhanced) add(phrase, 'whole-enhanced', null, source);
    for (const item of byUnit) add(item.phrase, item.strategy, item.unitIndex, item.unit);

    const candidates = [...records.values()].map((item, index) => ({id:index + 1, ...item}));
    return {
      source,
      units,
      strategyA:{legacyTerms:wholeLegacy, enhancedTerms:wholeEnhanced},
      strategyB:{candidateCount:byUnit.length},
      candidates,
      reviewQueue:candidates.map(item => ({
        id:item.id, phrase:item.phrase, status:'PENDING',
        provenance:item.provenance, contexts:item.contexts,
        sourceExcerpt:item.sourceExcerpt
      }))
    };
  }

  globalThis.compareGenericClauseExtraction = compareGenericClauseExtraction;
}

module.exports = {installGenericClauseExtractionResearch};
