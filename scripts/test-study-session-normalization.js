const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'extension', 'study-session-normalization.js'), 'utf8');
const context = { Map, Set, String, Number, Array, RegExp, JSON };
vm.createContext(context);
vm.runInContext(source, context);
const helpers = context.BLBStudySessionNormalization.createStudySessionNormalizationHelpers({
  canonicalStoredRef(item) {
    if (!item || !['John', 'Psalms'].includes(item.book)) return null;
    const from = item.from == null ? null : Number(item.from);
    const to = item.to == null ? from : Number(item.to);
    return { book:item.book, bookNumber:item.book === 'John' ? 43 : 19, chapter:Number(item.chapter), from, to, text:item.book + ' ' + item.chapter + (from == null ? '' : ':' + from + (to !== from ? '-' + to : '')), version:String(item.version || 'kjv').toLowerCase() };
  }
});

assert.equal(helpers.normalizeStudyNoteKey('  Grace   of GOD '), 'grace of god');
assert.equal(helpers.normalizeStudyTopicKey('  Grace   of GOD '), 'grace of god');
assert.equal(helpers.normalizeStudyTopicKey('Alpha'), helpers.normalizeStudyTopicKey('  alpha   '));
assert.notEqual(helpers.normalizeStudyTopicKey('Alpha'), helpers.normalizeStudyTopicKey('Ａlpha'), 'topic identity preserves compatibility-distinct labels');
assert.equal(helpers.titleCaseStudyNote('the grace of GOD'), 'The Grace of God');
assert.equal(helpers.canonicalStoredStrong('h00430'), 'H430');
assert.equal(helpers.canonicalStoredStrong('G0'), null);
assert.equal(helpers.studyTopicStorageKey({title:' Grace   of God '}), 'topic:grace of god');
assert.notEqual(helpers.studyTopicStorageKey({title:'Alpha'}), helpers.studyTopicStorageKey({title:'Ａlpha'}), 'visibly distinct compatibility characters remain separate Study topics');
const compatibilityTopicResult = helpers.sanitizeStudySessions([
  {id:'ascii-topic',title:'Alpha',refs:[{book:'John',chapter:3,from:16,to:16}],strongs:[],searchTerms:[],notes:[]},
  {id:'fullwidth-topic',title:'Ａlpha',refs:[{book:'John',chapter:3,from:16,to:16}],strongs:[],searchTerms:[],notes:[]}
]);
assert.equal(compatibilityTopicResult.sessions[0].refs.length, 1, 'ASCII topic retains its own history');
assert.equal(compatibilityTopicResult.sessions[1].refs.length, 1, 'compatibility-character topic retains separate history');
assert.notEqual(helpers.studyTopicStorageKey({id:'legacy-one',title:''}), helpers.studyTopicStorageKey({id:'legacy-one',title:'session:legacy-one'}), 'topic titles cannot collide with untitled-session identities');

const sessions = [
  {title:'Grace', refs:[{book:'John',chapter:3,from:16,to:16},{book:'John',chapter:3,from:16,to:16}], strongs:['h00430','H430','G25'], searchTerms:['  Grace  ','grace','mercy'], notes:['jesus','the grace of GOD','The Grace of God','Prayer']},
  {title:'grace', refs:[{book:'John',chapter:3,from:16,to:16}], strongs:['H430'], searchTerms:['MERCY'], notes:['prayer']},
  {title:'Prayer', refs:[{book:'Psalms',chapter:23,from:1,to:1}], strongs:['G25'], searchTerms:[], notes:[]}
];
const result = helpers.sanitizeStudySessions(sessions);
assert.equal(result.changed, true);
assert.equal(result.sessions[0].refs.length, 1, 'duplicate canonical references are removed');
assert.equal(result.sessions[1].refs.length, 0, 'reference deduplication spans sessions in the same topic');
assert.deepEqual(Array.from(result.sessions[0].strongs), ['H430','G25'].sort((a,b)=>a[0].localeCompare(b[0])||Number(a.slice(1))-Number(b.slice(1))));
assert.deepEqual(Array.from(result.sessions[0].searchTerms), ['Grace','mercy']);
assert.deepEqual(Array.from(result.sessions[0].notes), ['The Grace of God','Prayer']);
assert.deepEqual(Array.from(result.sessions[1].notes), []);
const duplicateIdResult = helpers.sanitizeStudySessions([
  {id:'duplicate',title:'One',refs:[],strongs:[],searchTerms:[],notes:[]},
  {id:'duplicate',title:'Two',refs:[],strongs:[],searchTerms:[],notes:[]},
  {title:'Missing ID',refs:[],strongs:[],searchTerms:[],notes:[]}
]);
assert.equal(duplicateIdResult.changed, true);
assert.equal(duplicateIdResult.sessions.length, 3);
assert.ok(duplicateIdResult.sessions.every(session => typeof session.id === 'string' && session.id.length > 0));
assert.equal(new Set(duplicateIdResult.sessions.map(session => session.id)).size, 3);

const untitledTopicResult = helpers.sanitizeStudySessions([
  {id:'legacy-one',title:'',refs:[{book:'John',chapter:3,from:16,to:16}],strongs:['G26'],searchTerms:['grace'],notes:['Prayer']},
  {id:'legacy-two',title:'   ',refs:[{book:'John',chapter:3,from:16,to:16}],strongs:['G26'],searchTerms:['grace'],notes:['Prayer']}
]);
assert.equal(untitledTopicResult.sessions[0].refs.length, 1, 'an untitled session retains its own references');
assert.equal(untitledTopicResult.sessions[1].refs.length, 1, 'a separate untitled session is not deduplicated against the first');
assert.deepEqual(Array.from(untitledTopicResult.sessions[1].strongs), ['G26']);
assert.deepEqual(Array.from(untitledTopicResult.sessions[1].searchTerms), ['grace']);
assert.deepEqual(Array.from(untitledTopicResult.sessions[1].notes), ['Prayer']);
const malformedTitleResult = helpers.sanitizeStudySessions([
  {id:'legacy-number-title',title:42,refs:[{book:'John',chapter:3,from:16,to:16}],strongs:['G26'],searchTerms:['grace'],notes:['Prayer']},
  {id:'legacy-object-title',title:{legacy:true},refs:[{book:'John',chapter:3,from:16,to:16}],strongs:['G26'],searchTerms:['grace'],notes:['Prayer']}
]);
assert.equal(malformedTitleResult.sessions[0].refs.length, 1, 'a malformed numeric title is isolated by session ID');
assert.equal(malformedTitleResult.sessions[0].title, '', 'a malformed numeric title is normalized to an empty string');
assert.equal(malformedTitleResult.sessions[1].refs.length, 1, 'a malformed object title is isolated by session ID');
assert.equal(malformedTitleResult.sessions[1].title, '', 'a malformed object title is normalized to an empty string');
assert.deepEqual(Array.from(malformedTitleResult.sessions[1].strongs), ['G26']);
assert.deepEqual(Array.from(malformedTitleResult.sessions[1].searchTerms), ['grace']);
assert.deepEqual(Array.from(malformedTitleResult.sessions[1].notes), ['Prayer']);
const malformedTextResult = helpers.sanitizeStudySessions([
  {id:'legacy-malformed-text',title:'Valid Topic',refs:[],strongs:[],searchTerms:['grace',42,{term:'mercy'}],notes:['Prayer',false,{text:'Worship'}]}
]);
assert.deepEqual(Array.from(malformedTextResult.sessions[0].searchTerms), ['grace'], 'non-string search terms are discarded rather than stringified');
assert.deepEqual(Array.from(malformedTextResult.sessions[0].notes), ['Prayer'], 'non-string notes are discarded rather than stringified');
assert.equal(helpers.sanitizeStudySessions(null).sessions.length, 0);
console.log('PASS: Study Sessions normalization, canonicalization, and topic-wide deduplication contracts');
